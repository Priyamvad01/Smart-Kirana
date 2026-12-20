"""Automated unit and PostgreSQL 19 integration tests for Phase 17 RBAC."""

from collections.abc import Generator, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import uuid

from alembic import command
from alembic.config import Config
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
import jwt
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.api.customers import get_otp_delivery_service
from app.api.dependencies import (
    AuthenticatedActor,
    require_customer,
    require_roles,
    require_shopkeeper,
)
from app.core.config import Settings, get_settings, load_validated_settings
from app.core.database import ensure_windows_libpq_available, get_db
from app.core.exceptions import ForbiddenException
from app.main import create_app
from app.models import Customer, Store, User, UserSession
from app.services.jwt_service import AccessTokenClaims, resolve_jwt_signing_key
from app.services.otp_delivery import OtpDeliveryService
from app.services.rbac import (
    ensure_customer_ownership,
    ensure_store_scope,
    get_store_scoped_customer,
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
    temp_db_name = f"smart_kirana_rbac_test_{uuid.uuid4().hex[:8]}"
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


class _RecordingMockOtpService(OtpDeliveryService):
    """Test helper capturing OTPs in memory for registration escalation tests."""

    def __init__(self, settings: Settings) -> None:
        super().__init__(settings=settings)
        self.sent_otps: list[tuple[str, str, str]] = []

    def dispatch_otp(self, *, mobile_number: str, otp_code: str, purpose: str):
        self.sent_otps.append((mobile_number, otp_code, purpose))
        return super().dispatch_otp(
            mobile_number=mobile_number, otp_code=otp_code, purpose=purpose
        )


def _make_test_client(
    session_factory: sessionmaker[Session],
    test_settings: Settings,
    otp_service: OtpDeliveryService | None = None,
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
    if otp_service is not None:
        app.dependency_overrides[get_otp_delivery_service] = lambda: otp_service
    return TestClient(app, raise_server_exceptions=False)


def _seed_store(
    session_factory: sessionmaker[Session],
    *,
    name_en: str = "Smart Kirana",
    is_active: bool = True,
) -> tuple[Store, Customer]:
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
        walkin = Customer(
            store_id=store.id,
            user_id=None,
            full_name="Walk-in Cash Customer",
            mobile_number=None,
            is_walkin_cash_generic=True,
        )
        db.add(walkin)
        db.commit()
        db.refresh(store)
        db.refresh(walkin)
        return store, walkin


def _seed_user(
    session_factory: sessionmaker[Session],
    *,
    store_id: uuid.UUID,
    role: str,
    mobile_number: str,
    full_name: str,
    pin: str,
) -> tuple[User, Customer | None]:
    with session_factory() as db:
        user = User(
            store_id=store_id,
            role=role,
            mobile_number=mobile_number,
            full_name=full_name,
            pin_hash=hash_pin(pin),
            preferred_language="en",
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


def _login_user(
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


def test_customer_and_shopkeeper_role_enforcement_and_401_vs_403_boundaries() -> None:
    """Enforce 401 on missing/invalid auth and 403 on wrong-role access across endpoints."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="R" * 48,
    )

    with pytest.raises(ValueError):
        require_roles()

    with _isolated_migrated_db() as (_, session_factory):
        store, _ = _seed_store(session_factory, name_en="Smart Kirana")
        shopkeeper, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919810000001",
            full_name="Store Owner",
            pin="1122",
        )
        cust_user, cust_profile = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919810000002",
            full_name="Regular Buyer",
            pin="3344",
        )
        assert cust_profile is not None

        with _make_test_client(session_factory, test_settings) as client:
            # 1. Missing/invalid Bearer auth -> 401 UNAUTHORIZED
            for path in (
                "/api/v1/customer/rbac-context",
                "/api/v1/shopkeeper/rbac-context",
                f"/api/v1/shopkeeper/rbac-context/customers/{cust_profile.id}",
            ):
                no_auth = client.get(path)
                bad_auth = client.get(path, headers={"Authorization": "Bearer invalid.jwt.value"})
                assert no_auth.status_code == 401
                assert no_auth.json()["error"]["code"] == "MISSING_ACCESS_TOKEN"
                assert bad_auth.status_code == 401
                assert bad_auth.json()["error"]["code"] == "INVALID_ACCESS_TOKEN"

            sk_tokens = _login_user(
                client, store_id=store.id, mobile_number="9810000001", pin="1122"
            )
            cust_tokens = _login_user(
                client, store_id=store.id, mobile_number="9810000002", pin="3344"
            )
            sk_headers = {"Authorization": f"Bearer {sk_tokens['access_token']}"}
            cust_headers = {"Authorization": f"Bearer {cust_tokens['access_token']}"}

            # 2. Correct role succeeds (200 OK)
            cust_ok = client.get("/api/v1/customer/rbac-context", headers=cust_headers)
            assert cust_ok.status_code == 200
            cust_data = cust_ok.json()["data"]
            assert cust_data["role"] == "CUSTOMER"
            assert cust_data["user_id"] == str(cust_user.id)
            assert cust_data["customer_id"] == str(cust_profile.id)
            assert cust_data["store_id"] == str(store.id)
            assert cust_data["access_scope"] == "OWN_CUSTOMER_RESOURCES"

            sk_ok = client.get("/api/v1/shopkeeper/rbac-context", headers=sk_headers)
            assert sk_ok.status_code == 200
            sk_data = sk_ok.json()["data"]
            assert sk_data["role"] == "SHOPKEEPER"
            assert sk_data["user_id"] == str(shopkeeper.id)
            assert sk_data["store_id"] == str(store.id)
            assert sk_data["access_scope"] == "OWN_STORE_RESOURCES"

            sk_cust_check = client.get(
                f"/api/v1/shopkeeper/rbac-context/customers/{cust_profile.id}",
                headers=sk_headers,
            )
            assert sk_cust_check.status_code == 200
            assert sk_cust_check.json()["data"]["authorized"] is True
            assert sk_cust_check.json()["data"]["store_id"] == str(store.id)

            # 3. Wrong role -> 403 FORBIDDEN (INSUFFICIENT_ROLE)
            cust_on_sk = client.get("/api/v1/shopkeeper/rbac-context", headers=cust_headers)
            cust_on_sk_cust = client.get(
                f"/api/v1/shopkeeper/rbac-context/customers/{cust_profile.id}",
                headers=cust_headers,
            )
            sk_on_cust = client.get("/api/v1/customer/rbac-context", headers=sk_headers)

            for forbidden_resp in (cust_on_sk, cust_on_sk_cust, sk_on_cust):
                assert forbidden_resp.status_code == 403
                assert forbidden_resp.json()["error"]["code"] == "INSUFFICIENT_ROLE"

            # 4. Logout revokes access -> subsequent RBAC calls return 401 SESSION_REVOKED
            logout_resp = client.post("/api/v1/auth/logout", headers=cust_headers)
            assert logout_resp.status_code == 200
            post_logout = client.get("/api/v1/customer/rbac-context", headers=cust_headers)
            assert post_logout.status_code == 401
            assert post_logout.json()["error"]["code"] == "SESSION_REVOKED"


def test_customer_ownership_isolation_and_cross_store_isolation() -> None:
    """Enforce customer resource ownership and strict store_id isolation across DB queries & HTTP."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="S" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store_a, walkin_a = _seed_store(session_factory, name_en="Smart Kirana")
        store_b, _ = _seed_store(session_factory, name_en="Smart Kirana Two")

        _, profile_a1 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919820000001",
            full_name="Customer A1",
            pin="1111",
        )
        _, profile_a2 = _seed_user(
            session_factory,
            store_id=store_a.id,
            role="CUSTOMER",
            mobile_number="+919820000002",
            full_name="Customer A2",
            pin="2222",
        )
        _seed_user(
            session_factory,
            store_id=store_a.id,
            role="SHOPKEEPER",
            mobile_number="+919820000009",
            full_name="Shopkeeper A",
            pin="9999",
        )
        _, profile_b1 = _seed_user(
            session_factory,
            store_id=store_b.id,
            role="CUSTOMER",
            mobile_number="+919820000003",
            full_name="Customer B1",
            pin="3333",
        )
        assert profile_a1 is not None
        assert profile_a2 is not None
        assert profile_b1 is not None

        with _make_test_client(session_factory, test_settings) as client:
            cust_a1_tok = _login_user(
                client, store_id=store_a.id, mobile_number="9820000001", pin="1111"
            )
            sk_a_tok = _login_user(
                client, store_id=store_a.id, mobile_number="9820000009", pin="9999"
            )
            cust_a1_headers = {"Authorization": f"Bearer {cust_a1_tok['access_token']}"}
            sk_a_headers = {"Authorization": f"Bearer {sk_a_tok['access_token']}"}

            # 1. Customer A1 cannot access Customer A2 in the same store (IDOR protection)
            idor_same_store = client.get(
                f"/api/v1/customer/rbac-context?customer_id={profile_a2.id}",
                headers=cust_a1_headers,
            )
            assert idor_same_store.status_code == 403
            assert idor_same_store.json()["error"]["code"] == "RESOURCE_ACCESS_FORBIDDEN"

            # 2. Customer A1 cannot cross into Store B via store_id or customer_id
            cust_cross_store = client.get(
                f"/api/v1/customer/rbac-context?store_id={store_b.id}",
                headers=cust_a1_headers,
            )
            assert cust_cross_store.status_code == 403
            assert cust_cross_store.json()["error"]["code"] == "CROSS_STORE_ACCESS_FORBIDDEN"

            cust_cross_profile = client.get(
                f"/api/v1/customer/rbac-context?customer_id={profile_b1.id}",
                headers=cust_a1_headers,
            )
            assert cust_cross_profile.status_code == 403
            assert cust_cross_profile.json()["error"]["code"] == "RESOURCE_ACCESS_FORBIDDEN"

            # 3. Shopkeeper A cannot target Store B via store_id or query Store B customers
            sk_cross_store = client.get(
                f"/api/v1/shopkeeper/rbac-context?store_id={store_b.id}",
                headers=sk_a_headers,
            )
            assert sk_cross_store.status_code == 403
            assert sk_cross_store.json()["error"]["code"] == "CROSS_STORE_ACCESS_FORBIDDEN"

            sk_cross_cust = client.get(
                f"/api/v1/shopkeeper/rbac-context/customers/{profile_b1.id}",
                headers=sk_a_headers,
            )
            assert sk_cross_cust.status_code == 404
            assert sk_cross_cust.json()["error"]["code"] == "CUSTOMER_NOT_FOUND"

            # 4. Generic Walk-in Cash Customer is excluded from store-scoped customer profile access
            sk_walkin_check = client.get(
                f"/api/v1/shopkeeper/rbac-context/customers/{walkin_a.id}",
                headers=sk_a_headers,
            )
            assert sk_walkin_check.status_code == 404
            assert sk_walkin_check.json()["error"]["code"] == "CUSTOMER_NOT_FOUND"

        # 5. Direct service-layer query & ownership isolation checks
        with session_factory() as db:
            cust_a1_user = db.get(User, uuid.UUID(cust_a1_tok["user_id"]))
            sk_a_user = db.get(User, uuid.UUID(sk_a_tok["user_id"]))
            sess_a1 = db.get(UserSession, uuid.UUID(cust_a1_tok["session_id"]))
            sess_ska = db.get(UserSession, uuid.UUID(sk_a_tok["session_id"]))
            assert cust_a1_user and sk_a_user and sess_a1 and sess_ska

            dummy_claims_a1 = AccessTokenClaims(
                user_id=cust_a1_user.id,
                session_id=sess_a1.id,
                store_id=store_a.id,
                role="CUSTOMER",
                jti=uuid.uuid4(),
                issued_at=datetime.now(timezone.utc),
                expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
            )
            actor_a1 = AuthenticatedActor(
                user=cust_a1_user,
                store=store_a,
                session=sess_a1,
                customer=profile_a1,
                claims=dummy_claims_a1,
            )
            assert ensure_store_scope(actor_a1, store_a.id) == store_a.id
            with pytest.raises(ForbiddenException):
                ensure_customer_ownership(
                    actor_a1,
                    resource_store_id=store_a.id,
                    resource_customer_id=profile_a2.id,
                )
            with pytest.raises(ForbiddenException):
                ensure_customer_ownership(
                    actor_a1,
                    resource_store_id=store_b.id,
                    resource_customer_id=profile_a1.id,
                )

            dummy_claims_ska = AccessTokenClaims(
                user_id=sk_a_user.id,
                session_id=sess_ska.id,
                store_id=store_a.id,
                role="SHOPKEEPER",
                jti=uuid.uuid4(),
                issued_at=datetime.now(timezone.utc),
                expires_at=datetime.now(timezone.utc) + timedelta(minutes=15),
            )
            actor_ska = AuthenticatedActor(
                user=sk_a_user,
                store=store_a,
                session=sess_ska,
                customer=None,
                claims=dummy_claims_ska,
            )
            scoped_cust = get_store_scoped_customer(
                db, actor=actor_ska, target_customer_id=profile_a2.id
            )
            assert scoped_cust.id == profile_a2.id


def test_inactive_user_customer_and_store_blocked_on_rbac_routes() -> None:
    """Inactive users, inactive customer profiles, and inactive stores fail with 403 ACCOUNT_INACTIVE."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="T" * 48,
    )

    with _isolated_migrated_db() as (_, session_factory):
        store, _ = _seed_store(session_factory, name_en="Smart Kirana")
        cust_user, cust_profile = _seed_user(
            session_factory,
            store_id=store.id,
            role="CUSTOMER",
            mobile_number="+919830000001",
            full_name="Active Then Inactive Customer",
            pin="4321",
        )
        sk_user, _ = _seed_user(
            session_factory,
            store_id=store.id,
            role="SHOPKEEPER",
            mobile_number="+919830000002",
            full_name="Active Then Inactive Owner",
            pin="8765",
        )
        assert cust_profile is not None

        with _make_test_client(session_factory, test_settings) as client:
            cust_tok = _login_user(
                client, store_id=store.id, mobile_number="9830000001", pin="4321"
            )
            sk_tok = _login_user(
                client, store_id=store.id, mobile_number="9830000002", pin="8765"
            )
            cust_headers = {"Authorization": f"Bearer {cust_tok['access_token']}"}
            sk_headers = {"Authorization": f"Bearer {sk_tok['access_token']}"}

            # 1. Deactivate Customer profile only
            with session_factory() as db:
                c = db.get(Customer, cust_profile.id)
                assert c is not None
                c.is_active = False
                db.commit()

            resp_cust_inactive = client.get("/api/v1/customer/rbac-context", headers=cust_headers)
            assert resp_cust_inactive.status_code == 403
            assert resp_cust_inactive.json()["error"]["code"] == "ACCOUNT_INACTIVE"

            # 2. Re-enable Customer profile, deactivate User row
            with session_factory() as db:
                c = db.get(Customer, cust_profile.id)
                u = db.get(User, cust_user.id)
                assert c is not None and u is not None
                c.is_active = True
                u.is_active = False
                db.commit()

            resp_user_inactive = client.get("/api/v1/customer/rbac-context", headers=cust_headers)
            assert resp_user_inactive.status_code == 403
            assert resp_user_inactive.json()["error"]["code"] == "ACCOUNT_INACTIVE"

            # 3. Deactivate entire Store -> Shopkeeper RBAC route immediately returns 403
            with session_factory() as db:
                s = db.get(Store, store.id)
                u_sk = db.get(User, sk_user.id)
                assert s is not None and u_sk is not None
                s.is_active = False
                db.commit()

            resp_store_inactive = client.get("/api/v1/shopkeeper/rbac-context", headers=sk_headers)
            assert resp_store_inactive.status_code == 403
            assert resp_store_inactive.json()["error"]["code"] == "ACCOUNT_INACTIVE"


def test_privilege_escalation_payload_header_and_jwt_tampering_prevented() -> None:
    """Reject role escalation via registration/login payloads, spoofed headers, or tampered JWTs."""
    test_settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="local",
        OTP_DELIVERY_MODE="mock",
        JWT_SECRET_KEY="P" * 48,
    )
    mock_otp_service = _RecordingMockOtpService(settings=test_settings)

    with _isolated_migrated_db() as (_, session_factory):
        store_a, _ = _seed_store(session_factory, name_en="Smart Kirana")
        store_b, _ = _seed_store(session_factory, name_en="Smart Kirana Two")

        with _make_test_client(
            session_factory, test_settings, otp_service=mock_otp_service
        ) as client:
            # 1. Customer registration attempting to inject role="SHOPKEEPER"/is_active is rejected 422 (extra="forbid").
            otp_req = client.post(
                "/api/v1/customers/register/request-otp",
                json={"store_id": str(store_a.id), "mobile_number": "9840000001"},
            )
            assert otp_req.status_code == 200
            _, otp_code, _ = mock_otp_service.sent_otps[-1]

            reg_bad = client.post(
                "/api/v1/customers/register",
                json={
                    "store_id": str(store_a.id),
                    "mobile_number": "9840000001",
                    "otp_code": otp_code,
                    "full_name": "Escalation Tester",
                    "pin": "5678",
                    "role": "SHOPKEEPER",
                    "is_active": True,
                },
            )
            assert reg_bad.status_code == 422

            reg_resp = client.post(
                "/api/v1/customers/register",
                json={
                    "store_id": str(store_a.id),
                    "mobile_number": "9840000001",
                    "otp_code": otp_code,
                    "full_name": "Escalation Tester",
                    "pin": "5678",
                },
            )
            assert reg_resp.status_code == 201
            assert reg_resp.json()["data"]["role"] == "CUSTOMER"

            # 2. Login sending extra role="SHOPKEEPER" is rejected 422 (extra="forbid"); valid login remains CUSTOMER.
            login_bad = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(store_a.id),
                    "mobile_number": "9840000001",
                    "pin": "5678",
                    "role": "SHOPKEEPER",
                },
            )
            assert login_bad.status_code == 422

            login_resp = client.post(
                "/api/v1/auth/login",
                json={
                    "store_id": str(store_a.id),
                    "mobile_number": "9840000001",
                    "pin": "5678",
                },
            )
            assert login_resp.status_code == 200
            login_data = login_resp.json()["data"]
            assert login_data["role"] == "CUSTOMER"

            # 3. Spoofed role/store headers cannot elevate CUSTOMER -> SHOPKEEPER or switch stores.
            spoofed_headers = {
                "Authorization": f"Bearer {login_data['access_token']}",
                "X-Role": "SHOPKEEPER",
                "X-User-Role": "SHOPKEEPER",
                "X-Store-ID": str(store_b.id),
            }
            sk_attempt = client.get("/api/v1/shopkeeper/rbac-context", headers=spoofed_headers)
            assert sk_attempt.status_code == 403
            assert sk_attempt.json()["error"]["code"] == "INSUFFICIENT_ROLE"

            cust_check = client.get("/api/v1/customer/rbac-context", headers=spoofed_headers)
            assert cust_check.status_code == 200
            assert cust_check.json()["data"]["store_id"] == str(store_a.id)

            # 4. Signed JWT claiming role="SHOPKEEPER" for a CUSTOMER user fails DB role match check.
            now = datetime.now(timezone.utc)
            forged_role_jwt = jwt.encode(
                {
                    "sub": login_data["user_id"],
                    "sid": login_data["session_id"],
                    "store_id": str(store_a.id),
                    "role": "SHOPKEEPER",
                    "type": "access",
                    "iss": test_settings.JWT_ISSUER,
                    "aud": test_settings.JWT_AUDIENCE,
                    "jti": str(uuid.uuid4()),
                    "iat": int(now.timestamp()),
                    "nbf": int(now.timestamp()),
                    "exp": int((now + timedelta(minutes=15)).timestamp()),
                },
                resolve_jwt_signing_key(test_settings),
                algorithm=test_settings.JWT_ALGORITHM,
            )
            forged_resp = client.get(
                "/api/v1/shopkeeper/rbac-context",
                headers={"Authorization": f"Bearer {forged_role_jwt}"},
            )
            assert forged_resp.status_code == 401
            assert forged_resp.json()["error"]["code"] == "INVALID_ACCESS_TOKEN"

    # 5. Defensive dependency-level verification against mismatched actor state
    probe_app = FastAPI()

    @probe_app.get("/probe-shopkeeper")
    def _probe_sk(actor: AuthenticatedActor = Depends(require_shopkeeper)) -> dict:
        return {"user_id": str(actor.user_id)}

    @probe_app.get("/probe-both")
    def _probe_both(
        actor: AuthenticatedActor = Depends(require_roles("CUSTOMER", "SHOPKEEPER")),
    ) -> dict:
        return {"role": actor.role}
