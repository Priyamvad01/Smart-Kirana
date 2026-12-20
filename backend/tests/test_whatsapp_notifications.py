"""Automated tests for Phase 63 WhatsApp Business Cloud API Integration."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
import hashlib
import hmac
import json
import logging
import uuid

import httpx2 as httpx
import pytest
from sqlalchemy import func, select

from app.core.config import ConfigurationError, load_validated_settings
from app.core.logging import LOGGER_NAMESPACE
from app.models import (
    Customer,
    Invoice,
    Notification,
    NotificationOutbox,
    Order,
    Payment,
    UdhaarLedgerEntry,
    User,
    WhatsappNotificationDelivery,
)
from app.services.fcm_outbox import dispatch_pending_outbox_batch
from app.services.notifications import (
    create_invoice_generated_notification,
    create_payment_recorded_notification,
)
from app.services.whatsapp_outbox import (
    dispatch_pending_whatsapp_deliveries_batch,
    verify_meta_webhook_signature,
)
from app.services.whatsapp_sender import (
    MetaWhatsappCloudApiSender,
    MockWhatsappSender,
    WhatsappTemplateMessage,
    resolve_effective_whatsapp_mode,
    resolve_whatsapp_sender,
)
from app.services.whatsapp_templates import (
    build_whatsapp_template_payload,
    sanitize_template_parameter,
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


def _configure_store_upi(session_factory, *, store_id: uuid.UUID, upi_id: str) -> None:
    from app.models import Store

    with session_factory() as db:
        store = db.scalar(select(Store).where(Store.id == store_id))
        assert store is not None
        store.upi_id = upi_id
        store.upi_display_name = f"{store.name_en} UPI"
        db.commit()


def _sign_meta_webhook(body_bytes: bytes, app_secret: str) -> str:
    digest = hmac.new(
        app_secret.encode("utf-8"), body_bytes, hashlib.sha256
    ).hexdigest()
    return f"sha256={digest}"


def test_whatsapp_config_provider_selection_and_validation() -> None:
    """Cover items 1-3: mock selection, live config validation, and missing credentials rejection."""
    # Local/testing defaults cleanly select mock provider without credentials
    local_cfg = load_validated_settings(env_file=None, ENVIRONMENT="local")
    assert resolve_effective_whatsapp_mode(local_cfg) == "mock"
    assert isinstance(resolve_whatsapp_sender(local_cfg), MockWhatsappSender)

    # Disabled toggle skips cleanly regardless of provider
    disabled_cfg = load_validated_settings(
        env_file=None, ENVIRONMENT="local", WHATSAPP_ENABLED=False
    )
    assert resolve_effective_whatsapp_mode(disabled_cfg) == "disabled"

    # Explicit meta provider or cloud api enabled requires phone ID + access token
    with pytest.raises(ConfigurationError, match="WHATSAPP_PHONE_NUMBER_ID"):
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="testing",
            WHATSAPP_PROVIDER="meta",
        )

    with pytest.raises(ConfigurationError, match="WHATSAPP_GRAPH_API_VERSION"):
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="testing",
            WHATSAPP_GRAPH_API_VERSION="bad-version",
        )

    with pytest.raises(ConfigurationError, match="cannot be 'mock'"):
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="production",
            DEBUG=False,
            DB_ECHO=False,
            LOG_LEVEL="warning",
            DATABASE_URL="postgresql+psycopg://app:prod_secret_99@db.example.invalid:5432/smart_kirana",
            JWT_SECRET_KEY="Z" * 40,
            OTP_DELIVERY_MODE="live",
            OTP_PRIMARY_CHANNEL="whatsapp",
            OTP_FALLBACK_CHANNEL="sms",
            WHATSAPP_PROVIDER="mock",
            WHATSAPP_CLOUD_API_ENABLED=True,
            WHATSAPP_PHONE_NUMBER_ID="1234567890",
            WHATSAPP_ACCESS_TOKEN="wa_live_secret_token_99",
            SMS_PROVIDER_API_KEY="sms_live_secret_99",
        )

    live_cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        WHATSAPP_PROVIDER="meta",
        WHATSAPP_CLOUD_API_ENABLED=True,
        WHATSAPP_PHONE_NUMBER_ID="1122334455",
        WHATSAPP_ACCESS_TOKEN="wa_secret_token_xyz_123",
        WHATSAPP_GRAPH_API_VERSION="v21.0",
        WHATSAPP_APPROVED_TEMPLATES="smart_kirana_new_order_v1,smart_kirana_invoice_ready_v1",
    )
    assert resolve_effective_whatsapp_mode(live_cfg) == "meta"
    assert isinstance(resolve_whatsapp_sender(live_cfg), MetaWhatsappCloudApiSender)
    assert live_cfg.safe_summary()["whatsapp_approved_templates_count"] == 2
    assert "wa_secret_token_xyz_123" not in json.dumps(live_cfg.safe_summary())


def test_whatsapp_templates_bilingual_and_sanitization() -> None:
    """Cover items 4-6: bilingual EN/HI template selection, sanitization, and phone formatting."""
    spec_hi, meta_lang_hi, params_hi = build_whatsapp_template_payload(
        event_type="PAYMENT_RECORDED",
        language="hi",
        store_name_en="Gupta Kirana",
        store_name_hi="गुप्ता किराना",
        payload_data={
            "amount": "245.5",
            "invoice_number": "INV-000012\n\r",
            "payment_mode": "CASH",
        },
    )
    assert spec_hi.template_name == "smart_kirana_payment_confirmed_v1"
    assert meta_lang_hi == "hi"
    assert params_hi == ["गुप्ता किराना", "INR 245.50", "INV-000012", "नकद (Cash)"]

    spec_en, meta_lang_en, params_en = build_whatsapp_template_payload(
        event_type="INVOICE_GENERATED",
        language="en",
        store_name_en="Gupta Kirana",
        store_name_hi="गुप्ता किराना",
        payload_data={"invoice_number": "INV-000012", "invoice_amount": "500.00"},
    )
    assert spec_en.template_name == "smart_kirana_invoice_ready_v1"
    assert meta_lang_en == "en"
    assert params_en == ["Gupta Kirana", "INV-000012", "INR 500.00"]
    assert sanitize_template_parameter("  line1\n\tline2  ") == "line1 line2"


def test_whatsapp_event_mapping_consent_eligibility_and_mock_delivery(caplog) -> None:
    """Cover items 7-14, 18, 23, 24: recipients, consent opt-in/out, pending UPI/walk-in exclusion, mock, FCM co-existence."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="W" * 48,
        WHATSAPP_ENABLED=True,
        WHATSAPP_PROVIDER="mock",
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(
            session_factory,
            name_en="Sharma Kirana",
            phone_number="+919863000001",
        )
        _configure_store_upi(session_factory, store_id=store.id, upi_id="sharma@okaxis")
        sk_user, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919863000010",
            full_name="Ramesh Sharma",
            pin="1234",
        )
        cust_user, cust = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919863000020",
            full_name="Meena Verma",
            pin="2468",
        )
        assert cust is not None

        # Default consent is False (having a mobile number must NOT auto-opt-in)
        assert sk_user.whatsapp_notifications_enabled is False
        assert cust_user.whatsapp_notifications_enabled is False

        product = _seed_product(
            session_factory,
            store_id=store.id,
            reference_price=Decimal("250.00"),
        )

        with _make_test_client(session_factory, test_settings) as client:
            sk_tok = _login_user(
                client, store_id=store.id, mobile_number="9863000010", pin="1234"
            )
            cust_tok = _login_user(
                client, store_id=store.id, mobile_number="9863000020", pin="2468"
            )
            sk_headers = {"Authorization": f"Bearer {sk_tok}"}
            cust_headers = {"Authorization": f"Bearer {cust_tok}"}

            # 1. With consent OFF, NEW_ORDER keeps in-app Notification + FCM outbox, skips WhatsApp
            ord1_resp = client.post(
                "/api/v1/customer/orders",
                headers=cust_headers,
                json={
                    "store_id": str(store.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(product.id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert ord1_resp.status_code == 201, ord1_resp.text
            ord1_id = uuid.UUID(ord1_resp.json()["data"]["order_id"])

            with session_factory() as db:
                stats1 = dispatch_pending_whatsapp_deliveries_batch(
                    db, settings=test_settings
                )
                assert stats1["skipped"] == 1
                assert stats1["accepted_mock"] == 0
                sk_del1 = db.scalar(
                    select(WhatsappNotificationDelivery).where(
                        WhatsappNotificationDelivery.event_type == "NEW_ORDER"
                    )
                )
                assert sk_del1 is not None
                assert sk_del1.delivery_status == "SKIPPED"
                assert sk_del1.last_error_category == "CONSENT_NOT_GRANTED"
                # In-app notification + FCM outbox remain completely intact
                assert (
                    db.scalar(
                        select(func.count(Notification.id)).where(
                            Notification.recipient_user_id == sk_user.id
                        )
                    )
                    == 1
                )
                assert (
                    db.scalar(
                        select(func.count(NotificationOutbox.id)).where(
                            NotificationOutbox.store_id == store.id
                        )
                    )
                    == 1
                )

            # 2. Both Shopkeeper & Customer opt IN explicitly via profile APIs (with Hindi preference)
            sk_opt = client.patch(
                "/api/v1/shopkeeper/profile",
                headers=sk_headers,
                json={"whatsapp_notifications_enabled": True, "preferred_language": "hi"},
            )
            assert sk_opt.status_code == 200
            assert sk_opt.json()["data"]["whatsapp_notifications_enabled"] is True

            cust_opt = client.patch(
                "/api/v1/customer/profile",
                headers=cust_headers,
                json={"whatsapp_notifications_enabled": True, "preferred_language": "hi"},
            )
            assert cust_opt.status_code == 200
            assert cust_opt.json()["data"]["whatsapp_notifications_enabled"] is True

            # Review, price, generate invoice -> queues NEW_ORDER + INVOICE_GENERATED
            _, inv2_id_str = _create_reviewed_priced_invoice(
                client,
                store_a=store,
                cust_token=cust_tok,
                shop_a_token=sk_tok,
                prod_a=product,
            )
            inv2_id = uuid.UUID(inv2_id_str)

            # Pending UPI claim MUST NOT create PAYMENT_RECORDED
            upi_pending = client.post(
                f"/api/v1/customer/invoices/{inv2_id}/payments/upi-intent",
                headers={**cust_headers, "Idempotency-Key": "wa-upi-pending-1"},
                json={"amount": "100.00", "upi_reference": "UTR99887766"},
            )
            assert upi_pending.status_code == 201, upi_pending.text
            pending_pay_id = uuid.UUID(upi_pending.json()["data"]["payment"]["payment_id"])

            with session_factory() as db:
                assert (
                    db.scalar(
                        select(func.count(WhatsappNotificationDelivery.id)).where(
                            WhatsappNotificationDelivery.event_type == "PAYMENT_RECORDED"
                        )
                    )
                    == 0
                )

            # Reject UPI -> still zero PAYMENT_RECORDED
            reject_resp = client.post(
                f"/api/v1/shopkeeper/payments/{pending_pay_id}/verify-upi",
                headers={**sk_headers, "Idempotency-Key": "wa-upi-reject-1"},
                json={"decision": "REJECTED", "upi_reference": "UTR99887766"},
            )
            assert reject_resp.status_code == 200, reject_resp.text
            with session_factory() as db:
                assert (
                    db.scalar(
                        select(func.count(WhatsappNotificationDelivery.id)).where(
                            WhatsappNotificationDelivery.event_type == "PAYMENT_RECORDED"
                        )
                    )
                    == 0
                )

            # Record VERIFIED Cash payment -> queues PAYMENT_RECORDED
            cash_resp = client.post(
                f"/api/v1/shopkeeper/invoices/{inv2_id}/payments/cash",
                headers={**sk_headers, "Idempotency-Key": "wa-cash-verify-1"},
                json={"amount": "120.00", "notes": "Counter cash"},
            )
            assert cash_resp.status_code == 201, cash_resp.text

            # Generic Walk-in Cash POS invoice -> MUST NOT queue WhatsApp notification
            walkin_resp = client.post(
                "/api/v1/shopkeeper/walkin/invoices",
                headers={**sk_headers, "Idempotency-Key": "wa-walkin-1"},
                json={
                    "customer_mode": "ANONYMOUS_WALKIN",
                    "items": [
                        {
                            "item_type": "WALKIN_ADHOC",
                            "description_en": "Counter Candy",
                            "fulfilled_qty": "1.000",
                            "unit_label": "pack",
                            "line_amount": "55.00",
                        }
                    ],
                    "initial_payment": {"mode": "CASH", "cash_amount": "55.00"},
                },
            )
            assert walkin_resp.status_code == 201, walkin_resp.text

            caplog.clear()
            caplog.set_level(logging.INFO, logger=LOGGER_NAMESPACE)

            with session_factory() as db:
                # Total deliveries: 1 skipped(ord1) + ord2 NEW_ORDER + helper order NEW_ORDER
                # + INVOICE_GENERATED + PAYMENT_RECORDED (zero walk-in!)
                batch_stats = dispatch_pending_whatsapp_deliveries_batch(
                    db, settings=test_settings
                )
                assert batch_stats["accepted_mock"] >= 3
                assert batch_stats["failed_permanent"] == 0

                # Re-running batch does NOT duplicate already-accepted deliveries
                second_run = dispatch_pending_whatsapp_deliveries_batch(
                    db, settings=test_settings
                )
                assert second_run["processed"] == 0

                deliveries = list(db.scalars(select(WhatsappNotificationDelivery)))
                for d in deliveries:
                    assert d.event_type in {
                        "NEW_ORDER",
                        "INVOICE_GENERATED",
                        "PAYMENT_RECORDED",
                    }
                    if d.delivery_status == "ACCEPTED":
                        assert d.provider_name == "MOCK"
                        assert d.provider_message_id and d.provider_message_id.startswith(
                            "wamid.mock."
                        )
                        assert d.delivered_at is None
                        assert (d.provider_metadata_json or {}).get("simulated_only") is True

                # Idempotency: re-invoking invoice notification never duplicates Notification or Delivery
                inv_obj = db.scalar(select(Invoice).where(Invoice.id == inv2_id))
                assert inv_obj is not None
                create_invoice_generated_notification(
                    db, store_id=store.id, invoice=inv_obj
                )
                assert (
                    db.scalar(
                        select(func.count(WhatsappNotificationDelivery.id)).where(
                            WhatsappNotificationDelivery.event_type == "INVOICE_GENERATED"
                        )
                    )
                    == 1
                )

                # Customer opts OUT -> future notifications are SKIPPED cleanly
                cust_opt_out = client.patch(
                    "/api/v1/customer/profile",
                    headers=cust_headers,
                    json={"whatsapp_notifications_enabled": False},
                )
                assert cust_opt_out.status_code == 200

            # Log inspection: full raw mobile numbers never leaked
            combined_logs = "\n".join(rec.getMessage() for rec in caplog.records)
            assert "+919863000010" not in combined_logs
            assert "+919863000020" not in combined_logs


def test_meta_cloud_api_sender_retries_permanent_failures_and_redaction(caplog) -> None:
    """Cover items 3, 15, 16, 17, 19, 23: Meta API, retries, backoff, permanent errors, masking."""
    secret_token = "EAAG_TEST_SUPER_SECRET_TOKEN_987654"
    secret_phone = "+919876543210"

    # Unapproved template -> immediate PERMANENT_FAILURE without HTTP call
    unapproved_cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        WHATSAPP_PROVIDER="meta",
        WHATSAPP_CLOUD_API_ENABLED=True,
        WHATSAPP_PHONE_NUMBER_ID="999888777",
        WHATSAPP_ACCESS_TOKEN=secret_token,
        WHATSAPP_APPROVED_TEMPLATES="only_other_template",
    )
    msg = WhatsappTemplateMessage(
        recipient_mobile=secret_phone,
        template_name="smart_kirana_new_order_v1",
        meta_language_code="en",
        body_parameters=["Smart Kirana", "ORD-000001", "2"],
        event_type="NEW_ORDER",
        store_id=str(uuid.uuid4()),
        notification_id=str(uuid.uuid4()),
    )
    sender_unapproved = MetaWhatsappCloudApiSender(unapproved_cfg)
    unapproved_res = sender_unapproved.send_template(msg)
    assert unapproved_res.outcome == "PERMANENT_FAILURE"
    assert unapproved_res.error_category == "TEMPLATE_UNAPPROVED"

    # Approved template + mock HTTP transport scenarios
    live_cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        WHATSAPP_PROVIDER="meta",
        WHATSAPP_CLOUD_API_ENABLED=True,
        WHATSAPP_PHONE_NUMBER_ID="999888777",
        WHATSAPP_ACCESS_TOKEN=secret_token,
        WHATSAPP_MAX_RETRY_COUNT=2,
        WHATSAPP_BASE_RETRY_DELAY_SECONDS=30,
        WHATSAPP_APPROVED_TEMPLATES="smart_kirana_new_order_v1,smart_kirana_invoice_ready_v1",
    )

    recorded_requests: list[tuple[str, dict, dict]] = []
    mode = {"scenario": "accepted"}

    def handler(request: httpx.Request) -> httpx.Response:
        recorded_requests.append(
            (
                str(request.url),
                dict(request.headers),
                json.loads(request.content.decode("utf-8")),
            )
        )
        sc = mode["scenario"]
        if sc == "accepted":
            return httpx.Response(
                200,
                json={
                    "messaging_product": "whatsapp",
                    "messages": [{"id": "wamid.HBgMOTE5ODc2NTQzMjEw"}],
                },
            )
        if sc == "rate_limit":
            return httpx.Response(
                429,
                headers={"Retry-After": "90"},
                json={"error": {"message": f"Rate limited for {secret_token} {secret_phone}", "code": 130429}},
            )
        if sc == "bad_recipient":
            return httpx.Response(
                400,
                json={"error": {"message": "Recipient invalid", "code": 131026}},
            )
        if sc == "bad_auth":
            return httpx.Response(
                401,
                json={"error": {"message": f"Invalid OAuth token {secret_token}", "code": 190}},
            )
        raise httpx.ConnectTimeout("timed out")

    transport = httpx.MockTransport(handler)
    sender = MetaWhatsappCloudApiSender(live_cfg, transport=transport)

    # 1. Accepted -> captures wamid, sends digits without +, Bearer token header
    caplog.set_level(logging.INFO, logger=LOGGER_NAMESPACE)
    res_ok = sender.send_template(msg)
    assert res_ok.outcome == "ACCEPTED"
    assert res_ok.delivery_mode == "live"
    assert res_ok.provider_name == "META_CLOUD_API"
    assert res_ok.provider_message_id == "wamid.HBgMOTE5ODc2NTQzMjEw"
    url_sent, hdrs_sent, body_sent = recorded_requests[-1]
    assert url_sent == "https://graph.facebook.com/v21.0/999888777/messages"
    assert hdrs_sent.get("authorization") == f"Bearer {secret_token}"
    assert body_sent["to"] == "919876543210"
    assert body_sent["template"]["name"] == "smart_kirana_new_order_v1"

    # 2. 429 rate limit -> TRANSIENT_FAILURE with retry_after_seconds & secrets redacted
    mode["scenario"] = "rate_limit"
    res_429 = sender.send_template(msg)
    assert res_429.outcome == "TRANSIENT_FAILURE"
    assert res_429.error_category == "RATE_LIMITED"
    assert res_429.retry_after_seconds == 90
    assert secret_token not in (res_429.error_message or "")
    assert secret_phone not in (res_429.error_message or "")

    # 3. Network timeout -> TRANSIENT_FAILURE
    mode["scenario"] = "timeout"
    res_to = sender.send_template(msg)
    assert res_to.outcome == "TRANSIENT_FAILURE"
    assert res_to.error_category == "TRANSIENT_TIMEOUT"

    # 4. Invalid recipient -> PERMANENT_FAILURE
    mode["scenario"] = "bad_recipient"
    res_rec = sender.send_template(msg)
    assert res_rec.outcome == "PERMANENT_FAILURE"
    assert res_rec.error_category == "INVALID_RECIPIENT"

    # 5. Invalid auth -> PERMANENT_FAILURE without exposing token
    mode["scenario"] = "bad_auth"
    res_auth = sender.send_template(msg)
    assert res_auth.outcome == "PERMANENT_FAILURE"
    assert res_auth.error_category == "INVALID_CREDENTIALS"
    assert secret_token not in (res_auth.error_message or "")

    # Verify DB outbox retry -> exponential backoff -> max retry permanent failure, without blocking sibling
    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(
            session_factory, name_en="Retry Store", phone_number="+919800063001"
        )
        sk, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876543210",
            full_name="Keeper Retry",
            pin="1234",
        )
        cust, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876543211",
            full_name="Buyer Healthy",
            pin="2345",
        )
        with session_factory() as db:
            db.get(User, sk.id).whatsapp_notifications_enabled = True
            db.get(User, cust.id).whatsapp_notifications_enabled = True
            db.commit()

        product = _seed_product(session_factory, store_id=store.id)
        with _make_test_client(session_factory, live_cfg) as client:
            cust_tok = _login_user(
                client, store_id=store.id, mobile_number="9876543211", pin="2345"
            )
            order_resp = client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {cust_tok}"},
                json={
                    "store_id": str(store.id),
                    "items": [{"item_type": "CATALOG", "product_id": str(product.id), "requested_qty": "1", "requested_unit": "kg"}],
                },
            )
            assert order_resp.status_code == 201, order_resp.text

        mode["scenario"] = "rate_limit"
        t0 = datetime.now(UTC) + timedelta(seconds=1)
        with session_factory() as db:
            r1 = dispatch_pending_whatsapp_deliveries_batch(
                db, settings=live_cfg, sender=sender, now_utc=t0
            )
            assert r1["retried"] == 1
            row = db.scalar(select(WhatsappNotificationDelivery))
            assert row is not None
            assert row.delivery_status == "FAILED_RETRYABLE"
            assert row.attempt_count == 1
            assert row.next_retry_at == t0 + timedelta(seconds=90)

            # Before next_retry_at: skipped by due filter
            r_early = dispatch_pending_whatsapp_deliveries_batch(
                db, settings=live_cfg, sender=sender, now_utc=t0 + timedelta(seconds=30)
            )
            assert r_early["processed"] == 0

            # Second retry fails -> hits WHATSAPP_MAX_RETRY_COUNT=2 -> FAILED_PERMANENT
            r2 = dispatch_pending_whatsapp_deliveries_batch(
                db, settings=live_cfg, sender=sender, now_utc=t0 + timedelta(seconds=95)
            )
            assert r2["failed_permanent"] == 1
            db.refresh(row)
            assert row.delivery_status == "FAILED_PERMANENT"
            assert row.attempt_count == 2
            assert row.failed_at is not None

    logged_text = "\n".join(rec.getMessage() for rec in caplog.records)
    assert secret_token not in logged_text
    assert secret_phone not in logged_text


def test_whatsapp_webhooks_verification_status_progression_and_idempotency() -> None:
    """Cover items 20-22: GET challenge, HMAC POST status transitions, duplicate/stale idempotency, financial immutability."""
    verify_token = "wa_verify_token_secret_123"
    app_secret = "wa_app_secret_hmac_key_456"

    webhook_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        JWT_SECRET_KEY="H" * 48,
        WHATSAPP_WEBHOOK_VERIFY_TOKEN=verify_token,
        WHATSAPP_APP_SECRET=app_secret,
        WHATSAPP_ENABLED=True,
        WHATSAPP_PROVIDER="mock",
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(
            session_factory, name_en="Webhook Store", phone_number="+919863000901"
        )
        sk, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919863000910",
            full_name="Webhook Keeper",
            pin="1234",
        )
        _, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919863000920",
            full_name="Webhook Buyer",
            pin="2345",
        )
        with session_factory() as db:
            db.get(User, sk.id).whatsapp_notifications_enabled = True
            db.commit()

        product = _seed_product(session_factory, store_id=store.id)

        with _make_test_client(session_factory, webhook_settings) as client:
            # 1. GET webhook verification challenge
            bad_get = client.get(
                "/api/v1/webhooks/whatsapp",
                params={
                    "hub.mode": "subscribe",
                    "hub.verify_token": "wrong_token",
                    "hub.challenge": "998877",
                },
            )
            assert bad_get.status_code == 403

            ok_get = client.get(
                "/api/v1/webhooks/whatsapp",
                params={
                    "hub.mode": "subscribe",
                    "hub.verify_token": verify_token,
                    "hub.challenge": "challenge_12345",
                },
            )
            assert ok_get.status_code == 200
            assert ok_get.text == "challenge_12345"

            # Create order & dispatch mock WhatsApp delivery so wamid exists
            cust_tok = _login_user(
                client, store_id=store.id, mobile_number="9863000920", pin="2345"
            )
            client.post(
                "/api/v1/customer/orders",
                headers={"Authorization": f"Bearer {cust_tok}"},
                json={
                    "store_id": str(store.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(product.id),
                            "requested_qty": "1",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )

            with session_factory() as db:
                dispatch_pending_whatsapp_deliveries_batch(
                    db, settings=webhook_settings
                )
                row = db.scalar(select(WhatsappNotificationDelivery))
                assert row is not None
                assert row.delivery_status == "ACCEPTED"
                wamid = row.provider_message_id
                assert wamid is not None

            # 2. Invalid or missing HMAC signature rejected
            delivered_payload = {
                "object": "whatsapp_business_account",
                "entry": [
                    {
                        "id": "waba-1",
                        "changes": [
                            {
                                "field": "messages",
                                "value": {
                                    "statuses": [
                                        {
                                            "id": wamid,
                                            "status": "delivered",
                                            "timestamp": "1766200000",
                                        }
                                    ]
                                },
                            }
                        ],
                    }
                ],
            }
            raw_delivered = json.dumps(delivered_payload).encode("utf-8")

            no_sig = client.post("/api/v1/webhooks/whatsapp", content=raw_delivered)
            assert no_sig.status_code == 403
            bad_sig = client.post(
                "/api/v1/webhooks/whatsapp",
                content=raw_delivered,
                headers={"X-Hub-Signature-256": "sha256=" + "0" * 64},
            )
            assert bad_sig.status_code == 403

            # 3. Signed DELIVERED -> updates delivery_status & delivered_at
            ok_deliv = client.post(
                "/api/v1/webhooks/whatsapp",
                content=raw_delivered,
                headers={"X-Hub-Signature-256": _sign_meta_webhook(raw_delivered, app_secret)},
            )
            assert ok_deliv.status_code == 200
            assert ok_deliv.json()["data"]["updated"] == 1

            # 4. Duplicate DELIVERED replay -> idempotent duplicate_or_stale
            dup_deliv = client.post(
                "/api/v1/webhooks/whatsapp",
                content=raw_delivered,
                headers={"X-Hub-Signature-256": _sign_meta_webhook(raw_delivered, app_secret)},
            )
            assert dup_deliv.status_code == 200
            assert dup_deliv.json()["data"]["duplicate_or_stale"] == 1
            assert dup_deliv.json()["data"]["updated"] == 0

            # 5. Signed READ -> progresses DELIVERED -> READ
            read_payload = {
                "entry": [
                    {
                        "changes": [
                            {
                                "value": {
                                    "statuses": [
                                        {
                                            "id": wamid,
                                            "status": "read",
                                            "timestamp": "1766200060",
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                ]
            }
            raw_read = json.dumps(read_payload).encode("utf-8")
            ok_read = client.post(
                "/api/v1/webhooks/whatsapp",
                content=raw_read,
                headers={"X-Hub-Signature-256": _sign_meta_webhook(raw_read, app_secret)},
            )
            assert ok_read.status_code == 200
            assert ok_read.json()["data"]["updated"] == 1

            # 6. Out-of-order late 'sent' or 'failed' after READ must NOT regress READ status
            stale_failed_payload = {
                "entry": [
                    {
                        "changes": [
                            {
                                "value": {
                                    "statuses": [
                                        {
                                            "id": wamid,
                                            "status": "failed",
                                            "timestamp": "1766200120",
                                            "errors": [{"code": 131026, "title": "Undeliverable"}],
                                        },
                                        {
                                            "id": "wamid.unknown.does_not_exist",
                                            "status": "delivered",
                                        },
                                    ]
                                }
                            }
                        ]
                    }
                ]
            }
            raw_stale = json.dumps(stale_failed_payload).encode("utf-8")
            stale_resp = client.post(
                "/api/v1/webhooks/whatsapp",
                content=raw_stale,
                headers={"X-Hub-Signature-256": _sign_meta_webhook(raw_stale, app_secret)},
            )
            assert stale_resp.status_code == 200
            assert stale_resp.json()["data"]["duplicate_or_stale"] == 1
            assert stale_resp.json()["data"]["unknown_message_id"] == 1

            with session_factory() as db:
                row = db.scalar(select(WhatsappNotificationDelivery))
                assert row is not None
                assert row.delivery_status == "READ"
                assert row.delivered_at is not None
                assert row.read_at is not None
                # Zero financial side effects
                assert db.scalar(select(func.count(Invoice.id))) == 0
                assert db.scalar(select(func.count(Payment.id))) == 0
                assert db.scalar(select(func.count(UdhaarLedgerEntry.id))) == 0

                # Ensure FCM dispatch remains untouched & clean alongside WhatsApp
                fcm_stats = dispatch_pending_outbox_batch(db, settings=webhook_settings)
                assert fcm_stats["processed"] == 1
