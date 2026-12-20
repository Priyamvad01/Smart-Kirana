"""Centralized environment-driven configuration, validation, and secret-redaction helpers."""

from collections.abc import Iterable
from functools import lru_cache
import json
from pathlib import Path
import re
from typing import Annotated, Literal, Self
from urllib.parse import urlparse

from pydantic import (
    AliasChoices,
    Field,
    SecretStr,
    ValidationError,
    field_validator,
    model_validator,
)
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

EnvironmentName = Literal["local", "development", "testing", "staging", "production"]
LogLevelName = Literal["CRITICAL", "ERROR", "WARNING", "INFO", "DEBUG"]
LogFormatName = Literal["text", "json"]
JwtAlgorithmName = Literal["HS256", "HS384", "HS512"]
OtpDeliveryMode = Literal["mock", "live"]
OtpPrimaryChannel = Literal["whatsapp", "sms"]
OtpFallbackChannel = Literal["sms", "none"]
WhatsappProviderMode = Literal["auto", "mock", "meta"]

_PLACEHOLDER_SECRETS: frozenset[str] = frozenset(
    {
        "change_me",
        "changeme",
        "your_local_password",
        "secret",
        "your-secret-key",
        "replace_me",
        "placeholder",
        "test",
    }
)


class ConfigurationError(RuntimeError):
    """Raised when configuration loading or validation fails without exposing secrets."""


_BEARER_TOKEN_RE = re.compile(
    r"(?i)\b(bearer)\s+[A-Za-z0-9._\-~+/=]{8,}"
)
_JWT_TOKEN_RE = re.compile(
    r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"
)
_SENSITIVE_KV_RE = re.compile(
    r"""(?i)(["']?(?:pin|pin_hash|otp|otp_code|refresh_token|access_token|password|client_secret|app_secret)["']?\s*[:=]\s*)(["']?)([^"',\s}\]]+)\2"""
)


def redact_sensitive_text(message: str, secrets: Iterable[str] = ()) -> str:
    """Mask URL credentials, JWTs, Bearer tokens, sensitive fields, and explicit secrets."""
    redacted = re.sub(r"://([^:@/\s]+):([^@/\s]+)@", r"://\1:***@", message)
    redacted = _BEARER_TOKEN_RE.sub(r"\1 ***", redacted)
    redacted = _JWT_TOKEN_RE.sub("***JWT***", redacted)
    redacted = _SENSITIVE_KV_RE.sub(r"\1\2***\2", redacted)
    for secret in secrets:
        if secret:
            redacted = redacted.replace(secret, "***")
    return redacted


def _is_placeholder_secret(value: str) -> bool:
    """Return True if a secret value matches a well-known placeholder token."""
    normalized = value.strip().lower()
    return not normalized or normalized in _PLACEHOLDER_SECRETS


def _format_validation_error(exc: ValidationError, extra_secrets: Iterable[str] = ()) -> str:
    """Format a Pydantic ValidationError safely without printing secret input values."""
    parts: list[str] = []
    for err in exc.errors(include_url=False, include_context=False, include_input=False):
        loc = ".".join(str(item) for item in err.get("loc", ())) or "configuration"
        msg = redact_sensitive_text(str(err.get("msg", "invalid value")), extra_secrets)
        parts.append(f"{loc}: {msg}")
    return "; ".join(parts) if parts else "Invalid application configuration."


class Settings(BaseSettings):
    """Single centralized application settings object loaded from env / backend/.env."""

    # --- Application & Runtime ---
    APP_NAME: str = "Smart Kirana API"
    APP_VERSION: str = "0.1.0"
    APP_DESCRIPTION: str = (
        "Backend REST API for the Smart Kirana Android Application."
    )
    ENVIRONMENT: EnvironmentName = "local"
    DEBUG: bool = False
    LOG_LEVEL: LogLevelName = "INFO"
    LOG_FORMAT: LogFormatName = "text"
    LOG_TO_FILE: bool = True
    LOG_FILE_PATH: str = "logs/smart_kirana.log"
    LOG_MAX_BYTES: int = Field(default=5 * 1024 * 1024, ge=1024, le=100 * 1024 * 1024)
    LOG_BACKUP_COUNT: int = Field(default=5, ge=0, le=50)
    API_V1_PREFIX: str = "/api/v1"
    HOST: str = "127.0.0.1"
    PORT: int = Field(default=8000, ge=1, le=65535)
    ALLOWED_ORIGINS: Annotated[list[str], NoDecode] = []
    ENABLE_HSTS: bool = False

    # --- Rate Limiting & Abuse Protection (Phase 64; in-memory single-worker store) ---
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_TRUST_PROXY_HEADERS: bool = False
    RATE_LIMIT_WINDOW_SECONDS: int = Field(default=60, ge=1, le=3600)
    RATE_LIMIT_LOGIN_PER_MINUTE: int = Field(default=20, ge=1, le=1000)
    RATE_LIMIT_REFRESH_PER_MINUTE: int = Field(default=30, ge=1, le=1000)
    RATE_LIMIT_OTP_REQUEST_PER_MINUTE: int = Field(default=10, ge=1, le=1000)
    RATE_LIMIT_SHOPKEEPER_OTP_PER_MINUTE: int = Field(default=30, ge=1, le=1000)
    RATE_LIMIT_REGISTER_PER_MINUTE: int = Field(default=15, ge=1, le=1000)
    RATE_LIMIT_SEARCH_PER_MINUTE: int = Field(default=60, ge=1, le=5000)
    RATE_LIMIT_DEVICE_TOKEN_PER_MINUTE: int = Field(default=30, ge=1, le=1000)
    RATE_LIMIT_WEBHOOK_PER_MINUTE: int = Field(default=120, ge=1, le=10000)
    RATE_LIMIT_RAZORPAY_ORDER_PER_CUSTOMER: int = Field(default=10, ge=1, le=1000)
    RATE_LIMIT_RAZORPAY_ORDER_PER_STORE: int = Field(default=120, ge=1, le=10000)
    RATE_LIMIT_RAZORPAY_ORDER_PER_IP: int = Field(default=30, ge=1, le=5000)
    RATE_LIMIT_RAZORPAY_VERIFY_PER_CUSTOMER: int = Field(default=15, ge=1, le=1000)
    RATE_LIMIT_RAZORPAY_VERIFY_PER_STORE: int = Field(default=180, ge=1, le=10000)
    RATE_LIMIT_RAZORPAY_VERIFY_PER_IP: int = Field(default=45, ge=1, le=5000)

    # --- PostgreSQL Database & Pool (SecretStr prevents accidental credential logging) ---
    DATABASE_URL: SecretStr | None = None
    DB_POOL_SIZE: int = Field(default=5, ge=1, le=50)
    DB_MAX_OVERFLOW: int = Field(default=10, ge=0, le=100)
    DB_POOL_TIMEOUT: int = Field(default=30, ge=1, le=120)
    DB_POOL_RECYCLE: int = Field(default=1800, ge=60)
    DB_ECHO: bool = False

    # --- Login PIN Brute-Force Protection & JWT Authentication (Phase 15–16+) ---
    LOGIN_MAX_FAILED_PIN_ATTEMPTS: int = Field(default=5, ge=1, le=20)
    LOGIN_PIN_LOCKOUT_MINUTES: int = Field(default=15, ge=1, le=1440)
    JWT_SECRET_KEY: SecretStr | None = None
    JWT_ALGORITHM: JwtAlgorithmName = "HS256"
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=15, ge=1, le=1440)
    JWT_REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=30, ge=1, le=365)
    JWT_ISSUER: str = "smart-kirana-api"
    JWT_AUDIENCE: str = "smart-kirana-mobile"

    # --- OTP Delivery Configuration (Q-01: WhatsApp primary, SMS fallback, mock local) ---
    OTP_DELIVERY_MODE: OtpDeliveryMode = "mock"
    OTP_PRIMARY_CHANNEL: OtpPrimaryChannel = "whatsapp"
    OTP_FALLBACK_CHANNEL: OtpFallbackChannel = "sms"
    OTP_EXPIRE_MINUTES: int = Field(default=5, ge=1, le=30)
    OTP_MAX_ATTEMPTS: int = Field(default=5, ge=1, le=10)
    SMS_PROVIDER_NAME: str | None = None
    SMS_PROVIDER_API_KEY: SecretStr | None = None
    SMS_SENDER_ID: str | None = None

    # --- WhatsApp Business Integration Configuration (DEC-02 / Phase 49 & 63) ---
    WHATSAPP_ENABLED: bool = True
    WHATSAPP_PROVIDER: WhatsappProviderMode = "auto"
    WHATSAPP_CLOUD_API_ENABLED: bool = False
    WHATSAPP_BUSINESS_API_URL: str | None = None
    WHATSAPP_BUSINESS_ACCOUNT_ID: str | None = None
    WHATSAPP_PHONE_NUMBER_ID: str | None = None
    WHATSAPP_GRAPH_API_VERSION: str = "v21.0"
    WHATSAPP_ACCESS_TOKEN: SecretStr | None = None
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: SecretStr | None = None
    WHATSAPP_APP_SECRET: SecretStr | None = None
    WHATSAPP_API_TIMEOUT_SECONDS: float = Field(
        default=10.0,
        ge=1.0,
        le=60.0,
        validation_alias=AliasChoices(
            "WHATSAPP_API_TIMEOUT_SECONDS", "WHATSAPP_API_TIMEOUT"
        ),
    )
    WHATSAPP_WORKER_ENABLED: bool = True
    WHATSAPP_OUTBOX_POLL_INTERVAL_SECONDS: float = Field(default=5.0, ge=0.5, le=300.0)
    WHATSAPP_MAX_RETRY_COUNT: int = Field(default=5, ge=1, le=20)
    WHATSAPP_BASE_RETRY_DELAY_SECONDS: int = Field(default=30, ge=1, le=3600)
    WHATSAPP_APPROVED_TEMPLATES: Annotated[list[str], NoDecode] = []

    # --- Firebase Cloud Messaging Configuration (Phase 61) ---
    FCM_ENABLED: bool = False
    FCM_PROJECT_ID: str | None = None
    FCM_CREDENTIALS_FILE: str | None = None
    FCM_CREDENTIALS_JSON: SecretStr | None = None
    FCM_WORKER_ENABLED: bool = True
    FCM_OUTBOX_POLL_INTERVAL_SECONDS: float = Field(default=5.0, ge=0.5, le=300.0)
    FCM_MAX_RETRY_COUNT: int = Field(default=5, ge=1, le=20)
    FCM_BASE_RETRY_DELAY_SECONDS: int = Field(default=30, ge=1, le=3600)

    # --- Razorpay Payment Gateway Configuration (Q-05 / Phase 50 & 65) ---
    RAZORPAY_ENABLED: bool = False
    RAZORPAY_MOCK_MODE: bool = False
    RAZORPAY_API_BASE_URL: str = "https://api.razorpay.com"
    RAZORPAY_API_TIMEOUT_SECONDS: float = Field(default=10.0, ge=1.0, le=60.0)
    RAZORPAY_ORDER_RESERVATION_MINUTES: int = Field(default=30, ge=1, le=1440)
    RAZORPAY_WEBHOOK_MAX_RETRIES: int = Field(default=5, ge=0, le=20)
    RAZORPAY_WEBHOOK_PROCESSING_TIMEOUT_SECONDS: int = Field(default=120, ge=10, le=3600)
    RAZORPAY_WEBHOOK_RETRY_BASE_SECONDS: int = Field(default=30, ge=1, le=3600)
    RAZORPAY_WEBHOOK_MAX_BODY_BYTES: int = Field(default=262_144, ge=1024, le=10_485_760)
    RAZORPAY_KEY_ID: str | None = None
    RAZORPAY_KEY_SECRET: SecretStr | None = None
    RAZORPAY_WEBHOOK_SECRET: SecretStr | None = None

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @field_validator(
        "ENVIRONMENT",
        "LOG_FORMAT",
        "OTP_DELIVERY_MODE",
        "OTP_PRIMARY_CHANNEL",
        "OTP_FALLBACK_CHANNEL",
        "WHATSAPP_PROVIDER",
        mode="before",
    )
    @classmethod
    def normalize_lowercase_enums(cls, value: object) -> object:
        """Trim and lowercase enum string values."""
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator("LOG_LEVEL", "JWT_ALGORITHM", mode="before")
    @classmethod
    def normalize_uppercase_enums(cls, value: object) -> object:
        """Trim and uppercase log level and JWT algorithm values."""
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("JWT_ISSUER", "JWT_AUDIENCE")
    @classmethod
    def validate_non_empty_jwt_claims(cls, value: str) -> str:
        """Ensure JWT issuer and audience claims are non-empty strings."""
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("JWT_ISSUER and JWT_AUDIENCE must be non-empty.")
        return cleaned

    @field_validator("API_V1_PREFIX")
    @classmethod
    def validate_api_prefix(cls, value: str) -> str:
        """Ensure API prefix starts with a leading slash and has no trailing whitespace."""
        cleaned = value.strip()
        if not cleaned.startswith("/"):
            raise ValueError("API_V1_PREFIX must start with '/'.")
        return cleaned

    @field_validator("WHATSAPP_GRAPH_API_VERSION")
    @classmethod
    def validate_whatsapp_graph_version(cls, value: str) -> str:
        """Ensure Meta Graph API version follows 'vXX.Y' format cleanly."""
        cleaned = value.strip()
        if not re.fullmatch(r"v\d+\.\d+", cleaned):
            raise ValueError("WHATSAPP_GRAPH_API_VERSION must match format 'vXX.Y' (e.g. 'v21.0').")
        return cleaned

    @field_validator(
        "DATABASE_URL",
        "JWT_SECRET_KEY",
        "SMS_PROVIDER_NAME",
        "SMS_PROVIDER_API_KEY",
        "SMS_SENDER_ID",
        "WHATSAPP_BUSINESS_API_URL",
        "WHATSAPP_BUSINESS_ACCOUNT_ID",
        "WHATSAPP_PHONE_NUMBER_ID",
        "WHATSAPP_ACCESS_TOKEN",
        "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
        "WHATSAPP_APP_SECRET",
        "FCM_PROJECT_ID",
        "FCM_CREDENTIALS_FILE",
        "FCM_CREDENTIALS_JSON",
        "RAZORPAY_KEY_ID",
        "RAZORPAY_KEY_SECRET",
        "RAZORPAY_WEBHOOK_SECRET",
        mode="before",
    )
    @classmethod
    def normalize_empty_optional_values(cls, value: object) -> object:
        """Convert blank or whitespace-only optional values and SecretStr strings to None."""
        if value is None:
            return None
        if isinstance(value, SecretStr):
            stripped = value.get_secret_value().strip()
            return value if stripped else None
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def parse_allowed_origins(cls, value: object) -> list[str]:
        """Accept a list, JSON array string, or comma-separated string of allowed origins."""
        items: list[str]
        if value is None or value == "":
            items = []
        elif isinstance(value, str):
            stripped = value.strip()
            if not stripped:
                items = []
            elif stripped.startswith("["):
                parsed = json.loads(stripped)
                if not isinstance(parsed, list):
                    raise ValueError("ALLOWED_ORIGINS JSON value must be an array.")
                items = [str(item).strip() for item in parsed if str(item).strip()]
            else:
                items = [item.strip() for item in stripped.split(",") if item.strip()]
        elif isinstance(value, list):
            items = [str(item).strip() for item in value if str(item).strip()]
        else:
            raise ValueError("ALLOWED_ORIGINS must be a list or comma-separated string.")

        for origin in items:
            if origin != "*" and not origin.startswith(("http://", "https://")):
                raise ValueError(
                    "Each entry in ALLOWED_ORIGINS must be '*' or start with 'http://' or 'https://'."
                )
        return items

    @field_validator("WHATSAPP_APPROVED_TEMPLATES", mode="before")
    @classmethod
    def parse_whatsapp_approved_templates(cls, value: object) -> list[str]:
        """Parse comma-separated or JSON array list of Meta-approved WhatsApp template names."""
        if value is None or value == "":
            return []
        if isinstance(value, str):
            stripped = value.strip()
            if not stripped:
                return []
            if stripped.startswith("["):
                parsed = json.loads(stripped)
                if not isinstance(parsed, list):
                    raise ValueError("WHATSAPP_APPROVED_TEMPLATES JSON value must be an array.")
                return [str(item).strip() for item in parsed if str(item).strip()]
            return [item.strip() for item in stripped.split(",") if item.strip()]
        if isinstance(value, list):
            return [str(item).strip() for item in value if str(item).strip()]
        raise ValueError("WHATSAPP_APPROVED_TEMPLATES must be a list or comma-separated string.")

    @model_validator(mode="after")
    def validate_environment_and_integrations(self) -> Self:
        """Enforce required production settings and enabled-integration completeness."""
        errors: list[str] = []

        if self.RAZORPAY_ENABLED:
            if not self.RAZORPAY_KEY_ID or not self.RAZORPAY_KEY_SECRET or not self.RAZORPAY_WEBHOOK_SECRET:
                errors.append(
                    "RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET are required when RAZORPAY_ENABLED is true."
                )
            if not self.RAZORPAY_API_BASE_URL.startswith("https://"):
                errors.append("RAZORPAY_API_BASE_URL must start with 'https://'.")

        if self.FCM_ENABLED:
            if not self.FCM_PROJECT_ID or (
                not self.FCM_CREDENTIALS_FILE and not self.FCM_CREDENTIALS_JSON
            ):
                errors.append(
                    "FCM_PROJECT_ID and either FCM_CREDENTIALS_FILE or FCM_CREDENTIALS_JSON are required when FCM_ENABLED is true."
                )

        if self.WHATSAPP_CLOUD_API_ENABLED or self.WHATSAPP_PROVIDER == "meta":
            if not self.WHATSAPP_PHONE_NUMBER_ID or not self.WHATSAPP_ACCESS_TOKEN:
                errors.append(
                    "WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN are required when WHATSAPP_CLOUD_API_ENABLED is true."
                )
            if self.WHATSAPP_BUSINESS_API_URL and not self.WHATSAPP_BUSINESS_API_URL.startswith("https://"):
                errors.append("WHATSAPP_BUSINESS_API_URL must start with 'https://'.")

        if self.OTP_PRIMARY_CHANNEL == self.OTP_FALLBACK_CHANNEL:
            errors.append("OTP_FALLBACK_CHANNEL must differ from OTP_PRIMARY_CHANNEL.")

        if self.LOG_TO_FILE and not self.LOG_FILE_PATH.strip():
            errors.append("LOG_FILE_PATH cannot be empty when LOG_TO_FILE is true.")

        if self.ENVIRONMENT == "production":
            if self.DEBUG:
                errors.append("DEBUG must be false in production.")
            if self.LOG_LEVEL == "DEBUG":
                errors.append("LOG_LEVEL cannot be 'DEBUG' in production.")
            if self.DB_ECHO:
                errors.append("DB_ECHO must be false in production.")
            if "*" in self.ALLOWED_ORIGINS:
                errors.append("ALLOWED_ORIGINS cannot contain wildcard '*' in production.")

            if self.DATABASE_URL is None:
                errors.append("DATABASE_URL is required in production.")
            else:
                parsed_db = urlparse(self.DATABASE_URL.get_secret_value())
                if not parsed_db.scheme.startswith("postgresql"):
                    errors.append("DATABASE_URL must target PostgreSQL in production.")
                elif parsed_db.password is not None and _is_placeholder_secret(parsed_db.password):
                    errors.append("DATABASE_URL must not use a placeholder password in production.")

            if self.JWT_SECRET_KEY is None:
                errors.append("JWT_SECRET_KEY is required in production.")
            else:
                jwt_val = self.JWT_SECRET_KEY.get_secret_value()
                if len(jwt_val) < 32 or _is_placeholder_secret(jwt_val):
                    errors.append(
                        "JWT_SECRET_KEY must be at least 32 non-placeholder characters in production."
                    )

            if self.OTP_DELIVERY_MODE != "live":
                errors.append("OTP_DELIVERY_MODE must be 'live' in production.")
            if self.WHATSAPP_ENABLED and self.WHATSAPP_PROVIDER == "mock":
                errors.append("WHATSAPP_PROVIDER cannot be 'mock' when WHATSAPP_ENABLED is true in production.")
            if self.OTP_PRIMARY_CHANNEL == "whatsapp":
                if not self.WHATSAPP_PHONE_NUMBER_ID or not self.WHATSAPP_ACCESS_TOKEN:
                    errors.append(
                        "WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN are required for live WhatsApp OTP in production."
                    )
                elif _is_placeholder_secret(self.WHATSAPP_PHONE_NUMBER_ID) or _is_placeholder_secret(
                    self.WHATSAPP_ACCESS_TOKEN.get_secret_value()
                ):
                    errors.append(
                        "WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN must not be placeholders in production."
                    )
            if self.OTP_PRIMARY_CHANNEL == "sms" or self.OTP_FALLBACK_CHANNEL == "sms":
                if not self.SMS_PROVIDER_API_KEY:
                    errors.append(
                        "SMS_PROVIDER_API_KEY is required when SMS OTP is enabled in production."
                    )
                elif _is_placeholder_secret(self.SMS_PROVIDER_API_KEY.get_secret_value()):
                    errors.append("SMS_PROVIDER_API_KEY must not be a placeholder in production.")

            if self.RAZORPAY_MOCK_MODE:
                errors.append("RAZORPAY_MOCK_MODE must be false in production.")
            if self.RAZORPAY_ENABLED and self.RAZORPAY_KEY_SECRET and _is_placeholder_secret(
                self.RAZORPAY_KEY_SECRET.get_secret_value()
            ):
                errors.append("RAZORPAY_KEY_SECRET must not be a placeholder in production.")

            if self.FCM_ENABLED:
                if self.FCM_PROJECT_ID and _is_placeholder_secret(self.FCM_PROJECT_ID):
                    errors.append("FCM_PROJECT_ID must not be a placeholder in production.")
                if self.FCM_CREDENTIALS_JSON and _is_placeholder_secret(
                    self.FCM_CREDENTIALS_JSON.get_secret_value()
                ):
                    errors.append("FCM_CREDENTIALS_JSON must not be a placeholder in production.")

        if errors:
            raise ValueError(" ".join(errors))
        return self

    @property
    def is_production(self) -> bool:
        """Return True when running in production environment."""
        return self.ENVIRONMENT == "production"

    def safe_summary(self) -> dict[str, object]:
        """Return non-sensitive runtime configuration summary for safe diagnostics."""
        masked_db = (
            redact_sensitive_text(self.DATABASE_URL.get_secret_value())
            if self.DATABASE_URL is not None
            else None
        )
        return {
            "app_name": self.APP_NAME,
            "app_version": self.APP_VERSION,
            "environment": self.ENVIRONMENT,
            "debug": self.DEBUG,
            "log_level": self.LOG_LEVEL,
            "log_format": self.LOG_FORMAT,
            "log_to_file": self.LOG_TO_FILE,
            "host": self.HOST,
            "port": self.PORT,
            "database_url": masked_db,
            "jwt_configured": self.JWT_SECRET_KEY is not None,
            "jwt_algorithm": self.JWT_ALGORITHM,
            "otp_delivery_mode": self.OTP_DELIVERY_MODE,
            "whatsapp_enabled": self.WHATSAPP_ENABLED,
            "whatsapp_provider": self.WHATSAPP_PROVIDER,
            "whatsapp_cloud_api_enabled": self.WHATSAPP_CLOUD_API_ENABLED,
            "whatsapp_graph_api_version": self.WHATSAPP_GRAPH_API_VERSION,
            "whatsapp_webhook_configured": self.WHATSAPP_WEBHOOK_VERIFY_TOKEN is not None,
            "whatsapp_approved_templates_count": len(self.WHATSAPP_APPROVED_TEMPLATES),
            "fcm_enabled": self.FCM_ENABLED,
            "razorpay_enabled": self.RAZORPAY_ENABLED,
            "rate_limit_enabled": self.RATE_LIMIT_ENABLED,
            "enable_hsts": self.ENABLE_HSTS,
        }


def load_validated_settings(
    *,
    env_file: str | Path | None = ".env",
    **overrides: object,
) -> Settings:
    """Load Settings and translate any Pydantic ValidationError into a redacted ConfigurationError."""
    raw_secret_candidates: list[str] = []
    for key, val in overrides.items():
        if isinstance(val, SecretStr):
            raw_secret_candidates.append(val.get_secret_value())
        elif isinstance(val, str) and any(
            token in key.upper() for token in ("SECRET", "PASSWORD", "TOKEN", "KEY", "DATABASE_URL", "JSON")
        ):
            raw_secret_candidates.append(val)

    try:
        return Settings(_env_file=env_file, **overrides)
    except ValidationError as exc:
        raise ConfigurationError(
            f"Configuration validation failed: {_format_validation_error(exc, raw_secret_candidates)}"
        ) from None


def collect_configured_secrets(settings: Settings | None = None) -> tuple[str, ...]:
    """Safely extract configured SecretStr values and DSN password for log/error redaction."""
    secrets: list[str] = []
    try:
        cfg = settings or get_settings()
    except Exception:
        return ()

    for field_name in cfg.__class__.model_fields:
        val = getattr(cfg, field_name, None)
        if isinstance(val, SecretStr):
            secret_text = val.get_secret_value()
            if secret_text:
                secrets.append(secret_text)
                if field_name == "DATABASE_URL":
                    try:
                        pw = urlparse(secret_text).password
                        if pw:
                            secrets.append(pw)
                    except Exception:
                        pass
    return tuple(secrets)


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings instance."""
    return Settings()
