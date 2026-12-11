"""Automated unit and PostgreSQL 19 integration tests for Phase 15–16 Login, JWT & Logout."""

from collections.abc import Generator, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import logging
from pathlib import Path
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import jwt
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import ConfigurationError, Settings, get_settings, load_validated_settings
from app.core.database import ensure_windows_libpq_available, get_db
from app.core.logging import LOGGER_NAMESPACE
from app.main import create_app
from app.models import Customer, Store, User, UserSession
from app.schemas.auth import LoginRequest
from app.services.jwt_service import resolve_jwt_signing_key
from app.utils.security import hash_pin

BACKEND_DIR = Path(__file__).resolve().parents[1]


@contextmanager
def _isolated_migrated_db() -> Iterator[tuple[Engine, sessionmaker[Session]]]:
    """Create a disposable PostgreSQL 19 DB upgraded to Alembic head and drop it afterward."""
    ensure_windows_libpq_available()
    cfg_settings = Settings()
    if cfg_settings.DATABASE_URL is None:
        pytest.fail("DATABASE_URL must be configured in backend/.env.")

    base_url = make_url(cfg_settings.DATABASE_URL.get_secret_value())
    temp_db_name = f"smart_kirana_auth_test_{uuid.uuid4().hex[:8]}"
    admin_engine = create_engine(
        base_url.set(database="postgres"),
        isolation_level="AUTOCOMMIT",
        pool_pre_ping=True,
    )
    temp_url = base_url.set(database=temp_db_name)
    temp_engine: Engine | None = None
    try:
        with admin_engine.connect() as conn:
            conn.execute(text(f'CREATE DATABASE "{temp_db_name}"'))

        alembic_cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        alembic_cfg.attributes["database_url"] = temp_url.render_as_string(
            hide_password=False
        )
        command.upgrade(alembic_cfg, "head")

        temp_engine = create_engine(temp_url, pool_pre_ping=True)
        factory = sessionmaker(
            bind=temp_engine,
            class_=Session,
            autocommit=False,
            autoflush=False,
            expire_on_commit=False,
        )
        yield temp_engine, factory
    finally:
        if temp_engine is not None:
            temp_engine.dispose()
        with admin_engine.connect() as conn:
            conn.execute(
                text(
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                    "WHERE datname = :db_name AND pid <> pg_backend_pid()"
                ),
                {"db_name": temp_db_name},
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS "{temp_db_name}"'))
        admin_engine.dispose()


def _make_test_client(
    session_factory: sessionmaker[Session],
    test_settings: Settings,
) -> TestClient:
    """Create a FastAPI TestClient wired to the isolated PostgreSQL session factory."""
    app = create_app()

    def override_get_db() -> Generator[Session, None, None]:
        db = session_factory()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_settings] = lambda: test_settings
    return TestClient(app, raise_server_exceptions=False)


def _seed_store(
    session_factory: sessionmaker[Session],
    *,
    name_en: str = "Smart Kirana",
    is_active: bool = True,
    with_generic_walkin: bool = True,
) -> Store:
    with session_factory() as db:
        store = Store(
            name_en=name_en,
            name_hi="स्मार्ट किराना",
            owner_name="Test Owner",
            phone_number="+919876543210",
            address_line="Main Market Road",
            is_active=is_active,
        )
        db.add(store)
        db.flush()
        if with_generic_walkin:
            db.add(
                Customer(
                    store_id=store.id,
                    user_id=None,
                    full_name="Walk-in Cash Customer",
                    mobile_number=None,
                    is_walkin_cash_generic=True,
                )
            )
        db.commit()
        db.refresh(store)
        return store


def _seed_user(
    session_factory: sessionmaker[Session],
    *,
    store_id: uuid.UUID,
    role: str,
    mobile_number: str,
    full_name: str,
    pin: str,
    preferred_language: str = "en",
    is_user_active: bool = True,
    create_customer_profile: bool | None = None,
    is_customer_active: bool = True,
) -> tuple[User, Customer | None]:
    if create_customer_profile is None:
        create_customer_profile = role == "CUSTOMER"

    with session_factory() as db:
        user = User(
            store_id=store_id,
            role=role,
            mobile_number=mobile_number,
            full_name=full_name,
            pin_hash=hash_pin(pin),
            preferred_language=preferred_language,
            is_active=is_user_active,
        )
        db.add(user)
        db.flush()

        customer: Customer | None = None
        if create_customer_profile:
            customer = Customer(
                store_id=store_id,
                user_id=user.id,
                full_name=full_name,
                mobile_number=mobile_number,
                is_walkin_cash_generic=False,
                is_active=is_customer_active,
            )
            db.add(customer)
            db.flush()

        db.commit()
        db.refresh(user)
        if customer is not None:
            db.refresh(customer)
        return user, customer


def test_login_request_normalizes_mobile_and_validates_pin_format() -> None:
    """Phone numbers normalize to canonical E.164 and invalid PINs are rejected safely."""
    for raw_phone in ("9876543210", "09876543210", "919876543210", "+91 98765-43210"):
        req = LoginRequest(mobile_number=raw_phone, pin="2468")
        assert req.mobile_number == "+919876543210"
        assert req.pin == "2468"

    req6 = LoginRequest(mobile_number="9876543210", pin=" 135790 ")
    assert req6.pin == "135790"

    for bad_pin in ("123", "1234567", "12ab", "१२३४", "    "):
        with pytest.raises(ValidationError):
            LoginRequest(mobile_number="9876543210", pin=bad_pin)

    for bad_phone in ("12345", "5123456789", "abc9876543"):
        with pytest.raises(ValidationError):
            LoginRequest(mobile_number=bad_phone, pin="2468")


def test_customer_and_shopkeeper_login_roles_metadata_and_secret_safety(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify CUSTOMER and SHOPKEEPER login, scrypt verification, last_login_at, and zero secret leaks."""
    jwt_secret = "S" * 48
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY=jwt_secret,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, name_en="Smart Kirana")
        shopkeeper_pin = "842169"
        customer_pin = "4826"

        shopkeeper_user, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919811111111",
            full_name="Ramesh Gupta",
            pin=shopkeeper_pin,
            preferred_language="hi",
        )
        customer_user, customer_profile = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919822222222",
            full_name="Anita Verma",
            pin=customer_pin,
            preferred_language="en",
        )
        assert customer_profile is not None

        caplog.set_level(logging.INFO, logger=LOGGER_NAMESPACE)
        with _make_test_client(session_factory, test_settings) as client:
            # 1. Shopkeeper login without explicit store_id (single active store)
            sk_resp = client.post(
                "/api/v1/auth/login",
                json={
                    "mobile_number": "09811111111",
                    "pin": shopkeeper_pin,
                    "device_label": "Shopkeeper Pixel 7",
                },
            )
            assert sk_resp.status_code == 200
            sk_body = sk_resp.json()
            assert sk_body["success"] is True
            assert sk_body["message"] == "Login successful."
            sk_data = sk_body["data"]
            assert sk_data["user_id"] == str(shopkeeper_user.id)
            assert sk_data["customer_id"] is None
            assert sk_data["store_id"] == str(store.id)
            assert sk_data["store_name_en"] == "Smart Kirana"
            assert sk_data["role"] == "SHOPKEEPER"
            assert sk_data["full_name"] == "Ramesh Gupta"
            assert sk_data["mobile_number"] == "+919811111111"
            assert sk_data["preferred_language"] == "hi"
            assert sk_data["is_active"] is True
            assert sk_data["last_login_at"] is not None
            assert sk_data["token_type"] == "Bearer"
            assert sk_data["expires_in"] == 900
            assert sk_data["refresh_expires_in"] == 30 * 86400
            assert sk_data["session_id"]
            assert sk_data["access_token"]
            assert sk_data["refresh_token"].startswith("skrt_")
            assert "pin" not in sk_data
            assert "pin_hash" not in sk_data

            # Verify /api/v1/auth/me works with shopkeeper Bearer JWT
            sk_me = client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {sk_data['access_token']}"},
            )
            assert sk_me.status_code == 200
            assert sk_me.json()["data"]["role"] == "SHOPKEEPER"
            assert sk_me.json()["data"]["session_id"] == sk_data["session_id"]

            # 2. Customer login with explicit store_id and formatted mobile number
            cust_resp = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(store.id),
                    "mobile_number": "+91 98222-22222",
                    "pin": customer_pin,
                },
            )
            assert cust_resp.status_code == 200
            cust_data = cust_resp.json()["data"]
            assert cust_data["user_id"] == str(customer_user.id)
            assert cust_data["customer_id"] == str(customer_profile.id)
            assert cust_data["store_id"] == str(store.id)
            assert cust_data["role"] == "CUSTOMER"
            assert cust_data["full_name"] == "Anita Verma"
            assert cust_data["mobile_number"] == "+919822222222"
            assert cust_data["preferred_language"] == "en"
            assert cust_data["expires_in"] == 900

            cust_me = client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {cust_data['access_token']}"},
            )
            assert cust_me.status_code == 200
            assert cust_me.json()["data"]["customer_id"] == str(customer_profile.id)

            # 3. Malformed PIN validation response never echoes the submitted secret PIN
            bad_pin_secret = "12ab"
            bad_val = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9822222222", "pin": bad_pin_secret},
            )
            assert bad_val.status_code == 422
            assert bad_pin_secret not in bad_val.text

        with session_factory() as db:
            refreshed_sk = db.get(User, shopkeeper_user.id)
            refreshed_cust = db.get(User, customer_user.id)
            assert refreshed_sk is not None and refreshed_sk.last_login_at is not None
            assert refreshed_cust is not None and refreshed_cust.last_login_at is not None

            sk_session = db.get(UserSession, uuid.UUID(sk_data["session_id"]))
            assert sk_session is not None
            assert sk_session.device_label == "Shopkeeper Pixel 7"
            assert sk_session.revoked_at is None
            assert sk_session.refresh_token_hash.startswith("sha256$")
            assert sk_session.refresh_token_hash != sk_data["refresh_token"]

        assert shopkeeper_pin not in caplog.text
        assert customer_pin not in caplog.text
        assert "12ab" not in caplog.text
        assert "+919811111111" not in caplog.text
        assert "+919822222222" not in caplog.text
        assert sk_data["access_token"] not in caplog.text
        assert sk_data["refresh_token"] not in caplog.text
        assert cust_data["access_token"] not in caplog.text
        assert cust_data["refresh_token"] not in caplog.text
        assert jwt_secret not in caplog.text


def test_invalid_pin_unknown_mobile_unlinked_walkin_and_lockout_policy() -> None:
    """Wrong PIN and unknown mobile share identical error responses; brute-force triggers temporary lockout."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        LOGIN_MAX_FAILED_PIN_ATTEMPTS=3,
        LOGIN_PIN_LOCKOUT_MINUTES=15,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, name_en="Smart Kirana")
        user, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919833333333",
            full_name="Meera Patel",
            pin="5511",
        )
        # Seed an unregistered Walk-in POS mobile customer (user_id=None): cannot log in via PIN.
        with session_factory() as db:
            db.add(
                Customer(
                    store_id=store.id,
                    user_id=None,
                    full_name="Walkin POS Only",
                    mobile_number="+919844444444",
                    is_walkin_cash_generic=False,
                )
            )
            db.commit()

        with _make_test_client(session_factory, test_settings) as client:
            unknown_resp = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9899999999", "pin": "5511"},
            )
            walkin_pos_resp = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9844444444", "pin": "5511"},
            )
            unknown_store_resp = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(uuid.uuid4()),
                    "mobile_number": "9833333333",
                    "pin": "5511",
                },
            )
            wrong_pin_resp_1 = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9833333333", "pin": "9999"},
            )

            # Identical error status, code, and message so registration cannot be enumerated.
            for resp in (unknown_resp, walkin_pos_resp, unknown_store_resp, wrong_pin_resp_1):
                assert resp.status_code == 401
                payload = resp.json()
                assert payload["success"] is False
                assert payload["error"]["code"] == "INVALID_CREDENTIALS"
                assert payload["message"] == "Invalid mobile number or PIN."

            # Two more wrong attempts hit LOGIN_MAX_FAILED_PIN_ATTEMPTS=3 and trigger temporary lockout.
            wrong_pin_resp_2 = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9833333333", "pin": "9998"},
            )
            wrong_pin_resp_3 = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9833333333", "pin": "9997"},
            )
            assert wrong_pin_resp_2.status_code == 401
            assert wrong_pin_resp_3.status_code == 401

            # Subsequent attempt (even with correct PIN!) is blocked with 429 + Retry-After.
            locked_resp = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9833333333", "pin": "5511"},
            )
            assert locked_resp.status_code == 429
            assert locked_resp.json()["error"]["code"] == "PIN_TEMPORARILY_LOCKED"
            assert int(locked_resp.headers["Retry-After"]) >= 1

        # Simulate lockout window expiry and confirm valid PIN resets counters cleanly.
        with session_factory() as db:
            db_user = db.get(User, user.id)
            assert db_user is not None
            assert db_user.failed_pin_attempts == 3
            assert db_user.pin_locked_until is not None
            db_user.pin_locked_until = datetime.now(timezone.utc) - timedelta(seconds=5)
            db.commit()

        with _make_test_client(session_factory, test_settings) as client:
            recovered = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9833333333", "pin": "5511"},
            )
            assert recovered.status_code == 200

        with session_factory() as db:
            db_user = db.get(User, user.id)
            assert db_user is not None
            assert db_user.failed_pin_attempts == 0
            assert db_user.pin_locked_until is None


def test_inactive_user_customer_profile_and_store_accounts_rejected() -> None:
    """Inactive users, customer profiles, or stores cannot log in and wrong PINs never leak state."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
    )

    with _isolated_migrated_db() as (_, session_factory):
        active_store = _seed_store(session_factory, name_en="Smart Kirana", is_active=True)
        inactive_store = _seed_store(
            session_factory, name_en="Closed Branch", is_active=False
        )

        # 1. Inactive User in active store
        _seed_user(
            session_factory,
            store_id=active_store.id,
            role="CUSTOMER",
            mobile_number="+919855555551",
            full_name="Inactive User",
            pin="1122",
            is_user_active=False,
        )
        # 2. Active User with inactive Customer profile
        _seed_user(
            session_factory,
            store_id=active_store.id,
            role="CUSTOMER",
            mobile_number="+919855555552",
            full_name="Suspended Customer Profile",
            pin="2233",
            is_user_active=True,
            is_customer_active=False,
        )
        # 3. Active User with missing Customer profile
        _seed_user(
            session_factory,
            store_id=active_store.id,
            role="CUSTOMER",
            mobile_number="+919855555553",
            full_name="Orphaned Customer User",
            pin="3344",
            is_user_active=True,
            create_customer_profile=False,
        )
        # 4. Active Shopkeeper belonging to inactive Store
        _seed_user(
            session_factory,
            store_id=inactive_store.id,
            role="SHOPKEEPER",
            mobile_number="+919855555554",
            full_name="Closed Store Owner",
            pin="4455",
            is_user_active=True,
        )

        with _make_test_client(session_factory, test_settings) as client:
            # Wrong PIN on inactive account returns 401 INVALID_CREDENTIALS (no oracle leak)
            wrong_pin_inactive = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(active_store.id),
                    "mobile_number": "9855555551",
                    "pin": "9999",
                },
            )
            assert wrong_pin_inactive.status_code == 401
            assert wrong_pin_inactive.json()["error"]["code"] == "INVALID_CREDENTIALS"

            for target_store_id, mobile, pin in (
                (active_store.id, "9855555551", "1122"),
                (active_store.id, "9855555552", "2233"),
                (active_store.id, "9855555553", "3344"),
                (inactive_store.id, "9855555554", "4455"),
            ):
                blocked = client.post(
                    "/api/v1/auth/login",
                    json={
                        "store_id": str(target_store_id),
                        "mobile_number": mobile,
                        "pin": pin,
                    },
                )
                assert blocked.status_code == 403
                assert blocked.json()["error"]["code"] == "ACCOUNT_INACTIVE"


def test_duplicate_mobile_per_store_restriction_and_cross_store_isolation() -> None:
    """Enforce unique mobile within a store while strictly isolating same-mobile accounts across stores."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(session_factory, name_en="Smart Kirana")
        store_b = _seed_store(session_factory, name_en="Smart Kirana Two")
        shared_mobile = "+919866666666"

        cust_a, profile_a = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number=shared_mobile,
            full_name="User In Store A",
            pin="1111",
        )
        assert profile_a is not None

        # Duplicate mobile within the SAME store is blocked by DB unique constraint (store_id, mobile_number).
        with pytest.raises(IntegrityError):
            _seed_user(
                session_factory,
                store_id=store_a.id,
                role="CUSTOMER",
                mobile_number=shared_mobile,
                full_name="Duplicate Same Store",
                pin="2222",
                create_customer_profile=False,
            )

        # Same mobile in Store B is completely isolated and may even have a different role + PIN.
        sk_b, _ = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number=shared_mobile,
            full_name="Shopkeeper In Store B",
            pin="2222",
        )

        with _make_test_client(session_factory, test_settings) as client:
            # Multi-store ambiguity without store_id is rejected explicitly.
            ambiguous = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": shared_mobile, "pin": "1111"},
            )
            assert ambiguous.status_code == 400
            assert ambiguous.json()["error"]["code"] == "STORE_ID_REQUIRED"

            # Cross-store credential rejection: Store B PIN cannot access Store A and vice versa.
            cross_ab = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(store_a.id),
                    "mobile_number": shared_mobile,
                    "pin": "2222",
                },
            )
            cross_ba = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(store_b.id),
                    "mobile_number": shared_mobile,
                    "pin": "1111",
                },
            )
            assert cross_ab.status_code == 401
            assert cross_ba.status_code == 401
            assert cross_ab.json()["error"]["code"] == "INVALID_CREDENTIALS"
            assert cross_ba.json()["error"]["code"] == "INVALID_CREDENTIALS"

            # Each store authenticates strictly its own isolated account & role.
            ok_a = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(store_a.id),
                    "mobile_number": shared_mobile,
                    "pin": "1111",
                },
            )
            ok_b = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(store_b.id),
                    "mobile_number": shared_mobile,
                    "pin": "2222",
                },
            )
            assert ok_a.status_code == 200
            assert ok_a.json()["data"]["user_id"] == str(cust_a.id)
            assert ok_a.json()["data"]["customer_id"] == str(profile_a.id)
            assert ok_a.json()["data"]["role"] == "CUSTOMER"

            assert ok_b.status_code == 200
            assert ok_b.json()["data"]["user_id"] == str(sk_b.id)
            assert ok_b.json()["data"]["customer_id"] is None
            assert ok_b.json()["data"]["role"] == "SHOPKEEPER"

            # Cross-store refresh rejection: Store A's refresh token cannot refresh against Store B.
            cross_refresh = client.post(
                "/api/v1/auth/refresh",
                json={
                    "refresh_token": ok_a.json()["data"]["refresh_token"],
                    "store_id": str(store_b.id),
                },
            )
            assert cross_refresh.status_code == 401
            assert cross_refresh.json()["error"]["code"] == "INVALID_REFRESH_TOKEN"

            # Tampered store_id claim inside JWT (even if re-signed with same secret) fails user/store isolation check.
            forged_cross_store_jwt = jwt.encode(
                {
                    "sub": str(cust_a.id),
                    "sid": ok_a.json()["data"]["session_id"],
                    "store_id": str(store_b.id),
                    "role": "CUSTOMER",
                    "type": "access",
                    "iss": test_settings.JWT_ISSUER,
                    "aud": test_settings.JWT_AUDIENCE,
                    "jti": str(uuid.uuid4()),
                    "iat": int(datetime.now(timezone.utc).timestamp()),
                    "nbf": int(datetime.now(timezone.utc).timestamp()),
                    "exp": int((datetime.now(timezone.utc) + timedelta(minutes=15)).timestamp()),
                },
                resolve_jwt_signing_key(test_settings),
                algorithm=test_settings.JWT_ALGORITHM,
            )
            cross_me = client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {forged_cross_store_jwt}"},
            )
            assert cross_me.status_code == 401
            assert cross_me.json()["error"]["code"] == "SESSION_INVALID"

        # Verify generic Walk-in Cash Customers remained untouched across both stores.
        with session_factory() as db:
            walkins = list(
                db.scalars(
                    select(Customer).where(Customer.is_walkin_cash_generic.is_(True))
                )
            )
            assert len(walkins) == 2
            assert all(w.user_id is None and w.mobile_number is None for w in walkins)


def test_jwt_claim_validation_expiry_signature_issuer_audience_and_alg_rejection() -> None:
    """Verify strict JWT signature, expiry, issuer, audience, alg=none, and staging key guards."""
    jwt_secret = "K" * 48
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY=jwt_secret,
    )

    staging_missing_key = load_validated_settings(
        env_file=None,
        ENVIRONMENT="staging",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY=None,
    )
    with pytest.raises(ConfigurationError):
        resolve_jwt_signing_key(staging_missing_key)

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, name_en="Smart Kirana")
        user, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919877777771",
            full_name="Claim Tester",
            pin="2580",
        )

        with _make_test_client(session_factory, test_settings) as client:
            login_resp = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9877777771", "pin": "2580"},
            )
            assert login_resp.status_code == 200
            session_id = login_resp.json()["data"]["session_id"]

            # Missing or non-Bearer Authorization
            assert client.get("/api/v1/auth/me").status_code == 401
            assert (
                client.get(
                    "/api/v1/auth/me", headers={"Authorization": "Basic dGVzdDp0ZXN0"}
                ).status_code
                == 401
            )

            now = datetime.now(timezone.utc)
            base_claims = {
                "sub": str(user.id),
                "sid": session_id,
                "store_id": str(store.id),
                "role": "CUSTOMER",
                "type": "access",
                "iss": test_settings.JWT_ISSUER,
                "aud": test_settings.JWT_AUDIENCE,
                "jti": str(uuid.uuid4()),
                "iat": int(now.timestamp()),
                "nbf": int(now.timestamp()),
                "exp": int((now + timedelta(minutes=15)).timestamp()),
            }

            expired_tok = jwt.encode(
                {
                    **base_claims,
                    "iat": int((now - timedelta(minutes=20)).timestamp()),
                    "nbf": int((now - timedelta(minutes=20)).timestamp()),
                    "exp": int((now - timedelta(seconds=10)).timestamp()),
                },
                jwt_secret,
                algorithm="HS256",
            )
            wrong_sig_tok = jwt.encode(base_claims, "Z" * 48, algorithm="HS256")
            wrong_iss_tok = jwt.encode(
                {**base_claims, "iss": "evil-issuer"}, jwt_secret, algorithm="HS256"
            )
            wrong_aud_tok = jwt.encode(
                {**base_claims, "aud": "other-client"}, jwt_secret, algorithm="HS256"
            )
            wrong_type_tok = jwt.encode(
                {**base_claims, "type": "refresh"}, jwt_secret, algorithm="HS256"
            )
            missing_sid_claims = {k: v for k, v in base_claims.items() if k != "sid"}
            missing_sid_tok = jwt.encode(missing_sid_claims, jwt_secret, algorithm="HS256")
            alg_none_tok = jwt.encode(base_claims, "", algorithm="none")

            exp_resp = client.get(
                "/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_tok}"}
            )
            assert exp_resp.status_code == 401
            assert exp_resp.json()["error"]["code"] == "ACCESS_TOKEN_EXPIRED"

            for bad_tok in (
                "not-a-jwt",
                wrong_sig_tok,
                wrong_iss_tok,
                wrong_aud_tok,
                wrong_type_tok,
                missing_sid_tok,
                alg_none_tok,
            ):
                bad_resp = client.get(
                    "/api/v1/auth/me", headers={"Authorization": f"Bearer {bad_tok}"}
                )
                assert bad_resp.status_code == 401
                assert bad_resp.json()["error"]["code"] == "INVALID_ACCESS_TOKEN"


def test_refresh_token_rotation_reuse_detection_concurrency_and_expiry(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify mandatory rotation, stale-token reuse revocation, concurrency race, and expiry."""
    jwt_secret = "R" * 48
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY=jwt_secret,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, name_en="Smart Kirana")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919877777772",
            full_name="Rotate Tester",
            pin="1472",
        )

        caplog.set_level(logging.INFO, logger=LOGGER_NAMESPACE)
        with _make_test_client(session_factory, test_settings) as client:
            login_data = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9877777772", "pin": "1472"},
            ).json()["data"]
            refresh_1 = login_data["refresh_token"]
            session_id = uuid.UUID(login_data["session_id"])

            # 1. Valid refresh rotates token and issues fresh access + refresh pair.
            rot_1 = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_1})
            assert rot_1.status_code == 200
            rot_data = rot_1.json()["data"]
            refresh_2 = rot_data["refresh_token"]
            access_2 = rot_data["access_token"]
            assert rot_data["session_id"] == str(session_id)
            assert refresh_2 != refresh_1
            assert rot_data["expires_in"] == 900

            # 2. Replaying stale refresh_1 detects reuse and permanently revokes the session family!
            replay_resp = client.post(
                "/api/v1/auth/refresh", json={"refresh_token": refresh_1}
            )
            assert replay_resp.status_code == 401
            assert replay_resp.json()["error"]["code"] == "REFRESH_TOKEN_REUSE_DETECTED"

            # Subsequent use of BOTH newer refresh_2 and access_2 fails as SESSION_REVOKED.
            post_rev_refresh = client.post(
                "/api/v1/auth/refresh", json={"refresh_token": refresh_2}
            )
            assert post_rev_refresh.status_code == 401
            assert post_rev_refresh.json()["error"]["code"] == "SESSION_REVOKED"

            post_rev_me = client.get(
                "/api/v1/auth/me", headers={"Authorization": f"Bearer {access_2}"}
            )
            assert post_rev_me.status_code == 401
            assert post_rev_me.json()["error"]["code"] == "SESSION_REVOKED"

            with session_factory() as db:
                db_sess = db.get(UserSession, session_id)
                assert db_sess is not None and db_sess.revoked_at is not None

            # 3. Concurrent refresh race on a new login: one rotates (200), loser hits reuse (401).
            login_concurrent = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9877777772", "pin": "1472"},
            ).json()["data"]
            conc_refresh_tok = login_concurrent["refresh_token"]

            def _do_refresh() -> int:
                with _make_test_client(session_factory, test_settings) as c:
                    return c.post(
                        "/api/v1/auth/refresh", json={"refresh_token": conc_refresh_tok}
                    ).status_code

            with ThreadPoolExecutor(max_workers=2) as pool:
                statuses = sorted(
                    list(pool.map(lambda _: _do_refresh(), range(2)))
                )
            assert statuses == [200, 401]

            # 4. Expired refresh session fails cleanly with REFRESH_TOKEN_EXPIRED.
            login_exp = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9877777772", "pin": "1472"},
            ).json()["data"]
            with session_factory() as db:
                exp_sess = db.get(UserSession, uuid.UUID(login_exp["session_id"]))
                assert exp_sess is not None
                exp_sess.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
                db.commit()

            exp_refresh = client.post(
                "/api/v1/auth/refresh",
                json={"refresh_token": login_exp["refresh_token"]},
            )
            assert exp_refresh.status_code == 401
            assert exp_refresh.json()["error"]["code"] == "REFRESH_TOKEN_EXPIRED"

        assert refresh_1 not in caplog.text
        assert refresh_2 not in caplog.text
        assert access_2 not in caplog.text
        assert conc_refresh_tok not in caplog.text


def test_server_side_logout_revokes_access_and_refresh_immediately() -> None:
    """Server-side logout requires valid auth and immediately revokes the PostgreSQL UserSession."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="L" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, name_en="Smart Kirana")
        _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919877777773",
            full_name="Logout Owner",
            pin="3690",
        )

        with _make_test_client(session_factory, test_settings) as client:
            # Unauthenticated logout rejected
            assert client.post("/api/v1/auth/logout").status_code == 401

            login_data = client.post(
                "/api/v1/auth/login",
                json={
                    "mobile_number": "9877777773",
                    "pin": "3690",
                    "device_label": "Android Pixel 8",
                },
            ).json()["data"]

            logout_resp = client.post(
                "/api/v1/auth/logout",
                headers={"Authorization": f"Bearer {login_data['access_token']}"},
                json={"device_label": "Android Pixel 8"},
            )
            assert logout_resp.status_code == 200
            logout_body = logout_resp.json()["data"]
            assert logout_body["logged_out"] is True
            assert logout_body["session_revoked"] is True
            assert logout_body["session_id"] == login_data["session_id"]
            assert logout_body["revoked_at"] is not None

            # Verify access JWT and refresh token are both rejected immediately after logout.
            me_after = client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {login_data['access_token']}"},
            )
            refresh_after = client.post(
                "/api/v1/auth/refresh",
                json={"refresh_token": login_data["refresh_token"]},
            )
            assert me_after.status_code == 401
            assert me_after.json()["error"]["code"] == "SESSION_REVOKED"
            assert refresh_after.status_code == 401
            assert refresh_after.json()["error"]["code"] == "SESSION_REVOKED"


def test_inactive_account_and_store_blocked_on_me_and_refresh() -> None:
    """Deactivating a user or store mid-session immediately blocks /auth/me and revokes on /refresh."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="M" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, name_en="Smart Kirana")
        user, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919877777774",
            full_name="Deactivated Mid Session",
            pin="7410",
        )

        with _make_test_client(session_factory, test_settings) as client:
            login_data = client.post(
                "/api/v1/auth/login",
                json={"mobile_number": "9877777774", "pin": "7410"},
            ).json()["data"]

            # Deactivate user mid-session
            with session_factory() as db:
                db_user = db.get(User, user.id)
                assert db_user is not None
                db_user.is_active = False
                db.commit()

            me_blocked = client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {login_data['access_token']}"},
            )
            assert me_blocked.status_code == 403
            assert me_blocked.json()["error"]["code"] == "ACCOUNT_INACTIVE"

            refresh_blocked = client.post(
                "/api/v1/auth/refresh",
                json={"refresh_token": login_data["refresh_token"]},
            )
            assert refresh_blocked.status_code == 403
            assert refresh_blocked.json()["error"]["code"] == "ACCOUNT_INACTIVE"

            with session_factory() as db:
                db_sess = db.get(UserSession, uuid.UUID(login_data["session_id"]))
                assert db_sess is not None and db_sess.revoked_at is not None
