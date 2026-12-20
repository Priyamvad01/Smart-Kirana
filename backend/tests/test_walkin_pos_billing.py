"""Automated integration tests for Phase 60 Walk-in Invoice & Payment Processing."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
import uuid

from sqlalchemy import func, select

from app.core.config import load_validated_settings
from app.models import Customer, Invoice, InvoiceItem, Payment, Product, Store, UdhaarLedgerEntry
from app.services.walkin_pos import clear_walkin_idempotency_cache
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)


def _configure_store_upi(session_factory, *, store_id: uuid.UUID, upi_id: str) -> None:
    with session_factory() as db:
        store = db.scalar(select(Store).where(Store.id == store_id))
        assert store is not None
        store.upi_id = upi_id
        store.upi_display_name = f"{store.name_en} UPI"
        db.commit()


def _set_product_reference_price(
    session_factory, *, product_id: uuid.UUID, price: Decimal
) -> None:
    with session_factory() as db:
        prod = db.scalar(select(Product).where(Product.id == product_id))
        assert prod is not None
        prod.internal_reference_price = price
        db.commit()


def test_phase60_anonymous_walkin_requires_full_cash_and_ignores_reference_price() -> None:
    clear_walkin_idempotency_cache()
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store Alpha", phone_number="+919800060001"
        )
        _configure_store_upi(session_factory, store_id=store_a.id, upi_id="alpha@upi")
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919860000001",
            full_name="Keeper Alpha",
            pin="1234",
        )
        _, cust_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919860000002",
            full_name="Cust Alpha",
            pin="2345",
        )
        assert cust_a is not None
        prod_a = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("999.00")
        )

        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919860000001", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919860000002", pin="2345"
        )
        headers = {"Authorization": f"Bearer {shop_token}"}

        base_items = [
            {
                "item_type": "CATALOG",
                "product_id": str(prod_a.id),
                "description_en": "Atta Bag",
                "fulfilled_qty": "2.000",
                "unit_label": "kg",
                "line_amount": "115.50",
            },
            {
                "item_type": "WALKIN_ADHOC",
                "description_en": "Loose Jaggery",
                "description_hi": "खुला गुड़",
                "fulfilled_qty": "500.000",
                "unit_label": "gram",
                "line_amount": "44.75",
            },
        ]

        # Auth & role protection
        assert (
            client.post(
                "/api/v1/shopkeeper/walkin/invoices",
                json={"customer_mode": "ANONYMOUS_WALKIN", "items": base_items},
            ).status_code
            == 401
        )
        assert (
            client.post(
                "/api/v1/shopkeeper/walkin/invoices",
                headers={"Authorization": f"Bearer {cust_token}"},
                json={"customer_mode": "ANONYMOUS_WALKIN", "items": base_items},
            ).status_code
            == 403
        )

        # Reject anonymous unpaid (Udhaar)
        unpaid_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers=headers,
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": base_items,
                "initial_payment": {"mode": "NONE"},
            },
        )
        assert unpaid_resp.status_code == 422
        assert unpaid_resp.json()["error"]["code"] == "WALKIN_FULL_CASH_REQUIRED"

        # Reject anonymous partial cash (total = 160.25, paying 100.00)
        partial_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers=headers,
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": base_items,
                "initial_payment": {"mode": "CASH", "cash_amount": "100.00"},
            },
        )
        assert partial_resp.status_code == 422
        assert partial_resp.json()["error"]["code"] == "WALKIN_FULL_CASH_REQUIRED"

        # Reject anonymous UPI claim
        upi_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers=headers,
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": base_items,
                "initial_payment": {"mode": "UPI_CLAIM", "upi_amount": "160.25"},
            },
        )
        assert upi_resp.status_code == 422
        assert upi_resp.json()["error"]["code"] == "WALKIN_UPI_NOT_ALLOWED"

        # Succeed with 100% immediate full Cash payment + idempotent replay check
        idem_key = "walkin-anon-001"
        ok_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={**headers, "Idempotency-Key": idem_key},
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": base_items,
                "initial_payment": {
                    "mode": "CASH",
                    "cash_amount": "160.25",
                    "notes": "Counter cash",
                },
            },
        )
        assert ok_resp.status_code == 201
        data = ok_resp.json()["data"]
        inv = data["invoice"]
        summary = data["payment_summary"]
        assert inv["invoice_source"] == "WALKIN_POS"
        assert inv["order_id"] is None
        assert inv["is_walkin_cash_generic"] is True
        assert inv["original_total"] == "160.25"
        assert inv["item_count"] == 2
        assert summary["payment_status"] == "PAID"
        assert summary["paid_amount"] == "160.25"
        assert summary["outstanding_amount"] == "0.00"
        assert data["initial_payment"]["payment_mode"] == "CASH"
        assert data["initial_payment"]["verification_status"] == "VERIFIED"

        # Replay with identical Idempotency-Key returns 200 and does NOT duplicate
        replay_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={**headers, "Idempotency-Key": idem_key},
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": base_items,
                "initial_payment": {
                    "mode": "CASH",
                    "cash_amount": "160.25",
                    "notes": "Counter cash",
                },
            },
        )
        assert replay_resp.status_code == 200
        assert replay_resp.json()["data"]["invoice"]["invoice_id"] == inv["invoice_id"]

        # Conflict if reusing key with different payload
        conflict_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={**headers, "Idempotency-Key": idem_key},
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": [base_items[0]],
                "initial_payment": {"mode": "CASH", "cash_amount": "115.50"},
            },
        )
        assert conflict_resp.status_code == 409

        # DB verification: single invoice, single payment, zero Udhaar entries
        with session_factory() as db:
            inv_count = db.scalar(select(func.count(Invoice.id)))
            item_count = db.scalar(select(func.count(InvoiceItem.id)))
            pay_count = db.scalar(select(func.count(Payment.id)))
            udhaar_count = db.scalar(select(func.count(UdhaarLedgerEntry.id)))
            generic_cust = db.scalar(
                select(Customer).where(
                    Customer.store_id == store_a.id,
                    Customer.is_walkin_cash_generic.is_(True),
                )
            )
            assert inv_count == 1
            assert item_count == 2
            assert pay_count == 1
            assert udhaar_count == 0
            assert generic_cust is not None


def test_phase60_registered_walkin_partial_cash_upi_verify_udhaar_and_isolation() -> None:
    clear_walkin_idempotency_cache()
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store A", phone_number="+919800060011"
        )
        store_b = _seed_store(
            session_factory, name_en="Store B", phone_number="+919800060012"
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919860010001",
            full_name="Keeper A",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919860020001",
            full_name="Keeper B",
            pin="2345",
        )
        _, cust_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919860010002",
            full_name="Ramesh Sharma",
            pin="3456",
        )
        _, cust_b = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="CUSTOMER",
            mobile_number="+919860020002",
            full_name="Suresh Verma",
            pin="4567",
        )
        assert cust_a is not None and cust_b is not None
        prod_a = _seed_product(session_factory, store_id=store_a.id)
        prod_b = _seed_product(session_factory, store_id=store_b.id)

        client = _make_test_client(session_factory, test_settings)
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919860010001", pin="1234"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919860020001", pin="2345"
        )
        headers_a = {"Authorization": f"Bearer {shop_a_token}"}
        headers_b = {"Authorization": f"Bearer {shop_b_token}"}

        items_a = [
            {
                "item_type": "CATALOG",
                "product_id": str(prod_a.id),
                "description_en": "Cooking Oil",
                "fulfilled_qty": "2.000",
                "unit_label": "litre",
                "line_amount": "250.00",
            },
            {
                "item_type": "WALKIN_ADHOC",
                "description_en": "Spice Mix",
                "fulfilled_qty": "1.000",
                "unit_label": "packet",
                "line_amount": "50.00",
            },
        ]

        # Reject cross-store customer and cross-store product
        assert (
            client.post(
                "/api/v1/shopkeeper/walkin/invoices",
                headers=headers_a,
                json={
                    "customer_mode": "REGISTERED",
                    "customer_id": str(cust_b.id),
                    "items": items_a,
                },
            ).status_code
            == 404
        )
        assert (
            client.post(
                "/api/v1/shopkeeper/walkin/invoices",
                headers=headers_a,
                json={
                    "customer_mode": "REGISTERED",
                    "customer_id": str(cust_a.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prod_b.id),
                            "description_en": "Other Store Oil",
                            "fulfilled_qty": "1.000",
                            "unit_label": "litre",
                            "line_amount": "100.00",
                        }
                    ],
                },
            ).status_code
            == 422
        )

        # Reject UPI claim before Store A UPI ID is configured
        no_upi_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers=headers_a,
            json={
                "customer_mode": "REGISTERED",
                "customer_id": str(cust_a.id),
                "items": items_a,
                "initial_payment": {"mode": "UPI_CLAIM", "upi_amount": "300.00"},
            },
        )
        assert no_upi_resp.status_code == 422
        assert no_upi_resp.json()["error"]["code"] == "STORE_UPI_NOT_CONFIGURED"

        # Configure Store A UPI ID
        _configure_store_upi(session_factory, store_id=store_a.id, upi_id="kiranaa@upi")

        # 1) Create registered walk-in invoice with PARTIAL Cash (100.00 of 300.00 -> 200.00 Udhaar)
        create_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers=headers_a,
            json={
                "customer_mode": "REGISTERED",
                "customer_id": str(cust_a.id),
                "items": items_a,
                "initial_payment": {
                    "mode": "CASH",
                    "cash_amount": "100.00",
                    "notes": "Partial cash at counter",
                },
            },
        )
        assert create_resp.status_code == 201
        created = create_resp.json()["data"]
        invoice_id = created["invoice"]["invoice_id"]
        assert created["invoice"]["is_walkin_cash_generic"] is False
        assert created["invoice"]["original_total"] == "300.00"
        assert created["payment_summary"]["paid_amount"] == "100.00"
        assert created["payment_summary"]["outstanding_amount"] == "200.00"
        assert created["payment_summary"]["payment_status"] == "PARTIALLY_PAID"
        assert created["store_upi_id"] == "kiranaa@upi"

        # Cross-store shopkeeper cannot view or add UPI claim on Store A's walk-in invoice
        assert (
            client.get(
                f"/api/v1/shopkeeper/walkin/invoices/{invoice_id}",
                headers=headers_b,
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/upi-claim",
                headers=headers_b,
                json={"amount": "100.00", "upi_reference": "UTR99887766"},
            ).status_code
            == 404
        )

        # 2) Initiate PENDING Direct UPI claim for 200.00 (remaining balance)
        upi_claim_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/upi-claim",
            headers={**headers_a, "Idempotency-Key": "upi-claim-001"},
            json={"amount": "200.00", "upi_reference": "UTR123456789"},
        )
        assert upi_claim_resp.status_code == 201
        upi_claim = upi_claim_resp.json()["data"]
        payment_id = upi_claim["payment"]["payment_id"]
        assert upi_claim["payment"]["verification_status"] == "PENDING"
        # Outstanding remains 200.00 until shopkeeper verifies receipt!
        assert upi_claim["summary"]["outstanding_amount"] == "200.00"
        assert upi_claim["summary"]["pending_payment_amount"] == "200.00"
        assert upi_claim["summary"]["payment_status"] == "PARTIALLY_PAID"

        # Verify Udhaar entries before verification: only 1 INVOICE_DEBIT (300) + 1 PAYMENT_CREDIT (100)
        with session_factory() as db:
            entries = list(
                db.scalars(
                    select(UdhaarLedgerEntry)
                    .where(UdhaarLedgerEntry.invoice_id == uuid.UUID(invoice_id))
                    .order_by(UdhaarLedgerEntry.created_at.asc())
                )
            )
            assert [(e.entry_type, e.debit_amount, e.credit_amount) for e in entries] == [
                ("INVOICE_DEBIT", Decimal("300.00"), Decimal("0.00")),
                ("PAYMENT_CREDIT", Decimal("0.00"), Decimal("100.00")),
            ]

        # 3) Shopkeeper verifies Direct UPI claim -> Invoice PAID, outstanding 0.00, Udhaar credited
        verify_resp = client.post(
            f"/api/v1/shopkeeper/payments/{payment_id}/verify-upi",
            headers=headers_a,
            json={"decision": "VERIFIED", "upi_reference": "UTR123456789"},
        )
        assert verify_resp.status_code == 200
        verified = verify_resp.json()["data"]
        assert verified["payment"]["verification_status"] == "VERIFIED"
        assert verified["summary"]["paid_amount"] == "300.00"
        assert verified["summary"]["outstanding_amount"] == "0.00"
        assert verified["summary"]["payment_status"] == "PAID"

        with session_factory() as db:
            entries = list(
                db.scalars(
                    select(UdhaarLedgerEntry)
                    .where(UdhaarLedgerEntry.invoice_id == uuid.UUID(invoice_id))
                    .order_by(UdhaarLedgerEntry.created_at.asc())
                )
            )
            assert [(e.entry_type, e.debit_amount, e.credit_amount) for e in entries] == [
                ("INVOICE_DEBIT", Decimal("300.00"), Decimal("0.00")),
                ("PAYMENT_CREDIT", Decimal("0.00"), Decimal("100.00")),
                ("PAYMENT_CREDIT", Decimal("0.00"), Decimal("200.00")),
            ]

        # 4) Rejecting a pending UPI claim leaves Udhaar balance outstanding
        inv2_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers=headers_a,
            json={
                "customer_mode": "REGISTERED",
                "customer_id": str(cust_a.id),
                "items": [items_a[1]],
                "initial_payment": {
                    "mode": "UPI_CLAIM",
                    "upi_amount": "50.00",
                    "upi_reference": "UTR555666777",
                },
            },
        )
        assert inv2_resp.status_code == 201
        inv2_data = inv2_resp.json()["data"]
        assert inv2_data["payment_summary"]["outstanding_amount"] == "50.00"
        assert inv2_data["payment_summary"]["pending_payment_amount"] == "50.00"
        assert inv2_data["payment_summary"]["payment_status"] == "PENDING_VERIFICATION"
        p2_id = inv2_data["initial_payment"]["payment_id"]

        rej_resp = client.post(
            f"/api/v1/shopkeeper/payments/{p2_id}/verify-upi",
            headers=headers_a,
            json={"decision": "REJECTED"},
        )
        assert rej_resp.status_code == 200
        assert rej_resp.json()["data"]["payment"]["verification_status"] == "REJECTED"
        assert rej_resp.json()["data"]["summary"]["outstanding_amount"] == "50.00"
        assert rej_resp.json()["data"]["summary"]["payment_status"] == "UNPAID"


def test_phase60_concurrent_walkin_invoice_numbering_has_no_collisions() -> None:
    clear_walkin_idempotency_cache()
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Concurrent Store", phone_number="+919800060099"
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919860090001",
            full_name="Concurrent Keeper",
            pin="1234",
        )
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919860090001", pin="1234"
        )
        headers = {"Authorization": f"Bearer {shop_token}"}

        barrier = Barrier(2)

        def _create_concurrent(idx: int) -> tuple[int, str | None]:
            barrier.wait()
            resp = client.post(
                "/api/v1/shopkeeper/walkin/invoices",
                headers={**headers, "Idempotency-Key": f"conc-{idx}"},
                json={
                    "customer_mode": "ANONYMOUS_WALKIN",
                    "items": [
                        {
                            "item_type": "WALKIN_ADHOC",
                            "description_en": f"Walkin Item {idx}",
                            "fulfilled_qty": "1.000",
                            "unit_label": "piece",
                            "line_amount": "25.00",
                        }
                    ],
                    "initial_payment": {"mode": "CASH", "cash_amount": "25.00"},
                },
            )
            inv_num = (
                resp.json()["data"]["invoice"]["invoice_number"]
                if resp.status_code == 201
                else None
            )
            return resp.status_code, inv_num

        with ThreadPoolExecutor(max_workers=2) as pool:
            r1, r2 = list(pool.map(_create_concurrent, [1, 2]))

        assert r1[0] == 201 and r2[0] == 201
        assert r1[1] is not None and r2[1] is not None and r1[1] != r2[1]
