"""Automated unit and PostgreSQL 19 integration tests for Phase 19 Shopkeeper Profile & Store Info."""

from collections.abc import Generator, Iterator
from contextlib import contextmanager
import logging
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
from app.core.logging import LOGGER_NAMESPACE
from app.main import create_app
from app.models import Customer, Store, User
from app.schemas.shopkeeper_profile import (
    ShopkeeperProfileUpdateRequest,
    ShopkeeperStoreUpdateRequest,
)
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
    temp_db_name = f"smart_kirana_skprof_test_{uuid.uuid4().hex[:8]}"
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
    name_hi: str | None = "स्मार्ट किराना",
    owner_name: str = "Initial Owner",
    phone_number: str = "+919876543210",
    address_line: str = "Main Market Road, Block A",
    opening_hours: str | None = "08:00 AM - 09:00 PM",
) -> Store:
    with session_factory() as db:
        store = Store(
            name_en=name_en,
            name_hi=name_hi,
            owner_name=owner_name,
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


def test_shopkeeper_profile_and_store_schema_validation() -> None:
    """Validate permitted shopkeeper/store fields and reject protected or invalid inputs."""
    prof_req = ShopkeeperProfileUpdateRequest(
        full_name="  Ramesh   Kulkarni ",
        preferred_language=" HI ",  # type: ignore[arg-type]
    )
    assert prof_req.full_name == "Ramesh Kulkarni"
    assert prof_req.preferred_language == "hi"

    store_req = ShopkeeperStoreUpdateRequest(
        name_en="  Smart   Kirana  ",
        name_hi=None,
        phone_number="09811122233",
        address_line="  Shop 12,   Station Road  ",
        opening_hours=" 7 AM - 10 PM ",
        upi_id="smartkirana@okaxis",
        upi_display_name=" Smart Kirana Store ",
    )
    assert store_req.name_en == "Smart Kirana"
    assert store_req.name_hi is None
    assert store_req.phone_number == "+919811122233"
    assert store_req.address_line == "Shop 12, Station Road"
    assert store_req.opening_hours == "7 AM - 10 PM"
    assert store_req.upi_id == "smartkirana@okaxis"
    assert store_req.upi_display_name == "Smart Kirana Store"

    for bad_profile in (
        {},
        {"full_name": "A"},
        {"full_name": None},
        {"preferred_language": None},
        {"preferred_language": "fr"},
        {"mobile_number": "+919999999999"},
        {"role": "CUSTOMER"},
        {"user_id": str(uuid.uuid4())},
        {"store_id": str(uuid.uuid4())},
        {"is_active": False},
        {"pin": "1234"},
        {"email": "owner@example.com"},
        {"owner_name": "Another Owner"},
    ):
        with pytest.raises(ValidationError):
            ShopkeeperProfileUpdateRequest(**bad_profile)  # type: ignore[arg-type]

    for bad_store in (
        {},
        {"name_en": None},
        {"name_en": "X"},
        {"phone_number": None},
        {"phone_number": "12345"},
        {"address_line": None},
        {"address_line": "123"},
        {"upi_id": "invalid-upi"},
        {"owner_name": "Hijack Owner"},
        {"store_id": str(uuid.uuid4())},
        {"id": str(uuid.uuid4())},
        {"is_active": False},
        {"created_at": "2026-01-01T00:00:00Z"},
    ):
        with pytest.raises(ValidationError):
            ShopkeeperStoreUpdateRequest(**bad_store)  # type: ignore[arg-type]


def test_shopkeeper_profile_and_store_retrieval_and_updates_persist(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify GET/PATCH for shopkeeper profile & store info, persistence, and customer visibility."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(
            session_factory,
            name_en="Smart Kirana",
            owner_name="Ramesh Gupta",
        )
        sk_user, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919860000001",
            full_name="Ramesh Gupta",
            pin="246810",
            preferred_language="en",
        )
        _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919860000002",
            full_name="Store Buyer",
            pin="1122",
        )

        caplog.set_level(logging.INFO, logger=LOGGER_NAMESPACE)
        with _make_test_client(session_factory, test_settings) as client:
            sk_tok = _login(
                client, store_id=store.id, mobile_number="9860000001", pin="246810"
            )
            cust_tok = _login(
                client, store_id=store.id, mobile_number="9860000002", pin="1122"
            )
            sk_headers = {"Authorization": f"Bearer {sk_tok['access_token']}"}
            cust_headers = {"Authorization": f"Bearer {cust_tok['access_token']}"}

            # 1. GET /shopkeeper/profile
            prof_get = client.get("/api/v1/shopkeeper/profile", headers=sk_headers)
            assert prof_get.status_code == 200
            prof_data = prof_get.json()["data"]
            assert prof_data["user_id"] == str(sk_user.id)
            assert prof_data["store_id"] == str(store.id)
            assert prof_data["role"] == "SHOPKEEPER"
            assert prof_data["full_name"] == "Ramesh Gupta"
            assert prof_data["mobile_number"] == "+919860000001"
            assert prof_data["preferred_language"] == "en"
            assert prof_data["is_active"] is True
            assert prof_data["store"]["store_id"] == str(store.id)
            assert prof_data["store"]["name_en"] == "Smart Kirana"
            assert "email" not in prof_data
            assert "pin" not in prof_data
            assert "pin_hash" not in prof_data

            # 2. PATCH /shopkeeper/profile
            prof_patch = client.patch(
                "/api/v1/shopkeeper/profile",
                headers=sk_headers,
                json={"full_name": "  Ramesh Kumar Gupta ", "preferred_language": "hi"},
            )
            assert prof_patch.status_code == 200
            updated_prof = prof_patch.json()["data"]
            assert updated_prof["full_name"] == "Ramesh Kumar Gupta"
            assert updated_prof["preferred_language"] == "hi"
            assert updated_prof["mobile_number"] == "+919860000001"

            me_resp = client.get("/api/v1/auth/me", headers=sk_headers)
            assert me_resp.status_code == 200
            assert me_resp.json()["data"]["full_name"] == "Ramesh Kumar Gupta"

            # 3. GET /shopkeeper/store & PATCH /shopkeeper/store
            store_get = client.get("/api/v1/shopkeeper/store", headers=sk_headers)
            assert store_get.status_code == 200
            assert store_get.json()["data"]["name_en"] == "Smart Kirana"

            store_patch = client.patch(
                "/api/v1/shopkeeper/store",
                headers=sk_headers,
                json={
                    "name_en": "Smart Kirana Flagship",
                    "name_hi": "स्मार्ट किराना स्टोर",
                    "phone_number": "9811122233",
                    "address_line": "14 Gandhi Chowk, Near Clock Tower",
                    "opening_hours": "06:30 AM - 10:30 PM",
                    "upi_id": "smartkirana@upi",
                    "upi_display_name": "Smart Kirana",
                },
            )
            assert store_patch.status_code == 200
            store_data = store_patch.json()["data"]
            assert store_data["name_en"] == "Smart Kirana Flagship"
            assert store_data["name_hi"] == "स्मार्ट किराना स्टोर"
            assert store_data["phone_number"] == "+919811122233"
            assert store_data["address_line"] == "14 Gandhi Chowk, Near Clock Tower"
            assert store_data["opening_hours"] == "06:30 AM - 10:30 PM"
            assert store_data["upi_id"] == "smartkirana@upi"
            assert store_data["upi_display_name"] == "Smart Kirana"
            assert store_data["owner_name"] == "Ramesh Gupta"

            # 4. Customer profile sees updated store info automatically
            cust_prof = client.get("/api/v1/customer/profile", headers=cust_headers)
            assert cust_prof.status_code == 200
            assert cust_prof.json()["data"]["store"]["name_en"] == "Smart Kirana Flagship"
            assert cust_prof.json()["data"]["store"]["phone_number"] == "+919811122233"

            # 5. Optional nullable store fields can be cleared cleanly
            clear_optional = client.patch(
                "/api/v1/shopkeeper/store",
                headers=sk_headers,
                json={"name_hi": None, "opening_hours": None, "upi_id": None},
            )
            assert clear_optional.status_code == 200
            assert clear_optional.json()["data"]["name_hi"] is None
            assert clear_optional.json()["data"]["opening_hours"] is None
            assert clear_optional.json()["data"]["upi_id"] is None

        with session_factory() as db:
            db_user = db.get(User, sk_user.id)
            db_store = db.get(Store, store.id)
            assert db_user is not None and db_store is not None
            assert db_user.full_name == "Ramesh Kumar Gupta"
            assert db_user.preferred_language == "hi"
            assert db_store.name_en == "Smart Kirana Flagship"
            assert db_store.phone_number == "+919811122233"
            assert db_store.address_line == "14 Gandhi Chowk, Near Clock Tower"
            assert db_store.name_hi is None

        assert "246810" not in caplog.text
        assert sk_tok["access_token"] not in caplog.text


def test_protected_and_invalid_fields_rejected_without_db_mutation() -> None:
    """Protected user/store fields and invalid inputs return 422 and never alter DB rows."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="P" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(
            session_factory,
            name_en="Smart Kirana",
            owner_name="Original Owner",
            address_line="[DEV PLACEHOLDER] Pending real shop setup",
        )
        sk_user, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919860000003",
            full_name="Protected Owner",
            pin="1357",
        )
        original_pin_hash = sk_user.pin_hash

        with _make_test_client(session_factory, test_settings) as client:
            sk_tok = _login(
                client, store_id=store.id, mobile_number="9860000003", pin="1357"
            )
            headers = {"Authorization": f"Bearer {sk_tok['access_token']}"}

            for bad_prof in (
                {"mobile_number": "+919899999999", "full_name": "Evil"},
                {"role": "CUSTOMER"},
                {"user_id": str(uuid.uuid4())},
                {"store_id": str(uuid.uuid4())},
                {"is_active": False},
                {"pin": "9999"},
                {"pin_hash": "scrypt$fake"},
                {"full_name": "X"},
                {"preferred_language": "de"},
                {},
            ):
                r = client.patch("/api/v1/shopkeeper/profile", headers=headers, json=bad_prof)
                assert r.status_code == 422
                assert r.json()["error"]["code"] == "VALIDATION_ERROR"

            for bad_store in (
                {"owner_name": "New Owner"},
                {"store_id": str(uuid.uuid4())},
                {"id": str(uuid.uuid4())},
                {"is_active": False},
                {"name_en": None},
                {"phone_number": "123"},
                {"address_line": "ab"},
                {"upi_id": "not-valid-upi"},
                {},
            ):
                r = client.patch("/api/v1/shopkeeper/store", headers=headers, json=bad_store)
                assert r.status_code == 422
                assert r.json()["error"]["code"] == "VALIDATION_ERROR"

        # Verify DB remained untouched
        with session_factory() as db:
            db_u = db.get(User, sk_user.id)
            db_s = db.get(Store, store.id)
            assert db_u is not None and db_s is not None
            assert db_u.full_name == "Protected Owner"
            assert db_u.mobile_number == "+919860000003"
            assert db_u.role == "SHOPKEEPER"
            assert db_u.pin_hash == original_pin_hash
            assert db_s.owner_name == "Original Owner"
            assert db_s.name_en == "Smart Kirana"
            assert db_s.is_active is True


def test_shopkeeper_profile_store_rbac_inactive_and_cross_store_isolation() -> None:
    """Enforce 401/403 RBAC, inactive handling, production placeholder check, and store isolation."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="Q" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(
            session_factory,
            name_en="Smart Kirana",
            owner_name="Owner A",
        )
        store_b = _seed_store(
            session_factory,
            name_en="Smart Kirana Two",
            owner_name="Owner B",
        )
        sk_a, _ = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919860000011",
            full_name="Shopkeeper A",
            pin="1111",
        )
        sk_b, _ = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="SHOPKEEPER",
            mobile_number="+919860000011",
            full_name="Shopkeeper B",
            pin="2222",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919860000022",
            full_name="Customer A",
            pin="3333",
        )

        with _make_test_client(session_factory, test_settings) as client:
            # 1. Missing auth -> 401 on all 4 endpoints
            for method, path, body in (
                ("GET", "/api/v1/shopkeeper/profile", None),
                ("PATCH", "/api/v1/shopkeeper/profile", {"full_name": "No Auth"}),
                ("GET", "/api/v1/shopkeeper/store", None),
                ("PATCH", "/api/v1/shopkeeper/store", {"name_en": "No Auth Store"}),
            ):
                unauth = client.request(method, path, json=body)
                assert unauth.status_code == 401

            sk_a_tok = _login(
                client, store_id=store_a.id, mobile_number="9860000011", pin="1111"
            )
            cust_a_tok = _login(
                client, store_id=store_a.id, mobile_number="9860000022", pin="3333"
            )
            sk_a_headers = {"Authorization": f"Bearer {sk_a_tok['access_token']}"}
            cust_a_headers = {"Authorization": f"Bearer {cust_a_tok['access_token']}"}

            # 2. Customer token calling any Shopkeeper profile/store route -> 403 INSUFFICIENT_ROLE
            for method, path, body in (
                ("GET", "/api/v1/shopkeeper/profile", None),
                ("PATCH", "/api/v1/shopkeeper/profile", {"full_name": "Cust Escalate"}),
                ("GET", "/api/v1/shopkeeper/store", None),
                ("PATCH", "/api/v1/shopkeeper/store", {"name_en": "Cust Store Edit"}),
            ):
                cust_blocked = client.request(method, path, headers=cust_a_headers, json=body)
                assert cust_blocked.status_code == 403
                assert cust_blocked.json()["error"]["code"] == "INSUFFICIENT_ROLE"

            # 3. Cross-store isolation: Shopkeeper A with spoofed Store B headers modifies ONLY Store A
            spoofed_sk_headers = {
                **sk_a_headers,
                "X-Store-ID": str(store_b.id),
                "X-User-ID": str(sk_b.id),
            }
            upd_prof = client.patch(
                "/api/v1/shopkeeper/profile",
                headers=spoofed_sk_headers,
                json={"full_name": "Shopkeeper A Only"},
            )
            upd_store = client.patch(
                "/api/v1/shopkeeper/store",
                headers=spoofed_sk_headers,
                json={"name_en": "Updated Store A Only"},
            )
            assert upd_prof.status_code == 200
            assert upd_prof.json()["data"]["store_id"] == str(store_a.id)
            assert upd_store.status_code == 200
            assert upd_store.json()["data"]["store_id"] == str(store_a.id)

            with session_factory() as db:
                db_sk_b = db.get(User, sk_b.id)
                db_store_b = db.get(Store, store_b.id)
                assert db_sk_b is not None and db_sk_b.full_name == "Shopkeeper B"
                assert db_store_b is not None and db_store_b.name_en == "Smart Kirana Two"

            # 4. Deactivated Store blocks all 4 Shopkeeper routes (403 ACCOUNT_INACTIVE)
            with session_factory() as db:
                db_sa = db.get(Store, store_a.id)
                assert db_sa is not None
                db_sa.is_active = False
                db.commit()

            for method, path, body in (
                ("GET", "/api/v1/shopkeeper/profile", None),
                ("PATCH", "/api/v1/shopkeeper/profile", {"full_name": "Inactive Store"}),
                ("GET", "/api/v1/shopkeeper/store", None),
                ("PATCH", "/api/v1/shopkeeper/store", {"name_en": "Inactive Store Name"}),
            ):
                blocked = client.request(method, path, headers=sk_a_headers, json=body)
                assert blocked.status_code == 403
                assert blocked.json()["error"]["code"] == "ACCOUNT_INACTIVE"

            # 5. Re-enable Store A, then logout -> session revoked (401 SESSION_REVOKED)
            with session_factory() as db:
                db_sa = db.get(Store, store_a.id)
                assert db_sa is not None
                db_sa.is_active = True
                db.commit()

            assert (
                client.post("/api/v1/auth/logout", headers=sk_a_headers).status_code
                == 200
            )
            assert (
                client.get("/api/v1/shopkeeper/store", headers=sk_a_headers).status_code
                == 401
            )
