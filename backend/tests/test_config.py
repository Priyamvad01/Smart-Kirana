"""Tests for centralized configuration, production validation, and secret redaction."""

from pathlib import Path

import pytest

from app.core.config import (
    ConfigurationError,
    Settings,
    load_validated_settings,
    redact_sensitive_text,
)

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _valid_production_kwargs() -> dict[str, object]:
    """Return a valid synthetic production config mapping (non-placeholder dummy values)."""
    return {
        "ENVIRONMENT": "production",
        "DEBUG": False,
        "DB_ECHO": False,
        "LOG_LEVEL": "warning",
        "ALLOWED_ORIGINS": "https://api.example.invalid",
        "DATABASE_URL": "postgresql+psycopg://app_role:prod_secret_example_99@db.example.invalid:5432/smart_kirana",
        "JWT_SECRET_KEY": "A" * 40,
        "JWT_ALGORITHM": "HS256",
        "OTP_DELIVERY_MODE": "live",
        "OTP_PRIMARY_CHANNEL": "whatsapp",
        "OTP_FALLBACK_CHANNEL": "sms",
        "WHATSAPP_CLOUD_API_ENABLED": True,
        "WHATSAPP_PHONE_NUMBER_ID": "1234567890",
        "WHATSAPP_ACCESS_TOKEN": "wa_live_token_example_99",
        "SMS_PROVIDER_API_KEY": "sms_live_key_example_99",
        "FCM_ENABLED": True,
        "FCM_PROJECT_ID": "smart-kirana-example",
        "FCM_CREDENTIALS_FILE": "C:/secrets/firebase-adminsdk.json",
        "RAZORPAY_ENABLED": True,
        "RAZORPAY_KEY_ID": "rzp_live_example_123",
        "RAZORPAY_KEY_SECRET": "rzp_secret_example_99",
        "RAZORPAY_WEBHOOK_SECRET": "rzp_webhook_example_99",
    }


def test_valid_local_development_testing_and_env_example_configs() -> None:
    """Verify development/testing configs and .env.example load safely with optional secrets unset."""
    for env_name in ("local", "development", "testing"):
        cfg = load_validated_settings(env_file=None, ENVIRONMENT=env_name)
        assert cfg.ENVIRONMENT == env_name
        assert cfg.is_production is False
        assert cfg.OTP_DELIVERY_MODE == "mock"
        assert cfg.JWT_SECRET_KEY is None
        assert cfg.RAZORPAY_ENABLED is False
        assert cfg.FCM_ENABLED is False
        assert cfg.WHATSAPP_CLOUD_API_ENABLED is False

    example_cfg = load_validated_settings(env_file=BACKEND_DIR / ".env.example")
    assert example_cfg.ENVIRONMENT == "local"
    assert example_cfg.LOG_LEVEL == "INFO"
    assert example_cfg.JWT_ALGORITHM == "HS256"


def test_valid_production_configuration_and_enum_normalization() -> None:
    """Verify full valid production settings pass and normalize enum casing."""
    cfg = load_validated_settings(env_file=None, **_valid_production_kwargs())
    assert cfg.is_production is True
    assert cfg.LOG_LEVEL == "WARNING"
    assert cfg.JWT_ALGORITHM == "HS256"
    assert cfg.ALLOWED_ORIGINS == ["https://api.example.invalid"]


@pytest.mark.parametrize(
    ("override", "expected_fragment"),
    [
        ({"DATABASE_URL": None}, "DATABASE_URL is required in production"),
        (
            {"DATABASE_URL": "sqlite:///./prod.db"},
            "DATABASE_URL must target PostgreSQL in production",
        ),
        (
            {"DATABASE_URL": "postgresql+psycopg://postgres:CHANGE_ME@localhost:5432/smart_kirana"},
            "DATABASE_URL must not use a placeholder password in production",
        ),
        ({"JWT_SECRET_KEY": None}, "JWT_SECRET_KEY is required in production"),
        ({"JWT_SECRET_KEY": "too-short"}, "at least 32"),
        ({"JWT_SECRET_KEY": "CHANGE_ME"}, "at least 32"),
        ({"DEBUG": True}, "DEBUG must be false in production"),
        ({"DB_ECHO": True}, "DB_ECHO must be false in production"),
        ({"ALLOWED_ORIGINS": "*"}, "ALLOWED_ORIGINS cannot contain wildcard '*'"),
        ({"OTP_DELIVERY_MODE": "mock"}, "OTP_DELIVERY_MODE must be 'live' in production"),
        ({"WHATSAPP_ACCESS_TOKEN": None}, "WHATSAPP_ACCESS_TOKEN"),
        ({"SMS_PROVIDER_API_KEY": None}, "SMS_PROVIDER_API_KEY is required"),
        ({"RAZORPAY_KEY_SECRET": "changeme"}, "RAZORPAY_KEY_SECRET must not be a placeholder"),
    ],
)
def test_missing_or_unsafe_production_configuration_rejected(
    override: dict[str, object],
    expected_fragment: str,
) -> None:
    """Verify missing or unsafe production settings raise ConfigurationError cleanly."""
    params = _valid_production_kwargs()
    params.update(override)

    with pytest.raises(ConfigurationError, match=expected_fragment):
        load_validated_settings(env_file=None, **params)


def test_enabled_optional_integrations_require_credentials() -> None:
    """Verify enabling Razorpay, FCM, or WhatsApp Cloud API in any env requires matching fields."""
    with pytest.raises(ConfigurationError, match="RAZORPAY_KEY_SECRET"):
        load_validated_settings(
            env_file=None,
            RAZORPAY_ENABLED=True,
            RAZORPAY_KEY_ID="rzp_test_123",
        )

    with pytest.raises(ConfigurationError, match="FCM_PROJECT_ID"):
        load_validated_settings(env_file=None, FCM_ENABLED=True)

    with pytest.raises(ConfigurationError, match="WHATSAPP_PHONE_NUMBER_ID"):
        load_validated_settings(env_file=None, WHATSAPP_CLOUD_API_ENABLED=True)


def test_invalid_scalar_and_cors_values_rejected() -> None:
    """Verify invalid environment names, log levels, ports, API prefixes, and origins fail."""
    for bad_kwargs in (
        {"ENVIRONMENT": "invalid_env"},
        {"LOG_LEVEL": "TRACE"},
        {"PORT": 70000},
        {"API_V1_PREFIX": "api/v1"},
        {"ALLOWED_ORIGINS": "ftp://unsupported.invalid"},
        {"JWT_ALGORITHM": "NONE"},
    ):
        with pytest.raises(ConfigurationError):
            load_validated_settings(env_file=None, **bad_kwargs)


def test_secret_masking_and_redaction_never_leak_credentials() -> None:
    """Verify repr, str, safe_summary, and ConfigurationError never expose secret values."""
    sentinels = {
        "db_pw": "SENTINEL_DB_PASSWORD_XYZ",
        "jwt": "SENTINEL_JWT_KEY_" + "Z" * 32,
        "sms": "SENTINEL_SMS_KEY_XYZ",
        "wa_token": "SENTINEL_WA_TOKEN_XYZ",
        "wa_verify": "SENTINEL_WA_VERIFY_XYZ",
        "fcm_json": '{"private_key":"SENTINEL_FCM_KEY_XYZ"}',
        "rzp_secret": "SENTINEL_RZP_SECRET_XYZ",
        "rzp_webhook": "SENTINEL_RZP_WEBHOOK_XYZ",
    }
    cfg = load_validated_settings(
        env_file=None,
        ENVIRONMENT="development",
        DATABASE_URL=f"postgresql+psycopg://postgres:{sentinels['db_pw']}@localhost:5432/smart_kirana",
        JWT_SECRET_KEY=sentinels["jwt"],
        SMS_PROVIDER_API_KEY=sentinels["sms"],
        WHATSAPP_ACCESS_TOKEN=sentinels["wa_token"],
        WHATSAPP_WEBHOOK_VERIFY_TOKEN=sentinels["wa_verify"],
        FCM_CREDENTIALS_JSON=sentinels["fcm_json"],
        RAZORPAY_KEY_SECRET=sentinels["rzp_secret"],
        RAZORPAY_WEBHOOK_SECRET=sentinels["rzp_webhook"],
    )

    rendered = f"{repr(cfg)} {str(cfg)} {cfg.safe_summary()}"
    for secret_val in sentinels.values():
        assert secret_val not in rendered
    assert "SENTINEL_FCM_KEY_XYZ" not in rendered

    # Even when validation fails with raw secret overrides, ConfigurationError must redact secrets
    with pytest.raises(ConfigurationError) as exc_info:
        load_validated_settings(
            env_file=None,
            ENVIRONMENT="production",
            DATABASE_URL=f"postgresql+psycopg://postgres:{sentinels['db_pw']}@localhost:5432/smart_kirana",
            JWT_SECRET_KEY="short_bad_jwt_secret",
            RAZORPAY_ENABLED=True,
            RAZORPAY_KEY_SECRET=sentinels["rzp_secret"],
        )
    err_text = str(exc_info.value)
    assert sentinels["db_pw"] not in err_text
    assert sentinels["rzp_secret"] not in err_text
    assert "short_bad_jwt_secret" not in err_text

    # redact_sensitive_text helper masks both DSN passwords and arbitrary tokens
    masked_msg = redact_sensitive_text(
        f"Failed connecting postgresql+psycopg://user:{sentinels['db_pw']}@host/db with {sentinels['wa_token']}",
        secrets=[sentinels["wa_token"]],
    )
    assert sentinels["db_pw"] not in masked_msg
    assert sentinels["wa_token"] not in masked_msg


def test_environment_variable_overrides_and_cors_parsing(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """Verify OS environment variables override .env values and CORS formats parse cleanly."""
    env_file = tmp_path / ".env"
    env_file.write_text(
        "ENVIRONMENT=local\nLOG_LEVEL=INFO\nALLOWED_ORIGINS=http://localhost:8081\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("ENVIRONMENT", "testing")
    monkeypatch.setenv("LOG_LEVEL", "debug")
    monkeypatch.setenv("ALLOWED_ORIGINS", '["https://app1.example.invalid", "http://localhost:19006"]')

    cfg = load_validated_settings(env_file=env_file)
    assert cfg.ENVIRONMENT == "testing"
    assert cfg.LOG_LEVEL == "DEBUG"
    assert cfg.ALLOWED_ORIGINS == [
        "https://app1.example.invalid",
        "http://localhost:19006",
    ]


def test_q01_otp_production_and_local_scenarios() -> None:
    """Verify all 8 Q-01 OTP channel & credential validation scenarios explicitly."""
    # Scenario 1: WhatsApp primary + SMS fallback, both credentials present -> PASS
    s1 = load_validated_settings(env_file=None, **_valid_production_kwargs())
    assert s1.OTP_DELIVERY_MODE == "live"
    assert s1.OTP_PRIMARY_CHANNEL == "whatsapp"
    assert s1.OTP_FALLBACK_CHANNEL == "sms"

    # Scenario 2: WhatsApp primary credentials missing -> FAIL
    for missing_field in ("WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN"):
        params = _valid_production_kwargs()
        params["WHATSAPP_CLOUD_API_ENABLED"] = False
        params[missing_field] = None
        with pytest.raises(ConfigurationError, match="WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN"):
            load_validated_settings(env_file=None, **params)

    # Scenario 3: SMS fallback credentials missing -> FAIL
    params_s3 = _valid_production_kwargs()
    params_s3["SMS_PROVIDER_API_KEY"] = None
    with pytest.raises(ConfigurationError, match="SMS_PROVIDER_API_KEY is required"):
        load_validated_settings(env_file=None, **params_s3)

    # Scenario 4: WhatsApp primary + SMS fallback with ONLY SMS credentials -> FAIL
    params_s4 = _valid_production_kwargs()
    params_s4["WHATSAPP_CLOUD_API_ENABLED"] = False
    params_s4["WHATSAPP_PHONE_NUMBER_ID"] = None
    params_s4["WHATSAPP_ACCESS_TOKEN"] = None
    with pytest.raises(ConfigurationError, match="WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN"):
        load_validated_settings(env_file=None, **params_s4)

    # Scenario 5: WhatsApp primary + SMS fallback with ONLY WhatsApp credentials -> FAIL
    params_s5 = _valid_production_kwargs()
    params_s5["SMS_PROVIDER_API_KEY"] = None
    with pytest.raises(ConfigurationError, match="SMS_PROVIDER_API_KEY is required"):
        load_validated_settings(env_file=None, **params_s5)

    # Scenario 6: Mock OTP delivery mode in production -> FAIL
    params_s6 = _valid_production_kwargs()
    params_s6["OTP_DELIVERY_MODE"] = "mock"
    with pytest.raises(ConfigurationError, match="OTP_DELIVERY_MODE must be 'live' in production"):
        load_validated_settings(env_file=None, **params_s6)

    # Scenario 7: Unsupported OTP channel (plus duplicate primary==fallback) -> FAIL
    for bad_channel_override in (
        {"OTP_PRIMARY_CHANNEL": "email"},
        {"OTP_FALLBACK_CHANNEL": "telegram"},
        {"OTP_FALLBACK_CHANNEL": "whatsapp"},
        {"OTP_PRIMARY_CHANNEL": "sms", "OTP_FALLBACK_CHANNEL": "sms"},
    ):
        params_s7 = _valid_production_kwargs()
        params_s7.update(bad_channel_override)
        with pytest.raises(ConfigurationError):
            load_validated_settings(env_file=None, **params_s7)

    # Placeholder OTP secrets rejected in production
    params_ph = _valid_production_kwargs()
    params_ph["SMS_PROVIDER_API_KEY"] = "CHANGE_ME"
    with pytest.raises(ConfigurationError, match="SMS_PROVIDER_API_KEY must not be a placeholder"):
        load_validated_settings(env_file=None, **params_ph)

    # Scenario 8: Valid local development mock configuration -> PASS
    s8 = load_validated_settings(
        env_file=None,
        ENVIRONMENT="local",
        OTP_DELIVERY_MODE="mock",
        OTP_PRIMARY_CHANNEL="whatsapp",
        OTP_FALLBACK_CHANNEL="sms",
    )
    assert s8.OTP_DELIVERY_MODE == "mock"
    assert s8.WHATSAPP_ACCESS_TOKEN is None
    assert s8.SMS_PROVIDER_API_KEY is None
