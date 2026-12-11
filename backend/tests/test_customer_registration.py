"""Automated tests for Phase 13 Customer Registration API, Q-01 OTP, store isolation, and concurrency."""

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

from app.core.config import Settings, get_settings, load_validated_settings
from app.core.database import ensure_windows_libpq_available, get_db
from app.core.logging import LOGGER_NAMESPACE
from app.api.customers import get_otp_delivery_service
from app.main import create_app
from app.models import Customer, OtpVerification, Store, User
from app.services.otp_delivery import OtpDeliveryService
from app.utils.phone import normalize_mobile_number
from app.utils.security import hash_otp_code, verify_pin

BACKEND_DIR = Path(__file__).resolve().parents[1]


@contextmanager
def _isolated_migrated_db() -> Iterator[tuple[Engine, sessionmaker[Session]]]:
    """Create a disposable PostgreSQL 19 DB upgraded to Alembic head and drop it afterward."""
    ensure_windows_libpq_available()
    cfg_settings = Settings()
    if cfg_settings.DATABASE_URL is None:
        pytest.fail("DATABASE_URL must be configured in backend/.env.")

    base_url = make_url(cfg_settings.DATABASE_URL.get_secret_value())
    temp_db_name = f"smart_kirana_reg_test_{uuid.uuid4().hex[:8]}"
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
    """Test helper capturing generated OTPs in memory without logging or exposing via HTTP."""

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
    name_en: str = "Sharma Kirana",
    with_generic_walkin: bool = True,
) -> Store:
    with session_factory() as db:
        store = Store(
            name_en=name_en,
            owner_name="Ramesh Sharma",
            phone_number="+919800000001",
            address_line="Main Market",
            is_active=True,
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
                    is_active=True,
                )
            )
        db.commit()
        db.refresh(store)
        return store


def test_phone_normalization_rules() -> None:
    """Verify Indian and E.164 phone formats normalize cleanly and invalid inputs fail."""
    assert normalize_mobile_number("9876543210") == "+919876543210"
    assert normalize_mobile_number("09876543210") == "+919876543210"
    assert normalize_mobile_number("91 98765-43210") == "+919876543210"
    assert normalize_mobile_number("+91 (98765) 43210") == "+919876543210"
    for invalid in ("", "12345", "5123456789", "+915123456789", "98765abcde"):
        with pytest.raises(ValueError):
            normalize_mobile_number(invalid)


def test_successful_customer_registration_walkin_preservation_and_log_safety(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify full OTP + registration flow, Walk-in POS relink, generic walk-in safety, and redaction."""
    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory, with_generic_walkin=True)
        cfg = load_validated_settings(
            env_file=None,
            ENVIRONMENT="testing",
            OTP_DELIVERY_MODE="mock",
            OTP_MAX_ATTEMPTS=3,
        )
        otp_spy = _RecordingMockOtpService(cfg)
        client = _make_test_client(session_factory, cfg, otp_spy)

        # 1. Request OTP with unformatted Indian mobile number
        with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
            otp_res = client.post(
                "/api/v1/customers/register/request-otp",
                json={"mobile_number": "98765 43210"},
            )
        assert otp_res.status_code == 200
        assert "x-request-id" in otp_res.headers
        otp_body = otp_res.json()
        assert otp_body["success"] is True
        assert otp_body["data"]["store_id"] == str(store.id)
        assert otp_body["data"]["mobile_number_masked"] == "+91******3210"
        assert otp_body["data"]["delivery_channel"] == "MOCK"
        assert otp_body["data"]["delivery_status"] == "SENT"

        assert len(otp_spy.sent_otps) == 1
        sent_mobile, sent_otp, sent_purpose = otp_spy.sent_otps[0]
        assert sent_mobile == "+919876543210"
        assert sent_purpose == "REGISTER"
        assert sent_otp not in otp_res.text

        # 2. Complete registration with Phone + OTP + PIN
        caplog.clear()
        with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
            reg_res = client.post(
                "/api/v1/customers/register",
                json={
                    "mobile_number": "+91-98765-43210",
                    "otp_code": sent_otp,
                    "full_name": "Asha   Devi",
                    "pin": "4829",
                    "preferred_language": "hi",
                },
            )
        assert reg_res.status_code == 201
        assert "x-request-id" in reg_res.headers
        reg_body = reg_res.json()
        assert reg_body["success"] is True
        assert reg_body["data"]["role"] == "CUSTOMER"
        assert reg_body["data"]["full_name"] == "Asha Devi"
        assert reg_body["data"]["mobile_number"] == "+919876543210"
        assert reg_body["data"]["preferred_language"] == "hi"
        assert "pin" not in reg_body["data"]
        assert "pin_hash" not in reg_res.text
        assert "4829" not in reg_res.text
        assert sent_otp not in reg_res.text
        assert "access_token" not in reg_res.text  # Phase 16 boundary

        all_logs = "\n".join(r.getMessage() for r in caplog.records)
        assert sent_otp not in all_logs
        assert "4829" not in all_logs

        # 3. Inspect DB: user created, scrypt PIN verifies, OTP verified_at set, generic walk-in untouched
        with session_factory() as db:
            user = db.scalar(select(User).where(User.mobile_number == "+919876543210"))
            assert user is not None
            assert user.role == "CUSTOMER"
            assert user.pin_hash != "4829"
            assert verify_pin("4829", user.pin_hash) is True

            customer = db.scalar(select(Customer).where(Customer.user_id == user.id))
            assert customer is not None
            assert customer.is_walkin_cash_generic is False

            generic_walkin = db.scalar(
                select(Customer).where(
                    Customer.store_id == store.id,
                    Customer.is_walkin_cash_generic.is_(True),
                )
            )
            assert generic_walkin is not None
            assert generic_walkin.user_id is None
            assert generic_walkin.mobile_number is None

        # 4. Also verify pre-existing POS mobile-number customer (user_id=None) links seamlessly
        pos_mobile = "+919822223333"
        with session_factory() as db:
            pos_cust = Customer(
                store_id=store.id,
                user_id=None,
                full_name="Walkin POS Regular",
                mobile_number=pos_mobile,
                is_walkin_cash_generic=False,
                is_active=True,
            )
            db.add(pos_cust)
            db.commit()
            pos_cust_id = pos_cust.id

        res_pos_otp = client.post(
            "/api/v1/customers/register/request-otp",
            json={"mobile_number": pos_mobile},
        )
        assert res_pos_otp.status_code == 200
        _, pos_otp, _ = otp_spy.sent_otps[-1]
        res_pos_reg = client.post(
            "/api/v1/customers/register",
            json={
                "mobile_number": pos_mobile,
                "otp_code": pos_otp,
                "full_name": "Sunita Verma",
                "pin": "1122",
            },
        )
        assert res_pos_reg.status_code == 201
        assert res_pos_reg.json()["data"]["customer_id"] == str(pos_cust_id)


def test_invalid_inputs_expired_used_and_attempt_limit_otps() -> None:
    """Verify invalid numbers, wrong OTP, attempt limits persisted across errors, expired OTP, and used OTP."""
    with _isolated_migrated_db() as (_, session_factory):
        store = _seed_store(session_factory)
        cfg = load_validated_settings(
            env_file=None,
            ENVIRONMENT="testing",
            OTP_DELIVERY_MODE="mock",
            OTP_MAX_ATTEMPTS=2,
        )
        otp_spy = _RecordingMockOtpService(cfg)
        client = _make_test_client(session_factory, cfg, otp_spy)

        # Invalid & missing mobile numbers
        for bad_payload in ({}, {"mobile_number": "123"}, {"mobile_number": "5000000000"}):
            res_bad = client.post("/api/v1/customers/register/request-otp", json=bad_payload)
            assert res_bad.status_code == 422
            assert res_bad.json()["error"]["code"] == "VALIDATION_ERROR"

        mobile = "+919833334444"
        assert (
            client.post(
                "/api/v1/customers/register/request-otp", json={"mobile_number": mobile}
            ).status_code
            == 200
        )
        _, real_otp, _ = otp_spy.sent_otps[-1]
        wrong_otp = "000000" if real_otp != "000000" else "999999"

        # Attempt 1 wrong OTP -> 400 INVALID_OTP; attempt_count persisted as 1
        res_wrong_1 = client.post(
            "/api/v1/customers/register",
            json={
                "mobile_number": mobile,
                "otp_code": wrong_otp,
                "full_name": "Kiran Rao",
                "pin": "1234",
            },
        )
        assert res_wrong_1.status_code == 400
        assert res_wrong_1.json()["error"]["code"] == "INVALID_OTP"

        # Attempt 2 wrong OTP hits max_attempts=2 -> 429 OTP_MAX_ATTEMPTS_EXCEEDED
        res_wrong_2 = client.post(
            "/api/v1/customers/register",
            json={
                "mobile_number": mobile,
                "otp_code": wrong_otp,
                "full_name": "Kiran Rao",
                "pin": "1234",
            },
        )
        assert res_wrong_2.status_code == 429
        assert res_wrong_2.json()["error"]["code"] == "OTP_MAX_ATTEMPTS_EXCEEDED"

        # Even submitting the real OTP afterward must remain locked until a fresh OTP is issued
        res_locked = client.post(
            "/api/v1/customers/register",
            json={
                "mobile_number": mobile,
                "otp_code": real_otp,
                "full_name": "Kiran Rao",
                "pin": "1234",
            },
        )
        assert res_locked.status_code == 429
        assert res_locked.json()["error"]["code"] == "OTP_MAX_ATTEMPTS_EXCEEDED"

        # Expired OTP rejection
        assert (
            client.post(
                "/api/v1/customers/register/request-otp", json={"mobile_number": mobile}
            ).status_code
            == 200
        )
        _, exp_otp, _ = otp_spy.sent_otps[-1]
        with session_factory() as db:
            latest_otp = db.scalar(
                select(OtpVerification)
                .where(OtpVerification.mobile_number == mobile)
                .order_by(OtpVerification.created_at.desc())
                .limit(1)
            )
            assert latest_otp is not None
            latest_otp.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
            db.commit()

        res_exp = client.post(
            "/api/v1/customers/register",
            json={
                "mobile_number": mobile,
                "otp_code": exp_otp,
                "full_name": "Kiran Rao",
                "pin": "1234",
            },
        )
        assert res_exp.status_code == 422
        assert res_exp.json()["error"]["code"] == "OTP_EXPIRED"

        # Already-used OTP rejection (when verified_at is already populated on latest OTP)
        with session_factory() as db:
            used_otp = OtpVerification(
                store_id=store.id,
                mobile_number=mobile,
                purpose="REGISTER",
                otp_hash=hash_otp_code("123456"),
                delivery_channel_used="MOCK",
                delivery_status="SENT",
                attempt_count=0,
                max_attempts=5,
                expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
                verified_at=datetime.now(timezone.utc),
            )
            db.add(used_otp)
            db.commit()

        res_used = client.post(
            "/api/v1/customers/register",
            json={
                "mobile_number": mobile,
                "otp_code": "123456",
                "full_name": "Kiran Rao",
                "pin": "1234",
            },
        )
        assert res_used.status_code == 422
        assert res_used.json()["error"]["code"] == "OTP_ALREADY_USED"


def test_duplicate_concurrent_registration_store_isolation_and_rollback() -> None:
    """Verify duplicate rejection, concurrent race protection, multi-store isolation, and rollback."""
    with _isolated_migrated_db() as (_, session_factory):
        store_a = _seed_store(session_factory, name_en="Store A")
        store_b = _seed_store(session_factory, name_en="Store B")
        cfg = load_validated_settings(
            env_file=None, ENVIRONMENT="testing", OTP_DELIVERY_MODE="mock"
        )
        otp_spy = _RecordingMockOtpService(cfg)
        client = _make_test_client(session_factory, cfg, otp_spy)

        # Missing store_id with >1 active stores fails clearly
        res_no_store = client.post(
            "/api/v1/customers/register/request-otp",
            json={"mobile_number": "9844445555"},
        )
        assert res_no_store.status_code == 400
        assert res_no_store.json()["error"]["code"] == "STORE_ID_REQUIRED"

        # Non-existent store fails with 404
        res_bad_store = client.post(
            "/api/v1/customers/register/request-otp",
            json={"mobile_number": "9844445555", "store_id": str(uuid.uuid4())},
        )
        assert res_bad_store.status_code == 404

        # Same mobile number works independently across Store A and Store B (store isolation)
        mobile = "+919844445555"
        for target_store in (store_a, store_b):
            r_otp = client.post(
                "/api/v1/customers/register/request-otp",
                json={"mobile_number": mobile, "store_id": str(target_store.id)},
            )
            assert r_otp.status_code == 200
            _, code, _ = otp_spy.sent_otps[-1]
            r_reg = client.post(
                "/api/v1/customers/register",
                json={
                    "mobile_number": mobile,
                    "otp_code": code,
                    "full_name": f"Cust {target_store.name_en}",
                    "pin": "2468",
                    "store_id": str(target_store.id),
                },
            )
            assert r_reg.status_code == 201
            assert r_reg.json()["data"]["store_id"] == str(target_store.id)

        # Duplicate registration in Store A rejected cleanly (even with another phone formatting)
        r_dup = client.post(
            "/api/v1/customers/register/request-otp",
            json={"mobile_number": "09844445555", "store_id": str(store_a.id)},
        )
        assert r_dup.status_code == 409
        assert r_dup.json()["error"]["code"] == "CONFLICT"

        # Concurrent duplicate registration race on Store A for a fresh mobile
        race_mobile = "+919855556666"
        assert (
            client.post(
                "/api/v1/customers/register/request-otp",
                json={"mobile_number": race_mobile, "store_id": str(store_a.id)},
            ).status_code
            == 200
        )
        _, race_otp, _ = otp_spy.sent_otps[-1]

        barrier = threading.Barrier(2)

        def _worker() -> int:
            barrier.wait(timeout=5)
            local_client = _make_test_client(session_factory, cfg, otp_spy)
            res = local_client.post(
                "/api/v1/customers/register",
                json={
                    "mobile_number": race_mobile,
                    "otp_code": race_otp,
                    "full_name": "Race Customer",
                    "pin": "5678",
                    "store_id": str(store_a.id),
                },
            )
            return res.status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(lambda _: _worker(), range(2)))

        assert sorted(statuses) == [201, 409]
        with session_factory() as db:
            user_count = db.scalar(
                select(func.count())
                .select_from(User)
                .where(User.store_id == store_a.id, User.mobile_number == race_mobile)
            )
            assert user_count == 1

        # Database rollback atomicity when Customer creation fails mid-transaction
        rb_mobile = "+919866667777"
        assert (
            client.post(
                "/api/v1/customers/register/request-otp",
                json={"mobile_number": rb_mobile, "store_id": str(store_a.id)},
            ).status_code
            == 200
        )
        _, rb_otp, _ = otp_spy.sent_otps[-1]

        def _failing_get_db() -> Generator[Session, None, None]:
            db = session_factory()
            original_add = db.add

            def failing_add(instance: object) -> None:
                if isinstance(instance, Customer):
                    raise RuntimeError("Simulated Customer write failure")
                original_add(instance)

            db.add = failing_add  # type: ignore[method-assign]
            try:
                yield db
            except Exception:
                db.rollback()
                raise
            finally:
                db.close()

        rb_app = create_app()
        rb_app.dependency_overrides[get_db] = _failing_get_db
        rb_app.dependency_overrides[get_settings] = lambda: cfg
        rb_client = TestClient(rb_app, raise_server_exceptions=False)
        res_rb = rb_client.post(
            "/api/v1/customers/register",
            json={
                "mobile_number": rb_mobile,
                "otp_code": rb_otp,
                "full_name": "Rollback User",
                "pin": "4321",
                "store_id": str(store_a.id),
            },
        )
        assert res_rb.status_code == 500
        assert res_rb.json()["error"]["code"] == "INTERNAL_SERVER_ERROR"

        with session_factory() as db:
            assert (
                db.scalar(
                    select(User).where(
                        User.store_id == store_a.id, User.mobile_number == rb_mobile
                    )
                )
                is None
            )
            otp_after_rb = db.scalar(
                select(OtpVerification)
                .where(
                    OtpVerification.store_id == store_a.id,
                    OtpVerification.mobile_number == rb_mobile,
                )
                .order_by(OtpVerification.created_at.desc())
                .limit(1)
            )
            assert otp_after_rb is not None
            assert otp_after_rb.verified_at is None


def test_q01_live_otp_unconfigured_503_and_sms_fallback_behavior() -> None:
    """Verify live mode never fakes delivery (503) and falls back to SMS when WhatsApp fails."""
    with _isolated_migrated_db() as (_, session_factory):
        _seed_store(session_factory)
        live_cfg = load_validated_settings(
            env_file=None,
            ENVIRONMENT="production",
            DEBUG=False,
            DB_ECHO=False,
            LOG_LEVEL="WARNING",
            DATABASE_URL="postgresql+psycopg://app:prod_secret_99@db.example.invalid:5432/smart_kirana",
            JWT_SECRET_KEY="Z" * 40,
            OTP_DELIVERY_MODE="live",
            OTP_PRIMARY_CHANNEL="whatsapp",
            OTP_FALLBACK_CHANNEL="sms",
            WHATSAPP_PHONE_NUMBER_ID="123456",
            WHATSAPP_ACCESS_TOKEN="wa_live_token_99",
            SMS_PROVIDER_API_KEY="sms_live_key_99",
        )

        # 1. Default unconfigured live transport returns 503 cleanly (does not fake SENT)
        client_unconf = _make_test_client(session_factory, live_cfg)
        res_503 = client_unconf.post(
            "/api/v1/customers/register/request-otp",
            json={"mobile_number": "9877778888"},
        )
        assert res_503.status_code == 503
        assert res_503.json()["error"]["code"] == "OTP_DELIVERY_UNAVAILABLE"

        # 2. WhatsApp primary fails -> SMS fallback succeeds -> FALLBACK_SENT recorded cleanly
        class _FailingWhatsApp:
            def send_otp(self, *, mobile_number: str, otp_code: str, purpose: str) -> None:
                raise RuntimeError("WhatsApp provider timeout")

        class _WorkingSms:
            def send_otp(self, *, mobile_number: str, otp_code: str, purpose: str) -> None:
                return None

        fallback_service = OtpDeliveryService(
            settings=live_cfg,
            whatsapp_transport=_FailingWhatsApp(),
            sms_transport=_WorkingSms(),
        )
        client_fb = _make_test_client(session_factory, live_cfg, fallback_service)
        res_fb = client_fb.post(
            "/api/v1/customers/register/request-otp",
            json={"mobile_number": "9877778888"},
        )
        assert res_fb.status_code == 200
        assert res_fb.json()["data"]["delivery_channel"] == "SMS"
        assert res_fb.json()["data"]["delivery_status"] == "FALLBACK_SENT"
