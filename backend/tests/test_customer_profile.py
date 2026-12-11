"""Automated unit and PostgreSQL 19 integration tests for Phase 18 Customer Profile Management."""

from collections.abc import Generator, Iterator
from contextlib import contextmanager
from pathlib import Path
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings, load_validated_settings
from app.core.database import ensure_windows_libpq_available, get_db
from app.main import create_app
from app.models import Customer, Store, User
from app.schemas.customer_profile import CustomerProfileUpdateRequest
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
    temp_db_name = f"smart_kirana_cprof_test_{uuid.uuid4().hex[:8]}"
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
    name_hi: str = "स्मार्ट किराना",
    phone_number: str = "+919876543210",
    address_line: str = "Station Road, Sector 4",
    opening_hours: str = "07:00 AM - 10:00 PM",
) -> Store:
    with session_factory() as db:
        store = Store(
            name_en=name_en,
            name_hi=name_hi,
            owner_name="Store Owner",
            phone_number=phone_number,
            address_line=address_line,
            opening_hours=opening_hours,
            is_active=True,
        )
        db.add(store)
        db.flush()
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
) -> tuple[User, Customer | None]:
    with session_factory() as db:
        user = User(
            store_id=store_id,
            role=role,
            mobile_number=mobile_number,
            full_name=full_name,
            pin_hash=hash_pin(pin),
            preferred_language=preferred_language,
            is_active=True,
        )
        db.add(user)
        db.flush()
        customer: Customer | None = None
        if role == "CUSTOMER":
            customer = Customer(
                store_id=store_id,
                user_id=user.id,
                full_name=full_name,
                mobile_number=mobile_number,
                is_walkin_cash_generic=False,
                is_active=True,
            )
            db.add(customer)
            db.flush()
        db.commit()
        db.refresh(user)
        if customer is not None:
            db.refresh(customer)
        return user, customer


def _login(
    client: TestClient,
    *,
    store_id: uuid.UUID,
    mobile_number: str,
    pin: str,
) -> dict:
    resp = client.post(
        "/api/v1/auth/login",
        json={"store_id": str(store_id), "mobile_number": mobile_number, "pin": pin},
    )
    assert resp.status_code == 200
    return resp.json()["data"]


def test_profile_update_request_schema_validation() -> None:
    """Validate permitted update fields and reject empty, null, invalid, or restricted extras."""
    valid_both = CustomerProfileUpdateRequest(
        full_name="  Priya   Sharma ",
        preferred_language=" HI ",  # type: ignore[arg-type]
    )
    assert valid_both.full_name == "Priya Sharma"
    assert valid_both.preferred_language == "hi"

    for bad_payload in (
        {},
        {"full_name": "   "},
        {"full_name": "A"},
        {"full_name": None},
        {"preferred_language": None},
        {"preferred_language": "fr"},
        {"preferred_language": "hindi"},
        {"mobile_number": "+919999999999"},
        {"role": "SHOPKEEPER"},
        {"user_id": str(uuid.uuid4())},
        {"customer_id": str(uuid.uuid4())},
        {"store_id": str(uuid.uuid4())},
        {"is_active": False},
        {"pin": "9999"},
    ):
        with pytest.raises(ValidationError):
            CustomerProfileUpdateRequest(**bad_payload)  # type: ignore[arg-type]


def test_customer_profile_retrieval_and_valid_updates_sync_tables() -> None:
    """Retrieve own profile + store info, and verify PATCH syncs both users & customers."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="C" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, name_en="Smart Kirana")
        cust_user, cust_profile = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919850000001",
            full_name="Sita Devi",
            pin="2468",
            preferred_language="en",
        )
        assert cust_profile is not None

        with _make_test_client(session_factory, test_settings) as client:
            tokens = _login(
                client, store_id=store.id, mobile_number="9850000001", pin="2468"
            )
            headers = {"Authorization": f"Bearer {tokens['access_token']}"}

            # 1. GET profile
            get_resp = client.get("/api/v1/customer/profile", headers=headers)
            assert get_resp.status_code == 200
            body = get_resp.json()
            assert body["success"] is True
            data = body["data"]
            assert data["user_id"] == str(cust_user.id)
            assert data["customer_id"] == str(cust_profile.id)
            assert data["store_id"] == str(store.id)
            assert data["role"] == "CUSTOMER"
            assert data["full_name"] == "Sita Devi"
            assert data["mobile_number"] == "+919850000001"
            assert data["preferred_language"] == "en"
            assert data["is_active"] is True
            assert data["created_at"]
            assert data["updated_at"]
            assert data["store"]["store_id"] == str(store.id)
            assert data["store"]["name_en"] == "Smart Kirana"
            assert data["store"]["name_hi"] == "स्मार्ट किराना"
            assert data["store"]["phone_number"] == "+919876543210"
            assert data["store"]["address_line"] == "Station Road, Sector 4"
            assert data["store"]["opening_hours"] == "07:00 AM - 10:00 PM"
            assert data["store"]["is_active"] is True
            assert "pin" not in data
            assert "pin_hash" not in data

            # 2. PATCH preferred_language only
            patch_lang = client.patch(
                "/api/v1/customer/profile",
                headers=headers,
                json={"preferred_language": "hi"},
            )
            assert patch_lang.status_code == 200
            assert patch_lang.json()["data"]["preferred_language"] == "hi"
            assert patch_lang.json()["data"]["full_name"] == "Sita Devi"

            # 3. PATCH full_name only (normalizes whitespace and syncs both tables)
            patch_name = client.patch(
                "/api/v1/customer/profile",
                headers=headers,
                json={"full_name": "  Sita   Kumari  "},
            )
            assert patch_name.status_code == 200
            assert patch_name.json()["data"]["full_name"] == "Sita Kumari"
            assert patch_name.json()["data"]["preferred_language"] == "hi"

            # 4. PATCH both fields back and check /auth/me stays consistent
            patch_both = client.patch(
                "/api/v1/customer/profile",
                headers=headers,
                json={"full_name": "Sita Verma", "preferred_language": "en"},
            )
            assert patch_both.status_code == 200
            assert patch_both.json()["data"]["full_name"] == "Sita Verma"
            assert patch_both.json()["data"]["preferred_language"] == "en"

            me_resp = client.get("/api/v1/auth/me", headers=headers)
            assert me_resp.status_code == 200
            assert me_resp.json()["data"]["full_name"] == "Sita Verma"
            assert me_resp.json()["data"]["preferred_language"] == "en"

        with session_factory() as db:
            db_user = db.get(User, cust_user.id)
            db_cust = db.get(Customer, cust_profile.id)
            assert db_user is not None and db_cust is not None
            assert db_user.full_name == "Sita Verma"
            assert db_cust.full_name == "Sita Verma"
            assert db_user.preferred_language == "en"


def test_restricted_fields_cannot_be_modified_and_invalid_inputs_fail_422() -> None:
    """Reject mobile_number, role, IDs, status, PIN, and malformed inputs with 422 without mutating DB."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="D" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, name_en="Smart Kirana")
        cust_user, cust_profile = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919850000002",
            full_name="Original Name",
            pin="1357",
            preferred_language="en",
        )
        assert cust_profile is not None
        original_pin_hash = cust_user.pin_hash

        with _make_test_client(session_factory, test_settings) as client:
            tokens = _login(
                client, store_id=store.id, mobile_number="9850000002", pin="1357"
            )
            headers = {"Authorization": f"Bearer {tokens['access_token']}"}

            for bad_body in (
                {"mobile_number": "+919899999999", "full_name": "Hacker"},
                {"role": "SHOPKEEPER", "full_name": "Hacker"},
                {"user_id": str(uuid.uuid4())},
                {"customer_id": str(uuid.uuid4())},
                {"store_id": str(uuid.uuid4())},
                {"is_active": False},
                {"pin": "9999"},
                {"pin_hash": "scrypt$fake"},
                {"is_walkin_cash_generic": True},
                {"full_name": "A"},
                {"preferred_language": "es"},
                {},
            ):
                resp = client.patch(
                    "/api/v1/customer/profile",
                    headers=headers,
                    json=bad_body,
                )
                assert resp.status_code == 422
                assert resp.json()["error"]["code"] == "VALIDATION_ERROR"

        with session_factory() as db:
            db_user = db.get(User, cust_user.id)
            db_cust = db.get(Customer, cust_profile.id)
            assert db_user is not None and db_cust is not None
            assert db_user.full_name == "Original Name"
            assert db_cust.full_name == "Original Name"
            assert db_user.mobile_number == "+919850000002"
            assert db_cust.mobile_number == "+919850000002"
            assert db_user.role == "CUSTOMER"
            assert db_user.pin_hash == original_pin_hash
            assert db_user.is_active is True
            assert db_cust.is_active is True


def test_profile_auth_role_inactive_and_cross_store_isolation() -> None:
    """Enforce 401/403 RBAC, inactive account checks, and strict per-customer & per-store isolation."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="E" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(session_factory, name_en="Smart Kirana")
        store_b = _seed_store(session_factory, name_en="Smart Kirana Two")

        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919850000099",
            full_name="Shopkeeper A",
            pin="9999",
        )
        cust_a1, profile_a1 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919850000011",
            full_name="Customer A1",
            pin="1111",
        )
        cust_a2, profile_a2 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919850000012",
            full_name="Customer A2",
            pin="2222",
        )
        cust_b1, profile_b1 = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="CUSTOMER",
            mobile_number="+919850000011",
            full_name="Customer B1 Same Mobile",
            pin="3333",
        )
        assert profile_a1 and profile_a2 and profile_b1

        with _make_test_client(session_factory, test_settings) as client:
            # 1. Missing auth -> 401
            assert client.get("/api/v1/customer/profile").status_code == 401
            assert (
                client.patch(
                    "/api/v1/customer/profile", json={"full_name": "No Auth"}
                ).status_code
                == 401
            )

            sk_tok = _login(
                client, store_id=store_a.id, mobile_number="9850000099", pin="9999"
            )
            a1_tok = _login(
                client, store_id=store_a.id, mobile_number="9850000011", pin="1111"
            )

            # 2. Shopkeeper token cannot use Customer profile endpoints -> 403
            sk_headers = {"Authorization": f"Bearer {sk_tok['access_token']}"}
            assert (
                client.get("/api/v1/customer/profile", headers=sk_headers).status_code
                == 403
            )
            assert (
                client.patch(
                    "/api/v1/customer/profile",
                    headers=sk_headers,
                    json={"full_name": "Shopkeeper Blocked"},
                ).status_code
                == 403
            )

            # 3. Customer A1 updates profile even with spoofed headers -> updates ONLY A1
            a1_headers = {
                "Authorization": f"Bearer {a1_tok['access_token']}",
                "X-Store-ID": str(store_b.id),
                "X-Customer-ID": str(profile_a2.id),
                "X-User-ID": str(cust_b1.id),
            }
            upd = client.patch(
                "/api/v1/customer/profile",
                headers=a1_headers,
                json={"full_name": "Customer A1 Updated", "preferred_language": "hi"},
            )
            assert upd.status_code == 200
            assert upd.json()["data"]["customer_id"] == str(profile_a1.id)
            assert upd.json()["data"]["store_id"] == str(store_a.id)

            # Verify Customer A2 (same store) and Customer B1 (other store, same phone) are untouched
            with session_factory() as db:
                db_a2 = db.get(Customer, profile_a2.id)
                db_b1 = db.get(Customer, profile_b1.id)
                db_u_b1 = db.get(User, cust_b1.id)
                assert db_a2 is not None and db_a2.full_name == "Customer A2"
                assert db_b1 is not None and db_b1.full_name == "Customer B1 Same Mobile"
                assert db_u_b1 is not None and db_u_b1.preferred_language == "en"

            # 4. Deactivated Customer profile blocks both GET and PATCH (403 ACCOUNT_INACTIVE)
            with session_factory() as db:
                db_a1 = db.get(Customer, profile_a1.id)
                assert db_a1 is not None
                db_a1.is_active = False
                db.commit()

            get_inactive = client.get(
                "/api/v1/customer/profile",
                headers={"Authorization": f"Bearer {a1_tok['access_token']}"},
            )
            patch_inactive = client.patch(
                "/api/v1/customer/profile",
                headers={"Authorization": f"Bearer {a1_tok['access_token']}"},
                json={"full_name": "Blocked Update"},
            )
            assert get_inactive.status_code == 403
            assert get_inactive.json()["error"]["code"] == "ACCOUNT_INACTIVE"
            assert patch_inactive.status_code == 403
            assert patch_inactive.json()["error"]["code"] == "ACCOUNT_INACTIVE"

            # 5. Re-enable A1, then logout -> session revoked (401 SESSION_REVOKED)
            with session_factory() as db:
                db_a1 = db.get(Customer, profile_a1.id)
                assert db_a1 is not None
                db_a1.is_active = True
                db.commit()

            logout_resp = client.post(
                "/api/v1/auth/logout",
                headers={"Authorization": f"Bearer {a1_tok['access_token']}"},
            )
            assert logout_resp.status_code == 200
            post_logout_get = client.get(
                "/api/v1/customer/profile",
                headers={"Authorization": f"Bearer {a1_tok['access_token']}"},
            )
            assert post_logout_get.status_code == 401
            assert post_logout_get.json()["error"]["code"] == "SESSION_REVOKED"
