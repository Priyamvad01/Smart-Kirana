"""Automated integration tests for Phase 61 Firebase Cloud Messaging (FCM) Integration."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
import json
import uuid

from pyasn1.codec.der.encoder import encode as der_encode
from pyasn1.type import univ
import httpx2 as httpx
import rsa
from sqlalchemy import func, select

from app.core.config import load_validated_settings
from app.models import (
    FcmDeviceToken,
    Invoice,
    Notification,
    NotificationOutbox,
    Order,
    Payment,
)
from app.services.fcm_outbox import (
    build_safe_fcm_push_payload,
    dispatch_pending_outbox_batch,
)
from app.services.fcm_sender import (
    FcmMessagePayload,
    FcmSendResult,
    GoogleFcmHttpV1Sender,
)
from app.services.notifications import (
    create_invoice_generated_notification,
    create_payment_recorded_notification,
)
from app.services.walkin_pos import clear_walkin_idempotency_cache
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)
from tests.test_shopkeeper_invoice_share import _create_reviewed_priced_invoice


def _generate_pkcs8_rsa_pem() -> str:
    _, priv = rsa.newkeys(512)
    pkcs1_der = priv.save_pkcs1("DER")
    seq = univ.Sequence()
    seq[0] = univ.Integer(0)
    alg = univ.Sequence()
    alg[0] = univ.ObjectIdentifier("1.2.840.113549.1.1.1")
    alg[1] = univ.Null()
    seq[1] = alg
    seq[2] = univ.OctetString(pkcs1_der)
    return rsa.pem.save_pem(der_encode(seq), "PRIVATE KEY").decode("ascii")


def _configure_store_upi(session_factory, *, store_id: uuid.UUID, upi_id: str) -> None:
    from app.models import Store

    with session_factory() as db:
        store = db.scalar(select(Store).where(Store.id == store_id))
        assert store is not None
        store.upi_id = upi_id
        store.upi_display_name = f"{store.name_en} UPI"
        db.commit()


def test_phase61_device_token_registration_refresh_deactivation_and_isolation(caplog) -> None:
    test_settings = load_validated_settings()
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store A", phone_number="+919800061001"
        )
        store_b = _seed_store(
            session_factory, name_en="Store B", phone_number="+919800061002"
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919861000001",
            full_name="Keeper A",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919861000002",
            full_name="Keeper B",
            pin="2345",
        )
        _, cust_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919861000003",
            full_name="Customer A",
            pin="3456",
        )
        assert cust_a is not None

        client = _make_test_client(session_factory, test_settings)
        shop_a_tok = _login_user(
            client, store_id=store_a.id, mobile_number="+919861000001", pin="1234"
        )
        shop_b_tok = _login_user(
            client, store_id=store_b.id, mobile_number="+919861000002", pin="2345"
        )
        cust_a_tok = _login_user(
            client, store_id=store_a.id, mobile_number="+919861000003", pin="3456"
        )

        raw_token_1 = "fcm_android_token_device_one_abcdef1234567890"
        raw_token_2 = "fcm_android_token_device_two_zyxwvu0987654321"
        raw_token_rotated = "fcm_android_token_rotated_new_mnopqr1122334455"

        # 1. Unauthorized rejected (401)
        assert (
            client.post(
                "/api/v1/notifications/device-tokens",
                json={"fcm_token": raw_token_1},
            ).status_code
            == 401
        )

        # 2. Extra client user_id / store_id rejected (422)
        assert (
            client.post(
                "/api/v1/notifications/device-tokens",
                headers={"Authorization": f"Bearer {cust_a_tok}"},
                json={"fcm_token": raw_token_1, "user_id": str(uuid.uuid4())},
            ).status_code
            == 422
        )

        # 3. Register first token -> 201, masked in response and logs
        reg1 = client.post(
            "/api/v1/notifications/device-tokens",
            headers={"Authorization": f"Bearer {cust_a_tok}"},
            json={"fcm_token": raw_token_1},
        )
        assert reg1.status_code == 201
        reg1_data = reg1.json()["data"]
        assert reg1_data["role"] == "CUSTOMER"
        assert reg1_data["store_id"] == str(store_a.id)
        assert reg1_data["is_active"] is True
        assert reg1_data["fcm_token_masked"] == "****34567890"
        assert raw_token_1 not in reg1.text
        assert raw_token_1 not in caplog.text

        # 4. Idempotent re-register -> 200 without duplicate row
        re_reg = client.post(
            "/api/v1/notifications/device-tokens",
            headers={"Authorization": f"Bearer {cust_a_tok}"},
            json={"fcm_token": raw_token_1},
        )
        assert re_reg.status_code == 200

        # 5. Multiple devices per user supported
        reg2 = client.post(
            "/api/v1/notifications/device-tokens",
            headers={"Authorization": f"Bearer {cust_a_tok}"},
            json={"fcm_token": raw_token_2},
        )
        assert reg2.status_code == 201

        # 6. Cross-user hijacking within Store A blocked (409)
        hijack_resp = client.post(
            "/api/v1/notifications/device-tokens",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
            json={"fcm_token": raw_token_1},
        )
        assert hijack_resp.status_code == 409
        assert hijack_resp.json()["error"]["code"] == "FCM_TOKEN_OWNED_BY_OTHER_USER"

        # 7. Cross-user unregister blocked (403) & Cross-store blocked (404)
        cross_user_unreg = client.post(
            "/api/v1/notifications/device-tokens/unregister",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
            json={"fcm_token": raw_token_1},
        )
        assert cross_user_unreg.status_code == 403

        cross_store_unreg = client.delete(
            "/api/v1/notifications/device-tokens",
            headers={"Authorization": f"Bearer {shop_b_tok}"},
            params={"fcm_token": raw_token_1},
        )
        assert cross_store_unreg.status_code == 404

        # 8. Refresh/rotate token deactivates previous_fcm_token & registers new one
        rotate_resp = client.post(
            "/api/v1/notifications/device-tokens",
            headers={"Authorization": f"Bearer {cust_a_tok}"},
            json={
                "fcm_token": raw_token_rotated,
                "previous_fcm_token": raw_token_1,
            },
        )
        assert rotate_resp.status_code == 201
        with session_factory() as db:
            old_row = db.scalar(
                select(FcmDeviceToken).where(FcmDeviceToken.fcm_token == raw_token_1)
            )
            new_row = db.scalar(
                select(FcmDeviceToken).where(FcmDeviceToken.fcm_token == raw_token_rotated)
            )
            assert old_row is not None and old_row.is_active is False
            assert new_row is not None and new_row.is_active is True

        # 9. Deactivate on logout & verify same-device handoff now allowed cleanly
        unreg_resp = client.post(
            "/api/v1/notifications/device-tokens/unregister",
            headers={"Authorization": f"Bearer {cust_a_tok}"},
            json={"fcm_token": raw_token_rotated},
        )
        assert unreg_resp.status_code == 200
        assert unreg_resp.json()["data"]["is_active"] is False

        handoff_resp = client.post(
            "/api/v1/notifications/device-tokens",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
            json={"fcm_token": raw_token_rotated},
        )
        assert handoff_resp.status_code == 200
        assert handoff_resp.json()["data"]["role"] == "SHOPKEEPER"
        assert handoff_resp.json()["data"]["is_active"] is True


def test_phase61_fcm_sender_mock_missing_creds_live_oauth_and_error_classification() -> None:
    msg = FcmMessagePayload(
        fcm_token="fcm_live_device_token_998877665544332211",
        title="Invoice Ready",
        body="Your invoice INV-000001 is ready.",
        data={
            "event_type": "INVOICE_GENERATED",
            "invoice_id": str(uuid.uuid4()),
            "invoice_number": "INV-000001",
        },
    )

    # 1. Mock mode when FCM_ENABLED=false
    mock_settings = load_validated_settings(FCM_ENABLED=False)
    mock_res = GoogleFcmHttpV1Sender(mock_settings).send(msg)
    assert mock_res.outcome == "SENT"
    assert mock_res.delivery_mode == "mock"

    # 2. Misconfigured live mode (validated at settings level or bad JSON at runtime)
    bad_cred_settings = load_validated_settings(
        FCM_ENABLED=True,
        FCM_PROJECT_ID="smart-kirana-test",
        FCM_CREDENTIALS_JSON="not-valid-json",
    )
    bad_res = GoogleFcmHttpV1Sender(bad_cred_settings).send(msg)
    assert bad_res.outcome == "PERMANENT_FAILURE"
    assert bad_res.error_code == "FCM_CONFIG_INVALID"

    # 3. Live mode with valid PKCS#8 RSA key & mocked httpx2 transport
    service_account = {
        "type": "service_account",
        "project_id": "smart-kirana-test",
        "client_email": "fcm-sender@smart-kirana-test.iam.gserviceaccount.com",
        "private_key": _generate_pkcs8_rsa_pem(),
        "token_uri": "https://oauth2.googleapis.com/token",
    }
    live_settings = load_validated_settings(
        FCM_ENABLED=True,
        FCM_PROJECT_ID="smart-kirana-test",
        FCM_CREDENTIALS_JSON=json.dumps(service_account),
    )

    captured_requests: list[tuple[str, str]] = []
    fcm_mode = {"kind": "ok"}

    def _handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        captured_requests.append((request.method, url))
        if url == "https://oauth2.googleapis.com/token":
            body_str = request.content.decode("utf-8")
            assert "jwt-bearer" in body_str
            return httpx.Response(200, json={"access_token": "oauth-tok-1", "expires_in": 3600})
        assert url == "https://fcm.googleapis.com/v1/projects/smart-kirana-test/messages:send"
        assert request.headers["Authorization"] == "Bearer oauth-tok-1"
        payload = json.loads(request.content.decode("utf-8"))
        assert payload["message"]["token"] == msg.fcm_token
        assert payload["message"]["android"]["priority"] == "HIGH"
        if fcm_mode["kind"] == "ok":
            return httpx.Response(200, json={"name": "projects/smart-kirana-test/messages/123"})
        if fcm_mode["kind"] == "unregistered":
            return httpx.Response(
                404,
                json={
                    "error": {
                        "code": 404,
                        "message": "Requested entity was not found.",
                        "status": "NOT_FOUND",
                        "details": [{"errorCode": "UNREGISTERED"}],
                    }
                },
            )
        return httpx.Response(
            503,
            json={"error": {"code": 503, "message": "Service unavailable", "status": "UNAVAILABLE"}},
        )

    mock_http = httpx.Client(transport=httpx.MockTransport(_handler))
    sender = GoogleFcmHttpV1Sender(live_settings, http_client=mock_http)

    ok_res = sender.send(msg)
    assert ok_res.outcome == "SENT"
    assert ok_res.delivery_mode == "live"
    assert ok_res.provider_message_id == "projects/smart-kirana-test/messages/123"

    fcm_mode["kind"] = "unregistered"
    unreg_res = sender.send(msg)
    assert unreg_res.outcome == "INVALID_TOKEN"
    assert unreg_res.error_code == "UNREGISTERED"

    fcm_mode["kind"] = "transient"
    trans_res = sender.send(msg)
    assert trans_res.outcome == "TRANSIENT_FAILURE"


def test_phase61_event_triggers_targeting_exclusion_retry_and_duplicate_prevention() -> None:
    clear_walkin_idempotency_cache()
    test_settings = load_validated_settings(
        FCM_ENABLED=False,
        FCM_MAX_RETRY_COUNT=3,
        FCM_BASE_RETRY_DELAY_SECONDS=10,
    )
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory, name_en="Store Alpha", phone_number="+919800061101"
        )
        store_b = _seed_store(
            session_factory, name_en="Store Beta", phone_number="+919800061102"
        )
        _configure_store_upi(session_factory, store_id=store_a.id, upi_id="alpha@upi")

        shop_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919861100001",
            full_name="Keeper A",
            pin="1234",
        )
        shop_b, _ = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919861200001",
            full_name="Keeper B",
            pin="2345",
        )
        cust_user_a, cust_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919861100002",
            full_name="Ramesh",
            pin="3456",
        )
        assert cust_a is not None
        prod_a = _seed_product(session_factory, store_id=store_a.id)

        client = _make_test_client(session_factory, test_settings)
        shop_a_tok = _login_user(
            client, store_id=store_a.id, mobile_number="+919861100001", pin="1234"
        )
        shop_b_tok = _login_user(
            client, store_id=store_b.id, mobile_number="+919861200001", pin="2345"
        )
        cust_a_tok = _login_user(
            client, store_id=store_a.id, mobile_number="+919861100002", pin="3456"
        )

        # Register device tokens for Keeper A, Keeper B, and Customer A
        tok_shop_a = "fcm_token_keeper_alpha_000111222333"
        tok_shop_b = "fcm_token_keeper_beta_000444555666"
        tok_cust_a = "fcm_token_cust_alpha_000777888999"
        assert (
            client.post(
                "/api/v1/notifications/device-tokens",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
                json={"fcm_token": tok_shop_a},
            ).status_code
            == 201
        )
        assert (
            client.post(
                "/api/v1/notifications/device-tokens",
                headers={"Authorization": f"Bearer {shop_b_tok}"},
                json={"fcm_token": tok_shop_b},
            ).status_code
            == 201
        )
        assert (
            client.post(
                "/api/v1/notifications/device-tokens",
                headers={"Authorization": f"Bearer {cust_a_tok}"},
                json={"fcm_token": tok_cust_a},
            ).status_code
            == 201
        )

        # 1. Customer places order -> NEW_ORDER queued targeting Keeper A (not Keeper B),
        # and invoice generation queues INVOICE_GENERATED targeting Customer A.
        order_id, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_a_tok,
            shop_a_token=shop_a_tok,
            prod_a=prod_a,
        )

        # Duplicate invoice/payment notification creation helper check
        with session_factory() as db:
            inv_row = db.scalar(select(Invoice).where(Invoice.id == uuid.UUID(invoice_id)))
            assert inv_row is not None
            create_invoice_generated_notification(db, store_id=store_a.id, invoice=inv_row)
            db.commit()
            inv_notif_count = db.scalar(
                select(func.count(Notification.id)).where(
                    Notification.notification_type == "INVOICE_GENERATED",
                    Notification.reference_id == inv_row.id,
                )
            )
            assert inv_notif_count == 1

        # 2. PENDING UPI claim & REJECTED UPI claim MUST NOT create PAYMENT_RECORDED
        upi_claim = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/upi-claim",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
            json={"amount": "100.00", "upi_reference": "UTR111222333"},
        )
        assert upi_claim.status_code == 201
        pending_pay_id = upi_claim.json()["data"]["payment"]["payment_id"]

        with session_factory() as db:
            assert (
                db.scalar(
                    select(func.count(Notification.id)).where(
                        Notification.notification_type == "PAYMENT_RECORDED"
                    )
                )
                == 0
            )

        assert (
            client.post(
                f"/api/v1/shopkeeper/payments/{pending_pay_id}/verify-upi",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
                json={"decision": "REJECTED"},
            ).status_code
            == 200
        )
        with session_factory() as db:
            assert (
                db.scalar(
                    select(func.count(Notification.id)).where(
                        Notification.notification_type == "PAYMENT_RECORDED"
                    )
                )
                == 0
            )

        # 3. Verified Cash payment DOES create PAYMENT_RECORDED targeting Customer A
        cash_resp = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
            json={"amount": "50.00", "notes": "Counter cash"},
        )
        assert cash_resp.status_code == 201
        cash_pay_id = cash_resp.json()["data"]["recorded_payment"]["payment_id"]

        # 4. Verified UPI claim DOES create PAYMENT_RECORDED targeting Customer A
        upi_claim2 = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/upi-claim",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
            json={"amount": "75.50", "upi_reference": "UTR444555666"},
        )
        assert upi_claim2.status_code == 201
        upi_pay2_id = upi_claim2.json()["data"]["payment"]["payment_id"]
        assert (
            client.post(
                f"/api/v1/shopkeeper/payments/{upi_pay2_id}/verify-upi",
                headers={"Authorization": f"Bearer {shop_a_tok}"},
                json={"decision": "VERIFIED", "upi_reference": "UTR444555666"},
            ).status_code
            == 200
        )

        # 5. Anonymous Walk-in Cash bill MUST create ZERO notifications or outbox rows
        before_notif_total = 0
        with session_factory() as db:
            before_notif_total = int(db.scalar(select(func.count(Notification.id))) or 0)
            assert before_notif_total == 4  # 1 NEW_ORDER + 1 INVOICE_GENERATED + 2 PAYMENT_RECORDED

        anon_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": [
                    {
                        "item_type": "WALKIN_ADHOC",
                        "description_en": "Counter Candy",
                        "fulfilled_qty": "1.000",
                        "unit_label": "pack",
                        "line_amount": "20.00",
                    }
                ],
                "initial_payment": {"mode": "CASH", "cash_amount": "20.00"},
            },
        )
        assert anon_resp.status_code == 201
        with session_factory() as db:
            assert int(db.scalar(select(func.count(Notification.id))) or 0) == 4
            assert int(db.scalar(select(func.count(NotificationOutbox.id))) or 0) == 4

        # 6. Registered Walk-in Invoice + immediate Cash creates both INVOICE_GENERATED & PAYMENT_RECORDED
        reg_walkin = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={"Authorization": f"Bearer {shop_a_tok}"},
            json={
                "customer_mode": "REGISTERED",
                "customer_id": str(cust_a.id),
                "items": [
                    {
                        "item_type": "WALKIN_ADHOC",
                        "description_en": "Walkin Tea",
                        "fulfilled_qty": "1.000",
                        "unit_label": "packet",
                        "line_amount": "80.00",
                    }
                ],
                "initial_payment": {"mode": "CASH", "cash_amount": "80.00"},
            },
        )
        assert reg_walkin.status_code == 201

        # 7. Test transient failure retry + permanent failure + invalid token deactivation + mock delivery
        delivered: list[FcmMessagePayload] = []

        class _TransientThenInvalidSender:
            def __init__(self) -> None:
                self.calls = 0

            def send(self, message: FcmMessagePayload) -> FcmSendResult:
                self.calls += 1
                delivered.append(message)
                # Verify zero secrets / PIN / OTP in push payload
                assert "1234" not in json.dumps(message.data)
                assert "3456" not in json.dumps(message.data)
                if message.fcm_token == tok_shop_a and self.calls == 1:
                    return FcmSendResult(
                        outcome="TRANSIENT_FAILURE",
                        delivery_mode="live",
                        error_code="UNAVAILABLE",
                        error_message="FCM temporarily unavailable",
                    )
                if message.fcm_token == tok_shop_a and self.calls >= 2:
                    return FcmSendResult(
                        outcome="SENT",
                        delivery_mode="live",
                        provider_message_id="msg-keeper-ok",
                    )
                return FcmSendResult(
                    outcome="SENT",
                    delivery_mode="mock",
                    provider_message_id="mock-ok",
                )

        stub_sender = _TransientThenInvalidSender()
        with session_factory() as db:
            pass1 = dispatch_pending_outbox_batch(
                db, settings=test_settings, sender=stub_sender
            )
            assert pass1["processed"] == 6
            assert pass1["retried"] == 1
            assert pass1["sent_mock"] == 5

            # Keeper B's token NEVER received any Store A notification
            assert all(m.fcm_token != tok_shop_b for m in delivered)

            # Retry pass after backoff elapsed -> NEW_ORDER delivers on retry
            future_time = datetime.now(UTC) + timedelta(minutes=2)
            pass2 = dispatch_pending_outbox_batch(
                db, settings=test_settings, sender=stub_sender, now_utc=future_time
            )
            assert pass2["processed"] == 1
            assert pass2["sent_live"] == 1

            # Already-SENT rows are NOT re-dispatched (duplicate prevention)
            pass3 = dispatch_pending_outbox_batch(
                db, settings=test_settings, sender=stub_sender, now_utc=future_time
            )
            assert pass3["processed"] == 0

            # Test INVALID_TOKEN deactivates offending token permanently
            inv_row = db.scalar(select(Invoice).where(Invoice.id == uuid.UUID(invoice_id)))
            assert inv_row is not None
            # Create a fresh outbox row for testing invalid token (using another invoice or payment)
            cash_pay_row = db.scalar(
                select(Payment).where(Payment.id == uuid.UUID(cash_pay_id))
            )
            assert cash_pay_row is not None
            # Reset one outbox row to PENDING & simulate INVALID_TOKEN response
            outbox_reset = db.scalar(
                select(NotificationOutbox).where(
                    NotificationOutbox.event_type == "PAYMENT_RECORDED"
                )
            )
            assert outbox_reset is not None
            outbox_reset.delivery_status = "PENDING"
            outbox_reset.retry_count = 0
            db.commit()

            class _InvalidTokenSender:
                def send(self, message: FcmMessagePayload) -> FcmSendResult:
                    return FcmSendResult(
                        outcome="INVALID_TOKEN",
                        delivery_mode="live",
                        error_code="UNREGISTERED",
                    )

            pass4 = dispatch_pending_outbox_batch(
                db, settings=test_settings, sender=_InvalidTokenSender()
            )
            assert pass4["tokens_deactivated"] == 1
            assert pass4["failed_permanent"] == 1

            cust_token_row = db.scalar(
                select(FcmDeviceToken).where(FcmDeviceToken.fcm_token == tok_cust_a)
            )
            assert cust_token_row is not None and cust_token_row.is_active is False
            assert build_safe_fcm_push_payload(
                token_value=tok_shop_a,
                notification=db.scalar(
                    select(Notification).where(Notification.notification_type == "NEW_ORDER")
                ),
                outbox_entry=db.scalar(
                    select(NotificationOutbox).where(
                        NotificationOutbox.event_type == "NEW_ORDER"
                    )
                ),
                preferred_language="hi",
            ).title.startswith("नया ऑर्डर")
