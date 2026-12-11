"""Automated tests for Phase 12 logging foundation, request correlation, and health/readiness."""

import json
import logging
from pathlib import Path
import uuid

from fastapi import Request
from fastapi.testclient import TestClient
from pydantic import BaseModel
import pytest

from app.core.config import ConfigurationError, get_settings, load_validated_settings
from app.core.database import DatabaseConfigurationError, DatabaseConnectionError
from app.core.exceptions import NotFoundException
from app.core.logging import (
    LOGGER_NAMESPACE,
    configure_logging,
    get_logger,
    get_request_id,
    shutdown_logging,
)
from app.main import create_app


class _SensitiveInput(BaseModel):
    pin: str
    otp: str
    password: str


def test_logging_initialization_idempotency_and_rotation(tmp_path: Path) -> None:
    """Verify repeated configure_logging calls do not duplicate handlers and rotating logs roll cleanly."""
    log_file = tmp_path / "logs" / "app.log"
    settings = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        LOG_LEVEL="INFO",
        LOG_FORMAT="json",
        LOG_TO_FILE=True,
        LOG_FILE_PATH=str(log_file),
        LOG_MAX_BYTES=1024,
        LOG_BACKUP_COUNT=2,
    )

    try:
        logger = configure_logging(settings)
        logger = configure_logging(settings)  # Repeated initialization must remain clean
        managed = [h for h in logger.handlers if getattr(h, "_smart_kirana_managed", False)]
        assert len(managed) == 2

        test_logger = get_logger("rotation_test")
        for idx in range(25):
            test_logger.info("Structured rotation log line number %02d payload=%s", idx, "X" * 100)

        for handler in managed:
            handler.flush()

        assert log_file.is_file()
        rotated = list((tmp_path / "logs").glob("app.log*"))
        assert len(rotated) >= 2
        lines = log_file.read_text(encoding="utf-8").strip().splitlines()
        parsed = json.loads(lines[-1])
        assert {"timestamp", "level", "logger", "request_id", "message"}.issubset(parsed.keys())
        assert parsed["level"] == "INFO"
        assert parsed["logger"] == f"{LOGGER_NAMESPACE}.rotation_test"
    finally:
        shutdown_logging()
        configure_logging(get_settings())


def test_log_level_filtering_and_production_debug_guard(tmp_path: Path) -> None:
    """Verify configured LOG_LEVEL filters records and production rejects LOG_LEVEL=DEBUG."""
    log_file = tmp_path / "level.log"
    cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        LOG_LEVEL="WARNING",
        LOG_FORMAT="text",
        LOG_TO_FILE=True,
        LOG_FILE_PATH=str(log_file),
    )

    try:
        configure_logging(cfg)
        child = get_logger("level_test")
        child.info("Should be suppressed at INFO")
        child.warning("Visible warning message")

        for h in logging.getLogger(LOGGER_NAMESPACE).handlers:
            h.flush()

        content = log_file.read_text(encoding="utf-8")
        assert "Should be suppressed" not in content
        assert "| WARNING | smart_kirana.level_test | req=- | Visible warning message" in content
    finally:
        shutdown_logging()
        configure_logging(get_settings())

    with pytest.raises(ConfigurationError, match="LOG_LEVEL cannot be 'DEBUG' in production"):
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="production",
            DEBUG=False,
            DB_ECHO=False,
            LOG_LEVEL="DEBUG",
            DATABASE_URL="postgresql+psycopg://app:prod_secret_99@db.example.invalid:5432/smart_kirana",
            JWT_SECRET_KEY="B" * 40,
            OTP_DELIVERY_MODE="live",
            OTP_PRIMARY_CHANNEL="whatsapp",
            OTP_FALLBACK_CHANNEL="sms",
            WHATSAPP_PHONE_NUMBER_ID="123456",
            WHATSAPP_ACCESS_TOKEN="wa_live_secret_99",
            SMS_PROVIDER_API_KEY="sms_live_secret_99",
        )


def test_logging_redacts_secrets_in_messages_and_tracebacks(tmp_path: Path) -> None:
    """Verify configured secrets and DSN passwords are redacted across log files and exceptions."""
    sentinels = {
        "db_pw": "LOG_SENTINEL_DB_PW",
        "jwt": "LOG_SENTINEL_JWT_" + "K" * 24,
        "sms": "LOG_SENTINEL_SMS_KEY",
        "wa": "LOG_SENTINEL_WA_TOKEN",
        "rzp": "LOG_SENTINEL_RZP_SECRET",
        "fcm": "LOG_SENTINEL_FCM_JSON",
    }
    log_file = tmp_path / "redact.log"
    cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="testing",
        LOG_LEVEL="INFO",
        LOG_FORMAT="json",
        LOG_TO_FILE=True,
        LOG_FILE_PATH=str(log_file),
        DATABASE_URL=f"postgresql+psycopg://postgres:{sentinels['db_pw']}@localhost:5432/smart_kirana",
        JWT_SECRET_KEY=sentinels["jwt"],
        SMS_PROVIDER_API_KEY=sentinels["sms"],
        WHATSAPP_ACCESS_TOKEN=sentinels["wa"],
        RAZORPAY_KEY_SECRET=sentinels["rzp"],
        FCM_CREDENTIALS_JSON=sentinels["fcm"],
    )

    try:
        configure_logging(cfg)
        sec_logger = get_logger("security_check")
        sec_logger.error(
            "Leak attempt jwt=%s sms=%s wa=%s rzp=%s fcm=%s",
            sentinels["jwt"],
            sentinels["sms"],
            sentinels["wa"],
            sentinels["rzp"],
            sentinels["fcm"],
        )
        try:
            raise RuntimeError(
                f"Failed DSN postgresql+psycopg://postgres:{sentinels['db_pw']}@host/db"
            )
        except RuntimeError:
            sec_logger.exception("Caught failure")

        for h in logging.getLogger(LOGGER_NAMESPACE).handlers:
            h.flush()

        text_out = log_file.read_text(encoding="utf-8")
        for secret_val in sentinels.values():
            assert secret_val not in text_out
        assert "***" in text_out
    finally:
        shutdown_logging()
        configure_logging(get_settings())


def test_request_id_propagation_http_logging_and_sensitive_data_exclusion(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify X-Request-ID lifecycle, HTTP duration logs, and body/header secret exclusion."""
    app = create_app()

    @app.post("/_test/echo-req-id")
    def echo_req_id(request: Request, payload: _SensitiveInput):
        observed_ctx = get_request_id()
        get_logger("route_probe").info("Inside route probe")
        return {
            "ctx_id": observed_ctx,
            "state_id": request.state.request_id,
            "ok": True,
        }

    client = TestClient(app)

    # 1. Incoming valid X-Request-ID is preserved across context, state, logs, and response header
    incoming_id = "android-req_2026-001"
    with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
        res1 = client.post(
            "/_test/echo-req-id",
            json={
                "pin": "SECRET_PIN_9876",
                "otp": "SECRET_OTP_6543",
                "password": "SECRET_PASS_WORD",
            },
            headers={
                "X-Request-ID": incoming_id,
                "Authorization": "Bearer SUPER_SENSITIVE_JWT_TOKEN",
                "Cookie": "session=SUPER_SENSITIVE_COOKIE",
            },
        )

    assert res1.status_code == 200
    assert res1.headers["x-request-id"] == incoming_id
    assert res1.json() == {"ctx_id": incoming_id, "state_id": incoming_id, "ok": True}

    route_records = [r for r in caplog.records if r.name == f"{LOGGER_NAMESPACE}.route_probe"]
    assert len(route_records) == 1
    assert getattr(route_records[0], "request_id", None) == incoming_id

    http_records = [r for r in caplog.records if r.name == f"{LOGGER_NAMESPACE}.http"]
    assert len(http_records) == 1
    rec = http_records[0]
    assert getattr(rec, "request_id", None) == incoming_id
    assert getattr(rec, "method", None) == "POST"
    assert getattr(rec, "path", None) == "/_test/echo-req-id"
    assert getattr(rec, "status_code", None) == 200
    assert isinstance(getattr(rec, "duration_ms", None), float)
    assert rec.duration_ms >= 0.0

    combined_logs = "\n".join(r.getMessage() for r in caplog.records)
    for sensitive in (
        "SECRET_PIN_9876",
        "SECRET_OTP_6543",
        "SECRET_PASS_WORD",
        "SUPER_SENSITIVE_JWT_TOKEN",
        "SUPER_SENSITIVE_COOKIE",
    ):
        assert sensitive not in combined_logs

    # Outside the request lifecycle, context resets to default '-'
    assert get_request_id() == "-"

    # 2. Missing or malformed/newline X-Request-ID generates a valid fresh UUID4
    for bad_header in (None, "bad\ninjection", "spaces not allowed"):
        headers = {"X-Request-ID": bad_header} if bad_header is not None else {}
        res_gen = client.get("/health", headers=headers)
        assert res_gen.status_code == 200
        generated_id = res_gen.headers["x-request-id"]
        parsed_uuid = uuid.UUID(generated_id)
        assert parsed_uuid.version == 4


def test_middleware_preserves_phase11_exception_envelopes_and_correlates_logs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify request ID and HTTP access logs work cleanly with Phase 11 exception handlers."""
    app = create_app()

    @app.get("/_test/not-found")
    def trigger_not_found():
        raise NotFoundException("Order missing.")

    @app.get("/_test/crash")
    def trigger_crash():
        raise RuntimeError("Unhandled boom")

    client = TestClient(app, raise_server_exceptions=False)
    corr_id = "corr-error-404"

    with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
        res_404 = client.get("/_test/not-found", headers={"X-Request-ID": corr_id})
    assert res_404.status_code == 404
    assert res_404.headers["x-request-id"] == corr_id
    assert res_404.json()["error"]["code"] == "NOT_FOUND"

    caplog.clear()
    crash_id = "corr-error-500"
    with caplog.at_level(logging.INFO, logger=LOGGER_NAMESPACE):
        res_500 = client.get("/_test/crash", headers={"X-Request-ID": crash_id})
    assert res_500.status_code == 500
    assert res_500.headers["x-request-id"] == crash_id
    assert res_500.json()["error"]["code"] == "INTERNAL_SERVER_ERROR"

    error_logs = [r for r in caplog.records if r.name == f"{LOGGER_NAMESPACE}.errors"]
    http_logs = [r for r in caplog.records if r.name == f"{LOGGER_NAMESPACE}.http"]
    assert len(error_logs) == 1
    assert len(http_logs) == 1
    assert getattr(error_logs[0], "request_id", None) == crash_id
    assert getattr(http_logs[0], "status_code", None) == 500


def test_liveness_and_live_database_readiness_endpoints() -> None:
    """Verify liveness and live PostgreSQL 19 readiness endpoints succeed."""
    client = TestClient(create_app())

    for path in ("/health", "/api/v1/health"):
        res = client.get(path)
        assert res.status_code == 200
        assert res.json()["status"] == "ok"

    for ready_path in ("/health/ready", "/api/v1/health/ready"):
        res = client.get(ready_path)
        assert res.status_code == 200
        body = res.json()
        assert body["success"] is True
        assert body["data"]["status"] == "ready"
        assert body["data"]["checks"] == {"database": "up"}
        assert "x-request-id" in res.headers


@pytest.mark.parametrize(
    "exc_to_raise",
    [
        DatabaseConnectionError("Connection refused postgresql+psycopg://u:HIDDEN_PW@host/db"),
        DatabaseConfigurationError("DATABASE_URL is not configured."),
    ],
)
def test_readiness_handles_database_unavailable_safely_without_affecting_liveness(
    monkeypatch: pytest.MonkeyPatch,
    exc_to_raise: Exception,
) -> None:
    """Verify DB unavailability returns 503 safely on readiness while liveness stays 200 OK."""
    monkeypatch.setattr(
        "app.api.router.check_database_connection",
        lambda: (_ for _ in ()).throw(exc_to_raise),
    )
    client = TestClient(create_app())

    # Liveness must remain 200 OK even when database is unreachable
    assert client.get("/health").status_code == 200
    assert client.get("/api/v1/health").status_code == 200

    for ready_path in ("/health/ready", "/api/v1/health/ready"):
        res = client.get(ready_path)
        assert res.status_code == 503
        body = res.json()
        assert body["success"] is False
        assert body["data"] is None
        assert body["error"]["code"] == "SERVICE_NOT_READY"
        assert body["error"]["details"]["status"] == "not_ready"
        assert body["error"]["details"]["checks"] == {"database": "down"}
        assert "HIDDEN_PW" not in res.text
        assert "postgresql+psycopg" not in res.text
        assert "Traceback" not in res.text
