"""Automated tests for Phase 14 Shopkeeper Registration, Invitation Bootstrap & Store Isolation."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from collections.abc import Generator, Iterator
from datetime import datetime, timedelta, timezone
import logging
from pathlib import Path
import threading
import uuid

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import Session, sessionmaker

from app.api.customers import get_otp_delivery_service
from app.cli.bootstrap_shopkeeper import run_cli
from app.core.config import ConfigurationError, Settings, get_settings, load_validated_settings
from app.core.database import ensure_windows_libpq_available, get_db
from app.core.logging import LOGGER_NAMESPACE
from app.main import create_app
from app.models import AdminInvitationCode, Customer, OtpVerification, Store, User
from app.services.otp_delivery import OtpDeliveryService
from app.services.shopkeeper_registration import (
    ORIGINAL_STORE_NAME_EN,
    bootstrap_local_store_invitation,
)
from app.utils.security import (
    generate_invitation_code,
    hash_invitation_code,
    hash_otp_code,
    hash_pin,
    verify_pin,
)

BACKEND_DIR = Path(__file__).resolve().parents[1]


@contextmanager
def _isolated_migrated_db() -> Iterator[tuple[Engine, sessionmaker[Session]]]:
    """Create a disposable PostgreSQL 19 DB upgraded to Alembic head and drop it afterward."""
    ensure_windows_libpq_available()
    cfg_settings = Settings()
    if cfg_settings.DATABASE_URL is None:
        pytest.fail("DATABASE_URL must be configured in backend/.env.")

    base_url = make_url(cfg_settings.DATABASE_URL.get_secret_value())
    temp_db_name = f"smart_kirana_shop_test_{uuid.uuid4().hex[:8]}"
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


class _RecordingOtpService(OtpDeliveryService):
    """Spy OTP delivery adapter capturing OTPs in memory for non-local test verification."""

    def __init__(self, settings: Settings) -> None:
        super().__init__(settings=settings)
        self.sent_otps: list[tuple[str, str, str]] = []

    def dispatch_otp(self, *, mobile_number: str, otp_code: str, purpose: str):
        self.sent_otps.append((mobile_number, otp_code, purpose))
        return super().dispatch_otp(
            mobile_number=mobile_number, otp_code=otp_code, purpose=purpose
        )


def _make_client(
    session_factory: sessionmaker[Session],
    test_settings: Settings,
    otp_service: OtpDeliveryService | None = None,
) -> TestClient:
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


def test_local_bootstrap_idempotency_original_store_name_and_env_restriction() -> None:
    """Verify local bootstrap creates 'Smart Kirana' once, hashes codes, and rejects non-local envs."""
    with _isolated_migrated_db() as (_, session_factory):
        local_cfg = load_validated_settings(
            env_file=None, ENVIRONMENT="local", OTP_DELIVERY_MODE="mock"
        )

        with session_factory() as db:
            res1 = bootstrap_local_store_invitation(db, settings=local_cfg)
            assert res1.store_name_en == ORIGINAL_STORE_NAME_EN == "Smart Kirana"
            assert res1.store_created is True
            assert res1.plaintext_invitation_code.startswith("SK-")

            # Repeated bootstrap must NOT create a duplicate Store row
            res2 = bootstrap_local_store_invitation(db, settings=local_cfg)
            assert res2.store_created is False
            assert res2.store_id == res1.store_id
            assert res2.plaintext_invitation_code != res1.plaintext_invitation_code

            store_count = db.scalar(select(func.count()).select_from(Store))
            assert store_count == 1
            store_row = db.scalar(select(Store).where(Store.id == res1.store_id))
            assert store_row is not None
            assert store_row.name_en == "Smart Kirana"
            assert store_row.owner_name.startswith("[DEV PLACEHOLDER]")
            assert store_row.address_line.startswith("[DEV PLACEHOLDER]")
            assert store_row.phone_number == "+910000000000"

            inv1 = db.scalar(
                select(AdminInvitationCode).where(
                    AdminInvitationCode.id == res1.invitation_id
                )
            )
            assert inv1 is not None
            assert inv1.code_hash != res1.plaintext_invitation_code
            assert inv1.target_role == "SHOPKEEPER"
            assert inv1.max_uses == 1
            assert inv1.used_count == 0

        # Non-local environments must be rejected strictly
        non_local_envs = (
            {"ENVIRONMENT": "development"},
            {"ENVIRONMENT": "testing"},
            {"ENVIRONMENT": "staging"},
            {
                "ENVIRONMENT": "production",
                "DATABASE_URL": "postgresql+psycopg://app:prod_secret_99@db.example.invalid:5432/smart_kirana",
                "JWT_SECRET_KEY": "A" * 40,
                "OTP_DELIVERY_MODE": "live",
                "WHATSAPP_PHONE_NUMBER_ID": "123",
                "WHATSAPP_ACCESS_TOKEN": "wa_live_99",
                "SMS_PROVIDER_API_KEY": "sms_live_99",
            },
        )
        with session_factory() as db:
            for env_kwargs in non_local_envs:
                bad_cfg = load_validated_settings(env_file=None, **env_kwargs)
                with pytest.raises(ConfigurationError, match="ENVIRONMENT=local"):
                    bootstrap_local_store_invitation(db, settings=bad_cfg)


def test_bootstrap_cli_rejects_non_local_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify CLI refuses execution outside ENVIRONMENT=local."""
    monkeypatch.setattr(
        "app.cli.bootstrap_shopkeeper.load_validated_settings",
        lambda: load_validated_settings(env_file=None, ENVIRONMENT="staging"),
    )
    assert run_cli([]) == 1


def test_successful_local_shopkeeper_registration_and_secret_protection(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify local Shopkeeper signup end-to-end, Smart Kirana name preservation, and zero secret leaks."""
    with _isolated_migrated_db() as (_, session_factory):
        local_cfg = load_validated_settings(
            env_file=None, ENVIRONMENT="local", OTP_DELIVERY_MODE="mock"
        )
        with session_factory() as db:
            boot = bootstrap_local_store_invitation(db, settings=local_cfg)
            # Also seed generic Walk-in Cash Customer to verify it remains untouched
            db.add(
                Customer(
                    store_id=boot.store_id,
                    user_id=None,
                    full_name="Walk-in Cash Customer",
                    mobile_number=None,
                    is_walkin_cash_generic=True,
                )
            )
            db.commit()

        client = _make_client(session_factory, local_cfg)

        # 1. Request OTP in ENVIRONMENT=local -> returns dev_mock_otp cleanly without logging it
        with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
            otp_res = client.post(
                "/api/v1/shopkeepers/register/request-otp",
                json={
                    "store_id": str(boot.store_id),
                    "invitation_code": boot.plaintext_invitation_code,
                    "mobile_number": "98111 22233",
                },
            )
        assert otp_res.status_code == 200
        assert "x-request-id" in otp_res.headers
        otp_data = otp_res.json()["data"]
        assert otp_data["store_name"] == "Smart Kirana"
        assert otp_data["delivery_channel"] == "MOCK"
        assert otp_data["mobile_number_masked"] == "+91******2233"
        local_otp = otp_data["dev_mock_otp"]
        assert isinstance(local_otp, str) and len(local_otp) == 6 and local_otp.isdigit()

        otp_logs = "\n".join(r.getMessage() for r in caplog.records)
        assert local_otp not in otp_logs
        assert boot.plaintext_invitation_code not in otp_logs

        # 2. Complete registration with Phone + Invitation Code + OTP + PIN
        caplog.clear()
        with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
            reg_res = client.post(
                "/api/v1/shopkeepers/register",
                json={
                    "store_id": str(boot.store_id),
                    "invitation_code": boot.plaintext_invitation_code.lower(),
                    "mobile_number": "+919811122233",
                    "otp_code": local_otp,
                    "full_name": "Priyam Owner",
                    "pin": "548921",
                    "preferred_language": "hi",
                    "upi_id": "smartkirana@upi",
                    "upi_display_name": "Smart Kirana",
                },
            )
        assert reg_res.status_code == 201
        reg_body = reg_res.json()
        assert reg_body["success"] is True
        assert reg_body["data"]["role"] == "SHOPKEEPER"
        assert reg_body["data"]["store_name_en"] == "Smart Kirana"
        assert reg_body["data"]["full_name"] == "Priyam Owner"
        assert reg_body["data"]["mobile_number"] == "+919811122233"
        assert reg_body["data"]["preferred_language"] == "hi"

        # No PIN, OTP, invite code, hashes, or JWT tokens in HTTP response or logs
        for forbidden in (
            "548921",
            local_otp,
            boot.plaintext_invitation_code,
            "pin_hash",
            "access_token",
        ):
            assert forbidden not in reg_res.text

        reg_logs = "\n".join(r.getMessage() for r in caplog.records)
        assert "548921" not in reg_logs
        assert local_otp not in reg_logs
        assert boot.plaintext_invitation_code not in reg_logs

        # 3. Verify DB state & reuse block on consumed invitation code
        with session_factory() as db:
            user = db.scalar(
                select(User).where(
                    User.store_id == boot.store_id,
                    User.mobile_number == "+919811122233",
                )
            )
            assert user is not None
            assert user.role == "SHOPKEEPER"
            assert verify_pin("548921", user.pin_hash) is True

            store_row = db.scalar(select(Store).where(Store.id == boot.store_id))
            assert store_row is not None
            assert store_row.name_en == "Smart Kirana"
            assert store_row.owner_name == "Priyam Owner"
            assert store_row.phone_number == "+919811122233"
            assert store_row.upi_id == "smartkirana@upi"

            inv = db.scalar(
                select(AdminInvitationCode).where(
                    AdminInvitationCode.id == boot.invitation_id
                )
            )
            assert inv is not None
            assert inv.used_count == 1
            assert inv.used_by_user_id == user.id
            assert inv.used_at is not None

            walkin = db.scalar(
                select(Customer).where(
                    Customer.store_id == boot.store_id,
                    Customer.is_walkin_cash_generic.is_(True),
                )
            )
            assert walkin is not None and walkin.user_id is None and walkin.mobile_number is None

        # Consumed invitation code must be rejected with 409 CONFLICT
        reuse_res = client.post(
            "/api/v1/shopkeepers/register/request-otp",
            json={
                "store_id": str(boot.store_id),
                "invitation_code": boot.plaintext_invitation_code,
                "mobile_number": "9899900011",
            },
        )
        assert reuse_res.status_code == 409
        assert reuse_res.json()["error"]["code"] == "INVITATION_CODE_ALREADY_USED"


def test_invitation_otp_failures_customer_protection_and_env_isolation() -> None:
    """Verify invalid/expired codes, invalid/expired/reused OTPs, customer conflicts, and non-local dev_mock_otp."""
    with _isolated_migrated_db() as (_, session_factory):
        local_cfg = load_validated_settings(
            env_file=None, ENVIRONMENT="local", OTP_DELIVERY_MODE="mock"
        )
        testing_cfg = load_validated_settings(
            env_file=None, ENVIRONMENT="testing", OTP_DELIVERY_MODE="mock", OTP_MAX_ATTEMPTS=2
        )

        with session_factory() as db:
            boot_a = bootstrap_local_store_invitation(db, settings=local_cfg)
            # Second isolated store B
            store_b = Store(
                name_en="Another Store",
                owner_name="[DEV PLACEHOLDER] Owner",
                phone_number="+910000000002",
                address_line="[DEV PLACEHOLDER] Address",
                is_active=True,
            )
            db.add(store_b)
            db.flush()

            # Existing CUSTOMER account on Store A (must never be converted into SHOPKEEPER)
            cust_user = User(
                store_id=boot_a.store_id,
                role="CUSTOMER",
                mobile_number="+919822200011",
                full_name="Existing Customer",
                pin_hash=hash_pin("1234"),
                is_active=True,
            )
            db.add(cust_user)

            # Expired invitation code on Store A
            expired_plain = generate_invitation_code()
            db.add(
                AdminInvitationCode(
                    store_id=boot_a.store_id,
                    code_hash=hash_invitation_code(expired_plain),
                    target_role="SHOPKEEPER",
                    max_uses=1,
                    used_count=0,
                    expires_at=datetime.now(timezone.utc) - timedelta(minutes=5),
                    is_active=True,
                )
            )
            db.commit()

        otp_spy = _RecordingOtpService(testing_cfg)
        client = _make_client(session_factory, testing_cfg, otp_spy)

        # 1. Invalid invitation code or cross-store code rejected (403)
        res_bad_code = client.post(
            "/api/v1/shopkeepers/register/request-otp",
            json={
                "store_id": str(boot_a.store_id),
                "invitation_code": "SK-WRONG-CODE-1234",
                "mobile_number": "9812345678",
            },
        )
        assert res_bad_code.status_code == 403
        assert res_bad_code.json()["error"]["code"] == "INVALID_INVITATION_CODE"

        res_wrong_store = client.post(
            "/api/v1/shopkeepers/register/request-otp",
            json={
                "store_id": str(store_b.id),
                "invitation_code": boot_a.plaintext_invitation_code,
                "mobile_number": "9812345678",
            },
        )
        assert res_wrong_store.status_code == 403
        assert res_wrong_store.json()["error"]["code"] == "INVALID_INVITATION_CODE"

        # 2. Expired invitation code rejected (403)
        res_exp_code = client.post(
            "/api/v1/shopkeepers/register/request-otp",
            json={
                "store_id": str(boot_a.store_id),
                "invitation_code": expired_plain,
                "mobile_number": "9812345678",
            },
        )
        assert res_exp_code.status_code == 403
        assert res_exp_code.json()["error"]["code"] == "INVITATION_CODE_EXPIRED"

        # 3. Existing CUSTOMER account cannot activate as SHOPKEEPER (409)
        res_cust_conflict = client.post(
            "/api/v1/shopkeepers/register/request-otp",
            json={
                "store_id": str(boot_a.store_id),
                "invitation_code": boot_a.plaintext_invitation_code,
                "mobile_number": "9822200011",
            },
        )
        assert res_cust_conflict.status_code == 409
        assert res_cust_conflict.json()["error"]["code"] == "CUSTOMER_ACCOUNT_CONFLICT"

        # 4. Non-local env NEVER exposes dev_mock_otp
        res_otp_ok = client.post(
            "/api/v1/shopkeepers/register/request-otp",
            json={
                "store_id": str(boot_a.store_id),
                "invitation_code": boot_a.plaintext_invitation_code,
                "mobile_number": "9812345678",
            },
        )
        assert res_otp_ok.status_code == 200
        assert res_otp_ok.json()["data"]["dev_mock_otp"] is None
        _, real_otp, _ = otp_spy.sent_otps[-1]
        assert real_otp not in res_otp_ok.text

        # 5. Wrong OTP -> 400 INVALID_OTP and invitation code remains unconsumed
        wrong_otp = "000000" if real_otp != "000000" else "999999"
        res_bad_otp = client.post(
            "/api/v1/shopkeepers/register",
            json={
                "store_id": str(boot_a.store_id),
                "invitation_code": boot_a.plaintext_invitation_code,
                "mobile_number": "9812345678",
                "otp_code": wrong_otp,
                "full_name": "Shopkeeper One",
                "pin": "4567",
            },
        )
        assert res_bad_otp.status_code == 400
        assert res_bad_otp.json()["error"]["code"] == "INVALID_OTP"

        # 6. Expired OTP -> 422 OTP_EXPIRED
        with session_factory() as db:
            latest = db.scalar(
                select(OtpVerification)
                .where(OtpVerification.mobile_number == "+919812345678")
                .order_by(OtpVerification.created_at.desc())
                .limit(1)
            )
            assert latest is not None
            latest.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
            db.commit()

        res_exp_otp = client.post(
            "/api/v1/shopkeepers/register",
            json={
                "store_id": str(boot_a.store_id),
                "invitation_code": boot_a.plaintext_invitation_code,
                "mobile_number": "9812345678",
                "otp_code": real_otp,
                "full_name": "Shopkeeper One",
                "pin": "4567",
            },
        )
        assert res_exp_otp.status_code == 422
        assert res_exp_otp.json()["error"]["code"] == "OTP_EXPIRED"

        # 7. Already-used OTP -> 422 OTP_ALREADY_USED
        with session_factory() as db:
            db.add(
                OtpVerification(
                    store_id=boot_a.store_id,
                    mobile_number="+919812345678",
                    purpose="SHOPKEEPER_ACTIVATE",
                    otp_hash=hash_otp_code("654321"),
                    delivery_channel_used="MOCK",
                    delivery_status="SENT",
                    attempt_count=0,
                    max_attempts=5,
                    expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
                    verified_at=datetime.now(timezone.utc),
                )
            )
            db.commit()

        res_used_otp = client.post(
            "/api/v1/shopkeepers/register",
            json={
                "store_id": str(boot_a.store_id),
                "invitation_code": boot_a.plaintext_invitation_code,
                "mobile_number": "9812345678",
                "otp_code": "654321",
                "full_name": "Shopkeeper One",
                "pin": "4567",
            },
        )
        assert res_used_otp.status_code == 422
        assert res_used_otp.json()["error"]["code"] == "OTP_ALREADY_USED"


def test_concurrency_atomic_rollback_duplicate_shopkeeper_and_production_placeholder_guard() -> None:
    """Verify concurrent invite redemption race, transaction rollback, duplicate rejection, and prod guard."""
    with _isolated_migrated_db() as (_, session_factory):
        local_cfg = load_validated_settings(
            env_file=None, ENVIRONMENT="local", OTP_DELIVERY_MODE="mock"
        )
        with session_factory() as db:
            boot_1 = bootstrap_local_store_invitation(db, settings=local_cfg)
            boot_2 = bootstrap_local_store_invitation(db, settings=local_cfg)

        # 1. Production environment rejects activating placeholder store without genuine store_address_line
        prod_cfg = load_validated_settings(
            env_file=None,
            ENVIRONMENT="production",
            DATABASE_URL="postgresql+psycopg://app:prod_secret_99@db.example.invalid:5432/smart_kirana",
            JWT_SECRET_KEY="B" * 40,
            OTP_DELIVERY_MODE="live",
            WHATSAPP_PHONE_NUMBER_ID="123",
            WHATSAPP_ACCESS_TOKEN="wa_live_99",
            SMS_PROVIDER_API_KEY="sms_live_99",
        )
        with session_factory() as db:
            db.add(
                OtpVerification(
                    store_id=boot_1.store_id,
                    mobile_number="+919877711122",
                    purpose="SHOPKEEPER_ACTIVATE",
                    otp_hash=hash_otp_code("222333"),
                    delivery_channel_used="WHATSAPP",
                    delivery_status="SENT",
                    attempt_count=0,
                    max_attempts=5,
                    expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
                )
            )
            db.commit()

        prod_client = _make_client(session_factory, prod_cfg)
        res_prod_placeholder = prod_client.post(
            "/api/v1/shopkeepers/register",
            json={
                "store_id": str(boot_1.store_id),
                "invitation_code": boot_1.plaintext_invitation_code,
                "mobile_number": "9877711122",
                "otp_code": "222333",
                "full_name": "Prod Owner",
                "pin": "9876",
            },
        )
        assert res_prod_placeholder.status_code == 422
        assert (
            res_prod_placeholder.json()["error"]["code"]
            == "PRODUCTION_STORE_DETAILS_REQUIRED"
        )

        # 2. Transaction rollback test: failure mid-commit leaves User, invitation, and OTP rolled back
        def _failing_get_db() -> Generator[Session, None, None]:
            db = session_factory()
            orig_flush = db.flush

            def broken_flush(*args, **kwargs):
                orig_flush(*args, **kwargs)
                raise RuntimeError("Simulated mid-transaction failure")

            db.flush = broken_flush  # type: ignore[method-assign]
            try:
                yield db
            except Exception:
                db.rollback()
                raise
            finally:
                db.close()

        rb_app = create_app()
        rb_app.dependency_overrides[get_db] = _failing_get_db
        rb_app.dependency_overrides[get_settings] = lambda: local_cfg
        rb_client = TestClient(rb_app, raise_server_exceptions=False)
        res_rb = rb_client.post(
            "/api/v1/shopkeepers/register",
            json={
                "store_id": str(boot_1.store_id),
                "invitation_code": boot_1.plaintext_invitation_code,
                "mobile_number": "9877711122",
                "otp_code": "222333",
                "full_name": "Rollback Owner",
                "pin": "9876",
            },
        )
        assert res_rb.status_code == 500

        with session_factory() as db:
            assert (
                db.scalar(
                    select(User).where(User.mobile_number == "+919877711122")
                )
                is None
            )
            inv_after_rb = db.scalar(
                select(AdminInvitationCode).where(
                    AdminInvitationCode.id == boot_1.invitation_id
                )
            )
            assert inv_after_rb is not None and inv_after_rb.used_count == 0
            otp_after_rb = db.scalar(
                select(OtpVerification).where(
                    OtpVerification.mobile_number == "+919877711122"
                )
            )
            assert otp_after_rb is not None and otp_after_rb.verified_at is None

        # 3. Concurrent invitation code redemption race across two different mobiles using boot_1 code
        race_mobiles = ("+919877711122", "+919877711133")
        with session_factory() as db:
            db.add(
                OtpVerification(
                    store_id=boot_1.store_id,
                    mobile_number=race_mobiles[1],
                    purpose="SHOPKEEPER_ACTIVATE",
                    otp_hash=hash_otp_code("222333"),
                    delivery_channel_used="MOCK",
                    delivery_status="SENT",
                    attempt_count=0,
                    max_attempts=5,
                    expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
                )
            )
            db.commit()

        barrier = threading.Barrier(2)

        def _race_worker(mob: str) -> int:
            barrier.wait(timeout=5)
            local_client = _make_client(session_factory, local_cfg)
            res = local_client.post(
                "/api/v1/shopkeepers/register",
                json={
                    "store_id": str(boot_1.store_id),
                    "invitation_code": boot_1.plaintext_invitation_code,
                    "mobile_number": mob,
                    "otp_code": "222333",
                    "full_name": "Concurrent Shopkeeper",
                    "pin": "9876",
                },
            )
            return res.status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(_race_worker, race_mobiles))

        assert sorted(statuses) == [201, 409]
        with session_factory() as db:
            shopkeepers_count = db.scalar(
                select(func.count())
                .select_from(User)
                .where(
                    User.store_id == boot_1.store_id,
                    User.role == "SHOPKEEPER",
                )
            )
            assert shopkeepers_count == 1
            winner_user = db.scalar(
                select(User).where(
                    User.store_id == boot_1.store_id,
                    User.role == "SHOPKEEPER",
                )
            )
            assert winner_user is not None

        # 4. Duplicate Shopkeeper registration on same mobile even with boot_2 unused code fails (409)
        local_client = _make_client(session_factory, local_cfg)
        res_dup_sk = local_client.post(
            "/api/v1/shopkeepers/register/request-otp",
            json={
                "store_id": str(boot_2.store_id),
                "invitation_code": boot_2.plaintext_invitation_code,
                "mobile_number": winner_user.mobile_number,
            },
        )
        assert res_dup_sk.status_code == 409
        assert res_dup_sk.json()["error"]["code"] == "SHOPKEEPER_ALREADY_REGISTERED"
