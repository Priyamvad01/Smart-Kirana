"""Comprehensive Phase 53 backend tests for Automatic Remaining Balance Calculation & Adjustments."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier
from types import SimpleNamespace
import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import load_validated_settings
from app.models import (
    Invoice,
    InvoiceAdjustment,
    InvoiceAdjustmentAuditLog,
    Payment,
    Store,
    UdhaarLedgerEntry,
)
from app.schemas.shopkeeper_payments import (
    ShopkeeperCashPaymentCreateRequest,
    ShopkeeperInvoiceAdjustmentCreateRequest,
)
from app.services.shopkeeper_payments import (
    create_shopkeeper_invoice_adjustment,
    record_shopkeeper_cash_payment,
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


def test_phase53_automatic_recalculation_across_payments_upi_and_adjustments() -> None:
    """Covers Scenarios 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 16, 17, 19, and 20."""
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Calc A", phone_number="+919800053001"
        )
        store_b = _seed_store(
            session_factory, name_en="Kirana Calc B", phone_number="+919800053002"
        )
        with session_factory() as db:
            st = db.get(Store, store_a.id)
            assert st is not None
            st.upi_id = "kiranacalc@upi"
            st.upi_display_name = "Kirana Calc"
            db.commit()

        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919853010001",
            full_name="Keeper A",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919853020001",
            full_name="Keeper B",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919853010002",
            full_name="Cust A1",
            pin="2345",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919853010003",
            full_name="Cust A2",
            pin="3456",
        )
        prod = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("100.00")
        )

        client = _make_test_client(session_factory, test_settings)
        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919853010001", pin="1234"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919853020001", pin="1234"
        )
        cust_a1_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919853010002", pin="2345"
        )
        cust_a2_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919853010003", pin="3456"
        )

        # Invoice #1: Rs 125.50 initial calculation
        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_a1_token,
            shop_a_token=shop_a_token,
            prod_a=prod,
        )
        init_summary = client.get(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        ).json()["data"]
        assert init_summary["original_total"] == "125.50"
        assert init_summary["debit_adjustment_total"] == "0.00"
        assert init_summary["credit_adjustment_total"] == "0.00"
        assert init_summary["net_payable_total"] == "125.50"
        assert init_summary["paid_amount"] == "0.00"
        assert init_summary["pending_payment_amount"] == "0.00"
        assert init_summary["outstanding_amount"] == "125.50"
        assert init_summary["excess_paid_amount"] == "0.00"
        assert init_summary["has_excess_payment"] is False
        assert init_summary["payment_status"] == "UNPAID"

        # Pending UPI Rs 25.00 -> status PENDING_VERIFICATION, outstanding remains 125.50
        upi_bad = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "p53-upi-bad",
            },
            json={"amount": "25.00", "upi_reference": "UTR53BAD00001"},
        )
        assert upi_bad.status_code == 201
        assert upi_bad.json()["data"]["payment_interface"]["payment_status"] == "PENDING_VERIFICATION"
        assert upi_bad.json()["data"]["payment_interface"]["outstanding_amount"] == "125.50"
        bad_upi_id = upi_bad.json()["data"]["payment"]["payment_id"]

        # Shopkeeper rejects pending UPI -> back to UNPAID, outstanding stays 125.50
        rejected = client.post(
            f"/api/v1/shopkeeper/payments/{bad_upi_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"decision": "REJECTED"},
        )
        assert rejected.status_code == 200
        assert rejected.json()["data"]["summary"]["pending_payment_amount"] == "0.00"
        assert rejected.json()["data"]["summary"]["outstanding_amount"] == "125.50"
        assert rejected.json()["data"]["summary"]["payment_status"] == "UNPAID"

        # Partial Cash Rs 33.33 -> outstanding 92.17, PARTIALLY_PAID (+ idempotent replay check)
        cash_p1 = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p53-cash-1",
            },
            json={"amount": "33.33", "notes": "First cash"},
        )
        assert cash_p1.status_code == 201
        assert cash_p1.json()["data"]["summary"]["outstanding_amount"] == "92.17"
        assert cash_p1.json()["data"]["summary"]["payment_status"] == "PARTIALLY_PAID"
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
                headers={
                    "Authorization": f"Bearer {shop_a_token}",
                    "Idempotency-Key": "p53-cash-1",
                },
                json={"amount": "33.33", "notes": "First cash"},
            ).status_code
            == 200
        )

        # Partial UPI Rs 20.17 -> Verified -> paid 53.50, outstanding 72.00
        upi_ok = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "p53-upi-good",
            },
            json={"amount": "20.17", "upi_reference": "UTR53GOOD0002"},
        )
        assert upi_ok.status_code == 201
        assert upi_ok.json()["data"]["payment_interface"]["payment_status"] == "PARTIALLY_PAID"
        assert upi_ok.json()["data"]["payment_interface"]["outstanding_amount"] == "92.17"
        upi_ok_id = upi_ok.json()["data"]["payment"]["payment_id"]

        ver_ok = client.post(
            f"/api/v1/shopkeeper/payments/{upi_ok_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"decision": "VERIFIED", "upi_reference": "UTR53GOOD0002"},
        )
        assert ver_ok.status_code == 200
        assert ver_ok.json()["data"]["summary"]["paid_amount"] == "53.50"
        assert ver_ok.json()["data"]["summary"]["outstanding_amount"] == "72.00"

        # Issue Debit Adjustment +18.00 -> net payable 143.50, outstanding 90.00
        debit_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p53-adj-debit-1",
            },
            json={
                "adjustment_type": "DEBIT",
                "amount": "18.00",
                "reason": "Added home delivery crate deposit",
            },
        )
        assert debit_resp.status_code == 201, debit_resp.text
        debit_data = debit_resp.json()["data"]
        assert debit_data["adjustment"]["adjustment_number"] == "ADJ-000001"
        assert debit_data["summary"]["original_total"] == "125.50"
        assert debit_data["summary"]["debit_adjustment_total"] == "18.00"
        assert debit_data["summary"]["credit_adjustment_total"] == "0.00"
        assert debit_data["summary"]["net_payable_total"] == "143.50"
        assert debit_data["summary"]["outstanding_amount"] == "90.00"

        # Duplicate adjustment Idempotency-Key replay -> 200 OK; conflict -> 409
        debit_replay = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p53-adj-debit-1",
            },
            json={
                "adjustment_type": "DEBIT",
                "amount": "18.00",
                "reason": "Added home delivery crate deposit",
            },
        )
        assert debit_replay.status_code == 200
        assert len(debit_replay.json()["data"]["summary"]["adjustments"]) == 1

        debit_conflict = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p53-adj-debit-1",
            },
            json={
                "adjustment_type": "DEBIT",
                "amount": "20.00",
                "reason": "Different payload",
            },
        )
        assert debit_conflict.status_code == 409
        assert debit_conflict.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSE_CONFLICT"

        # Issue Credit Adjustment -43.50 after partial payment -> net 100.00, paid 53.50, outstanding 46.50
        credit_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p53-adj-credit-1",
            },
            json={
                "adjustment_type": "CREDIT",
                "amount": "43.50",
                "reason": "Crate returned and quality discount",
            },
        )
        assert credit_resp.status_code == 201
        csum = credit_resp.json()["data"]["summary"]
        assert csum["original_total"] == "125.50"
        assert csum["debit_adjustment_total"] == "18.00"
        assert csum["credit_adjustment_total"] == "43.50"
        assert csum["net_payable_total"] == "100.00"
        assert csum["paid_amount"] == "53.50"
        assert csum["outstanding_amount"] == "46.50"
        assert csum["payment_status"] == "PARTIALLY_PAID"

        # Credit adjustment exceeding net payable (100.01 > 100.00) or invalid precision (.123) -> 422
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={
                    "adjustment_type": "CREDIT",
                    "amount": "100.01",
                    "reason": "Over credit",
                },
            ).status_code
            == 422
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={
                    "adjustment_type": "DEBIT",
                    "amount": "5.123",
                    "reason": "Too many decimals",
                },
            ).status_code
            == 422
        )

        # Customer sees updated adjusted balance & adjustment list on Customer Payment Interface
        cust_iface = client.get(
            f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
        )
        assert cust_iface.status_code == 200
        ci = cust_iface.json()["data"]
        assert ci["original_total"] == "125.50"
        assert ci["debit_adjustment_total"] == "18.00"
        assert ci["credit_adjustment_total"] == "43.50"
        assert ci["net_payable_total"] == "100.00"
        assert ci["paid_amount"] == "53.50"
        assert ci["outstanding_amount"] == "46.50"
        assert len(ci["adjustments"]) == 2
        assert [a["adjustment_number"] for a in ci["adjustments"]] == [
            "ADJ-000002",
            "ADJ-000001",
        ]

        # Remaining Rs 46.50 Cash settles invoice cleanly to PAID
        settle = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"amount": "46.50", "notes": "Final settlement"},
        )
        assert settle.status_code == 201
        assert settle.json()["data"]["summary"]["outstanding_amount"] == "0.00"
        assert settle.json()["data"]["summary"]["payment_status"] == "PAID"

        # Cross-store & cross-customer access checks on adjustment endpoint & customer interface
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
                json={"adjustment_type": "DEBIT", "amount": "5.00", "reason": "No auth"},
            ).status_code
            == 401
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
                headers={"Authorization": f"Bearer {cust_a1_token}"},
                json={"adjustment_type": "DEBIT", "amount": "5.00", "reason": "Cust"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
                headers={"Authorization": f"Bearer {shop_b_token}"},
                json={"adjustment_type": "DEBIT", "amount": "5.00", "reason": "Foreign store"},
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
                headers={"Authorization": f"Bearer {cust_a2_token}"},
            ).status_code
            == 404
        )


def test_phase53_excess_payment_after_credit_adjustment_without_auto_refund() -> None:
    """Covers Scenarios 11, 12, 13, 19: Excess verified payment kept preserved & reported cleanly."""
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Excess", phone_number="+919800053011"
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919853110001",
            full_name="Keeper Excess",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919853110002",
            full_name="Cust Excess",
            pin="2345",
        )
        prod = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("100.00")
        )
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919853110001", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919853110002", pin="2345"
        )

        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_token,
            shop_a_token=shop_token,
            prod_a=prod,
        )

        # Full Cash Rs 125.50 -> PAID
        assert (
            client.post(
                f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={"amount": "125.50"},
            ).status_code
            == 201
        )

        # Credit Adjustment -25.50 after full payment -> net payable 100.00, verified paid still 125.50!
        adj = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"adjustment_type": "CREDIT", "amount": "25.50", "reason": "Post-payment return"},
        )
        assert adj.status_code == 201, adj.text
        summary = adj.json()["data"]["summary"]
        assert summary["original_total"] == "125.50"
        assert summary["net_payable_total"] == "100.00"
        assert summary["paid_amount"] == "125.50"
        assert summary["outstanding_amount"] == "0.00"  # NEVER negative
        assert summary["excess_paid_amount"] == "25.50"
        assert summary["has_excess_payment"] is True
        assert summary["payment_status"] == "EXCESS_PAID"  # NOT falsely marked PAID!
        # Original payment preserved intact, zero auto refund, zero Udhaar entries
        assert len(summary["payments"]) == 1
        assert summary["payments"][0]["amount"] == "125.50"

        # Customer payment interface shows EXCESS_PAID, excess_paid_amount=25.50, outstanding=0.00
        ci = client.get(
            f"/api/v1/customer/invoices/{invoice_id}/payment-interface",
            headers={"Authorization": f"Bearer {cust_token}"},
        ).json()["data"]
        assert ci["payment_status"] == "EXCESS_PAID"
        assert ci["excess_paid_amount"] == "25.50"
        assert ci["has_excess_payment"] is True
        assert ci["outstanding_amount"] == "0.00"
        assert ci["allows_full_payment"] is False

        # Additional Debit Adjustment +30.50 raises net payable to 130.50 -> clears excess and reopens Rs 5.00 due!
        debit = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"adjustment_type": "DEBIT", "amount": "30.50", "reason": "Replacement item"},
        )
        assert debit.status_code == 201
        dsum = debit.json()["data"]["summary"]
        assert dsum["net_payable_total"] == "130.50"
        assert dsum["paid_amount"] == "125.50"
        assert dsum["excess_paid_amount"] == "0.00"
        assert dsum["has_excess_payment"] is False
        assert dsum["outstanding_amount"] == "5.00"
        assert dsum["payment_status"] == "PARTIALLY_PAID"

        with session_factory() as db:
            db_inv = db.get(Invoice, uuid.UUID(invoice_id))
            assert db_inv is not None
            assert db_inv.original_total == Decimal("125.50")
            ledger_rows = list(db.scalars(select(UdhaarLedgerEntry)))
            debits = sum(r.debit_amount for r in ledger_rows)
            credits = sum(r.credit_amount for r in ledger_rows)
            assert debits - credits == Decimal("5.00")


def test_phase53_concurrent_payment_and_adjustment_plus_rollback() -> None:
    """Covers Scenarios 14 and 18 (concurrent payment vs adjustment race & SQLAlchemyError rollback)."""
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Kirana Sync", phone_number="+919800053099"
        )
        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919853990001",
            full_name="Keeper Sync",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919853990002",
            full_name="Cust Sync",
            pin="2345",
        )
        prod = _seed_product(
            session_factory, store_id=store_a.id, reference_price=Decimal("100.00")
        )
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919853990001", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919853990002", pin="2345"
        )
        _, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_token,
            shop_a_token=shop_token,
            prod_a=prod,
        )
        inv_uuid = uuid.UUID(invoice_id)

        actor_shop = SimpleNamespace(
            user_id=shop_a.id,
            store_id=store_a.id,
            role="SHOPKEEPER",
            customer_id=None,
            session_id=uuid.uuid4(),
        )

        # 1. Rollback test: simulated SQLAlchemyError during commit leaves zero adjustments or audit logs
        with session_factory() as fail_db:
            orig_commit = fail_db.commit

            def failing_commit() -> None:
                raise SQLAlchemyError("Simulated adjustment commit error")

            fail_db.commit = failing_commit  # type: ignore[method-assign]
            with pytest.raises(SQLAlchemyError):
                create_shopkeeper_invoice_adjustment(
                    fail_db,
                    actor=actor_shop,
                    invoice_id=inv_uuid,
                    payload=ShopkeeperInvoiceAdjustmentCreateRequest(
                        adjustment_type="CREDIT",
                        amount=Decimal("10.00"),
                        reason="Should roll back",
                    ),
                )
            fail_db.commit = orig_commit  # type: ignore[method-assign]

        with session_factory() as db:
            assert db.scalar(select(InvoiceAdjustment).where(InvoiceAdjustment.invoice_id == inv_uuid)) is None
            assert db.scalar(select(InvoiceAdjustmentAuditLog).where(InvoiceAdjustmentAuditLog.invoice_id == inv_uuid)) is None

        # 2. Concurrent execution: Cash Rs 80.00 and Credit Rs 50.00 race under SELECT ... FOR UPDATE!
        # Regardless of arrival order, database stays mathematically exact:
        # Either Cash lands first -> Credit creates net=75.50 & excess=4.50,
        # OR Credit lands first (net=75.50) -> Cash 80.00 rejects with PAYMENT_EXCEEDS_OUTSTANDING!
        barrier = Barrier(2)

        def worker(idx: int) -> str:
            with session_factory() as db:
                barrier.wait(timeout=10)
                try:
                    if idx == 0:
                        res, _ = record_shopkeeper_cash_payment(
                            db,
                            actor=actor_shop,
                            invoice_id=inv_uuid,
                            payload=ShopkeeperCashPaymentCreateRequest(amount=Decimal("80.00")),
                        )
                        return f"CASH:{res.summary.outstanding_amount}"
                    res2, _ = create_shopkeeper_invoice_adjustment(
                        db,
                        actor=actor_shop,
                        invoice_id=inv_uuid,
                        payload=ShopkeeperInvoiceAdjustmentCreateRequest(
                            adjustment_type="CREDIT",
                            amount=Decimal("50.00"),
                            reason="Concurrent credit",
                        ),
                    )
                    return f"CREDIT:{res2.summary.net_payable_total}:{res2.summary.excess_paid_amount}"
                except Exception as exc:
                    return f"ERR:{getattr(exc, 'error_code', type(exc).__name__)}"

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(worker, i) for i in range(2)]
            outcomes = sorted(f.result() for f in futures)

        assert (
            outcomes == ["CASH:45.50", "CREDIT:75.50:4.50"]
            or outcomes == ["CREDIT:75.50:0.00", "ERR:PAYMENT_EXCEEDS_OUTSTANDING"]
        ), outcomes
