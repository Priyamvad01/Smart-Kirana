"""Phase 74 automated tests: persistent Razorpay webhook event management, retries & audit."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal
import json
from threading import Barrier
import uuid

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError

from app.core.config import load_validated_settings
from app.models import GatewayExpense, Payment, RazorpayWebhookEvent, UdhaarLedgerEntry
import app.services.razorpay_service as razorpay_service
from app.services.customer_payments import reconcile_expired_razorpay_reservations
from app.services.razorpay_service import (
    process_razorpay_webhook_event,
    recover_stale_razorpay_webhook_events,
)
from tests.test_payment_verification_integrity import (
    _TEST_KEY_SECRET,
    _TEST_WEBHOOK_SECRET,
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


def _seed_store_actors(session_factory, *, suffix: str):
    store = _seed_store(
        session_factory,
        name_en=f"Kirana WH74 {suffix}",
        phone_number=f"98780000{suffix}",
    )
    shop_mob = f"+9198780000{suffix}"
    cust_mob = f"+9198780001{suffix}"
    _seed_user(
        session_factory,
        store_id=store.id,
        role="SHOPKEEPER",
        mobile_number=shop_mob,
        full_name=f"Owner {suffix}",
        pin="1234",
    )
    _seed_user(
        session_factory,
        store_id=store.id,
        role="CUSTOMER",
        mobile_number=cust_mob,
        full_name=f"Cust {suffix}",
        pin="5678",
    )
    prod = _seed_product(
        session_factory, store_id=store.id, reference_price=Decimal("100.00")
    )
    return store, shop_mob, cust_mob, prod


def _send_webhook(client, payload: dict | bytes, *, event_id: str | None = None, signature: str | None = None):
    raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
    sig = signature if signature is not None else _sign_webhook(raw, secret=_TEST_WEBHOOK_SECRET)
    headers = {
        "Content-Type": "application/json",
        "X-Razorpay-Signature": sig,
    }
    if event_id is not None:
        headers["X-Razorpay-Event-Id"] = event_id
    return client.post("/api/v1/webhooks/razorpay", content=raw, headers=headers)


def _create_order(client, *, invoice_id: str, cust_token: str, amount: str, key: str) -> tuple[uuid.UUID, str]:
    resp = client.post(
        f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
        headers={
            "Authorization": f"Bearer {cust_token}",
            "Idempotency-Key": key,
        },
        json={"amount": amount},
    )
    assert resp.status_code == 201, resp.text
    d = resp.json()["data"]
    return uuid.UUID(d["payment"]["payment_id"]), d["razorpay_order_id"]


def _count_credits(session_factory, *, invoice_id: uuid.UUID) -> int:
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


def _count_expenses(session_factory, *, payment_id: uuid.UUID) -> int:
    with session_factory() as db:
        return int(
            db.scalar(
                select(func.count(GatewayExpense.id)).where(
                    GatewayExpense.payment_id == payment_id
                )
            )
            or 0
        )


def _assert_reconciled(client, shop_token: str) -> None:
    resp = client.get(
        "/api/v1/shopkeeper/financial-reconciliation",
        headers={"Authorization": f"Bearer {shop_token}"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["is_reconciled"] is True
    assert resp.json()["data"]["issue_count"] == 0


def test_webhook_config_validation() -> None:
    """Validate defaults and bounds on Phase 74 webhook retry/recovery settings."""
    cfg = load_validated_settings(env_file=None, ENVIRONMENT="testing")
    assert cfg.RAZORPAY_WEBHOOK_MAX_RETRIES == 5
    assert cfg.RAZORPAY_WEBHOOK_PROCESSING_TIMEOUT_SECONDS == 120
    assert cfg.RAZORPAY_WEBHOOK_RETRY_BASE_SECONDS == 30

    for name, val in (
        ("RAZORPAY_WEBHOOK_MAX_RETRIES", -1),
        ("RAZORPAY_WEBHOOK_MAX_RETRIES", 21),
        ("RAZORPAY_WEBHOOK_PROCESSING_TIMEOUT_SECONDS", 9),
        ("RAZORPAY_WEBHOOK_PROCESSING_TIMEOUT_SECONDS", 3601),
        ("RAZORPAY_WEBHOOK_RETRY_BASE_SECONDS", 0),
        ("RAZORPAY_WEBHOOK_RETRY_BASE_SECONDS", 3601),
    ):
        with pytest.raises(Exception):
            load_validated_settings(env_file=None, ENVIRONMENT="testing", **{name: val})


def test_webhook_persistence_dedup_fallback_invalid_ignored_and_audit_api() -> None:
    """Cover persistence, HEADER dedup, BODY_HASH fallback, invalid/malformed/ignored, and RBAC audit API."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store_a, shop_a_mob, cust_a_mob, prod_a = _seed_store_actors(session_factory, suffix="41")
        store_b, shop_b_mob, cust_b_mob, prod_b = _seed_store_actors(session_factory, suffix="42")
        client = _make_test_client(session_factory, test_settings)

        shop_a_tok = _login_user(client, store_id=store_a.id, mobile_number=shop_a_mob, pin="1234")
        cust_a_tok = _login_user(client, store_id=store_a.id, mobile_number=cust_a_mob, pin="5678")
        shop_b_tok = _login_user(client, store_id=store_b.id, mobile_number=shop_b_mob, pin="1234")
        cust_b_tok = _login_user(client, store_id=store_b.id, mobile_number=cust_b_mob, pin="5678")

        _oa, inv_a = _create_extra_priced_invoice(
            client, store_id=store_a.id, cust_token=cust_a_tok, shop_token=shop_a_tok, prod_id=prod_a.id, amount_str="300.00", key_suffix="p74-a"
        )
        _ob, inv_b = _create_extra_priced_invoice(
            client, store_id=store_b.id, cust_token=cust_b_tok, shop_token=shop_b_tok, prod_id=prod_b.id, amount_str="200.00", key_suffix="p74-b"
        )
        pay_a_id, ord_a = _create_order(client, invoice_id=inv_a, cust_token=cust_a_tok, amount="300.00", key="p74-oa")
        pay_b_id, ord_b = _create_order(client, invoice_id=inv_b, cust_token=cust_b_tok, amount="200.00", key="p74-ob")

        # 1. Invalid signature -> 403, NOT persisted
        bad_sig_resp = _send_webhook(client, {"event": "payment.captured"}, event_id="evt_bad_sig", signature="0" * 64)
        assert bad_sig_resp.status_code == 403

        # 2. Malformed JSON -> 400, NOT persisted
        malformed_resp = _send_webhook(client, b"{bad-json", event_id="evt_malformed")
        assert malformed_resp.status_code == 400

        with session_factory() as db:
            assert int(db.scalar(select(func.count(RazorpayWebhookEvent.id))) or 0) == 0

        # 3. Unsupported event type -> 200, persisted as IGNORED with store_id=None
        ign_resp = _send_webhook(client, {"event": "settlement.processed", "account_id": "acc_123"}, event_id="evt_ignored_1")
        assert ign_resp.status_code == 200
        assert ign_resp.json()["data"]["status"] == "ignored"
        assert ign_resp.json()["data"]["processing_status"] == "IGNORED"

        # 4. Valid capture with PII in raw payload -> minimal summary omits email/contact/secret
        cap_payload = {
            "event": "payment.captured",
            "account_id": "acc_store_a",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_wh74_a1",
                        "order_id": ord_a,
                        "amount": 30000,
                        "currency": "INR",
                        "status": "captured",
                        "fee": 708,
                        "tax": 108,
                        "email": "secret.customer@example.com",
                        "contact": "+919999999999",
                    }
                }
            },
        }
        r1 = _send_webhook(client, cap_payload, event_id="evt_cap_a1")
        assert r1.status_code == 200, r1.text
        d1 = r1.json()["data"]
        assert d1["status"] == "processed"
        assert d1["processing_status"] == "PROCESSED"
        assert d1["duplicate_event"] is False
        assert d1["gateway_expense_recorded"] is True

        # Verify PII/secrets NOT persisted in payload_summary_json
        with session_factory() as db:
            ev = db.scalar(select(RazorpayWebhookEvent).where(RazorpayWebhookEvent.provider_event_id == "evt_cap_a1"))
            assert ev is not None
            assert ev.store_id == store_a.id
            assert ev.payment_id == pay_a_id
            assert ev.event_id_source == "HEADER"
            assert ev.processed_at is not None
            summary_str = json.dumps(ev.payload_summary_json)
            assert "secret.customer@example.com" not in summary_str
            assert "9999999999" not in summary_str
            assert _TEST_WEBHOOK_SECRET not in summary_str

        # 5. Duplicate delivery with SAME event_id (even with different JSON whitespace)
        alt_bytes = json.dumps(cap_payload, indent=2).encode("utf-8")
        r_dup = _send_webhook(client, alt_bytes, event_id="evt_cap_a1")
        assert r_dup.status_code == 200
        assert r_dup.json()["data"]["duplicate_event"] is True
        assert r_dup.json()["data"]["gateway_expense_recorded"] is False
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv_a)) == 1
        assert _count_expenses(session_factory, payment_id=pay_a_id) == 1

        # 6. Missing X-Razorpay-Event-Id -> BODY_HASH fallback (same bytes dedup; distinct bytes allowed)
        payload_b = {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_wh74_b1",
                        "order_id": ord_b,
                        "amount": 20000,
                        "currency": "INR",
                        "fee": 472,
                        "tax": 72,
                    }
                }
            },
        }
        rb1 = _send_webhook(client, payload_b, event_id=None)
        rb2 = _send_webhook(client, payload_b, event_id=None)
        assert rb1.status_code == 200 and rb1.json()["data"]["duplicate_event"] is False
        assert rb2.status_code == 200 and rb2.json()["data"]["duplicate_event"] is True
        with session_factory() as db:
            ev_b = db.scalar(select(RazorpayWebhookEvent).where(RazorpayWebhookEvent.payment_id == pay_b_id))
            assert ev_b is not None and ev_b.event_id_source == "BODY_HASH"
            assert ev_b.provider_event_id.startswith("body_sha256:")
            assert ev_b.processing_metadata_json["delivery_count"] == 2

        # Distinct body without header is NOT dropped
        distinct_ign = _send_webhook(client, {"event": "refund.created", "marker": 1}, event_id=None)
        distinct_ign2 = _send_webhook(client, {"event": "refund.created", "marker": 2}, event_id=None)
        assert distinct_ign.json()["data"]["duplicate_event"] is False
        assert distinct_ign2.json()["data"]["duplicate_event"] is False

        # 7. Shopkeeper-scoped audit endpoint RBAC & isolation
        assert client.get("/api/v1/shopkeeper/financial-reconciliation/webhook-events").status_code == 401
        assert client.get(
            "/api/v1/shopkeeper/financial-reconciliation/webhook-events",
            headers={"Authorization": f"Bearer {cust_a_tok}"},
        ).status_code == 403

        audit_a = client.get(
            "/api/v1/shopkeeper/financial-reconciliation/webhook-events?processing_status=PROCESSED",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
        )
        assert audit_a.status_code == 200, audit_a.text
        events_a = audit_a.json()["data"]["events"]
        assert len(events_a) == 1
        assert events_a[0]["provider_event_id"] == "evt_cap_a1"

        audit_b = client.get(
            "/api/v1/shopkeeper/financial-reconciliation/webhook-events",
            headers={"Authorization": f"Bearer {shop_b_tok}"},
        )
        assert audit_b.status_code == 200
        events_b = audit_b.json()["data"]["events"]
        assert len(events_b) == 1
        assert events_b[0]["payment_id"] == str(pay_b_id)

        _assert_reconciled(client, shop_a_tok)
        _assert_reconciled(client, shop_b_tok)


def test_webhook_retry_permanent_failure_stale_recovery_and_concurrency(monkeypatch) -> None:
    """Cover FAILED_RETRYABLE + backoff, retry limit, FAILED_PERMANENT, stale recovery, and concurrent claim."""
    test_settings = _make_razorpay_test_settings(
        RAZORPAY_WEBHOOK_MAX_RETRIES=2,
        RAZORPAY_WEBHOOK_PROCESSING_TIMEOUT_SECONDS=60,
        RAZORPAY_WEBHOOK_RETRY_BASE_SECONDS=10,
    )
    with _isolated_migrated_db() as (_engine, session_factory):
        store, shop_mob, cust_mob, prod = _seed_store_actors(session_factory, suffix="43")
        client = _make_test_client(session_factory, test_settings)
        shop_tok = _login_user(client, store_id=store.id, mobile_number=shop_mob, pin="1234")
        cust_tok = _login_user(client, store_id=store.id, mobile_number=cust_mob, pin="5678")

        _o1, inv1 = _create_extra_priced_invoice(
            client, store_id=store.id, cust_token=cust_tok, shop_token=shop_tok, prod_id=prod.id, amount_str="400.00", key_suffix="p74-retry"
        )
        pay1_id, ord1 = _create_order(client, invoice_id=inv1, cust_token=cust_tok, amount="400.00", key="p74-o1")

        # 1. Permanent failure (amount mismatch) -> 409, FAILED_PERMANENT, duplicate never re-runs processing
        bad_amt_payload = {
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"id": "pay_bad_amt", "order_id": ord1, "amount": 100, "currency": "INR"}}},
        }
        r_perm1 = _send_webhook(client, bad_amt_payload, event_id="evt_perm_1")
        r_perm2 = _send_webhook(client, bad_amt_payload, event_id="evt_perm_1")
        assert r_perm1.status_code == 409 and r_perm2.status_code == 409
        with session_factory() as db:
            ev_perm = db.scalar(select(RazorpayWebhookEvent).where(RazorpayWebhookEvent.provider_event_id == "evt_perm_1"))
            assert ev_perm is not None
            assert ev_perm.processing_status == "FAILED_PERMANENT"
            assert ev_perm.last_error_code == "WEBHOOK_AMOUNT_MISMATCH"
            assert ev_perm.processing_metadata_json["delivery_count"] == 2

        # 2. Retryable transient DB failure -> 503 FAILED_RETRYABLE -> retry succeeds cleanly!
        good_payload = {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_retry_ok",
                        "order_id": ord1,
                        "amount": 40000,
                        "currency": "INR",
                        "fee": 944,
                        "tax": 144,
                    }
                }
            },
        }
        orig_credit = razorpay_service.record_payment_credit_entry

        def fail_transient(*args, **kwargs):
            raise OperationalError("SELECT 1", {}, Exception(f"db timeout {_TEST_WEBHOOK_SECRET}"))

        monkeypatch.setattr(razorpay_service, "record_payment_credit_entry", fail_transient)
        r_temp = _send_webhook(client, good_payload, event_id="evt_retry_1")
        assert r_temp.status_code == 503
        assert r_temp.json()["error"]["code"] == "WEBHOOK_PROCESSING_RETRYABLE"
        assert _TEST_WEBHOOK_SECRET not in r_temp.text
        with session_factory() as db:
            ev_r = db.scalar(select(RazorpayWebhookEvent).where(RazorpayWebhookEvent.provider_event_id == "evt_retry_1"))
            assert ev_r is not None
            assert ev_r.processing_status == "FAILED_RETRYABLE"
            assert ev_r.next_retry_at is not None
            assert _TEST_WEBHOOK_SECRET not in (ev_r.last_error_message or "")
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv1)) == 0

        # Restore credit helper -> retry succeeds cleanly with retry_count == 1
        monkeypatch.setattr(razorpay_service, "record_payment_credit_entry", orig_credit)
        r_ok = _send_webhook(client, good_payload, event_id="evt_retry_1")
        assert r_ok.status_code == 200, r_ok.text
        assert r_ok.json()["data"]["status"] == "processed"
        with session_factory() as db:
            ev_r = db.scalar(select(RazorpayWebhookEvent).where(RazorpayWebhookEvent.provider_event_id == "evt_retry_1"))
            assert ev_r is not None
            assert ev_r.processing_status == "PROCESSED"
            assert ev_r.retry_count == 1
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv1)) == 1
        assert _count_expenses(session_factory, payment_id=pay1_id) == 1

        # 3. Exhaust retry limit (max_retries=2) -> transitions to FAILED_PERMANENT
        _o2, inv2 = _create_extra_priced_invoice(
            client, store_id=store.id, cust_token=cust_tok, shop_token=shop_tok, prod_id=prod.id, amount_str="150.00", key_suffix="p74-limit"
        )
        _p2_id, ord2 = _create_order(client, invoice_id=inv2, cust_token=cust_tok, amount="150.00", key="p74-o2")
        limit_payload = {
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"id": "pay_limit_74", "order_id": ord2, "amount": 15000, "currency": "INR"}}},
        }
        monkeypatch.setattr(razorpay_service, "record_payment_credit_entry", fail_transient)
        assert _send_webhook(client, limit_payload, event_id="evt_limit_1").status_code == 503  # attempt 0 -> retryable
        assert _send_webhook(client, limit_payload, event_id="evt_limit_1").status_code == 503  # attempt 1 -> retryable
        assert _send_webhook(client, limit_payload, event_id="evt_limit_1").status_code == 503  # attempt 2 == max -> permanent
        with session_factory() as db:
            ev_lim = db.scalar(select(RazorpayWebhookEvent).where(RazorpayWebhookEvent.provider_event_id == "evt_limit_1"))
            assert ev_lim is not None
            assert ev_lim.processing_status == "FAILED_PERMANENT"
            assert ev_lim.retry_count == 2
        monkeypatch.setattr(razorpay_service, "record_payment_credit_entry", orig_credit)

        # 4. Active PROCESSING blocks concurrent worker; stale PROCESSING recovers via helper!
        stale_time = datetime.now(UTC) - timedelta(seconds=180)
        with session_factory() as db:
            db.add(
                RazorpayWebhookEvent(
                    store_id=store.id,
                    provider_event_id="evt_active_lock",
                    event_id_source="HEADER",
                    event_type="payment.captured",
                    processing_status="PROCESSING",
                    processing_started_at=datetime.now(UTC),
                    retry_count=0,
                    max_retries=2,
                    payload_summary_json={"event": "payment.captured"},
                    processing_metadata_json={"delivery_count": 1},
                )
            )
            db.add(
                RazorpayWebhookEvent(
                    store_id=store.id,
                    provider_event_id="evt_stale_lock",
                    event_id_source="HEADER",
                    event_type="payment.captured",
                    razorpay_order_id=ord2,
                    processing_status="PROCESSING",
                    processing_started_at=stale_time,
                    retry_count=0,
                    max_retries=2,
                    payload_summary_json={"event": "payment.captured"},
                    processing_metadata_json={"delivery_count": 1},
                )
            )
            db.commit()

        # Active PROCESSING blocked with 409 WEBHOOK_EVENT_IN_PROGRESS
        r_busy = _send_webhook(client, limit_payload, event_id="evt_active_lock")
        assert r_busy.status_code == 409
        assert r_busy.json()["error"]["code"] == "WEBHOOK_EVENT_IN_PROGRESS"

        # Explicit stale recovery marks evt_stale_lock as FAILED_RETRYABLE (never touches active!)
        with session_factory() as db:
            recovered = recover_stale_razorpay_webhook_events(db, settings=test_settings, store_id=store.id)
            assert recovered == 1
            ev_stale = db.scalar(select(RazorpayWebhookEvent).where(RazorpayWebhookEvent.provider_event_id == "evt_stale_lock"))
            assert ev_stale is not None
            assert ev_stale.processing_status == "FAILED_RETRYABLE"
            assert ev_stale.last_error_code == "STALE_PROCESSING_RECOVERED"

        # Redelivery now claims and finishes evt_stale_lock cleanly!
        r_rec = _send_webhook(client, limit_payload, event_id="evt_stale_lock")
        assert r_rec.status_code == 200, r_rec.text
        assert r_rec.json()["data"]["status"] == "processed"
        _assert_reconciled(client, shop_tok)


def test_webhook_event_concurrent_workers_and_late_capture_and_checkout_order() -> None:
    """Cover concurrent duplicate workers, webhook/checkout ordering, and Phase 71 expired late capture."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store, shop_mob, cust_mob, prod = _seed_store_actors(session_factory, suffix="44")
        client = _make_test_client(session_factory, test_settings)
        shop_tok = _login_user(client, store_id=store.id, mobile_number=shop_mob, pin="1234")
        cust_tok = _login_user(client, store_id=store.id, mobile_number=cust_mob, pin="5678")

        _o1, inv1 = _create_extra_priced_invoice(
            client, store_id=store.id, cust_token=cust_tok, shop_token=shop_tok, prod_id=prod.id, amount_str="500.00", key_suffix="p74-conc"
        )
        pay1_id, ord1 = _create_order(client, invoice_id=inv1, cust_token=cust_tok, amount="500.00", key="p74-co1")
        payload = {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_conc_74",
                        "order_id": ord1,
                        "amount": 50000,
                        "currency": "INR",
                        "fee": 1000,
                        "tax": 180,
                    }
                }
            },
        }
        barrier = Barrier(2)

        def worker(_i: int):
            barrier.wait(timeout=10)
            return _send_webhook(client, payload, event_id="evt_conc_74")

        with ThreadPoolExecutor(max_workers=2) as pool:
            resps = list(pool.map(worker, (1, 2)))

        statuses = sorted(r.status_code for r in resps)
        assert statuses in ([200, 200], [200, 409]), [(r.status_code, r.text) for r in resps]
        assert _count_credits(session_factory, invoice_id=uuid.UUID(inv1)) == 1
        assert _count_expenses(session_factory, payment_id=pay1_id) == 1

        # Checkout verification after webhook -> already_verified=True
        sig = _sign_payment(ord1, "pay_conc_74", secret=_TEST_KEY_SECRET)
        ver_after = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_tok}"},
            json={"razorpay_order_id": ord1, "razorpay_payment_id": "pay_conc_74", "razorpay_signature": sig},
        )
        assert ver_after.status_code == 200 and ver_after.json()["data"]["already_verified"] is True

        # Phase 71 expired reservation + late capture via webhook (within balance)
        _o2, inv2 = _create_extra_priced_invoice(
            client, store_id=store.id, cust_token=cust_tok, shop_token=shop_tok, prod_id=prod.id, amount_str="250.00", key_suffix="p74-late"
        )
        pay2_id, ord2 = _create_order(client, invoice_id=inv2, cust_token=cust_tok, amount="250.00", key="p74-lo2")
        with session_factory() as db:
            p2 = db.scalar(select(Payment).where(Payment.id == pay2_id))
            assert p2 is not None
            p2.reservation_expires_at = datetime.now(UTC) - timedelta(minutes=10)
            db.commit()
            assert reconcile_expired_razorpay_reservations(db, store_id=store.id, invoice_id=uuid.UUID(inv2)) == 1

        r_late = _send_webhook(
            client,
            {
                "event": "payment.captured",
                "payload": {"payment": {"entity": {"id": "pay_late_74", "order_id": ord2, "amount": 25000, "currency": "INR"}}},
            },
            event_id="evt_late_74",
        )
        assert r_late.status_code == 200 and r_late.json()["data"]["status"] == "processed"
        _assert_reconciled(client, shop_tok)


def test_webhook_events_migration_roundtrip() -> None:
    """Verify d4f8b21c6e33 upgrade, downgrade to c3e7a19b4d22, and clean re-upgrade on disposable DB."""
    from alembic import command
    from sqlalchemy import text
    from tests.test_migrations import _make_alembic_config

    with _isolated_migrated_db() as (engine, _sf):
        db_url = engine.url.render_as_string(hide_password=False)
        engine.dispose()
        cfg = _make_alembic_config(db_url)
        command.downgrade(cfg, "c3e7a19b4d22")
        with engine.connect() as conn:
            exists = conn.execute(
                text(
                    "SELECT COUNT(*) FROM information_schema.tables "
                    "WHERE table_name = 'razorpay_webhook_events'"
                )
            ).scalar_one()
            assert exists == 0
        command.upgrade(cfg, "d4f8b21c6e33")
        with engine.connect() as conn:
            exists_after = conn.execute(
                text(
                    "SELECT COUNT(*) FROM information_schema.tables "
                    "WHERE table_name = 'razorpay_webhook_events'"
                )
            ).scalar_one()
            assert exists_after == 1
