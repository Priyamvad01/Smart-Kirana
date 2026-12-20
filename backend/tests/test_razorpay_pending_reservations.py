"""Phase 71 automated tests: Razorpay pending-order reservations, expiry, and concurrency."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal
import json
from threading import Barrier
import uuid

import pytest
from sqlalchemy import func, select

from app.core.config import load_validated_settings
from app.models import Payment, UdhaarLedgerEntry
from app.services.customer_payments import reconcile_expired_razorpay_reservations
from app.services.razorpay_service import MockRazorpayGatewayClient
from tests.test_payment_verification_integrity import (
    _TEST_KEY_ID,
    _TEST_KEY_SECRET,
    _TEST_WEBHOOK_SECRET,
    _configure_store_upi,
    _create_extra_priced_invoice,
    _make_razorpay_test_settings,
    _sign_payment,
    _sign_webhook,
)
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)


def _seed_store_actors(session_factory, *, phone_suffix: str = "10"):
    store = _seed_store(
        session_factory,
        name_en=f"Kirana Rzp {phone_suffix}",
        phone_number=f"98765000{phone_suffix}",
    )
    _seed_user(
        session_factory,
        store_id=store.id,
        role="SHOPKEEPER",
        mobile_number=f"+9198765000{phone_suffix}",
        full_name="Owner Rzp",
        pin="1234",
    )
    _seed_user(
        session_factory,
        store_id=store.id,
        role="CUSTOMER",
        mobile_number=f"+9198765001{phone_suffix}",
        full_name="Cust Rzp",
        pin="5678",
    )
    prod = _seed_product(
        session_factory, store_id=store.id, reference_price=Decimal("100.00")
    )
    return store, prod


def _assert_reconciled(client, shop_token: str) -> dict:
    resp = client.get(
        "/api/v1/shopkeeper/financial-reconciliation",
        headers={"Authorization": f"Bearer {shop_token}"},
    )
    assert resp.status_code == 200, resp.text
    report = resp.json()["data"]
    assert report["is_reconciled"] is True, report
    assert report["issue_count"] == 0, report
    return report


def _count_payment_credits(session_factory, *, invoice_id: uuid.UUID) -> int:
    with session_factory() as db:
        return int(
            db.scalar(
                select(func.count(UdhaarLedgerEntry.id)).where(
                    UdhaarLedgerEntry.invoice_id == invoice_id,
                    UdhaarLedgerEntry.entry_type == "PAYMENT_CREDIT",
                )
            )
            or 0
        )


def _post_webhook(client, payload: dict):
    raw = json.dumps(payload).encode("utf-8")
    sig = _sign_webhook(raw, secret=_TEST_WEBHOOK_SECRET)
    return client.post(
        "/api/v1/webhooks/razorpay",
        content=raw,
        headers={
            "Content-Type": "application/json",
            "X-Razorpay-Signature": sig,
        },
    )


def _age_payment_past_expiry(session_factory, *, payment_id: uuid.UUID, minutes_ago: int = 5) -> None:
    with session_factory() as db:
        pay = db.scalar(select(Payment).where(Payment.id == payment_id))
        assert pay is not None
        pay.reservation_expires_at = datetime.now(UTC) - timedelta(minutes=minutes_ago)
        db.commit()


def test_full_partial_reservations_idempotency_and_reconciliation() -> None:
    """Scenarios 1, 2, 3, 4, 8, 14, 15."""
    test_settings = _make_razorpay_test_settings(RAZORPAY_ORDER_RESERVATION_MINUTES=30)
    with _isolated_migrated_db() as (_engine, session_factory):
        store, prod = _seed_store_actors(session_factory, phone_suffix="11")
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500011", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500111", pin="5678"
        )

        # --- Invoice A: Full reservation blocks second full-amount order ---
        _ord_a, inv_a = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="500.00",
            key_suffix="p71-full",
        )

        # Scenario 1: Full outstanding reserved by one active order
        r1 = client.post(
            f"/api/v1/customer/invoices/{inv_a}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p71-full-1",
            },
            json={"amount": "500.00"},
        )
        assert r1.status_code == 201, r1.text
        d1 = r1.json()["data"]
        assert d1["reservation_expires_at"] is not None
        assert Decimal(d1["payment_interface"]["outstanding_amount"]) == Decimal("500.00")
        assert Decimal(d1["payment_interface"]["reserved_razorpay_amount"]) == Decimal("500.00")
        assert Decimal(d1["payment_interface"]["available_for_razorpay_amount"]) == Decimal("0.00")
        # Pending reservation never creates Udhaar credit
        assert _count_payment_credits(session_factory, invoice_id=uuid.UUID(inv_a)) == 0
        _assert_reconciled(client, shop_token)

        # Scenario 2: Second full-amount order rejected while first is active
        r2 = client.post(
            f"/api/v1/customer/invoices/{inv_a}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p71-full-2",
            },
            json={"amount": "500.00"},
        )
        assert r2.status_code == 409, r2.text
        assert r2.json()["error"]["code"] == "INSUFFICIENT_AVAILABLE_BALANCE"

        # Scenario 8: Duplicate order request with same Idempotency-Key replays cleanly
        r1_replay = client.post(
            f"/api/v1/customer/invoices/{inv_a}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p71-full-1",
            },
            json={"amount": "500.00"},
        )
        assert r1_replay.status_code == 200, r1_replay.text
        assert r1_replay.json()["data"]["razorpay_order_id"] == d1["razorpay_order_id"]

        # Same Idempotency-Key with different amount is rejected
        r1_mismatch = client.post(
            f"/api/v1/customer/invoices/{inv_a}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p71-full-1",
            },
            json={"amount": "200.00"},
        )
        assert r1_mismatch.status_code == 409
        assert r1_mismatch.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSE_CONFLICT"
        _assert_reconciled(client, shop_token)

        # --- Invoice B: Partial reservations within available balance ---
        _ord_b, inv_b = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="1000.00",
            key_suffix="p71-partial",
        )

        # Scenario 3: Partial reservation and remaining available amount
        p1 = client.post(
            f"/api/v1/customer/invoices/{inv_b}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p71-part-1",
            },
            json={"amount": "350.00"},
        )
        assert p1.status_code == 201, p1.text
        pd1 = p1.json()["data"]["payment_interface"]
        assert Decimal(pd1["reserved_razorpay_amount"]) == Decimal("350.00")
        assert Decimal(pd1["available_for_razorpay_amount"]) == Decimal("650.00")

        # Scenario 4: Multiple partial reservations within available balance
        p2 = client.post(
            f"/api/v1/customer/invoices/{inv_b}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p71-part-2",
            },
            json={"amount": "450.00"},
        )
        assert p2.status_code == 201, p2.text
        pd2 = p2.json()["data"]["payment_interface"]
        assert Decimal(pd2["reserved_razorpay_amount"]) == Decimal("800.00")
        assert Decimal(pd2["available_for_razorpay_amount"]) == Decimal("200.00")

        # Exceeding remaining 200.00 is rejected
        p_over = client.post(
            f"/api/v1/customer/invoices/{inv_b}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p71-part-over",
            },
            json={"amount": "200.01"},
        )
        assert p_over.status_code == 409, p_over.text
        assert p_over.json()["error"]["code"] == "INSUFFICIENT_AVAILABLE_BALANCE"

        # Exact remaining 200.00 succeeds
        p3 = client.post(
            f"/api/v1/customer/invoices/{inv_b}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p71-part-3",
            },
            json={"amount": "200.00"},
        )
        assert p3.status_code == 201, p3.text
        pd3 = p3.json()["data"]["payment_interface"]
        assert Decimal(pd3["reserved_razorpay_amount"]) == Decimal("1000.00")
        assert Decimal(pd3["available_for_razorpay_amount"]) == Decimal("0.00")
        assert Decimal(pd3["outstanding_amount"]) == Decimal("1000.00")
        assert _count_payment_credits(session_factory, invoice_id=uuid.UUID(inv_b)) == 0
        _assert_reconciled(client, shop_token)


def test_expiry_failure_verify_duplicate_webhook_and_late_capture() -> None:
    """Scenarios 5, 6, 7, 10, 11, 14, 15."""
    test_settings = _make_razorpay_test_settings(RAZORPAY_ORDER_RESERVATION_MINUTES=15)
    with _isolated_migrated_db() as (_engine, session_factory):
        store, prod = _seed_store_actors(session_factory, phone_suffix="12")
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500012", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500112", pin="5678"
        )

        # --- Invoice 1: Expiry restores balance, failed releases, verify consumes ---
        _ord1, inv1 = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="600.00",
            key_suffix="p71-life1",
        )

        # Reserve 600.00
        o1 = client.post(
            f"/api/v1/customer/invoices/{inv1}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "600.00"},
        )
        assert o1.status_code == 201, o1.text
        pay1_id = uuid.UUID(o1.json()["data"]["payment"]["payment_id"])
        rzp_order_1 = o1.json()["data"]["razorpay_order_id"]

        # Age order 1 past expiry
        _age_payment_past_expiry(session_factory, payment_id=pay1_id, minutes_ago=2)

        # Scenario 5: Read-only interface already shows restored available balance
        iface = client.get(
            f"/api/v1/customer/invoices/{inv1}/payment-interface",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert iface.status_code == 200, iface.text
        assert Decimal(iface.json()["data"]["reserved_razorpay_amount"]) == Decimal("0.00")
        assert Decimal(iface.json()["data"]["available_for_razorpay_amount"]) == Decimal("600.00")

        # Creating a new order persists order 1 as EXPIRED and succeeds
        o2 = client.post(
            f"/api/v1/customer/invoices/{inv1}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "600.00"},
        )
        assert o2.status_code == 201, o2.text
        pay2_id = uuid.UUID(o2.json()["data"]["payment"]["payment_id"])
        rzp_order_2 = o2.json()["data"]["razorpay_order_id"]

        with session_factory() as db:
            persisted_1 = db.scalar(select(Payment).where(Payment.id == pay1_id))
            assert persisted_1 is not None
            assert persisted_1.verification_status == "EXPIRED"
        # payment.failed webhook on EXPIRED row must not regress status
        wh_fail_exp = _post_webhook(
            client,
            {
                "event": "payment.failed",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_fail_expired_1",
                            "order_id": rzp_order_1,
                            "amount": 60000,
                            "currency": "INR",
                        }
                    }
                },
            },
        )
        assert wh_fail_exp.status_code == 200, wh_fail_exp.text
        assert wh_fail_exp.json()["data"]["status"] == "duplicate_or_stale"
        assert wh_fail_exp.json()["data"]["verification_status"] == "EXPIRED"
        _assert_reconciled(client, shop_token)

        # Scenario 6: Failed payment releases reservation safely
        wh_fail = _post_webhook(
            client,
            {
                "event": "payment.failed",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_fail_2",
                            "order_id": rzp_order_2,
                            "amount": 60000,
                            "currency": "INR",
                        }
                    }
                },
            },
        )
        assert wh_fail.status_code == 200, wh_fail.text
        assert wh_fail.json()["data"]["verification_status"] == "FAILED"
        _assert_reconciled(client, shop_token)

        # Now reserve full 600.00 again and verify (Scenario 7)
        o3 = client.post(
            f"/api/v1/customer/invoices/{inv1}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "600.00"},
        )
        assert o3.status_code == 201, o3.text
        pay3_id = uuid.UUID(o3.json()["data"]["payment"]["payment_id"])
        rzp_order_3 = o3.json()["data"]["razorpay_order_id"]
        sig_3 = _sign_payment(rzp_order_3, "pay_ok_3", secret=_TEST_KEY_SECRET)

        verify_3 = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={
                "razorpay_order_id": rzp_order_3,
                "razorpay_payment_id": "pay_ok_3",
                "razorpay_signature": sig_3,
            },
        )
        assert verify_3.status_code == 200, verify_3.text
        v3_iface = verify_3.json()["data"]["payment_interface"]
        assert Decimal(v3_iface["paid_amount"]) == Decimal("600.00")
        assert Decimal(v3_iface["outstanding_amount"]) == Decimal("0.00")
        assert Decimal(v3_iface["reserved_razorpay_amount"]) == Decimal("0.00")
        assert Decimal(v3_iface["available_for_razorpay_amount"]) == Decimal("0.00")
        assert _count_payment_credits(session_factory, invoice_id=uuid.UUID(inv1)) == 1
        _assert_reconciled(client, shop_token)

        # Scenario 10: Duplicate webhook delivery after verification causes no duplicate credit
        wh_dup_payload = {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_ok_3",
                        "order_id": rzp_order_3,
                        "amount": 60000,
                        "currency": "INR",
                        "fee": 1416,
                        "tax": 216,
                    }
                }
            },
        }
        wh_dup_1 = _post_webhook(client, wh_dup_payload)
        wh_dup_2 = _post_webhook(client, wh_dup_payload)
        assert wh_dup_1.status_code == 200 and wh_dup_2.status_code == 200
        assert wh_dup_1.json()["data"]["status"] == "duplicate_or_stale"
        assert wh_dup_2.json()["data"]["status"] == "duplicate_or_stale"
        assert _count_payment_credits(session_factory, invoice_id=uuid.UUID(inv1)) == 1
        _assert_reconciled(client, shop_token)

        # Scenario 11A: Late captured payment after local expiry while invoice IS still open
        _ord2, inv2 = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="400.00",
            key_suffix="p71-late-ok",
        )
        o_late_ok = client.post(
            f"/api/v1/customer/invoices/{inv2}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "400.00"},
        )
        assert o_late_ok.status_code == 201, o_late_ok.text
        pay_late_ok_id = uuid.UUID(o_late_ok.json()["data"]["payment"]["payment_id"])
        rzp_late_ok_order = o_late_ok.json()["data"]["razorpay_order_id"]
        _age_payment_past_expiry(session_factory, payment_id=pay_late_ok_id, minutes_ago=10)

        with session_factory() as db:
            expired_count = reconcile_expired_razorpay_reservations(
                db, store_id=store.id, invoice_id=uuid.UUID(inv2)
            )
            assert expired_count == 1
            # Re-running reconciliation is strictly idempotent
            assert (
                reconcile_expired_razorpay_reservations(
                    db, store_id=store.id, invoice_id=uuid.UUID(inv2)
                )
                == 0
            )
        _assert_reconciled(client, shop_token)

        wh_late_ok = _post_webhook(
            client,
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_late_ok_1",
                            "order_id": rzp_late_ok_order,
                            "amount": 40000,
                            "currency": "INR",
                            "fee": 800,
                            "tax": 144,
                        }
                    }
                },
            },
        )
        assert wh_late_ok.status_code == 200, wh_late_ok.text
        assert wh_late_ok.json()["data"]["status"] == "processed"
        assert wh_late_ok.json()["data"]["verification_status"] == "VERIFIED"
        assert _count_payment_credits(session_factory, invoice_id=uuid.UUID(inv2)) == 1
        _assert_reconciled(client, shop_token)

        # Scenario 11B: Late captured payment after expiry when balance already settled by Cash
        _ord3, inv3 = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="300.00",
            key_suffix="p71-late-conflict",
        )
        o_late_bad = client.post(
            f"/api/v1/customer/invoices/{inv3}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "300.00"},
        )
        assert o_late_bad.status_code == 201, o_late_bad.text
        pay_late_bad_id = uuid.UUID(o_late_bad.json()["data"]["payment"]["payment_id"])
        rzp_late_bad_order = o_late_bad.json()["data"]["razorpay_order_id"]
        _age_payment_past_expiry(session_factory, payment_id=pay_late_bad_id, minutes_ago=10)
        with session_factory() as db:
            assert (
                reconcile_expired_razorpay_reservations(
                    db, store_id=store.id, invoice_id=uuid.UUID(inv3)
                )
                == 1
            )

        # Shopkeeper settles invoice via Cash while Razorpay order is EXPIRED
        cash_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{inv3}/payments/cash",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"amount": "300.00", "notes": "Settled in cash at counter"},
        )
        assert cash_resp.status_code == 201, cash_resp.text

        wh_late_bad = _post_webhook(
            client,
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_late_conflict_1",
                            "order_id": rzp_late_bad_order,
                            "amount": 30000,
                            "currency": "INR",
                        }
                    }
                },
            },
        )
        assert wh_late_bad.status_code == 409, wh_late_bad.text
        assert wh_late_bad.json()["error"]["code"] == "LATE_PAYMENT_EXCEEDS_OUTSTANDING"

        # Payment stays EXPIRED and only Cash PAYMENT_CREDIT exists
        with session_factory() as db:
            row = db.scalar(select(Payment).where(Payment.id == pay_late_bad_id))
            assert row is not None and row.verification_status == "EXPIRED"
        assert _count_payment_credits(session_factory, invoice_id=uuid.UUID(inv3)) == 1
        _assert_reconciled(client, shop_token)

        # Late captured payment via customer checkout callback verify also obeys the same rule
        sig_late_bad = _sign_payment(rzp_late_bad_order, "pay_late_verify_bad", secret=_TEST_KEY_SECRET)
        verify_late_bad = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={
                "razorpay_order_id": rzp_late_bad_order,
                "razorpay_payment_id": "pay_late_verify_bad",
                "razorpay_signature": sig_late_bad,
            },
        )
        assert verify_late_bad.status_code == 409, verify_late_bad.text
        assert verify_late_bad.json()["error"]["code"] == "LATE_PAYMENT_EXCEEDS_OUTSTANDING"
        _assert_reconciled(client, shop_token)

        # Payment history API cleanly surfaces EXPIRED records and filters by EXPIRED
        hist = client.get(
            f"/api/v1/customer/invoices/{inv3}/payments/history?verification_status=EXPIRED",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert hist.status_code == 200, hist.text
        assert len(hist.json()["data"]["payments"]) == 1
        assert hist.json()["data"]["payments"][0]["verification_status"] == "EXPIRED"


def test_adjustments_cash_and_upi_alongside_active_reservations() -> None:
    """Scenarios 12, 13, 14, 15."""
    test_settings = _make_razorpay_test_settings(RAZORPAY_ORDER_RESERVATION_MINUTES=30)
    with _isolated_migrated_db() as (_engine, session_factory):
        store, prod = _seed_store_actors(session_factory, phone_suffix="13")
        _configure_store_upi(session_factory, store_id=store.id, upi_id="kirana13@upi")
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500013", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500113", pin="5678"
        )

        _ord, inv_id = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="1000.00",
            key_suffix="p71-mixed",
        )

        # Active Razorpay reservation for 600.00 (available = 400.00)
        rzp = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "600.00"},
        )
        assert rzp.status_code == 201, rzp.text

        # Scenario 12: Credit adjustment reduces outstanding to 500.00 (< reserved 600.00)
        adj_credit = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_id}/adjustments",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "adjustment_type": "CREDIT",
                "amount": "500.00",
                "reason": "Returned damaged rice bag",
            },
        )
        assert adj_credit.status_code == 201, adj_credit.text
        iface_after_credit = client.get(
            f"/api/v1/customer/invoices/{inv_id}/payment-interface",
            headers={"Authorization": f"Bearer {cust_token}"},
        ).json()["data"]
        assert Decimal(iface_after_credit["outstanding_amount"]) == Decimal("500.00")
        assert Decimal(iface_after_credit["reserved_razorpay_amount"]) == Decimal("600.00")
        assert Decimal(iface_after_credit["available_for_razorpay_amount"]) == Decimal("0.00")
        _assert_reconciled(client, shop_token)

        # New Razorpay order is rejected while available is 0.00
        blocked = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "50.00"},
        )
        assert blocked.status_code == 409
        assert blocked.json()["error"]["code"] == "INSUFFICIENT_AVAILABLE_BALANCE"

        # Debit adjustment adds 300.00 -> outstanding 800.00, available 200.00
        adj_debit = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_id}/adjustments",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "adjustment_type": "DEBIT",
                "amount": "300.00",
                "reason": "Added extra oil tin",
            },
        )
        assert adj_debit.status_code == 201, adj_debit.text
        _assert_reconciled(client, shop_token)

        # Scenario 13: Cash payment (150.00) and Direct UPI (100.00) succeed alongside reservation
        cash = client.post(
            f"/api/v1/shopkeeper/invoices/{inv_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"amount": "150.00", "notes": "Partial cash"},
        )
        assert cash.status_code == 201, cash.text

        upi = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/upi-intent",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "100.00", "upi_reference": "UTR7100001234"},
        )
        assert upi.status_code == 201, upi.text
        upi_pay_id = upi.json()["data"]["payment"]["payment_id"]
        upi_ver = client.post(
            f"/api/v1/shopkeeper/payments/{upi_pay_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"decision": "VERIFIED", "upi_reference": "UTR7100001234"},
        )
        assert upi_ver.status_code == 200, upi_ver.text

        # Remaining outstanding = 800 - 150 - 100 = 550; active reservation = 600; available = 0
        iface_final = client.get(
            f"/api/v1/customer/invoices/{inv_id}/payment-interface",
            headers={"Authorization": f"Bearer {cust_token}"},
        ).json()["data"]
        assert Decimal(iface_final["outstanding_amount"]) == Decimal("550.00")
        assert Decimal(iface_final["reserved_razorpay_amount"]) == Decimal("600.00")
        assert Decimal(iface_final["available_for_razorpay_amount"]) == Decimal("0.00")
        assert _count_payment_credits(session_factory, invoice_id=uuid.UUID(inv_id)) == 2
        _assert_reconciled(client, shop_token)


def test_concurrent_razorpay_order_reservations_barrier(monkeypatch) -> None:
    """Scenario 9: Barrier(2) concurrent full-balance orders allow strictly one winner."""
    test_settings = _make_razorpay_test_settings(RAZORPAY_ORDER_RESERVATION_MINUTES=30)
    with _isolated_migrated_db() as (_engine, session_factory):
        store, prod = _seed_store_actors(session_factory, phone_suffix="14")
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500014", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500114", pin="5678"
        )

        _ord, inv_id = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="750.00",
            key_suffix="p71-race",
        )

        # Synchronize both threads right inside the external gateway call so both
        # passed Phase 1 pre-check simultaneously and race on Phase 3 FOR UPDATE.
        barrier = Barrier(2)
        orig_create_order = MockRazorpayGatewayClient.create_order

        def synchronized_create_order(self, **kwargs):
            barrier.wait(timeout=10)
            return orig_create_order(self, **kwargs)

        monkeypatch.setattr(MockRazorpayGatewayClient, "create_order", synchronized_create_order)

        def submit(idx: int):
            return client.post(
                f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
                headers={
                    "Authorization": f"Bearer {cust_token}",
                    "Idempotency-Key": f"p71-race-key-{idx}",
                },
                json={"amount": "750.00"},
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(submit, (1, 2)))

        statuses = sorted(r.status_code for r in responses)
        assert statuses == [201, 409], [(r.status_code, r.text) for r in responses]
        loser = next(r for r in responses if r.status_code == 409)
        assert loser.json()["error"]["code"] == "INSUFFICIENT_AVAILABLE_BALANCE"

        with session_factory() as db:
            pending_count = int(
                db.scalar(
                    select(func.count(Payment.id)).where(
                        Payment.invoice_id == uuid.UUID(inv_id),
                        Payment.payment_mode == "RAZORPAY",
                        Payment.verification_status == "PENDING",
                    )
                )
                or 0
            )
            assert pending_count == 1
        _assert_reconciled(client, shop_token)


def test_reservation_minutes_config_validation() -> None:
    """Validate configurable reservation expiry duration bounds."""
    cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        RAZORPAY_ORDER_RESERVATION_MINUTES=45,
    )
    assert cfg.RAZORPAY_ORDER_RESERVATION_MINUTES == 45
    with pytest.raises(Exception):
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="testing",
            RAZORPAY_ORDER_RESERVATION_MINUTES=0,
        )
    with pytest.raises(Exception):
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="testing",
            RAZORPAY_ORDER_RESERVATION_MINUTES=1441,
        )


def test_razorpay_reservation_migration_roundtrip() -> None:
    """Verify c3e7a19b4d22 upgrade, EXPIRED row safety on downgrade, and clean re-upgrade."""
    from alembic import command
    from sqlalchemy import text
    from tests.test_migrations import _make_alembic_config

    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (engine, session_factory):
        store, prod = _seed_store_actors(session_factory, phone_suffix="15")
        client = _make_test_client(session_factory, test_settings)
        shop_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500015", pin="1234"
        )
        cust_token = _login_user(
            client, store_id=store.id, mobile_number="+919876500115", pin="5678"
        )
        _ord, inv_id = _create_extra_priced_invoice(
            client,
            store_id=store.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod.id,
            amount_str="250.00",
            key_suffix="p71-mig",
        )
        o_resp = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "250.00"},
        )
        assert o_resp.status_code == 201, o_resp.text
        pay_id = uuid.UUID(o_resp.json()["data"]["payment"]["payment_id"])
        _age_payment_past_expiry(session_factory, payment_id=pay_id, minutes_ago=5)
        with session_factory() as db:
            assert (
                reconcile_expired_razorpay_reservations(
                    db, store_id=store.id, invoice_id=uuid.UUID(inv_id)
                )
                == 1
            )

        # Verify DB CHECK constraint rejects EXPIRED on non-Razorpay payment
        with engine.connect() as conn:
            with pytest.raises(Exception):
                conn.execute(
                    text(
                        "UPDATE payments SET payment_mode = 'CASH' WHERE id = :pid"
                    ),
                    {"pid": str(pay_id)},
                )
            conn.rollback()

        db_url = engine.url.render_as_string(hide_password=False)
        engine.dispose()
        cfg = _make_alembic_config(db_url)
        command.downgrade(cfg, "a94c2f3e8d10")

        with engine.connect() as conn:
            status_val = conn.execute(
                text("SELECT verification_status FROM payments WHERE id = :pid"),
                {"pid": str(pay_id)},
            ).scalar_one()
            assert status_val == "FAILED"
            col_exists = conn.execute(
                text(
                    "SELECT COUNT(*) FROM information_schema.columns "
                    "WHERE table_name = 'payments' AND column_name = 'reservation_expires_at'"
                )
            ).scalar_one()
            assert col_exists == 0

        command.upgrade(cfg, "c3e7a19b4d22")
        with engine.connect() as conn:
            col_exists_after = conn.execute(
                text(
                    "SELECT COUNT(*) FROM information_schema.columns "
                    "WHERE table_name = 'payments' AND column_name = 'reservation_expires_at'"
                )
            ).scalar_one()
            assert col_exists_after == 1

