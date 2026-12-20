"""Comprehensive Phase 54 backend tests for Customer-Wise Udhaar Ledger."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
from types import SimpleNamespace
import uuid

import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.exc import DBAPIError, SQLAlchemyError

from app.core.config import load_validated_settings
from app.models import (
    Customer,
    Invoice,
    Payment,
    Store,
    UdhaarLedgerEntry,
)
from app.schemas.shopkeeper_payments import (
    ShopkeeperCashPaymentCreateRequest,
    ShopkeeperInvoiceAdjustmentCreateRequest,
)
from app.services.orders import clear_order_idempotency_cache
from app.services.shopkeeper_payments import (
    create_shopkeeper_invoice_adjustment,
    record_shopkeeper_cash_payment,
)
from app.services.udhaar import record_invoice_debit_entry
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)


def _create_priced_invoice(
    client,
    *,
    store_id: uuid.UUID,
    cust_token: str,
    shop_token: str,
    product_id: uuid.UUID,
    price: str,
    qty: str = "1.000",
    idem_prefix: str,
) -> dict:
    order_resp = client.post(
        "/api/v1/customer/orders",
        headers={
            "Authorization": f"Bearer {cust_token}",
            "Idempotency-Key": f"{idem_prefix}-create",
        },
        json={
            "store_id": str(store_id),
            "items": [
                {
                    "item_type": "CATALOG",
                    "product_id": str(product_id),
                    "requested_qty": qty,
                    "requested_unit": "kg",
                }
            ],
        },
    )
    assert order_resp.status_code == 201, order_resp.text
    order_id = order_resp.json()["data"]["order_id"]

    detail = client.get(
        f"/api/v1/shopkeeper/orders/{order_id}",
        headers={"Authorization": f"Bearer {shop_token}"},
    )
    assert detail.status_code == 200, detail.text
    item_id = detail.json()["data"]["items"][0]["order_item_id"]

    rev = client.patch(
        f"/api/v1/shopkeeper/orders/{order_id}/review",
        headers={"Authorization": f"Bearer {shop_token}"},
        json={
            "items": [
                {
                    "order_item_id": item_id,
                    "is_available": True,
                    "fulfilled_qty": qty,
                    "fulfilled_unit": "kg",
                }
            ]
        },
    )
    assert rev.status_code == 200, rev.text

    price_resp = client.patch(
        f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
        headers={"Authorization": f"Bearer {shop_token}"},
        json={
            "items": [
                {
                    "order_item_id": item_id,
                    "manual_line_amount": price,
                }
            ]
        },
    )
    assert price_resp.status_code == 200, price_resp.text

    inv_resp = client.post(
        f"/api/v1/shopkeeper/orders/{order_id}/invoice",
        headers={"Authorization": f"Bearer {shop_token}"},
    )
    assert inv_resp.status_code == 201, inv_resp.text
    return inv_resp.json()["data"]


def test_phase54_end_to_end_udhaar_posting_payments_adjustments_and_excess() -> None:
    """Covers invoice debit, partial/full cash, UPI pending vs verified/rejected, adjustments, excess credit, and pagination."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Ledger A", phone_number="+919800054001"
        )
        with session_factory() as db:
            st = db.get(Store, store_a.id)
            assert st is not None
            st.upi_id = "kiranaledger@upi"
            st.upi_display_name = "Kirana Ledger"
            db.commit()

        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919854010001",
            full_name="Keeper Ledger",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919854010002",
            full_name="Ravi Verma",
            pin="4321",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919854010003",
            full_name="Sita Devi",
            pin="5678",
        )

        with _make_test_client(session_factory, test_settings) as client:
            shop_token = _login_user(
                client, store_id=store_a.id, mobile_number="+919854010001", pin="1234"
            )
            ravi_token = _login_user(
                client, store_id=store_a.id, mobile_number="+919854010002", pin="4321"
            )
            sita_token = _login_user(
                client, store_id=store_a.id, mobile_number="+919854010003", pin="5678"
            )

            prod = _seed_product(session_factory, store_id=store_a.id)

            # Invoice 1 for Ravi: 120.50
            inv1 = _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=ravi_token,
                shop_token=shop_token,
                product_id=prod.id,
                price="120.50",
                idem_prefix="p54-ravi-1",
            )
            inv1_id = inv1["invoice_id"]

            # Invoice 2 for Ravi: 80.00
            inv2 = _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=ravi_token,
                shop_token=shop_token,
                product_id=prod.id,
                price="80.00",
                idem_prefix="p54-ravi-2",
            )
            inv2_id = inv2["invoice_id"]

            # Zero-rupee Invoice 3 for Sita: 0.00 -> skipped safely from Udhaar ledger
            _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=sita_token,
                shop_token=shop_token,
                product_id=prod.id,
                price="0.00",
                idem_prefix="p54-sita-0",
            )

            # Initial Ravi summary: 200.50 due across 2 invoices
            ravi_sum = client.get(
                "/api/v1/customer/udhaar",
                headers={"Authorization": f"Bearer {ravi_token}"},
            )
            assert ravi_sum.status_code == 200, ravi_sum.text
            rdata = ravi_sum.json()["data"]
            assert rdata["total_outstanding_udhaar"] == "200.50"
            assert rdata["outstanding_invoice_count"] == 2
            assert rdata["total_invoice_count"] == 2
            assert rdata["total_debit_entries"] == "200.50"
            assert rdata["total_credit_entries"] == "0.00"
            assert rdata["ledger_reconciled"] is True

            # Partial cash 50.50 on inv1
            cash1 = client.post(
                f"/api/v1/shopkeeper/invoices/{inv1_id}/payments/cash",
                headers={
                    "Authorization": f"Bearer {shop_token}",
                    "Idempotency-Key": "p54-cash-1",
                },
                json={"amount": "50.50", "notes": "Half cash"},
            )
            assert cash1.status_code == 201, cash1.text

            # Customer submits PENDING UPI 30.00 on inv1 -> must NOT reduce Udhaar yet
            upi_pending = client.post(
                f"/api/v1/customer/invoices/{inv1_id}/payments/upi-intent",
                headers={
                    "Authorization": f"Bearer {ravi_token}",
                    "Idempotency-Key": "p54-upi-pend",
                },
                json={"amount": "30.00", "upi_reference": "UTR54PEND001"},
            )
            assert upi_pending.status_code == 201, upi_pending.text
            pend_pid = upi_pending.json()["data"]["payment"]["payment_id"]

            ravi_after_pend = client.get(
                "/api/v1/customer/udhaar",
                headers={"Authorization": f"Bearer {ravi_token}"},
            ).json()["data"]
            assert ravi_after_pend["total_outstanding_udhaar"] == "150.00"
            assert ravi_after_pend["pending_payment_amount"] == "30.00"

            # Rejected UPI claim -> still zero PAYMENT_CREDIT
            upi_rej_sub = client.post(
                f"/api/v1/customer/invoices/{inv1_id}/payments/upi-intent",
                headers={
                    "Authorization": f"Bearer {ravi_token}",
                    "Idempotency-Key": "p54-upi-rej",
                },
                json={"amount": "20.00", "upi_reference": "UTR54REJ001"},
            )
            assert upi_rej_sub.status_code == 201
            rej_pid = upi_rej_sub.json()["data"]["payment"]["payment_id"]
            rej_resp = client.post(
                f"/api/v1/shopkeeper/payments/{rej_pid}/verify-upi",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={"decision": "REJECTED"},
            )
            assert rej_resp.status_code == 200

            # Verify first UPI claim -> posts PAYMENT_CREDIT 30.00, inv1 due becomes 40.00
            ver_resp = client.post(
                f"/api/v1/shopkeeper/payments/{pend_pid}/verify-upi",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={"decision": "VERIFIED", "upi_reference": "UTR54PEND001"},
            )
            assert ver_resp.status_code == 200

            # DEBIT adjustment +15.00 on inv2 -> inv2 becomes 95.00
            adj_deb = client.post(
                f"/api/v1/shopkeeper/invoices/{inv2_id}/adjustments",
                headers={
                    "Authorization": f"Bearer {shop_token}",
                    "Idempotency-Key": "p54-adj-deb",
                },
                json={"adjustment_type": "DEBIT", "amount": "15.00", "reason": "Delivery crate"},
            )
            assert adj_deb.status_code == 201, adj_deb.text

            # Clear inv1 remaining 40.00 in cash, then issue CREDIT adjustment 10.00 -> EXCESS_PAID 10.00 (no negative Udhaar!)
            cash2 = client.post(
                f"/api/v1/shopkeeper/invoices/{inv1_id}/payments/cash",
                headers={
                    "Authorization": f"Bearer {shop_token}",
                    "Idempotency-Key": "p54-cash-2",
                },
                json={"amount": "40.00"},
            )
            assert cash2.status_code == 201

            adj_cred = client.post(
                f"/api/v1/shopkeeper/invoices/{inv1_id}/adjustments",
                headers={
                    "Authorization": f"Bearer {shop_token}",
                    "Idempotency-Key": "p54-adj-cred",
                },
                json={"adjustment_type": "CREDIT", "amount": "10.00", "reason": "Damaged pack"},
            )
            assert adj_cred.status_code == 201

            # Check Ravi's consolidated summary:
            # inv1: net 110.50, paid 120.50 -> outstanding 0.00, excess 10.00
            # inv2: net 95.00, paid 0.00 -> outstanding 95.00
            final_ravi = client.get(
                "/api/v1/customer/udhaar",
                headers={"Authorization": f"Bearer {ravi_token}"},
            ).json()["data"]
            assert final_ravi["total_outstanding_udhaar"] == "95.00"
            assert final_ravi["total_excess_credit"] == "10.00"
            assert final_ravi["outstanding_invoice_count"] == 1
            assert final_ravi["total_invoice_count"] == 2
            assert final_ravi["total_debit_entries"] == "215.50"  # 120.50 + 80.00 + 15.00
            assert final_ravi["total_credit_entries"] == "130.50"  # 50.50 + 30.00 + 40.00 + 10.00
            assert final_ravi["total_verified_payments"] == "120.50"
            assert final_ravi["pending_payment_amount"] == "0.00"
            assert final_ravi["ledger_reconciled"] is True

            # Verify pagination on customer entries (7 ledger entries total)
            entries_p1 = client.get(
                "/api/v1/customer/udhaar/entries?page=1&page_size=4",
                headers={"Authorization": f"Bearer {ravi_token}"},
            )
            assert entries_p1.status_code == 200
            ep1_json = entries_p1.json()
            assert len(ep1_json["data"]["entries"]) == 4
            assert ep1_json["meta"]["total_items"] == 7
            assert ep1_json["meta"]["has_next"] is True
            assert ep1_json["data"]["entries"][0]["entry_type"] == "ADJUSTMENT_CREDIT"
            assert ep1_json["data"]["entries"][-1]["entry_type"] in {"PAYMENT_CREDIT", "INVOICE_DEBIT"}

            # Customer invoice-wise pagination
            invs_p1 = client.get(
                "/api/v1/customer/udhaar/invoices?page=1&page_size=1",
                headers={"Authorization": f"Bearer {ravi_token}"},
            )
            assert invs_p1.status_code == 200
            assert invs_p1.json()["meta"]["total_items"] == 2
            assert len(invs_p1.json()["data"]["invoices"]) == 1

            # Shopkeeper Udhaar dashboard: search & only_outstanding filters
            dash_all = client.get(
                "/api/v1/shopkeeper/udhaar",
                headers={"Authorization": f"Bearer {shop_token}"},
            )
            assert dash_all.status_code == 200
            ddata = dash_all.json()["data"]
            assert ddata["total_store_udhaar_outstanding"] == "95.00"
            assert ddata["customers_with_outstanding_count"] == 1
            assert ddata["total_registered_customers_count"] == 2
            assert ddata["total_excess_credit"] == "10.00"

            dash_due = client.get(
                "/api/v1/shopkeeper/udhaar?only_outstanding=true&search=9854010002",
                headers={"Authorization": f"Bearer {shop_token}"},
            )
            assert dash_due.status_code == 200
            assert len(dash_due.json()["data"]["customers"]) == 1
            ravi_cust_id = dash_due.json()["data"]["customers"][0]["customer_id"]

            # Shopkeeper per-customer detail, entries, invoices
            sk_cust_sum = client.get(
                f"/api/v1/shopkeeper/udhaar/customers/{ravi_cust_id}",
                headers={"Authorization": f"Bearer {shop_token}"},
            )
            assert sk_cust_sum.status_code == 200
            assert sk_cust_sum.json()["data"]["total_outstanding_udhaar"] == "95.00"

            sk_cust_ent = client.get(
                f"/api/v1/shopkeeper/udhaar/customers/{ravi_cust_id}/entries",
                headers={"Authorization": f"Bearer {shop_token}"},
            )
            assert sk_cust_ent.status_code == 200
            assert len(sk_cust_ent.json()["data"]["entries"]) == 7

            sk_cust_inv = client.get(
                f"/api/v1/shopkeeper/udhaar/customers/{ravi_cust_id}/invoices",
                headers={"Authorization": f"Bearer {shop_token}"},
            )
            assert sk_cust_inv.status_code == 200
            assert len(sk_cust_inv.json()["data"]["invoices"]) == 2


def test_phase54_walkin_exclusion_immutability_rbac_isolation_and_idempotency() -> None:
    """Verify walk-in exclusion + DB trigger, append-only immutability trigger, store isolation (401/403/404), and helper idempotency."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store Alpha", phone_number="+919800054010"
        )
        store_b = _seed_store(
            session_factory, name_en="Store Beta", phone_number="+919800054011"
        )
        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919854110001",
            full_name="Keeper Alpha",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919854110002",
            full_name="Keeper Beta",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919854110003",
            full_name="Customer Alpha",
            pin="4321",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="CUSTOMER",
            mobile_number="+919854110004",
            full_name="Customer Beta",
            pin="4321",
        )

        # Fetch store_a's pre-seeded Generic Walk-in Cash Customer & seed paid walk-in invoice
        with session_factory() as db:
            generic_cust = db.scalar(
                select(Customer).where(
                    Customer.store_id == store_a.id,
                    Customer.is_walkin_cash_generic.is_(True),
                )
            )
            assert generic_cust is not None
            walkin_inv = Invoice(
                store_id=store_a.id,
                order_id=None,
                customer_id=generic_cust.id,
                invoice_number="INV-WALKIN-5401",
                invoice_source="WALKIN_POS",
                is_walkin_cash_generic=True,
                original_total=Decimal("200.00"),
                created_by_user_id=shop_a.id,
            )
            db.add(walkin_inv)
            db.commit()
            generic_id = generic_cust.id
            walkin_inv_id = walkin_inv.id

            # Service helper must skip walk-in invoice
            assert (
                record_invoice_debit_entry(
                    db,
                    store_id=store_a.id,
                    invoice=walkin_inv,
                    created_by_user_id=shop_a.id,
                )
                is None
            )

            # PostgreSQL trigger rejects any raw walk-in insert into udhaar_ledger_entries
            db.add(
                UdhaarLedgerEntry(
                    store_id=store_a.id,
                    customer_id=generic_id,
                    invoice_id=walkin_inv_id,
                    entry_type="INVOICE_DEBIT",
                    reference_type="INVOICE",
                    reference_id=walkin_inv_id,
                    debit_amount=Decimal("200.00"),
                    credit_amount=Decimal("0.00"),
                )
            )
            with pytest.raises(DBAPIError):
                db.commit()
            db.rollback()

            # Walk-in cash payment & credit adjustment also create zero udhaar_ledger_entries
            actor_a = SimpleNamespace(
                user_id=shop_a.id,
                store_id=store_a.id,
                role="SHOPKEEPER",
                session_id=uuid.uuid4(),
            )
            record_shopkeeper_cash_payment(
                db,
                actor=actor_a,  # type: ignore[arg-type]
                invoice_id=walkin_inv_id,
                payload=ShopkeeperCashPaymentCreateRequest(amount=Decimal("200.00")),
                idempotency_key="p54-walkin-cash",
            )
            create_shopkeeper_invoice_adjustment(
                db,
                actor=actor_a,  # type: ignore[arg-type]
                invoice_id=walkin_inv_id,
                payload=ShopkeeperInvoiceAdjustmentCreateRequest(
                    adjustment_type="CREDIT",
                    amount=Decimal("10.00"),
                    reason="Walk-in return",
                ),
                idempotency_key="p54-walkin-adj",
            )
            assert db.scalar(select(UdhaarLedgerEntry)) is None

        # Registered invoice on store_a + immutability & idempotency + RBAC/cross-store checks
        with _make_test_client(session_factory, test_settings) as client:
            shop_a_tok = _login_user(
                client, store_id=store_a.id, mobile_number="+919854110001", pin="1234"
            )
            shop_b_tok = _login_user(
                client, store_id=store_b.id, mobile_number="+919854110002", pin="1234"
            )
            cust_a_tok = _login_user(
                client, store_id=store_a.id, mobile_number="+919854110003", pin="4321"
            )
            cust_b_tok = _login_user(
                client, store_id=store_b.id, mobile_number="+919854110004", pin="4321"
            )

            prod_a = _seed_product(session_factory, store_id=store_a.id)
            inv_a = _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=cust_a_tok,
                shop_token=shop_a_tok,
                product_id=prod_a.id,
                price="90.00",
                idem_prefix="p54-iso-1",
            )
            inv_a_id = uuid.UUID(inv_a["invoice_id"])

            # 401 checks
            assert client.get("/api/v1/customer/udhaar").status_code == 401
            assert client.get("/api/v1/shopkeeper/udhaar").status_code == 401

            # 403 role checks
            assert (
                client.get(
                    "/api/v1/customer/udhaar",
                    headers={"Authorization": f"Bearer {shop_a_tok}"},
                ).status_code
                == 403
            )
            assert (
                client.get(
                    "/api/v1/shopkeeper/udhaar",
                    headers={"Authorization": f"Bearer {cust_a_tok}"},
                ).status_code
                == 403
            )

            # Generic walk-in customer NEVER appears in shopkeeper dashboard & returns 404 directly
            dash_a = client.get(
                "/api/v1/shopkeeper/udhaar",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
            ).json()["data"]
            assert len(dash_a["customers"]) == 1
            cust_a_id = dash_a["customers"][0]["customer_id"]
            assert cust_a_id != str(generic_id)

            assert (
                client.get(
                    f"/api/v1/shopkeeper/udhaar/customers/{generic_id}",
                    headers={"Authorization": f"Bearer {shop_a_tok}"},
                ).status_code
                == 404
            )

            # Store B isolation: shopkeeper B cannot access cust_a_id; customer B sees 0.00
            assert (
                client.get(
                    f"/api/v1/shopkeeper/udhaar/customers/{cust_a_id}",
                    headers={"Authorization": f"Bearer {shop_b_tok}"},
                ).status_code
                == 404
            )
            assert (
                client.get(
                    f"/api/v1/shopkeeper/udhaar/customers/{cust_a_id}/entries",
                    headers={"Authorization": f"Bearer {shop_b_tok}"},
                ).status_code
                == 404
            )
            assert (
                client.get(
                    f"/api/v1/shopkeeper/udhaar/customers/{cust_a_id}/invoices",
                    headers={"Authorization": f"Bearer {shop_b_tok}"},
                ).status_code
                == 404
            )
            assert (
                client.get(
                    "/api/v1/customer/udhaar",
                    headers={"Authorization": f"Bearer {cust_b_tok}"},
                ).json()["data"]["total_outstanding_udhaar"]
                == "0.00"
            )

            # Append-only trigger rejects UPDATE and DELETE on udhaar_ledger_entries
            with session_factory() as db:
                row = db.scalar(select(UdhaarLedgerEntry))
                assert row is not None
                with pytest.raises(DBAPIError):
                    db.execute(
                        update(UdhaarLedgerEntry)
                        .where(UdhaarLedgerEntry.id == row.id)
                        .values(debit_amount=Decimal("999.00"))
                    )
                    db.commit()
                db.rollback()

                with pytest.raises(DBAPIError):
                    db.execute(
                        delete(UdhaarLedgerEntry).where(UdhaarLedgerEntry.id == row.id)
                    )
                    db.commit()
                db.rollback()

                # Re-invoking idempotent record_invoice_debit_entry returns existing entry without duplicates
                inv_obj = db.get(Invoice, inv_a_id)
                assert inv_obj is not None
                again = record_invoice_debit_entry(
                    db,
                    store_id=store_a.id,
                    invoice=inv_obj,
                    created_by_user_id=shop_a.id,
                )
                assert again is not None
                assert again.id == row.id
                db.commit()
                assert len(list(db.scalars(select(UdhaarLedgerEntry)))) == 1


def test_phase54_concurrent_operations_and_commit_rollback_integrity() -> None:
    """Verify Barrier(2) concurrent cash + adjustment reconciliation and SQLAlchemyError commit rollback."""
    clear_order_idempotency_cache()
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Race 54", phone_number="+919800054099"
        )
        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919854990001",
            full_name="Keeper Race",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919854990002",
            full_name="Cust Race",
            pin="4321",
        )

        with _make_test_client(session_factory, test_settings) as client:
            shop_tok = _login_user(
                client, store_id=store_a.id, mobile_number="+919854990001", pin="1234"
            )
            cust_tok = _login_user(
                client, store_id=store_a.id, mobile_number="+919854990002", pin="4321"
            )
            prod = _seed_product(session_factory, store_id=store_a.id)
            inv = _create_priced_invoice(
                client,
                store_id=store_a.id,
                cust_token=cust_tok,
                shop_token=shop_tok,
                product_id=prod.id,
                price="100.00",
                idem_prefix="p54-race-1",
            )
            inv_id = uuid.UUID(inv["invoice_id"])

            actor = SimpleNamespace(
                user_id=shop_a.id,
                store_id=store_a.id,
                role="SHOPKEEPER",
                session_id=uuid.uuid4(),
            )

            # Simulate SQLAlchemyError during commit -> neither payment nor PAYMENT_CREDIT entry persists
            with session_factory() as db:
                orig_commit = db.commit

                def failing_commit() -> None:
                    raise SQLAlchemyError("simulated commit failure")

                db.commit = failing_commit  # type: ignore[method-assign]
                with pytest.raises(SQLAlchemyError):
                    record_shopkeeper_cash_payment(
                        db,
                        actor=actor,  # type: ignore[arg-type]
                        invoice_id=inv_id,
                        payload=ShopkeeperCashPaymentCreateRequest(amount=Decimal("25.00")),
                        idempotency_key="p54-rollback-1",
                    )
                db.commit = orig_commit  # type: ignore[method-assign]

            with session_factory() as db:
                assert db.scalar(select(Payment)) is None
                entries_before = list(db.scalars(select(UdhaarLedgerEntry)))
                assert len(entries_before) == 1  # only original INVOICE_DEBIT

            # Concurrent cash payment (40.00) + debit adjustment (20.00) behind Barrier(2)
            barrier = Barrier(2)

            def do_cash() -> None:
                with session_factory() as db:
                    barrier.wait()
                    record_shopkeeper_cash_payment(
                        db,
                        actor=actor,  # type: ignore[arg-type]
                        invoice_id=inv_id,
                        payload=ShopkeeperCashPaymentCreateRequest(amount=Decimal("40.00")),
                        idempotency_key="p54-conc-cash",
                    )

            def do_debit() -> None:
                with session_factory() as db:
                    barrier.wait()
                    create_shopkeeper_invoice_adjustment(
                        db,
                        actor=actor,  # type: ignore[arg-type]
                        invoice_id=inv_id,
                        payload=ShopkeeperInvoiceAdjustmentCreateRequest(
                            adjustment_type="DEBIT",
                            amount=Decimal("20.00"),
                            reason="Extra bag",
                        ),
                        idempotency_key="p54-conc-deb",
                    )

            with ThreadPoolExecutor(max_workers=2) as pool:
                f1 = pool.submit(do_cash)
                f2 = pool.submit(do_debit)
                f1.result()
                f2.result()

            summary = client.get(
                "/api/v1/customer/udhaar",
                headers={"Authorization": f"Bearer {cust_tok}"},
            ).json()["data"]
            assert summary["total_debit_entries"] == "120.00"
            assert summary["total_credit_entries"] == "40.00"
            assert summary["total_outstanding_udhaar"] == "80.00"
            assert summary["ledger_reconciled"] is True
