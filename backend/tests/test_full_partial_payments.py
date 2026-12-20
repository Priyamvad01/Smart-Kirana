"""Comprehensive Phase 52 backend tests covering Full, Partial & Multiple Invoice Payments."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
from types import SimpleNamespace
import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import load_validated_settings
from app.models import Invoice, InvoiceAdjustment, Payment, Store, UdhaarLedgerEntry
from app.schemas.shopkeeper_payments import (
    ShopkeeperCashPaymentCreateRequest,
    ShopkeeperVerifyUpiPaymentRequest,
)
from app.services.shopkeeper_payments import (
    record_shopkeeper_cash_payment,
    verify_shopkeeper_upi_payment,
)
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)
from tests.test_shopkeeper_invoice_share import _create_reviewed_priced_invoice


def test_phase52_full_cash_and_full_upi_with_pending_verification_state() -> None:
    """Covers Scenarios 1, 3, 7, 9, and immutable original invoice checks."""
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Full", phone_number="+919800052001"
        )
        with session_factory() as db:
            st = db.get(Store, store_a.id)
            assert st is not None
            st.upi_id = "fullkirana@upi"
            st.upi_display_name = "Full Kirana Store"
            db.commit()

        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919852000001",
            full_name="Keeper Full",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919852000002",
            full_name="Customer Full One",
            pin="2345",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919852000003",
            full_name="Customer Full Two",
            pin="3456",
        )
        prod = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("100.00")
        )
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919852000001", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919852000002", pin="2345"
        )
        cust2_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919852000003", pin="3456"
        )

        # Invoice #1 (Rs 125.50): Full Cash Payment
        _, inv_cash_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_token,
            shop_a_token=shop_token,
            prod_a=prod,
        )
        full_cash_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_cash_id}/payments/cash",
            headers={
                "Authorization": f"Bearer {shop_token}",
                "Idempotency-Key": "p52-full-cash-1",
            },
            json={"amount": "125.50", "notes": "Full cash payment"},
        )
        assert full_cash_resp.status_code == 201, full_cash_resp.text
        cash_summary = full_cash_resp.json()["data"]["summary"]
        assert cash_summary["original_total"] == "125.50"
        assert cash_summary["net_payable_total"] == "125.50"
        assert cash_summary["paid_amount"] == "125.50"
        assert cash_summary["pending_payment_amount"] == "0.00"
        assert cash_summary["outstanding_amount"] == "0.00"
        assert cash_summary["payment_status"] == "PAID"

        # Invoice #2 (Rs 125.50): Customer 2 submits full Direct UPI claim -> PENDING_VERIFICATION
        _, inv_upi_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust2_token,
            shop_a_token=shop_token,
            prod_a=prod,
        )
        submit_upi = client.post(
            f"/api/v1/customer/invoices/{inv_upi_id}/payments/upi-intent",
            headers={
                "Authorization": f"Bearer {cust2_token}",
                "Idempotency-Key": "p52-full-upi-1",
            },
            json={"amount": "125.50", "upi_reference": "UTR52000111222"},
        )
        assert submit_upi.status_code == 201, submit_upi.text
        iface = submit_upi.json()["data"]["payment_interface"]
        assert iface["paid_amount"] == "0.00"
        assert iface["pending_payment_amount"] == "125.50"
        assert iface["outstanding_amount"] == "125.50"
        assert iface["payment_status"] == "PENDING_VERIFICATION"

        # Customer invoice list reflects PENDING_VERIFICATION cleanly without reducing outstanding
        cust_list = client.get(
            "/api/v1/customer/invoices",
            headers={"Authorization": f"Bearer {cust2_token}"},
        )
        assert cust_list.status_code == 200
        inv2_list_row = next(
            row
            for row in cust_list.json()["data"]["invoices"]
            if row["invoice_id"] == inv_upi_id
        )
        assert inv2_list_row["payment_status"] == "PENDING_VERIFICATION"
        assert inv2_list_row["pending_payment_amount"] == "125.50"
        assert inv2_list_row["paid_amount"] == "0.00"
        assert inv2_list_row["outstanding_amount"] == "125.50"

        # Shopkeeper verifies full UPI claim -> PAID, outstanding 0.00
        upi_pay_id = submit_upi.json()["data"]["payment"]["payment_id"]
        verify_upi = client.post(
            f"/api/v1/shopkeeper/payments/{upi_pay_id}/verify-upi",
            headers={
                "Authorization": f"Bearer {shop_token}",
                "Idempotency-Key": "p52-verify-full-1",
            },
            json={"decision": "VERIFIED", "upi_reference": "UTR52000111222"},
        )
        assert verify_upi.status_code == 200, verify_upi.text
        upi_summary = verify_upi.json()["data"]["summary"]
        assert upi_summary["paid_amount"] == "125.50"
        assert upi_summary["pending_payment_amount"] == "0.00"
        assert upi_summary["outstanding_amount"] == "0.00"
        assert upi_summary["payment_status"] == "PAID"

        # Phase 54: 2 INVOICE_DEBIT + 2 PAYMENT_CREDIT entries reconciled to zero balance
        with session_factory() as db:
            ledger_rows = list(db.scalars(select(UdhaarLedgerEntry)))
            assert len(ledger_rows) == 4
            assert sum(r.debit_amount for r in ledger_rows) == Decimal("251.00")
            assert sum(r.credit_amount for r in ledger_rows) == Decimal("251.00")


def test_phase52_multiple_partial_payments_adjustments_and_history_order() -> None:
    """Covers Scenarios 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 19, 20."""
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Multi A", phone_number="+919800052011"
        )
        store_b = _seed_store(
            session_factory, name_en="Kirana Multi B", phone_number="+919800052012"
        )
        with session_factory() as db:
            st = db.get(Store, store_a.id)
            assert st is not None
            st.upi_id = "multikirana@upi"
            st.upi_display_name = "Multi Kirana"
            db.commit()

        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919852010001",
            full_name="Keeper A",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919852020001",
            full_name="Keeper B",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919852010002",
            full_name="Cust A1",
            pin="2345",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919852010003",
            full_name="Cust A2",
            pin="3456",
        )
        prod_a = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("100.00")
        )
        client = _make_test_client(session_factory, test_settings)
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919852010001", pin="1234"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919852020001", pin="1234"
        )
        cust_a1_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919852010002", pin="2345"
        )
        cust_a2_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919852010003", pin="3456"
        )

        # Create Rs 125.50 invoice
        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_a1_token,
            shop_a_token=shop_a_token,
            prod_a=prod_a,
        )

        # Apply approved CREDIT (-15.50) and DEBIT (+10.00) adjustments -> net payable = 120.00
        with session_factory() as db:
            db.add_all(
                [
                    InvoiceAdjustment(
                        store_id=store_a.id,
                        invoice_id=uuid.UUID(invoice_id),
                        adjustment_number="ADJ-000001",
                        adjustment_type="CREDIT",
                        amount=Decimal("15.50"),
                        reason="Damaged item discount",
                        created_by_user_id=shop_a.id,
                    ),
                    InvoiceAdjustment(
                        store_id=store_a.id,
                        invoice_id=uuid.UUID(invoice_id),
                        adjustment_number="ADJ-000002",
                        adjustment_type="DEBIT",
                        amount=Decimal("10.00"),
                        reason="Added packing charge",
                        created_by_user_id=shop_a.id,
                    ),
                ]
            )
            db.commit()

        # Verify adjustment math & rejection above net payable (120.01 rejected even though original_total is 125.50)
        over_net = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"amount": "120.01"},
        )
        assert over_net.status_code == 422
        assert over_net.json()["error"]["code"] == "PAYMENT_EXCEEDS_OUTSTANDING"

        # Invalid amounts: 0, negative, >2 decimals
        for bad_amount in ("0", "0.00", "-10.00", "25.125", "12.999"):
            assert (
                client.post(
                    f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
                    headers={"Authorization": f"Bearer {shop_a_token}"},
                    json={"amount": bad_amount},
                ).status_code
                == 422
            ), bad_amount
            assert (
                client.post(
                    f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
                    headers={"Authorization": f"Bearer {cust_a1_token}"},
                    json={"amount": bad_amount},
                ).status_code
                == 422
            ), bad_amount

        # Installment 1: Partial Cash Rs 20.00 -> PARTIALLY_PAID, outstanding 100.00
        p1 = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p52-multi-1",
            },
            json={"amount": "20.00", "notes": "Installment 1"},
        )
        assert p1.status_code == 201
        assert p1.json()["data"]["summary"]["payment_status"] == "PARTIALLY_PAID"
        assert p1.json()["data"]["summary"]["outstanding_amount"] == "100.00"

        # Installment 2: Partial UPI PENDING Rs 35.00 -> invoice stays PARTIALLY_PAID (never overwritten by PENDING_VERIFICATION!)
        p2 = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "p52-multi-2",
            },
            json={"amount": "35.00", "upi_reference": "UTR52MULTI0002"},
        )
        assert p2.status_code == 201
        p2_id = p2.json()["data"]["payment"]["payment_id"]
        assert p2.json()["data"]["payment_interface"]["payment_status"] == "PARTIALLY_PAID"
        assert p2.json()["data"]["payment_interface"]["paid_amount"] == "20.00"
        assert p2.json()["data"]["payment_interface"]["pending_payment_amount"] == "35.00"
        assert p2.json()["data"]["payment_interface"]["outstanding_amount"] == "100.00"

        # Shopkeeper verifies Installment 2 -> verified paid 55.00, outstanding 65.00
        v2 = client.post(
            f"/api/v1/shopkeeper/payments/{p2_id}/verify-upi",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p52-verify-2",
            },
            json={"decision": "VERIFIED", "upi_reference": "UTR52MULTI0002"},
        )
        assert v2.status_code == 200
        assert v2.json()["data"]["summary"]["paid_amount"] == "55.00"
        assert v2.json()["data"]["summary"]["pending_payment_amount"] == "0.00"
        assert v2.json()["data"]["summary"]["outstanding_amount"] == "65.00"
        assert v2.json()["data"]["summary"]["payment_status"] == "PARTIALLY_PAID"

        # Duplicate retry of verify-upi with matching decision/ref returns 200 OK cleanly
        v2_replay = client.post(
            f"/api/v1/shopkeeper/payments/{p2_id}/verify-upi",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p52-verify-2",
            },
            json={"decision": "VERIFIED", "upi_reference": "UTR52MULTI0002"},
        )
        assert v2_replay.status_code == 200
        # Contradictory decision rejected 409
        assert (
            client.post(
                f"/api/v1/shopkeeper/payments/{p2_id}/verify-upi",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={"decision": "REJECTED"},
            ).status_code
            == 409
        )

        # Installment 3: Partial Cash Rs 25.00 -> outstanding 40.00
        p3 = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p52-multi-3",
            },
            json={"amount": "25.00", "notes": "Installment 3"},
        )
        assert p3.status_code == 201
        assert p3.json()["data"]["summary"]["outstanding_amount"] == "40.00"

        # Installment 4: Partial UPI Rs 15.00 + Verify -> outstanding 25.00
        p4 = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "p52-multi-4",
            },
            json={"amount": "15.00", "upi_reference": "UTR52MULTI0004"},
        )
        assert p4.status_code == 201
        p4_id = p4.json()["data"]["payment"]["payment_id"]
        v4 = client.post(
            f"/api/v1/shopkeeper/payments/{p4_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"decision": "VERIFIED", "upi_reference": "UTR52MULTI0004"},
        )
        assert v4.status_code == 200
        assert v4.json()["data"]["summary"]["outstanding_amount"] == "25.00"

        # Installment 5: Final remaining Cash Rs 25.00 -> PAID, outstanding 0.00
        p5 = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p52-multi-5",
            },
            json={"amount": "25.00", "notes": "Final installment 5"},
        )
        assert p5.status_code == 201
        final_summary = p5.json()["data"]["summary"]
        assert final_summary["original_total"] == "125.50"
        assert final_summary["net_payable_total"] == "120.00"
        assert final_summary["paid_amount"] == "120.00"
        assert final_summary["outstanding_amount"] == "0.00"
        assert final_summary["payment_status"] == "PAID"

        # Payment history has 5 distinct payments in newest-first order allocated strictly to invoice_id
        history_payments = final_summary["payments"]
        assert len(history_payments) == 5
        assert [p["amount"] for p in history_payments] == [
            "25.00",
            "15.00",
            "25.00",
            "35.00",
            "20.00",
        ]
        assert all(p["invoice_id"] == invoice_id for p in history_payments)

        # Security checks: 401 unauthenticated, 403 unauthorized verify/cash, 404 cross-customer/cross-store
        assert client.post(f"/api/v1/shopkeeper/payments/{p2_id}/verify-upi", json={"decision": "VERIFIED"}).status_code == 401
        assert (
            client.post(
                f"/api/v1/shopkeeper/payments/{p2_id}/verify-upi",
                headers={"Authorization": f"Bearer {cust_a1_token}"},
                json={"decision": "VERIFIED"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/payments/{p2_id}/verify-upi",
                headers={"Authorization": f"Bearer {shop_b_token}"},
                json={"decision": "VERIFIED"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
                headers={"Authorization": f"Bearer {cust_a2_token}"},
                json={"amount": "1.00"},
            ).status_code
            == 404
        )

        # Original Invoice original_total remains immutable in DB
        with session_factory() as db:
            db_inv = db.get(Invoice, uuid.UUID(invoice_id))
            assert db_inv is not None
            assert db_inv.original_total == Decimal("125.50")


def test_phase52_concurrency_and_verify_upi_rollback() -> None:
    """Covers Scenarios 13 and 18 (concurrent verification + cash race + SQLAlchemyError rollback)."""
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Race", phone_number="+919800052099"
        )
        with session_factory() as db:
            st = db.get(Store, store_a.id)
            assert st is not None
            st.upi_id = "racekirana@upi"
            db.commit()

        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919852090001",
            full_name="Keeper Race",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919852090002",
            full_name="Cust Race",
            pin="2345",
        )
        prod_a = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("100.00")
        )
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919852090001", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919852090002", pin="2345"
        )

        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_token,
            shop_a_token=shop_token,
            prod_a=prod_a,
        )
        inv_uuid = uuid.UUID(invoice_id)

        # Customer submits a Rs 90.00 UPI claim
        upi_resp = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "90.00", "upi_reference": "UTR52RACE00001"},
        )
        assert upi_resp.status_code == 201
        upi_pay_uuid = uuid.UUID(upi_resp.json()["data"]["payment"]["payment_id"])

        actor_shop = SimpleNamespace(
            user_id=shop_a.id,
            store_id=store_a.id,
            role="SHOPKEEPER",
            customer_id=None,
            session_id=uuid.uuid4(),
        )

        # 1. Verify UPI rollback on SQLAlchemyError leaves Payment strictly PENDING
        with session_factory() as fail_db:
            orig_commit = fail_db.commit

            def failing_commit() -> None:
                raise SQLAlchemyError("Simulated verify commit failure")

            fail_db.commit = failing_commit  # type: ignore[method-assign]
            with pytest.raises(SQLAlchemyError):
                verify_shopkeeper_upi_payment(
                    fail_db,
                    actor=actor_shop,
                    payment_id=upi_pay_uuid,
                    payload=ShopkeeperVerifyUpiPaymentRequest(
                        decision="VERIFIED", upi_reference="UTR52RACE00001"
                    ),
                )
            fail_db.commit = orig_commit  # type: ignore[method-assign]

        with session_factory() as db:
            row = db.get(Payment, upi_pay_uuid)
            assert row is not None
            assert row.verification_status == "PENDING"
            assert row.verified_at is None

        # 2. Concurrent race: Thread 0 tries to record Cash Rs 70.00 while Thread 1 tries to verify UPI Rs 90.00
        # Total (90 + 70 = 160 > 125.50), so strictly ONE succeeds and ONE fails!
        barrier = Barrier(2)

        def race_worker(idx: int) -> str:
            with session_factory() as db:
                barrier.wait(timeout=10)
                try:
                    if idx == 0:
                        res, _ = record_shopkeeper_cash_payment(
                            db,
                            actor=actor_shop,
                            invoice_id=inv_uuid,
                            payload=ShopkeeperCashPaymentCreateRequest(
                                amount=Decimal("70.00")
                            ),
                        )
                        return f"CASH_OK:{res.summary.outstanding_amount}"
                    res2 = verify_shopkeeper_upi_payment(
                        db,
                        actor=actor_shop,
                        payment_id=upi_pay_uuid,
                        payload=ShopkeeperVerifyUpiPaymentRequest(
                            decision="VERIFIED", upi_reference="UTR52RACE00001"
                        ),
                    )
                    return f"UPI_OK:{res2.summary.outstanding_amount}"
                except Exception as exc:
                    return f"ERR:{getattr(exc, 'error_code', type(exc).__name__)}"

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(race_worker, i) for i in range(2)]
            results = sorted(f.result() for f in futures)

        assert any(r.endswith("_OK:55.50") or r.endswith("_OK:35.50") for r in results), results
        assert "ERR:PAYMENT_EXCEEDS_OUTSTANDING" in results, results
