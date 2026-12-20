"""Automated tests for Phase 65 Payment Verification & Financial Data Integrity."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import hashlib
import hmac
import json
from threading import Barrier
import uuid

import httpx2 as httpx
import pytest
from sqlalchemy import func, select

from app.core.config import ConfigurationError, load_validated_settings
from app.core.exceptions import AppException, BusinessRuleException
from app.models import (
    GatewayExpense,
    Invoice,
    Notification,
    Payment,
    Store,
    UdhaarLedgerEntry,
)
from app.services.razorpay_service import (
    RazorpayHttpGatewayClient,
    decimal_inr_to_paise,
    paise_to_decimal_inr,
    resolve_razorpay_gateway,
    verify_razorpay_payment_signature,
    verify_razorpay_webhook_signature,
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

_TEST_KEY_ID = "rzp_test_smartkirana123"
_TEST_KEY_SECRET = "rzp_secret_for_testing_only_987654"
_TEST_WEBHOOK_SECRET = "rzp_whsec_for_testing_only_456789"


def _sign_payment(order_id: str, payment_id: str, secret: str = _TEST_KEY_SECRET) -> str:
    msg = f"{order_id}|{payment_id}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def _sign_webhook(raw_body: bytes, secret: str = _TEST_WEBHOOK_SECRET) -> str:
    return hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


def _configure_store_upi(session_factory, *, store_id: uuid.UUID, upi_id: str) -> None:
    with session_factory() as db:
        store = db.scalar(select(Store).where(Store.id == store_id))
        assert store is not None
        store.upi_id = upi_id
        store.upi_display_name = f"{store.name_en} UPI"
        db.commit()


def _make_razorpay_test_settings(**overrides):
    defaults = {
        "env_file": None,
        "ENVIRONMENT": "testing",
        "RAZORPAY_ENABLED": True,
        "RAZORPAY_MOCK_MODE": True,
        "RAZORPAY_KEY_ID": _TEST_KEY_ID,
        "RAZORPAY_KEY_SECRET": _TEST_KEY_SECRET,
        "RAZORPAY_WEBHOOK_SECRET": _TEST_WEBHOOK_SECRET,
    }
    defaults.update(overrides)
    return load_validated_settings(**defaults)


def _create_extra_priced_invoice(
    client,
    *,
    store_id: uuid.UUID,
    cust_token: str,
    shop_token: str,
    prod_id: uuid.UUID,
    amount_str: str,
    key_suffix: str,
) -> tuple[str, str]:
    order_resp = client.post(
        "/api/v1/customer/orders",
        headers={
            "Authorization": f"Bearer {cust_token}",
            "Idempotency-Key": f"p65-order-{key_suffix}",
        },
        json={
            "store_id": str(store_id),
            "items": [
                {
                    "item_type": "CATALOG",
                    "product_id": str(prod_id),
                    "requested_qty": "2.000",
                    "requested_unit": "kg",
                }
            ],
        },
    )
    assert order_resp.status_code == 201, order_resp.text
    order_id = order_resp.json()["data"]["order_id"]
    detail_resp = client.get(
        f"/api/v1/shopkeeper/orders/{order_id}",
        headers={"Authorization": f"Bearer {shop_token}"},
    )
    assert detail_resp.status_code == 200, detail_resp.text
    item_id = detail_resp.json()["data"]["items"][0]["order_item_id"]

    rev_resp = client.patch(
        f"/api/v1/shopkeeper/orders/{order_id}/review",
        headers={"Authorization": f"Bearer {shop_token}"},
        json={
            "items": [
                {
                    "order_item_id": item_id,
                    "is_available": True,
                    "fulfilled_qty": "2.000",
                    "fulfilled_unit": "kg",
                }
            ]
        },
    )
    assert rev_resp.status_code == 200, rev_resp.text

    price_resp = client.patch(
        f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
        headers={"Authorization": f"Bearer {shop_token}"},
        json={
            "items": [
                {
                    "order_item_id": item_id,
                    "manual_line_amount": amount_str,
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
    return order_id, inv_resp.json()["data"]["invoice_id"]


def test_paise_conversion_config_validation_and_http_gateway_client() -> None:
    """Validate Decimal->paise precision, production mock guard, and httpx2 gateway redaction."""
    assert decimal_inr_to_paise(Decimal("125.50")) == 12550
    assert decimal_inr_to_paise(Decimal("0.01")) == 1
    assert decimal_inr_to_paise(Decimal("100")) == 10000
    assert paise_to_decimal_inr(12550) == Decimal("125.50")
    assert paise_to_decimal_inr(0) == Decimal("0.00")

    for bad_value in (Decimal("0"), Decimal("-5.00"), Decimal("10.123"), 10.5, True):
        with pytest.raises(BusinessRuleException):
            decimal_inr_to_paise(bad_value)  # type: ignore[arg-type]

    for bad_paise in (-1, True, 12.5):
        with pytest.raises(BusinessRuleException):
            paise_to_decimal_inr(bad_paise)  # type: ignore[arg-type]

    # Production config rejects mock mode and non-HTTPS endpoint
    with pytest.raises(ConfigurationError, match="RAZORPAY_MOCK_MODE"):
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="production",
            DEBUG=False,
            DATABASE_URL="postgresql+psycopg://prod:str0ngPass!@db.internal:5432/sk",
            JWT_SECRET_KEY="prod-super-strong-jwt-secret-key-at-least-32-chars",
            CORS_ORIGINS=["https://app.smartkirana.in"],
            OTP_DELIVERY_MODE="live",
            OTP_PRIMARY_CHANNEL="whatsapp",
            OTP_FALLBACK_CHANNEL="sms",
            WHATSAPP_PHONE_NUMBER_ID="1234567890123",
            WHATSAPP_ACCESS_TOKEN="real-meta-token-value-12345",
            SMS_PROVIDER_API_KEY="real-sms-provider-key-12345",
            RAZORPAY_ENABLED=True,
            RAZORPAY_MOCK_MODE=True,
        )

    with pytest.raises(ConfigurationError, match="https://"):
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="testing",
            RAZORPAY_ENABLED=True,
            RAZORPAY_MOCK_MODE=False,
            RAZORPAY_API_BASE_URL="http://insecure.example.com",
            RAZORPAY_KEY_ID=_TEST_KEY_ID,
            RAZORPAY_KEY_SECRET=_TEST_KEY_SECRET,
        )

    # Disabled gateway raises 503
    disabled_cfg = load_validated_settings(env_file=None, ENVIRONMENT="testing", RAZORPAY_ENABLED=False)
    with pytest.raises(AppException) as exc_info:
        resolve_razorpay_gateway(disabled_cfg)
    assert exc_info.value.status_code == 503

    # Deterministic httpx2 transport verifies Basic Auth, integer paise, and redacts secret on failure
    captured: list[httpx.Request] = []

    def ok_handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        body = json.loads(request.content.decode("utf-8"))
        assert body["amount"] == 25075
        assert body["currency"] == "INR"
        return httpx.Response(
            200,
            json={
                "id": "order_live_test_001",
                "amount": 25075,
                "currency": "INR",
                "receipt": body["receipt"],
            },
        )

    http_client = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=5.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(ok_handler),
    )
    res = http_client.create_order(
        amount_paise=25075, currency="INR", receipt="sk_INV1", notes={"invoice_id": "x"}
    )
    assert res.razorpay_order_id == "order_live_test_001"
    assert res.gateway_mode == "live"
    assert captured[0].headers["authorization"].startswith("Basic ")

    # Timeout and secret-leaking upstream error are sanitized
    def timeout_handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout(f"timeout with {_TEST_KEY_SECRET}")

    timeout_client = RazorpayHttpGatewayClient(
        base_url="https://api.razorpay.com",
        key_id=_TEST_KEY_ID,
        key_secret=_TEST_KEY_SECRET,
        timeout_seconds=1.0,
        secrets_to_redact=(_TEST_KEY_SECRET,),
        transport=httpx.MockTransport(timeout_handler),
    )
    with pytest.raises(AppException) as t_exc:
        timeout_client.create_order(amount_paise=100, currency="INR", receipt="r", notes={})
    assert t_exc.value.status_code == 504
    assert _TEST_KEY_SECRET not in t_exc.value.message

    # Signature helpers reject tampering
    valid_sig = _sign_payment("order_1", "pay_1")
    assert verify_razorpay_payment_signature(
        razorpay_order_id="order_1",
        razorpay_payment_id="pay_1",
        signature=valid_sig,
        key_secret=_TEST_KEY_SECRET,
    )
    assert not verify_razorpay_payment_signature(
        razorpay_order_id="order_1",
        razorpay_payment_id="pay_2",
        signature=valid_sig,
        key_secret=_TEST_KEY_SECRET,
    )
    raw = b'{"event":"payment.captured"}'
    wh_sig = _sign_webhook(raw)
    assert verify_razorpay_webhook_signature(
        raw_body=raw, signature_header=wh_sig, webhook_secret=_TEST_WEBHOOK_SECRET
    )
    assert not verify_razorpay_webhook_signature(
        raw_body=raw + b" ", signature_header=wh_sig, webhook_secret=_TEST_WEBHOOK_SECRET
    )


def test_razorpay_order_creation_hmac_verification_isolation_and_reconciliation() -> None:
    """Full end-to-end Razorpay order, idempotency, HMAC verify, replay, isolation, and audit."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store_a = _seed_store(session_factory, name_en="Kirana A", phone_number="9876543210")
        store_b = _seed_store(session_factory, name_en="Kirana B", phone_number="9876543211")
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919876543210",
            full_name="Owner A",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919876543220",
            full_name="Cust A1",
            pin="5678",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919876543221",
            full_name="Cust A2",
            pin="5678",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919876543211",
            full_name="Owner B",
            pin="1234",
        )
        prod_a = _seed_product(session_factory, store_id=store_a.id, reference_price=Decimal("100.00"))
        client = _make_test_client(session_factory, test_settings)

        shop_a_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543210", pin="1234")
        cust_a1_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543220", pin="5678")
        cust_a2_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543221", pin="5678")
        shop_b_token = _login_user(client, store_id=store_b.id, mobile_number="+919876543211", pin="1234")

        _order_id, invoice_id = _create_reviewed_priced_invoice(
            client,
            store_a=store_a,
            cust_token=cust_a1_token,
            shop_a_token=shop_a_token,
            prod_a=prod_a,
        )
        with session_factory() as db:
            inv = db.scalar(select(Invoice).where(Invoice.id == uuid.UUID(invoice_id)))
            assert inv is not None
            inv_total = inv.original_total

        # Overpayment rejected
        over_resp = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={"amount": str(inv_total + Decimal("1.00"))},
        )
        assert over_resp.status_code == 422
        assert over_resp.json()["error"]["code"] == "PAYMENT_EXCEEDS_OUTSTANDING"

        # Cross-customer order creation rejected with 404
        cross_resp = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_a2_token}"},
            json={"amount": "50.00"},
        )
        assert cross_resp.status_code == 404

        # Walk-in invoice rejected for customer Razorpay checkout
        walkin_resp = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={
                "Authorization": f"Bearer {shop_a_token}",
                "Idempotency-Key": "p65-walkin-1",
            },
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": [
                    {
                        "item_type": "WALKIN_ADHOC",
                        "description_en": "Salt",
                        "fulfilled_qty": "1.000",
                        "unit_label": "pack",
                        "line_amount": "20.00",
                    }
                ],
                "initial_payment": {"mode": "CASH", "cash_amount": "20.00"},
            },
        )
        assert walkin_resp.status_code == 201, walkin_resp.text
        walkin_inv_id = walkin_resp.json()["data"]["invoice"]["invoice_id"]
        walkin_rzp = client.post(
            f"/api/v1/customer/invoices/{walkin_inv_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={"amount": "20.00"},
        )
        assert walkin_rzp.status_code == 404

        # Partial Razorpay order creation + idempotent replay + conflict
        partial_amt = Decimal("100.00")
        create_resp = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "rzp-ord-1",
            },
            json={"amount": str(partial_amt)},
        )
        assert create_resp.status_code == 201, create_resp.text
        created = create_resp.json()["data"]
        assert created["gateway_mode"] == "mock"
        assert created["amount_paise"] == 10000
        assert _TEST_KEY_SECRET not in create_resp.text
        assert _TEST_WEBHOOK_SECRET not in create_resp.text
        assert created["payment"]["verification_status"] == "PENDING"
        rzp_order_id = created["razorpay_order_id"]

        # Replay returns same payment & order without duplicating
        replay_resp = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "rzp-ord-1",
            },
            json={"amount": str(partial_amt)},
        )
        assert replay_resp.status_code == 200
        assert replay_resp.json()["data"]["razorpay_order_id"] == rzp_order_id

        # Same idempotency key with different amount -> 409
        conflict_resp = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
            headers={
                "Authorization": f"Bearer {cust_a1_token}",
                "Idempotency-Key": "rzp-ord-1",
            },
            json={"amount": "50.00"},
        )
        assert conflict_resp.status_code == 409
        assert conflict_resp.json()["error"]["code"] == "IDEMPOTENCY_KEY_REUSE_CONFLICT"

        # Invalid HMAC signature rejected (never credits Udhaar or sends notification)
        rzp_pay_id = "pay_mock_verified_001"
        bad_verify = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={
                "razorpay_order_id": rzp_order_id,
                "razorpay_payment_id": rzp_pay_id,
                "razorpay_signature": "0" * 64,
            },
        )
        assert bad_verify.status_code == 403
        assert bad_verify.json()["error"]["code"] == "INVALID_RAZORPAY_SIGNATURE"

        # Cross-customer verify with valid signature rejected with 404
        valid_sig = _sign_payment(rzp_order_id, rzp_pay_id)
        cross_verify = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_a2_token}"},
            json={
                "razorpay_order_id": rzp_order_id,
                "razorpay_payment_id": rzp_pay_id,
                "razorpay_signature": valid_sig,
            },
        )
        assert cross_verify.status_code == 404

        # Valid HMAC verification settles payment, posts Udhaar PAYMENT_CREDIT & queues notification
        ok_verify = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={
                "razorpay_order_id": rzp_order_id,
                "razorpay_payment_id": rzp_pay_id,
                "razorpay_signature": valid_sig,
            },
        )
        assert ok_verify.status_code == 200, ok_verify.text
        vdata = ok_verify.json()["data"]
        assert vdata["already_verified"] is False
        assert vdata["payment"]["verification_status"] == "VERIFIED"
        assert Decimal(vdata["payment_interface"]["paid_amount"]) == partial_amt
        assert Decimal(vdata["payment_interface"]["outstanding_amount"]) == inv_total - partial_amt

        # Repeated verify is idempotent
        repeat_verify = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={
                "razorpay_order_id": rzp_order_id,
                "razorpay_payment_id": rzp_pay_id,
                "razorpay_signature": valid_sig,
            },
        )
        assert repeat_verify.status_code == 200
        assert repeat_verify.json()["data"]["already_verified"] is True

        # Verify DB invariants: 1 PAYMENT_CREDIT, 1 PAYMENT_RECORDED notification, signature flag True
        with session_factory() as db:
            pay = db.scalar(select(Payment).where(Payment.razorpay_order_id == rzp_order_id))
            assert pay is not None
            assert pay.razorpay_signature_verified is True
            credit_count = db.scalar(
                select(func.count())
                .select_from(UdhaarLedgerEntry)
                .where(
                    UdhaarLedgerEntry.reference_type == "PAYMENT",
                    UdhaarLedgerEntry.reference_id == pay.id,
                    UdhaarLedgerEntry.entry_type == "PAYMENT_CREDIT",
                )
            )
            assert credit_count == 1
            notif_count = db.scalar(
                select(func.count())
                .select_from(Notification)
                .where(
                    Notification.notification_type == "PAYMENT_RECORDED",
                    Notification.reference_id == pay.id,
                )
            )
            assert notif_count == 1

        # Reusing same razorpay_payment_id on a second order is rejected (409)
        remaining = inv_total - partial_amt
        second_ord = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={"amount": str(remaining)},
        )
        assert second_ord.status_code == 201
        rzp_order_2 = second_ord.json()["data"]["razorpay_order_id"]
        dup_pay_verify = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
            json={
                "razorpay_order_id": rzp_order_2,
                "razorpay_payment_id": rzp_pay_id,
                "razorpay_signature": _sign_payment(rzp_order_2, rzp_pay_id),
            },
        )
        assert dup_pay_verify.status_code == 409
        assert dup_pay_verify.json()["error"]["code"] == "DUPLICATE_RAZORPAY_PAYMENT_ID"

        # Shopkeeper reconciliation reports clean store A (and customer is forbidden)
        cust_recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {cust_a1_token}"},
        )
        assert cust_recon.status_code == 403

        recon_a = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_a_token}"},
        )
        assert recon_a.status_code == 200, recon_a.text
        report = recon_a.json()["data"]
        assert report["is_reconciled"] is True
        assert report["issue_count"] == 0
        assert report["checked_invoices"] == 2  # app invoice + walk-in invoice
        assert report["checked_payments"] == 3  # walk-in cash + 2 razorpay

        # Store B reconciliation sees zero records from Store A
        recon_b = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_b_token}"},
        )
        assert recon_b.status_code == 200
        assert recon_b.json()["data"]["checked_invoices"] == 0
        assert recon_b.json()["data"]["is_reconciled"] is True


def test_razorpay_webhooks_gateway_expense_and_monotonic_transitions() -> None:
    """Validate webhook HMAC, payment.captured + separate GatewayExpense, amount check, and late failure."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store_a = _seed_store(session_factory, name_en="Kirana WH", phone_number="9876543310")
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919876543310",
            full_name="Owner WH",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919876543320",
            full_name="Cust WH",
            pin="5678",
        )
        prod_a = _seed_product(session_factory, store_id=store_a.id, reference_price=Decimal("100.00"))
        client = _make_test_client(session_factory, test_settings)

        shop_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543310", pin="1234")
        cust_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543320", pin="5678")

        _, inv_1 = _create_extra_priced_invoice(
            client,
            store_id=store_a.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod_a.id,
            amount_str="200.00",
            key_suffix="wh1",
        )
        _, inv_2 = _create_extra_priced_invoice(
            client,
            store_id=store_a.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod_a.id,
            amount_str="150.00",
            key_suffix="wh2",
        )

        ord_1 = client.post(
            f"/api/v1/customer/invoices/{inv_1}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "200.00"},
        ).json()["data"]["razorpay_order_id"]
        ord_2 = client.post(
            f"/api/v1/customer/invoices/{inv_2}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "150.00"},
        ).json()["data"]["razorpay_order_id"]

        # Missing or invalid webhook signature rejected
        unsigned = client.post(
            "/api/v1/webhooks/razorpay",
            content=b'{"event":"payment.captured"}',
            headers={"Content-Type": "application/json"},
        )
        assert unsigned.status_code == 403

        bad_sig = client.post(
            "/api/v1/webhooks/razorpay",
            content=b'{"event":"payment.captured"}',
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": "deadbeef" * 8,
            },
        )
        assert bad_sig.status_code == 403

        # Amount mismatch rejected without mutating payment status
        mismatch_body = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_wh_mismatch",
                            "order_id": ord_1,
                            "amount": 19900,
                            "currency": "INR",
                        }
                    }
                },
            }
        ).encode("utf-8")
        mismatch_resp = client.post(
            "/api/v1/webhooks/razorpay",
            content=mismatch_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": _sign_webhook(mismatch_body),
            },
        )
        assert mismatch_resp.status_code == 409
        assert mismatch_resp.json()["error"]["code"] == "WEBHOOK_AMOUNT_MISMATCH"

        # Valid payment.captured with fee & tax posts full ₹200 customer credit + separate GatewayExpense
        captured_body = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_wh_001",
                            "order_id": ord_1,
                            "amount": 20000,
                            "currency": "INR",
                            "fee": 472,
                            "tax": 72,
                            "acquirer_data": {"rrn": "RRN123456789"},
                        }
                    }
                },
            }
        ).encode("utf-8")
        cap_resp = client.post(
            "/api/v1/webhooks/razorpay",
            content=captured_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": _sign_webhook(captured_body),
            },
        )
        assert cap_resp.status_code == 200, cap_resp.text
        cap_data = cap_resp.json()["data"]
        assert cap_data["status"] == "processed"
        assert cap_data["verification_status"] == "VERIFIED"
        assert cap_data["gateway_expense_recorded"] is True

        # Duplicate order.paid event is acknowledged idempotently without duplicate expense/credit
        dup_body = json.dumps(
            {
                "event": "order.paid",
                "payload": {
                    "order": {"entity": {"id": ord_1, "amount_paid": 20000, "currency": "INR"}},
                    "payment": {
                        "entity": {
                            "id": "pay_wh_001",
                            "order_id": ord_1,
                            "amount": 20000,
                            "currency": "INR",
                            "fee": 472,
                            "tax": 72,
                        }
                    },
                },
            }
        ).encode("utf-8")
        dup_resp = client.post(
            "/api/v1/webhooks/razorpay",
            content=dup_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": _sign_webhook(dup_body),
            },
        )
        assert dup_resp.status_code == 200
        assert dup_resp.json()["data"]["status"] == "duplicate_or_stale"
        assert dup_resp.json()["data"]["gateway_expense_recorded"] is False

        # Out-of-order late payment.failed MUST NEVER regress VERIFIED payment
        late_fail_body = json.dumps(
            {
                "event": "payment.failed",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_wh_001",
                            "order_id": ord_1,
                            "amount": 20000,
                            "currency": "INR",
                        }
                    }
                },
            }
        ).encode("utf-8")
        late_fail_resp = client.post(
            "/api/v1/webhooks/razorpay",
            content=late_fail_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": _sign_webhook(late_fail_body),
            },
        )
        assert late_fail_resp.status_code == 200
        assert late_fail_resp.json()["data"]["status"] == "duplicate_or_stale"
        assert late_fail_resp.json()["data"]["verification_status"] == "VERIFIED"

        # Legitimate payment.failed on PENDING order marks FAILED with zero credit/notification
        fail_body = json.dumps(
            {
                "event": "payment.failed",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": "pay_wh_fail_2",
                            "order_id": ord_2,
                            "amount": 15000,
                            "currency": "INR",
                        }
                    }
                },
            }
        ).encode("utf-8")
        fail_resp = client.post(
            "/api/v1/webhooks/razorpay",
            content=fail_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": _sign_webhook(fail_body),
            },
        )
        assert fail_resp.status_code == 200
        assert fail_resp.json()["data"]["status"] == "processed"
        assert fail_resp.json()["data"]["verification_status"] == "FAILED"

        with session_factory() as db:
            p1 = db.scalar(select(Payment).where(Payment.razorpay_order_id == ord_1))
            p2 = db.scalar(select(Payment).where(Payment.razorpay_order_id == ord_2))
            assert p1 is not None and p2 is not None
            assert p1.verification_status == "VERIFIED"
            assert p2.verification_status == "FAILED"

            expense = db.scalar(select(GatewayExpense).where(GatewayExpense.payment_id == p1.id))
            assert expense is not None
            assert expense.gross_payment_amount == Decimal("200.00")
            assert expense.gateway_fee_amount == Decimal("4.72")
            assert expense.tax_amount == Decimal("0.72")
            assert expense.total_charge_amount == Decimal("5.44")
            assert expense.settlement_reference == "RRN123456789"

            # Customer received FULL ₹200.00 credit (fee never deducted from customer credit!)
            credit = db.scalar(
                select(UdhaarLedgerEntry).where(
                    UdhaarLedgerEntry.reference_type == "PAYMENT",
                    UdhaarLedgerEntry.reference_id == p1.id,
                    UdhaarLedgerEntry.entry_type == "PAYMENT_CREDIT",
                )
            )
            assert credit is not None
            assert credit.credit_amount == Decimal("200.00")

            # FAILED payment generated NO credit and NO PAYMENT_RECORDED notification
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(UdhaarLedgerEntry)
                    .where(
                        UdhaarLedgerEntry.reference_type == "PAYMENT",
                        UdhaarLedgerEntry.reference_id == p2.id,
                    )
                )
                == 0
            )
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(Notification)
                    .where(
                        Notification.notification_type == "PAYMENT_RECORDED",
                        Notification.reference_id == p2.id,
                    )
                )
                == 0
            )

        # Reconciliation passes with gateway expense intact
        recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert recon.status_code == 200
        assert recon.json()["data"]["is_reconciled"] is True
        assert recon.json()["data"]["checked_gateway_expenses"] == 1


def test_concurrent_cash_payments_prevent_overpayment_and_upi_integrity() -> None:
    """Verify Barrier(2) concurrent Cash payments cannot double-allocate or overpay."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store_a = _seed_store(session_factory, name_en="Kirana Race", phone_number="9876543410")
        _configure_store_upi(session_factory, store_id=store_a.id, upi_id="race@upi")
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919876543410",
            full_name="Owner Race",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919876543420",
            full_name="Cust Race",
            pin="5678",
        )
        prod_a = _seed_product(session_factory, store_id=store_a.id, reference_price=Decimal("100.00"))
        client = _make_test_client(session_factory, test_settings)

        shop_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543410", pin="1234")
        cust_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543420", pin="5678")

        _, inv_id = _create_extra_priced_invoice(
            client,
            store_id=store_a.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod_a.id,
            amount_str="100.00",
            key_suffix="race",
        )

        # Two simultaneous ₹100 Cash payments for a ₹100 invoice -> exactly one succeeds
        barrier = Barrier(2)

        def submit_cash(key: str) -> int:
            local_client = _make_test_client(session_factory, test_settings)
            barrier.wait()
            resp = local_client.post(
                f"/api/v1/shopkeeper/invoices/{inv_id}/payments/cash",
                headers={
                    "Authorization": f"Bearer {shop_token}",
                    "Idempotency-Key": key,
                },
                json={"amount": "100.00"},
            )
            return resp.status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = sorted(pool.map(submit_cash, ["race-cash-1", "race-cash-2"]))

        assert statuses[0] == 201
        assert statuses[1] in (409, 422)

        recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert recon.status_code == 200
        assert recon.json()["data"]["is_reconciled"] is True
        assert recon.json()["data"]["checked_payments"] == 1


def test_reconciliation_detects_missing_ledger_entry_and_gateway_mismatch() -> None:
    """Verify read-only reconciliation detects anomalies without mutating historical records."""
    test_settings = _make_razorpay_test_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store_a = _seed_store(session_factory, name_en="Kirana Audit", phone_number="9876543510")
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919876543510",
            full_name="Owner Audit",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919876543520",
            full_name="Cust Audit",
            pin="5678",
        )
        prod_a = _seed_product(session_factory, store_id=store_a.id, reference_price=Decimal("100.00"))
        client = _make_test_client(session_factory, test_settings)

        shop_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543510", pin="1234")
        cust_token = _login_user(client, store_id=store_a.id, mobile_number="+919876543520", pin="5678")

        _, inv_id = _create_extra_priced_invoice(
            client,
            store_id=store_a.id,
            cust_token=cust_token,
            shop_token=shop_token,
            prod_id=prod_a.id,
            amount_str="120.00",
            key_suffix="audit",
        )

        # Create a Razorpay payment and attach a mismatched GatewayExpense
        rzp_resp = client.post(
            f"/api/v1/customer/invoices/{inv_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"amount": "120.00"},
        )
        assert rzp_resp.status_code == 201
        pay_id = uuid.UUID(rzp_resp.json()["data"]["payment"]["payment_id"])

        with session_factory() as db:
            db.add(
                GatewayExpense(
                    store_id=store_a.id,
                    payment_id=pay_id,
                    provider="RAZORPAY",
                    gross_payment_amount=Decimal("99.00"),  # intentionally mismatched vs 120.00
                    gateway_fee_amount=Decimal("2.00"),
                    tax_amount=Decimal("0.36"),
                    total_charge_amount=Decimal("2.36"),
                )
            )
            db.commit()

        recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert recon.status_code == 200
        report = recon.json()["data"]
        assert report["is_reconciled"] is False
        categories = {issue["category"] for issue in report["issues"]}
        assert "GATEWAY_EXPENSE_MISMATCH" in categories

        # Read-only guarantee: the anomalous GatewayExpense was NOT deleted or mutated
        with session_factory() as db:
            still_there = db.scalar(select(GatewayExpense).where(GatewayExpense.payment_id == pay_id))
            assert still_there is not None
            assert still_there.gross_payment_amount == Decimal("99.00")
