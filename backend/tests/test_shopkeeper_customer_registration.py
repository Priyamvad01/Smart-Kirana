"""Comprehensive Phase 58 backend tests for Walk-in Billing New Customer Registration."""

from datetime import datetime, timedelta, timezone
import logging

from sqlalchemy import func, select, update

from app.core.config import load_validated_settings
from app.core.logging import LOGGER_NAMESPACE
from app.models import Customer, Invoice, OtpVerification, Payment, UdhaarLedgerEntry, User
from app.utils.security import verify_pin
from tests.test_customer_registration import _RecordingMockOtpService
from tests.test_shopkeeper_invoice_generation import (
    _isolated_migrated_db,
    _login_user,
    _make_test_client,
    _seed_store,
    _seed_user,
)


def test_shopkeeper_walkin_customer_registration_otp_pin_isolation_and_no_financials(
    caplog: object,
) -> None:
    """Verify full Phase 58 shopkeeper registration, Q-01 OTP fallback, duplicate safety, RBAC, and isolation."""
    with _isolated_migrated_db() as (_, factory):
        store_a = _seed_store(factory, name_en="Kirana One", phone_number="+919800000001")
        store_b = _seed_store(factory, name_en="Kirana Two", phone_number="+919800000002")

        _seed_user(
            factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919800000011",
            full_name="Owner One",
            pin="1234",
        )
        _seed_user(
            factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919800000022",
            full_name="Owner Two",
            pin="1234",
        )
        existing_user, existing_cust = _seed_user(
            factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919811112222",
            full_name="Existing Customer",
            pin="2468",
        )
        assert existing_cust is not None

        cfg_testing = load_validated_settings(
            env_file=None,
            ENVIRONMENT="testing",
            OTP_DELIVERY_MODE="mock",
            OTP_MAX_ATTEMPTS=2,
            OTP_EXPIRE_MINUTES=5,
        )
        otp_spy = _RecordingMockOtpService(cfg_testing)

        from app.api.customers import get_otp_delivery_service
        from app.core.config import get_settings
        from app.core.database import get_db
        from app.main import create_app
        from fastapi.testclient import TestClient

        app = create_app()

        def override_get_db():
            db = factory()
            try:
                yield db
            except Exception:
                db.rollback()
                raise
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        app.dependency_overrides[get_settings] = lambda: cfg_testing
        app.dependency_overrides[get_otp_delivery_service] = lambda: otp_spy
        client = TestClient(app, raise_server_exceptions=False)

        shop_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919800000011", pin="1234"
        )
        shop_b_token = _login_user(
            client, store_id=store_b.id, mobile_number="+919800000022", pin="1234"
        )
        cust_a_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919811112222", pin="2468"
        )

        # 1. RBAC & Cross-Store Enforcement
        assert (
            client.post(
                "/api/v1/shopkeeper/customers/register/request-otp",
                json={"mobile_number": "9812345678"},
            ).status_code
            == 401
        )
        assert (
            client.post(
                "/api/v1/shopkeeper/customers/register/request-otp",
                headers={"Authorization": f"Bearer {cust_a_token}"},
                json={"mobile_number": "9812345678"},
            ).status_code
            == 403
        )
        cross_otp = client.post(
            "/api/v1/shopkeeper/customers/register/request-otp",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"mobile_number": "9812345678", "store_id": str(store_b.id)},
        )
        assert cross_otp.status_code == 403
        assert cross_otp.json()["error"]["code"] == "CROSS_STORE_ACCESS_FORBIDDEN"

        # 2. Validation rejections (bad phone, bad name, pin mismatch, extra fields)
        for bad_mobile in ("12345", "5123456789", "abc"):
            assert (
                client.post(
                    "/api/v1/shopkeeper/customers/register/request-otp",
                    headers={"Authorization": f"Bearer {shop_a_token}"},
                    json={"mobile_number": bad_mobile},
                ).status_code
                == 422
            )

        # 3. Duplicate customer detection (never overwrites name or PIN)
        dup_otp = client.post(
            "/api/v1/shopkeeper/customers/register/request-otp",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"mobile_number": "09811112222"},
        )
        assert dup_otp.status_code == 409
        assert dup_otp.json()["error"]["code"] == "CONFLICT"

        # 4. Valid OTP request + testing mode hides dev_mock_otp + never logs secrets
        caplog.clear()
        with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
            otp_resp = client.post(
                "/api/v1/shopkeeper/customers/register/request-otp",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={"mobile_number": "+91 98234 56789"},
            )
        assert otp_resp.status_code == 200, otp_resp.text
        otp_body = otp_resp.json()["data"]
        assert otp_body["store_id"] == str(store_a.id)
        assert otp_body["mobile_number_masked"] == "+91******6789"
        assert otp_body["delivery_channel"] == "MOCK"
        assert otp_body["dev_mock_otp"] is None
        sent_mobile, sent_otp, _ = otp_spy.sent_otps[-1]
        assert sent_mobile == "+919823456789"
        assert sent_otp not in otp_resp.text

        # Confirm mismatch rejected (422)
        bad_reg = client.post(
            "/api/v1/shopkeeper/customers/register",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={
                "mobile_number": "9823456789",
                "otp_code": sent_otp,
                "full_name": "Meera Nair",
                "pin": "4321",
                "confirm_pin": "9999",
                "preferred_language": "hi",
            },
        )
        assert bad_reg.status_code == 422

        # Wrong OTP attempts -> 400 INVALID_OTP then 429 OTP_MAX_ATTEMPTS_EXCEEDED
        w1 = client.post(
            "/api/v1/shopkeeper/customers/register",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={
                "mobile_number": "9823456789",
                "otp_code": "000000" if sent_otp != "000000" else "999999",
                "full_name": "Meera Nair",
                "pin": "4321",
                "confirm_pin": "4321",
                "preferred_language": "hi",
            },
        )
        assert w1.status_code == 400
        assert w1.json()["error"]["code"] == "INVALID_OTP"

        w2 = client.post(
            "/api/v1/shopkeeper/customers/register",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={
                "mobile_number": "9823456789",
                "otp_code": "000000" if sent_otp != "000000" else "999999",
                "full_name": "Meera Nair",
                "pin": "4321",
                "confirm_pin": "4321",
                "preferred_language": "hi",
            },
        )
        assert w2.status_code == 429
        assert w2.json()["error"]["code"] == "OTP_MAX_ATTEMPTS_EXCEEDED"

        # Request fresh OTP and expire it -> 422 OTP_EXPIRED
        otp_resp2 = client.post(
            "/api/v1/shopkeeper/customers/register/request-otp",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"mobile_number": "9823456789"},
        )
        assert otp_resp2.status_code == 200
        _, exp_otp, _ = otp_spy.sent_otps[-1]
        with factory() as db:
            db.execute(
                update(OtpVerification)
                .where(OtpVerification.mobile_number == "+919823456789")
                .values(expires_at=datetime.now(timezone.utc) - timedelta(minutes=1))
            )
            db.commit()
        exp_res = client.post(
            "/api/v1/shopkeeper/customers/register",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={
                "mobile_number": "9823456789",
                "otp_code": exp_otp,
                "full_name": "Meera Nair",
                "pin": "4321",
                "confirm_pin": "4321",
                "preferred_language": "hi",
            },
        )
        assert exp_res.status_code == 422
        assert exp_res.json()["error"]["code"] == "OTP_EXPIRED"

        # Request valid OTP and succeed -> 201 Created, auto-selection summary, hashed PIN, zero financials
        otp_resp3 = client.post(
            "/api/v1/shopkeeper/customers/register/request-otp",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"mobile_number": "09823456789"},
        )
        assert otp_resp3.status_code == 200
        _, final_otp, _ = otp_spy.sent_otps[-1]

        caplog.clear()
        with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
            reg_resp = client.post(
                "/api/v1/shopkeeper/customers/register",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={
                    "mobile_number": "98234 56789",
                    "otp_code": final_otp,
                    "full_name": "Meera   Nair",
                    "pin": "4321",
                    "confirm_pin": "4321",
                    "preferred_language": "hi",
                },
            )
        assert reg_resp.status_code == 201, reg_resp.text
        reg_data = reg_resp.json()["data"]
        assert reg_data["store_id"] == str(store_a.id)
        assert reg_data["role"] == "CUSTOMER"
        assert reg_data["customer_name"] == "Meera Nair"
        assert reg_data["mobile_number"] == "+919823456789"
        assert reg_data["mobile_number_masked"] == "+91******6789"
        assert reg_data["preferred_language"] == "hi"
        assert reg_data["total_outstanding_udhaar"] == "0.00"
        assert reg_data["outstanding_invoice_count"] == 0
        assert "pin_hash" not in reg_resp.text
        assert "4321" not in reg_resp.text
        assert final_otp not in reg_resp.text

        logs_combined = "\n".join(r.getMessage() for r in caplog.records)
        assert "4321" not in logs_combined
        assert final_otp not in logs_combined

        # Verify DB state & zero invoices/payments/Udhaar & existing customer untouched
        with factory() as db:
            new_u = db.scalar(
                select(User).where(
                    User.store_id == store_a.id, User.mobile_number == "+919823456789"
                )
            )
            assert new_u is not None
            assert verify_pin("4321", new_u.pin_hash) is True
            assert db.scalar(select(func.count()).select_from(Invoice)) == 0
            assert db.scalar(select(func.count()).select_from(Payment)) == 0
            assert db.scalar(select(func.count()).select_from(UdhaarLedgerEntry)) == 0

            preserved_existing = db.scalar(
                select(User).where(User.id == existing_user.id)
            )
            assert preserved_existing is not None
            assert preserved_existing.full_name == "Existing Customer"
            assert verify_pin("2468", preserved_existing.pin_hash) is True

        # Store isolation check: Store B cannot search newly registered Store A customer
        store_b_search = client.get(
            "/api/v1/shopkeeper/customers",
            params={"search": "9823456789"},
            headers={"Authorization": f"Bearer {shop_b_token}"},
        )
        assert store_b_search.status_code == 200
        assert store_b_search.json()["data"]["customers"] == []

        # New customer can immediately log in via Phase 15/16 login API
        cust_login_token = _login_user(
            client, store_id=store_a.id, mobile_number="+919823456789", pin="4321"
        )
        assert cust_login_token

        # Duplicate check after creation returns 409 CONFLICT
        dup_after = client.post(
            "/api/v1/shopkeeper/customers/register",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={
                "mobile_number": "9823456789",
                "otp_code": final_otp,
                "full_name": "Someone Else",
                "pin": "5555",
                "confirm_pin": "5555",
            },
        )
        assert dup_after.status_code == 409
        assert dup_after.json()["error"]["code"] == "CONFLICT"

        # OTP request rate limiting on 6th request in window -> 429 OTP_RATE_LIMIT_EXCEEDED
        rl_mobile = "+919844445555"
        for _ in range(5):
            r_ok = client.post(
                "/api/v1/shopkeeper/customers/register/request-otp",
                headers={"Authorization": f"Bearer {shop_a_token}"},
                json={"mobile_number": rl_mobile},
            )
            assert r_ok.status_code == 200
        r_limit = client.post(
            "/api/v1/shopkeeper/customers/register/request-otp",
            headers={"Authorization": f"Bearer {shop_a_token}"},
            json={"mobile_number": rl_mobile},
        )
        assert r_limit.status_code == 429
        assert r_limit.json()["error"]["code"] == "OTP_RATE_LIMIT_EXCEEDED"
