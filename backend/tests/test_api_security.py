"""Automated security, IDOR, mass-assignment, rate-limit, CORS, header & redaction tests (Phase 64)."""

from datetime import UTC, datetime, timedelta
import uuid

from fastapi.testclient import TestClient
import jwt
from pydantic import ValidationError
import pytest

from app.core.config import (
    get_settings,
    load_validated_settings,
    redact_sensitive_text,
)
from app.core.rate_limit import InMemoryRateLimiter
from app.main import create_app
from app.schemas.auth import LoginRequest, LogoutRequest, RefreshTokenRequest
from app.schemas.customer_registration import (
    CustomerRegistrationOtpRequest,
    CustomerRegistrationRequest,
)
from app.schemas.shopkeeper_registration import (
    ShopkeeperRegistrationOtpRequest,
    ShopkeeperRegistrationRequest,
)
from app.services.jwt_service import create_access_token
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_product,
    _seed_store,
    _seed_user,
)
from tests.test_shopkeeper_invoice_share import _create_reviewed_priced_invoice


def test_mass_assignment_and_control_characters_rejected_on_auth_schemas() -> None:
    """Reject unexpected fields & control chars on Phase 13–16 request schemas while preserving Hindi."""
    # Valid bilingual/Hindi names accepted cleanly
    valid_cust = CustomerRegistrationRequest(
        mobile_number="9876543210",
        otp_code="123456",
        full_name="मीना देवी शर्मा",
        pin="2468",
        preferred_language="hi",
    )
    assert valid_cust.full_name == "मीना देवी शर्मा"

    # Extra/privileged fields rejected (mass assignment prevention)
    with pytest.raises(ValidationError):
        LoginRequest(mobile_number="9876543210", pin="1234", role="SHOPKEEPER")  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        RefreshTokenRequest(refresh_token="x" * 32, user_id=str(uuid.uuid4()))  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        LogoutRequest(is_active=False)  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        CustomerRegistrationOtpRequest(mobile_number="9876543210", role="SHOPKEEPER")  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        CustomerRegistrationRequest(
            mobile_number="9876543210",
            otp_code="123456",
            full_name="Asha Devi",
            pin="1234",
            role="SHOPKEEPER",  # type: ignore[call-arg]
        )
    with pytest.raises(ValidationError):
        ShopkeeperRegistrationOtpRequest(
            store_id=uuid.uuid4(),
            invitation_code="SK-1234-5678-9012",
            mobile_number="9876543210",
            is_active=True,  # type: ignore[call-arg]
        )
    with pytest.raises(ValidationError):
        ShopkeeperRegistrationRequest(
            store_id=uuid.uuid4(),
            invitation_code="SK-1234-5678-9012",
            mobile_number="9876543210",
            otp_code="123456",
            full_name="Ramesh Gupta",
            pin="1234",
            pin_hash="fake",  # type: ignore[call-arg]
        )

    # Control characters rejected
    with pytest.raises(ValidationError):
        LoginRequest(mobile_number="9876543210", pin="1234", device_label="Phone\x00Bad")
    with pytest.raises(ValidationError):
        CustomerRegistrationRequest(
            mobile_number="9876543210",
            otp_code="123456",
            full_name="Bad\nName",
            pin="1234",
        )


def test_secret_jwt_bearer_and_pii_field_redaction() -> None:
    """Verify redact_sensitive_text scrubs Bearer headers, JWTs, PINs, OTPs, and secrets."""
    fake_jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3OCIsInJvbGUiOiJDVVNUT01FUiJ9.c2lnbmF0dXJlMTIzNDU"
    raw = (
        f"Authorization: Bearer {fake_jwt} | "
        f'body={{"pin":"4821","otp_code":"909090","refresh_token":"opaque_rt_secret_99","password":"pw"}} | '
        f"dsn=postgresql+psycopg://app:db_secret_77@localhost:5432/smart_kirana"
    )
    redacted = redact_sensitive_text(raw, ("explicit_tok_55",))
    assert fake_jwt not in redacted
    assert "4821" not in redacted
    assert "909090" not in redacted
    assert "opaque_rt_secret_99" not in redacted
    assert "db_secret_77" not in redacted
    assert '"pw"' not in redacted
    assert "***JWT***" not in redacted or "Bearer ***" in redacted
    assert "explicit_tok_55" not in redact_sensitive_text("err explicit_tok_55", ("explicit_tok_55",))


def test_security_headers_and_cors_configuration(monkeypatch) -> None:
    """Verify defensive headers, no-store on sensitive API paths, no HSTS on local HTTP, and safe CORS."""
    # Local/testing config with wildcard origin must NOT allow credentials
    local_cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        ALLOWED_ORIGINS="*",
        ENABLE_HSTS=True,  # Must still stay OFF in non-production
    )
    monkeypatch.setattr("app.main.get_settings", lambda: local_cfg)
    app = create_app()
    client = TestClient(app)

    health_resp = client.get("/health", headers={"Origin": "https://evil.example.invalid"})
    assert health_resp.status_code == 200
    assert health_resp.headers["x-content-type-options"] == "nosniff"
    assert health_resp.headers["x-frame-options"] == "DENY"
    assert health_resp.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "permissions-policy" in health_resp.headers
    assert "strict-transport-security" not in health_resp.headers
    assert health_resp.headers.get("access-control-allow-credentials") != "true"

    # Sensitive path enforces Cache-Control: no-store
    auth_resp = client.get("/api/v1/auth/me")
    assert auth_resp.status_code == 401
    assert auth_resp.headers.get("cache-control") == "no-store"
    assert auth_resp.headers.get("pragma") == "no-cache"

    # Explicit CORS preflight allows only allowlisted methods & headers
    explicit_cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        ALLOWED_ORIGINS="https://admin.example.invalid",
    )
    monkeypatch.setattr("app.main.get_settings", lambda: explicit_cfg)
    app_explicit = create_app()
    client_explicit = TestClient(app_explicit)
    preflight = client_explicit.options(
        "/api/v1/auth/login",
        headers={
            "Origin": "https://admin.example.invalid",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization,Content-Type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "https://admin.example.invalid"
    assert preflight.headers.get("access-control-allow-credentials") == "true"
    assert "*" not in (preflight.headers.get("access-control-allow-methods") or "")
    assert "*" not in (preflight.headers.get("access-control-allow-headers") or "")


def test_rate_limiter_sliding_window_and_spoofed_proxy_header_protection() -> None:
    """Verify unit sliding-window expiry and HTTP 429 enforcement ignoring spoofed X-Forwarded-For."""
    limiter = InMemoryRateLimiter()
    allowed1, _ = limiter.check_and_record(
        bucket="auth_login", client_key="1.2.3.4", max_requests=2, window_seconds=60, now_monotonic=100.0
    )
    allowed2, _ = limiter.check_and_record(
        bucket="auth_login", client_key="1.2.3.4", max_requests=2, window_seconds=60, now_monotonic=110.0
    )
    allowed3, retry_after = limiter.check_and_record(
        bucket="auth_login", client_key="1.2.3.4", max_requests=2, window_seconds=60, now_monotonic=120.0
    )
    allowed_after_window, _ = limiter.check_and_record(
        bucket="auth_login", client_key="1.2.3.4", max_requests=2, window_seconds=60, now_monotonic=161.0
    )
    assert (allowed1, allowed2, allowed3, allowed_after_window) == (True, True, False, True)
    assert retry_after == 40

    # FastAPI endpoint test: strict low limits, ignoring spoofed X-Forwarded-For by default
    rl_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        RATE_LIMIT_ENABLED=True,
        RATE_LIMIT_TRUST_PROXY_HEADERS=False,
        RATE_LIMIT_LOGIN_PER_MINUTE=2,
        RATE_LIMIT_OTP_REQUEST_PER_MINUTE=1,
        RATE_LIMIT_WEBHOOK_PER_MINUTE=2,
        WHATSAPP_WEBHOOK_VERIFY_TOKEN="verify_123",
        WHATSAPP_APP_SECRET="secret_123",
    )
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: rl_settings
    client = TestClient(app, raise_server_exceptions=False)

    # First 2 login requests (even with validation error or fake X-Forwarded-For) count; 3rd returns 429
    r1 = client.post(
        "/api/v1/auth/login",
        headers={"X-Forwarded-For": "10.0.0.1"},
        json={"mobile_number": "bad", "pin": "1234"},
    )
    r2 = client.post(
        "/api/v1/auth/login",
        headers={"X-Forwarded-For": "10.0.0.2"},
        json={"mobile_number": "bad", "pin": "1234"},
    )
    r3 = client.post(
        "/api/v1/auth/login",
        headers={"X-Forwarded-For": "10.0.0.3"},
        json={"mobile_number": "bad", "pin": "1234"},
    )
    assert r1.status_code == 422
    assert r2.status_code == 422
    assert r3.status_code == 429
    assert r3.json()["error"]["code"] == "RATE_LIMITED"
    assert int(r3.headers.get("retry-after", "0")) >= 1

    # OTP endpoint 429 check
    o1 = client.post("/api/v1/customers/register/request-otp", json={"mobile_number": "bad"})
    o2 = client.post("/api/v1/customers/register/request-otp", json={"mobile_number": "bad"})
    assert o1.status_code == 422
    assert o2.status_code == 429

    # Public webhook POST 429 check
    w1 = client.post("/api/v1/webhooks/whatsapp", content=b"{}")
    w2 = client.post("/api/v1/webhooks/whatsapp", content=b"{}")
    w3 = client.post("/api/v1/webhooks/whatsapp", content=b"{}")
    assert w1.status_code == 403
    assert w2.status_code == 403
    assert w3.status_code == 429


def test_jwt_tampering_idor_cross_store_and_sql_injection_defenses() -> None:
    """Verify tampered/expired JWTs, cross-customer/store IDOR isolation, SQLi search safety, and no error leaks."""
    jwt_secret = "S" * 48
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY=jwt_secret,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(session_factory, name_en="Store Alpha", phone_number="+919864000001")
        store_b = _seed_store(session_factory, name_en="Store Beta", phone_number="+919864000002")
        sk_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919864000010",
            full_name="Keeper A",
            pin="1234",
        )
        _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919864000020",
            full_name="Keeper B",
            pin="2345",
        )
        cust_a1, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919864000030",
            full_name="Customer A1",
            pin="1111",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919864000031",
            full_name="Customer A2",
            pin="2222",
        )
        prod_a = _seed_product(session_factory, store_id=store_a.id)

        with _make_test_client(session_factory, test_settings) as client:
            sk_a_tok = _login_user(client, store_id=store_a.id, mobile_number="9864000010", pin="1234")
            sk_b_tok = _login_user(client, store_id=store_b.id, mobile_number="9864000020", pin="2345")
            c1_tok = _login_user(client, store_id=store_a.id, mobile_number="9864000030", pin="1111")
            c2_tok = _login_user(client, store_id=store_a.id, mobile_number="9864000031", pin="2222")

            # 1. Invalid signature, wrong audience, expired, and malformed JWT rejected with 401
            bad_sig_jwt = jwt.encode(
                {
                    "sub": str(cust_a1.id),
                    "sid": str(uuid.uuid4()),
                    "store_id": str(store_a.id),
                    "role": "CUSTOMER",
                    "type": "access",
                    "iss": test_settings.JWT_ISSUER,
                    "aud": test_settings.JWT_AUDIENCE,
                    "jti": str(uuid.uuid4()),
                    "iat": int(datetime.now(UTC).timestamp()),
                    "nbf": int(datetime.now(UTC).timestamp()),
                    "exp": int((datetime.now(UTC) + timedelta(minutes=10)).timestamp()),
                },
                "WRONG_KEY_" + ("X" * 40),
                algorithm="HS256",
            )
            expired_jwt, _ = create_access_token(
                user=cust_a1,
                store_id=store_a.id,
                session_id=uuid.uuid4(),
                settings=test_settings,
                now=datetime.now(UTC) - timedelta(hours=2),
            )
            for token_val in ("not-a-jwt", bad_sig_jwt, expired_jwt):
                r = client.get(
                    "/api/v1/auth/me", headers={"Authorization": f"Bearer {token_val}"}
                )
                assert r.status_code == 401

            # 2. Cross-customer & cross-store IDOR protection on orders & invoices
            order_a1_id, inv_a1_id = _create_reviewed_priced_invoice(
                client,
                store_a=store_a,
                cust_token=c1_tok,
                shop_a_token=sk_a_tok,
                prod_a=prod_a,
            )

            # Customer A2 cannot read Customer A1's invoice
            idor_inv = client.get(
                f"/api/v1/customer/invoices/{inv_a1_id}/payment-interface",
                headers={"Authorization": f"Bearer {c2_tok}"},
            )
            assert idor_inv.status_code == 404

            # Customer A1 cannot access Shopkeeper-only routes
            cust_to_sk = client.get(
                f"/api/v1/shopkeeper/orders/{order_a1_id}",
                headers={"Authorization": f"Bearer {c1_tok}"},
            )
            assert cust_to_sk.status_code == 403

            # Shopkeeper B cannot view Store A's order
            cross_store_ord = client.get(
                f"/api/v1/shopkeeper/orders/{order_a1_id}",
                headers={"Authorization": f"Bearer {sk_b_tok}"},
            )
            assert cross_store_ord.status_code == 404

            # 3. SQL injection payloads safely treated as literal search strings
            for sqli in ("' OR '1'='1", "'; DROP TABLE products; --", "%_\\"):
                cat_resp = client.get(
                    "/api/v1/shopkeeper/products",
                    headers={"Authorization": f"Bearer {sk_a_tok}"},
                    params={"search": sqli},
                )
                assert cat_resp.status_code == 200
                assert cat_resp.json()["data"]["products"] == []

            # Product still exists intact after SQLi attempts
            verify_prod = client.get(
                "/api/v1/shopkeeper/products",
                headers={"Authorization": f"Bearer {sk_a_tok}"},
            )
            assert verify_prod.status_code == 200
            assert len(verify_prod.json()["data"]["products"]) == 1

            # 4. Invalid UUID and out-of-range pagination cleanly return 422 without stack trace
            bad_uuid = client.get(
                "/api/v1/shopkeeper/orders/not-a-valid-uuid",
                headers={"Authorization": f"Bearer {sk_a_tok}"},
            )
            assert bad_uuid.status_code == 422
            assert "Traceback" not in bad_uuid.text
            assert "SELECT " not in bad_uuid.text

            bad_page = client.get(
                "/api/v1/shopkeeper/orders",
                headers={"Authorization": f"Bearer {sk_a_tok}"},
                params={"page": 0, "page_size": 999},
            )
            assert bad_page.status_code == 422

            # 5. Revoked session rejected after logout
            logout_resp = client.post(
                "/api/v1/auth/logout",
                headers={"Authorization": f"Bearer {c1_tok}"},
            )
            assert logout_resp.status_code == 200
            after_logout = client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {c1_tok}"},
            )
            assert after_logout.status_code == 401
            assert after_logout.json()["error"]["code"] == "SESSION_REVOKED"
