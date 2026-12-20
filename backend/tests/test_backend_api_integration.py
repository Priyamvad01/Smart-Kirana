"""Phase 66 comprehensive backend API contract, RBAC matrix, and full-lifecycle integration tests."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
import hashlib
import hmac
import json
import re
import uuid

import pytest
from sqlalchemy import func, select

from app.api.customers import get_otp_delivery_service
from app.core.config import load_validated_settings
from app.main import create_app
from app.models import (
    AdminInvitationCode,
    Category,
    GatewayExpense,
    Invoice,
    Notification,
    Store,
    UdhaarLedgerEntry,
)
from app.utils.security import generate_invitation_code, hash_invitation_code
from tests.test_customer_registration import _RecordingMockOtpService
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)

_RZP_KEY_ID = "rzp_test_p66_key123"
_RZP_KEY_SECRET = "rzp_test_p66_secret_9876543210"
_RZP_WEBHOOK_SECRET = "rzp_test_p66_whsec_1234567890"


def _make_p66_settings(**overrides):
    defaults = {
        "env_file": None,
        "ENVIRONMENT": "local",
        "OTP_DELIVERY_MODE": "mock",
        "RAZORPAY_ENABLED": True,
        "RAZORPAY_MOCK_MODE": True,
        "RAZORPAY_KEY_ID": _RZP_KEY_ID,
        "RAZORPAY_KEY_SECRET": _RZP_KEY_SECRET,
        "RAZORPAY_WEBHOOK_SECRET": _RZP_WEBHOOK_SECRET,
        "RATE_LIMIT_ENABLED": False,
    }
    defaults.update(overrides)
    return load_validated_settings(**defaults)


def _sign_rzp_payment(order_id: str, payment_id: str) -> str:
    return hmac.new(
        _RZP_KEY_SECRET.encode("utf-8"),
        f"{order_id}|{payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _sign_rzp_webhook(raw_body: bytes) -> str:
    return hmac.new(
        _RZP_WEBHOOK_SECRET.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()


def _seed_store_with_invite(session_factory, *, name_en: str, phone_number: str) -> tuple[uuid.UUID, str]:
    invite_plain = generate_invitation_code()
    with session_factory() as db:
        store = Store(
            name_en=name_en,
            name_hi="स्मार्ट किराना",
            owner_name="Pending Setup",
            phone_number=phone_number,
            address_line="Main Market Road",
            opening_hours="8 AM - 9 PM",
            is_active=True,
        )
        db.add(store)
        db.flush()
        db.add(
            AdminInvitationCode(
                store_id=store.id,
                code_hash=hash_invitation_code(invite_plain),
                max_uses=1,
                used_count=0,
                expires_at=datetime.now(UTC) + timedelta(days=1),
                is_active=True,
            )
        )
        db.commit()
        return store.id, invite_plain


def _seed_categories(session_factory, *, store_id: uuid.UUID) -> list[uuid.UUID]:
    cats = [
        ("Atta, Rice & Dal", "आटा, चावल और दाल", 1),
        ("Spices", "मसाले", 2),
    ]
    ids: list[uuid.UUID] = []
    with session_factory() as db:
        for name_en, name_hi, sort_order in cats:
            cat = Category(
                store_id=store_id,
                name_en=name_en,
                name_hi=name_hi,
                sort_order=sort_order,
                is_active=True,
            )
            db.add(cat)
            db.flush()
            ids.append(cat.id)
        db.commit()
    return ids


def test_openapi_contract_health_and_error_envelopes() -> None:
    """Verify OpenAPI completeness, health/readiness endpoints, 404 JSON envelope, and malformed UUIDs."""
    app = create_app()
    schema = app.openapi()
    paths = schema["paths"]

    public_allowlist = {
        ("GET", "/health"),
        ("GET", "/health/ready"),
        ("GET", "/api/v1/health"),
        ("GET", "/api/v1/health/ready"),
        ("POST", "/api/v1/customers/register/request-otp"),
        ("POST", "/api/v1/customers/register"),
        ("POST", "/api/v1/shopkeepers/register/request-otp"),
        ("POST", "/api/v1/shopkeepers/register"),
        ("POST", "/api/v1/auth/login"),
        ("POST", "/api/v1/auth/refresh"),
        ("POST", "/api/v1/auth/logout"),
        ("GET", "/api/v1/webhooks/whatsapp"),
        ("POST", "/api/v1/webhooks/whatsapp"),
        ("POST", "/api/v1/webhooks/razorpay"),
    }

    total_ops = 0
    for path, methods in paths.items():
        for method, spec in methods.items():
            total_ops += 1
            op = (method.upper(), path)
            assert spec.get("summary"), f"Missing OpenAPI summary for {op}"
            if op not in public_allowlist:
                assert spec.get("security"), f"Unexpected unsecured operation {op}"
    assert total_ops == 93

    test_settings = _make_p66_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="Contract Store", phone_number="9876500001")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876500001",
            full_name="Contract Owner",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876500002",
            full_name="Contract Cust",
            pin="5678",
        )
        client = _make_test_client(session_factory, test_settings)

        # Health liveness endpoints
        for hp in ("/health", "/api/v1/health"):
            r = client.get(hp)
            assert r.status_code == 200
            assert r.json()["status"] == "ok"

        # Unknown route returns JSON 404 envelope
        missing_route = client.get("/api/v1/does-not-exist")
        assert missing_route.status_code == 404
        assert missing_route.json()["success"] is False

        shop_token = _login_user(client, store_id=store.id, mobile_number="+919876500001", pin="1234")
        cust_token = _login_user(client, store_id=store.id, mobile_number="+919876500002", pin="5678")

        # Malformed UUID path parameters return clean 422 JSON envelope (never 500)
        bad_uuid_checks = [
            ("GET", "/api/v1/shopkeeper/orders/not-a-uuid", shop_token),
            ("GET", "/api/v1/shopkeeper/orders/not-a-uuid/bill-summary", shop_token),
            ("GET", "/api/v1/shopkeeper/orders/not-a-uuid/invoice", shop_token),
            ("GET", "/api/v1/shopkeeper/customers/not-a-uuid", shop_token),
            ("GET", "/api/v1/shopkeeper/invoices/not-a-uuid/payments", shop_token),
            ("GET", "/api/v1/shopkeeper/walkin/invoices/not-a-uuid", shop_token),
            ("POST", "/api/v1/shopkeeper/notifications/not-a-uuid/read", shop_token),
            ("GET", "/api/v1/customer/invoices/not-a-uuid/payment-interface", cust_token),
            ("GET", "/api/v1/customer/invoices/not-a-uuid/payments/history", cust_token),
            ("POST", "/api/v1/customer/notifications/not-a-uuid/read", cust_token),
            ("POST", "/api/v1/notifications/not-a-uuid/read", cust_token),
        ]
        for method, url, tok in bad_uuid_checks:
            resp = client.request(method, url, headers={"Authorization": f"Bearer {tok}"})
            assert resp.status_code == 422, f"{method} {url} -> {resp.status_code}: {resp.text}"
            body = resp.json()
            assert body["success"] is False
            assert "Traceback" not in resp.text

        # Query boundary validations return 422 cleanly
        for bad_q in (
            "/api/v1/shopkeeper/orders?page=0",
            "/api/v1/shopkeeper/orders?page_size=500",
            "/api/v1/shopkeeper/notifications?read_status=INVALID",
            "/api/v1/customer/invoices?page=0",
            "/api/v1/customer/payments/history?min_amount=-10",
            "/api/v1/shopkeeper/payments/history?date_from=2026-12-20&date_to=2026-12-01",
        ):
            tok = cust_token if "/customer/" in bad_q else shop_token
            r = client.get(bad_q, headers={"Authorization": f"Bearer {tok}"})
            assert r.status_code == 422, f"{bad_q} -> {r.status_code}: {r.text}"
            assert r.json()["success"] is False


def test_rbac_auth_matrix_across_all_protected_routes() -> None:
    """Dynamically verify 401 (no auth) and 403 (wrong role) across every protected OpenAPI route."""
    app = create_app()
    paths = app.openapi()["paths"]
    dummy_id = str(uuid.uuid4())

    test_settings = _make_p66_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store = _seed_store(session_factory, name_en="RBAC Matrix Store", phone_number="9876500101")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919876500101",
            full_name="Matrix Owner",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919876500102",
            full_name="Matrix Cust",
            pin="5678",
        )
        client = _make_test_client(session_factory, test_settings)

        shop_token = _login_user(client, store_id=store.id, mobile_number="+919876500101", pin="1234")
        cust_token = _login_user(client, store_id=store.id, mobile_number="+919876500102", pin="5678")

        customer_checked = 0
        shopkeeper_checked = 0
        shared_checked = 0

        for path_template, methods in sorted(paths.items()):
            for method, spec in sorted(methods.items()):
                if not spec.get("security"):
                    continue
                m = method.upper()
                url = re.sub(r"\{[^}]+\}", dummy_id, path_template)

                # Unauthenticated MUST always return 401
                no_auth = client.request(m, url)
                assert no_auth.status_code == 401, f"Expected 401 for unauth {m} {url}, got {no_auth.status_code}"

                if path_template.startswith("/api/v1/customer/"):
                    wrong_role = client.request(m, url, headers={"Authorization": f"Bearer {shop_token}"})
                    assert wrong_role.status_code == 403, (
                        f"Expected 403 for SHOPKEEPER on {m} {url}, got {wrong_role.status_code}"
                    )
                    customer_checked += 1
                elif path_template.startswith("/api/v1/shopkeeper/"):
                    wrong_role = client.request(m, url, headers={"Authorization": f"Bearer {cust_token}"})
                    assert wrong_role.status_code == 403, (
                        f"Expected 403 for CUSTOMER on {m} {url}, got {wrong_role.status_code}"
                    )
                    shopkeeper_checked += 1
                else:
                    shared_checked += 1

        assert customer_checked >= 15
        assert shopkeeper_checked >= 35
        assert shared_checked >= 5


def test_unified_notifications_endpoints_and_isolation() -> None:
    """Explicitly cover GET /notifications/unread-count and POST /notifications/read-all with isolation."""
    test_settings = _make_p66_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store_a = _seed_store(session_factory, name_en="Notif A", phone_number="9876500201")
        store_b = _seed_store(session_factory, name_en="Notif B", phone_number="9876500202")
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919876500201",
            full_name="Owner NA",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919876500203",
            full_name="Cust NA",
            pin="5678",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919876500202",
            full_name="Owner NB",
            pin="1234",
        )
        prod_a = _seed_product(session_factory, store_id=store_a.id, reference_price=Decimal("50.00"))
        client = _make_test_client(session_factory, test_settings)

        shop_a = _login_user(client, store_id=store_a.id, mobile_number="+919876500201", pin="1234")
        cust_a = _login_user(client, store_id=store_a.id, mobile_number="+919876500203", pin="5678")
        shop_b = _login_user(client, store_id=store_b.id, mobile_number="+919876500202", pin="1234")

        # Create 2 orders so shopkeeper A gets 2 unread NEW_ORDER notifications
        for idx in (1, 2):
            r = client.post(
                "/api/v1/customer/orders",
                headers={
                    "Authorization": f"Bearer {cust_a}",
                    "Idempotency-Key": f"notif-ord-{idx}",
                },
                json={
                    "store_id": str(store_a.id),
                    "items": [
                        {
                            "item_type": "CATALOG",
                            "product_id": str(prod_a.id),
                            "requested_qty": "1.000",
                            "requested_unit": "kg",
                        }
                    ],
                },
            )
            assert r.status_code == 201, r.text

        # Unread counts via unified endpoint
        cnt_a = client.get(
            "/api/v1/notifications/unread-count",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert cnt_a.status_code == 200
        assert cnt_a.json()["data"]["unread_count"] == 2

        cnt_b = client.get(
            "/api/v1/notifications/unread-count",
            headers={"Authorization": f"Bearer {shop_b}"},
        )
        assert cnt_b.status_code == 200
        assert cnt_b.json()["data"]["unread_count"] == 0

        # List unified notifications and verify cross-store read returns 404
        list_a = client.get(
            "/api/v1/notifications?read_status=UNREAD",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert list_a.status_code == 200
        first_notif_id = list_a.json()["data"]["notifications"][0]["notification_id"]

        cross_read = client.post(
            f"/api/v1/notifications/{first_notif_id}/read",
            headers={"Authorization": f"Bearer {shop_b}"},
        )
        assert cross_read.status_code == 403

        missing_read = client.post(
            f"/api/v1/notifications/{uuid.uuid4()}/read",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert missing_read.status_code == 404

        # Bulk mark-all-read via unified endpoint
        read_all = client.post(
            "/api/v1/notifications/read-all",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert read_all.status_code == 200
        assert read_all.json()["data"]["marked_count"] == 2
        assert read_all.json()["data"]["unread_count"] == 0

        # Idempotent replay marks 0 and unread_count stays 0
        read_all_again = client.post(
            "/api/v1/notifications/read-all",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert read_all_again.status_code == 200
        assert read_all_again.json()["data"]["marked_count"] == 0

        cnt_a_after = client.get(
            "/api/v1/notifications/unread-count",
            headers={"Authorization": f"Bearer {shop_a}"},
        )
        assert cnt_a_after.status_code == 200
        assert cnt_a_after.json()["data"]["unread_count"] == 0


def test_full_store_lifecycle_integration_end_to_end() -> None:
    """Exercise the entire Smart Kirana backend lifecycle across all modules in one cohesive flow."""
    test_settings = _make_p66_settings()
    with _isolated_migrated_db() as (_engine, session_factory):
        store_id, invite_code = _seed_store_with_invite(
            session_factory, name_en="Apna Smart Kirana", phone_number="9876511100"
        )
        cat_ids = _seed_categories(session_factory, store_id=store_id)
        client = _make_test_client(session_factory, test_settings)
        otp_recorder = _RecordingMockOtpService(test_settings)
        client.app.dependency_overrides[get_otp_delivery_service] = lambda: otp_recorder

        # 1. Shopkeeper registration with OTP + one-time Admin Invitation Code
        sk_otp = client.post(
            "/api/v1/shopkeepers/register/request-otp",
            json={
                "store_id": str(store_id),
                "mobile_number": "9876511100",
                "invitation_code": invite_code,
            },
        )
        assert sk_otp.status_code == 200, sk_otp.text
        sk_otp_code = sk_otp.json()["data"]["dev_mock_otp"]
        assert sk_otp_code

        sk_reg = client.post(
            "/api/v1/shopkeepers/register",
            json={
                "store_id": str(store_id),
                "full_name": "Ramesh Gupta",
                "mobile_number": "9876511100",
                "otp_code": sk_otp_code,
                "invitation_code": invite_code,
                "pin": "2468",
                "preferred_language": "hi",
            },
        )
        assert sk_reg.status_code == 201, sk_reg.text

        sk_login = client.post(
            "/api/v1/auth/login",
            json={"store_id": str(store_id), "mobile_number": "9876511100", "pin": "2468"},
        )
        assert sk_login.status_code == 200
        shop_token = sk_login.json()["data"]["access_token"]
        shop_refresh = sk_login.json()["data"]["refresh_token"]

        # 2. Update shopkeeper profile (WhatsApp opt-in) & store info (UPI ID)
        sk_prof = client.patch(
            "/api/v1/shopkeeper/profile",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"whatsapp_notifications_enabled": True},
        )
        assert sk_prof.status_code == 200
        assert sk_prof.json()["data"]["whatsapp_notifications_enabled"] is True

        sk_store = client.patch(
            "/api/v1/shopkeeper/store",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"upi_id": "apnakirana@upi", "upi_display_name": "Apna Kirana"},
        )
        assert sk_store.status_code == 200

        # 3. Shopkeeper creates bilingual products, sets price, deactivates/reactivates
        prod_1 = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "category_id": str(cat_ids[0]),
                "name_en": "Chakki Atta",
                "name_hi": "चक्की आटा",
                "default_unit": "kg",
                "internal_reference_price": "45.00",
            },
        )
        assert prod_1.status_code == 201, prod_1.text
        prod_1_id = prod_1.json()["data"]["id"]

        prod_2 = client.post(
            "/api/v1/shopkeeper/products",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "category_id": str(cat_ids[1]),
                "name_en": "Haldi Powder",
                "name_hi": "हल्दी पाउडर",
                "default_unit": "packet",
                "internal_reference_price": "80.00",
            },
        )
        assert prod_2.status_code == 201
        prod_2_id = prod_2.json()["data"]["id"]

        assert (
            client.patch(
                f"/api/v1/shopkeeper/products/{prod_1_id}/price",
                headers={"Authorization": f"Bearer {shop_token}"},
                json={"internal_reference_price": "50.00"},
            ).status_code
            == 200
        )
        assert (
            client.post(
                f"/api/v1/shopkeeper/products/{prod_2_id}/deactivate",
                headers={"Authorization": f"Bearer {shop_token}"},
            ).status_code
            == 200
        )

        # 4. Customer registration (OTP) + login + profile WhatsApp opt-in
        c_otp = client.post(
            "/api/v1/customers/register/request-otp",
            json={"store_id": str(store_id), "mobile_number": "9876522200"},
        )
        assert c_otp.status_code == 200
        assert "dev_mock_otp" not in c_otp.json()["data"]
        customer_otp_code = otp_recorder.sent_otps[-1][1]
        c_reg = client.post(
            "/api/v1/customers/register",
            json={
                "store_id": str(store_id),
                "full_name": "Sunita Devi",
                "mobile_number": "9876522200",
                "otp_code": customer_otp_code,
                "pin": "1357",
                "preferred_language": "en",
            },
        )
        assert c_reg.status_code == 201
        cust_login = client.post(
            "/api/v1/auth/login",
            json={"store_id": str(store_id), "mobile_number": "9876522200", "pin": "1357"},
        )
        assert cust_login.status_code == 200
        cust_token = cust_login.json()["data"]["access_token"]

        c_prof = client.patch(
            "/api/v1/customer/profile",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={"whatsapp_notifications_enabled": True},
        )
        assert c_prof.status_code == 200

        # 5. Customer catalog: inactive hidden, zero price leak, Hindi/English accessible
        cat_resp = client.get(
            "/api/v1/customer/catalog",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert cat_resp.status_code == 200
        cat_products = cat_resp.json()["data"]["products"]
        assert len(cat_products) == 1
        assert cat_products[0]["id"] == prod_1_id
        assert "internal_reference_price" not in json.dumps(cat_products[0])

        # Reactivate prod_2 isn't needed; customer submits catalog + custom request order
        ord_resp = client.post(
            "/api/v1/customer/orders",
            headers={
                "Authorization": f"Bearer {cust_token}",
                "Idempotency-Key": "p66-e2e-order-1",
            },
            json={
                "store_id": str(store_id),
                "items": [
                    {
                        "item_type": "CATALOG",
                        "product_id": prod_1_id,
                        "requested_qty": "5.000",
                        "requested_unit": "kg",
                    },
                    {
                        "item_type": "CUSTOM_REQUEST",
                        "custom_product_name": "Fresh Coriander",
                        "requested_qty": "2.000",
                        "requested_unit": "bundle",
                    },
                ],
            },
        )
        assert ord_resp.status_code == 201, ord_resp.text
        order_id = ord_resp.json()["data"]["order_id"]

        # 6. Shopkeeper views order detail, reviews quantities, enters manual prices, generates invoice
        detail = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert detail.status_code == 200
        items = detail.json()["data"]["items"]
        assert len(items) == 2

        rev = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/review",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "items": [
                    {
                        "order_item_id": items[0]["order_item_id"],
                        "is_available": True,
                        "fulfilled_qty": "5.000",
                        "fulfilled_unit": "kg",
                    },
                    {
                        "order_item_id": items[1]["order_item_id"],
                        "is_available": True,
                        "fulfilled_qty": "2.000",
                        "fulfilled_unit": "bundle",
                    },
                ]
            },
        )
        assert rev.status_code == 200

        # Manual prices strictly override reference prices: ₹360.00 + ₹40.00 = ₹400.00
        prices = client.patch(
            f"/api/v1/shopkeeper/orders/{order_id}/manual-prices",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={
                "items": [
                    {"order_item_id": items[0]["order_item_id"], "manual_line_amount": "360.00"},
                    {"order_item_id": items[1]["order_item_id"], "manual_line_amount": "40.00"},
                ]
            },
        )
        assert prices.status_code == 200

        summary = client.get(
            f"/api/v1/shopkeeper/orders/{order_id}/bill-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert summary.status_code == 200
        assert Decimal(summary.json()["data"]["subtotal"]) == Decimal("400.00")

        inv_gen = client.post(
            f"/api/v1/shopkeeper/orders/{order_id}/invoice",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert inv_gen.status_code == 201
        invoice_id = inv_gen.json()["data"]["invoice_id"]
        assert Decimal(inv_gen.json()["data"]["original_total"]) == Decimal("400.00")

        # Share log (Phase 49 Android Share Sheet truthful outcome)
        share = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/share-logs",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"channel": "ANDROID_SHARE", "share_outcome": "SHARE_SHEET_OPENED"},
        )
        assert share.status_code == 201

        # 7. Combined payment lifecycle on ₹400.00 invoice:
        #    - Cash ₹100.00 -> outstanding ₹300.00
        p_cash1 = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_token}", "Idempotency-Key": "p66-cash-1"},
            json={"amount": "100.00"},
        )
        assert p_cash1.status_code == 201
        assert Decimal(p_cash1.json()["data"]["summary"]["outstanding_amount"]) == Decimal("300.00")

        #    - UPI claim ₹50.00 rejected -> outstanding stays ₹300.00
        upi_rej_claim = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={"Authorization": f"Bearer {cust_token}", "Idempotency-Key": "p66-upi-rej"},
            json={"amount": "50.00", "upi_reference": "UTRREJ000001"},
        )
        assert upi_rej_claim.status_code == 201
        upi_rej_id = upi_rej_claim.json()["data"]["payment"]["payment_id"]
        rej_res = client.post(
            f"/api/v1/shopkeeper/payments/{upi_rej_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"decision": "REJECTED", "upi_reference": "UTRREJ000001"},
        )
        assert rej_res.status_code == 200
        assert Decimal(rej_res.json()["data"]["summary"]["outstanding_amount"]) == Decimal("300.00")

        #    - UPI claim ₹80.00 verified -> outstanding ₹220.00
        upi_ok_claim = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/upi-intent",
            headers={"Authorization": f"Bearer {cust_token}", "Idempotency-Key": "p66-upi-ok"},
            json={"amount": "80.00", "upi_reference": "UTROK0000002"},
        )
        assert upi_ok_claim.status_code == 201
        upi_ok_id = upi_ok_claim.json()["data"]["payment"]["payment_id"]
        ok_res = client.post(
            f"/api/v1/shopkeeper/payments/{upi_ok_id}/verify-upi",
            headers={"Authorization": f"Bearer {shop_token}"},
            json={"decision": "VERIFIED", "upi_reference": "UTROK0000002"},
        )
        assert ok_res.status_code == 200
        assert Decimal(ok_res.json()["data"]["summary"]["outstanding_amount"]) == Decimal("220.00")

        #    - Credit Note ₹30.00 + Debit Note ₹10.00 -> net payable ₹380.00, paid ₹180.00, outstanding ₹200.00
        cr = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
            headers={"Authorization": f"Bearer {shop_token}", "Idempotency-Key": "p66-cr-1"},
            json={"adjustment_type": "CREDIT", "amount": "30.00", "reason": "Damaged bundle"},
        )
        assert cr.status_code == 201
        dr = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/adjustments",
            headers={"Authorization": f"Bearer {shop_token}", "Idempotency-Key": "p66-dr-1"},
            json={"adjustment_type": "DEBIT", "amount": "10.00", "reason": "Extra bag"},
        )
        assert dr.status_code == 201
        assert Decimal(dr.json()["data"]["summary"]["net_payable_total"]) == Decimal("380.00")
        assert Decimal(dr.json()["data"]["summary"]["outstanding_amount"]) == Decimal("200.00")

        #    - Razorpay ₹120.00 order + HMAC verify + duplicate signed webhook with fee/tax
        rzp_ord = client.post(
            f"/api/v1/customer/invoices/{invoice_id}/payments/razorpay/order",
            headers={"Authorization": f"Bearer {cust_token}", "Idempotency-Key": "p66-rzp-1"},
            json={"amount": "120.00"},
        )
        assert rzp_ord.status_code == 201
        rzp_order_id = rzp_ord.json()["data"]["razorpay_order_id"]
        rzp_pay_id = "pay_p66_e2e_001"
        rzp_ver = client.post(
            "/api/v1/customer/payments/razorpay/verify",
            headers={"Authorization": f"Bearer {cust_token}"},
            json={
                "razorpay_order_id": rzp_order_id,
                "razorpay_payment_id": rzp_pay_id,
                "razorpay_signature": _sign_rzp_payment(rzp_order_id, rzp_pay_id),
            },
        )
        assert rzp_ver.status_code == 200
        assert Decimal(rzp_ver.json()["data"]["payment_interface"]["outstanding_amount"]) == Decimal("80.00")

        # Duplicate webhook attaches separate GatewayExpense without altering ₹120.00 credit
        wh_body = json.dumps(
            {
                "event": "payment.captured",
                "payload": {
                    "payment": {
                        "entity": {
                            "id": rzp_pay_id,
                            "order_id": rzp_order_id,
                            "amount": 12000,
                            "currency": "INR",
                            "fee": 284,
                            "tax": 43,
                        }
                    }
                },
            }
        ).encode("utf-8")
        wh_resp = client.post(
            "/api/v1/webhooks/razorpay",
            content=wh_body,
            headers={
                "Content-Type": "application/json",
                "X-Razorpay-Signature": _sign_rzp_webhook(wh_body),
            },
        )
        assert wh_resp.status_code == 200
        assert wh_resp.json()["data"]["gateway_expense_recorded"] is True

        #    - Final Cash ₹80.00 settles invoice to ₹0.00 PAID
        p_cash2 = client.post(
            f"/api/v1/shopkeeper/invoices/{invoice_id}/payments/cash",
            headers={"Authorization": f"Bearer {shop_token}", "Idempotency-Key": "p66-cash-2"},
            json={"amount": "80.00"},
        )
        assert p_cash2.status_code == 201
        assert Decimal(p_cash2.json()["data"]["summary"]["outstanding_amount"]) == Decimal("0.00")
        assert p_cash2.json()["data"]["summary"]["payment_status"] == "PAID"

        # 8. Separate Walk-in POS anonymous cash invoice (₹55.00, excluded from Udhaar)
        wi = client.post(
            "/api/v1/shopkeeper/walkin/invoices",
            headers={"Authorization": f"Bearer {shop_token}", "Idempotency-Key": "p66-walkin-1"},
            json={
                "customer_mode": "ANONYMOUS_WALKIN",
                "items": [
                    {
                        "item_type": "WALKIN_ADHOC",
                        "description_en": "Sugar",
                        "fulfilled_qty": "1.000",
                        "unit_label": "kg",
                        "line_amount": "55.00",
                    }
                ],
                "initial_payment": {"mode": "CASH", "cash_amount": "55.00"},
            },
        )
        assert wi.status_code == 201

        # 9. Cross-module assertions: Udhaar, Payment History, Outstanding, Notifications, Reconciliation
        udhaar = client.get(
            "/api/v1/customer/udhaar",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert udhaar.status_code == 200
        ud = udhaar.json()["data"]
        assert Decimal(ud["total_outstanding_udhaar"]) == Decimal("0.00")
        assert Decimal(ud["total_verified_payments"]) == Decimal("380.00")
        assert ud["ledger_reconciled"] is True

        sk_out = client.get(
            "/api/v1/shopkeeper/outstanding-summary",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert sk_out.status_code == 200
        assert Decimal(sk_out.json()["data"]["total_outstanding_udhaar"]) == Decimal("0.00")
        assert Decimal(sk_out.json()["data"]["walkin_verified_cash_payments"]) == Decimal("55.00")

        recon = client.get(
            "/api/v1/shopkeeper/financial-reconciliation",
            headers={"Authorization": f"Bearer {shop_token}"},
        )
        assert recon.status_code == 200
        assert recon.json()["data"]["is_reconciled"] is True
        assert recon.json()["data"]["issue_count"] == 0
        assert recon.json()["data"]["checked_invoices"] == 2
        assert recon.json()["data"]["checked_gateway_expenses"] == 1

        # Unified customer notification center read-all
        cust_unread = client.get(
            "/api/v1/notifications/unread-count",
            headers={"Authorization": f"Bearer {cust_token}"},
        )
        assert cust_unread.status_code == 200
        # 1 INVOICE_GENERATED + 4 VERIFIED PAYMENT_RECORDED (rejected UPI produced 0)
        assert cust_unread.json()["data"]["unread_count"] == 5

        assert (
            client.post(
                "/api/v1/notifications/read-all",
                headers={"Authorization": f"Bearer {cust_token}"},
            ).status_code
            == 200
        )

        # 10. Refresh-token rotation & logout session revocation
        ref = client.post(
            "/api/v1/auth/refresh",
            json={"refresh_token": shop_refresh},
        )
        assert ref.status_code == 200
        new_access = ref.json()["data"]["access_token"]
        new_refresh = ref.json()["data"]["refresh_token"]

        # Reusing rotated refresh token fails and revokes session
        stale = client.post(
            "/api/v1/auth/refresh",
            json={"refresh_token": shop_refresh},
        )
        assert stale.status_code == 401

        # Logout with fresh login session revokes access token
        relogin = client.post(
            "/api/v1/auth/login",
            json={"store_id": str(store_id), "mobile_number": "9876511100", "pin": "2468"},
        )
        assert relogin.status_code == 200
        lo = client.post(
            "/api/v1/auth/logout",
            headers={"Authorization": f"Bearer {relogin.json()['data']['access_token']}"},
            json={},
        )
        assert lo.status_code == 200
        me_after = client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {relogin.json()['data']['access_token']}"},
        )
        assert me_after.status_code == 401
        _ = (new_access, new_refresh)
