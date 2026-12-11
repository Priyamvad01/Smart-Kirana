"""Centralized structured logging, rotating file logs, request correlation context, and secret redaction."""

from contextvars import ContextVar, Token
from datetime import datetime, timezone
import json
import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path
import re
import sys
import uuid

from app.core.config import (
    LogFormatName,
    Settings,
    collect_configured_secrets,
    get_settings,
    redact_sensitive_text,
)

LOGGER_NAMESPACE = "smart_kirana"
_HANDLER_MARKER_ATTR = "_smart_kirana_managed"
_VALID_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_SAFE_CONTEXT_FIELDS: tuple[str, ...] = (
    "method",
    "path",
    "status_code",
    "duration_ms",
)

request_id_ctx: ContextVar[str] = ContextVar("smart_kirana_request_id", default="-")


def get_request_id() -> str:
    """Return the active request correlation ID or '-' outside a request."""
    return request_id_ctx.get()


def set_request_id(request_id: str) -> Token[str]:
    """Bind a request correlation ID to the current execution context."""
    return request_id_ctx.set(request_id)


def reset_request_id(token: Token[str]) -> None:
    """Restore the previous request correlation ID context."""
    request_id_ctx.reset(token)


def is_valid_request_id(candidate: str | None) -> bool:
    """Return True if an incoming X-Request-ID value is safe and well-formed."""
    if not candidate:
        return False
    return bool(_VALID_REQUEST_ID_RE.match(candidate.strip()))


def resolve_or_generate_request_id(incoming: str | None) -> str:
    """Accept a valid incoming request ID or generate a fresh UUID4."""
    if incoming is not None:
        cleaned = incoming.strip()
        if is_valid_request_id(cleaned):
            return cleaned
    return str(uuid.uuid4())


class SecretRedactingFilter(logging.Filter):
    """Attaches request_id and redacts secrets from log messages and safe context fields."""

    def __init__(self, settings: Settings | None = None) -> None:
        super().__init__()
        self._settings = settings

    def _redact_value(self, text_value: str) -> str:
        secrets = collect_configured_secrets(self._settings)
        return redact_sensitive_text(text_value, secrets)

    def filter(self, record: logging.LogRecord) -> bool:
        if not getattr(record, "request_id", None):
            record.request_id = get_request_id()

        # Pre-format message arguments safely once and redact before any handler emits output.
        formatted_msg = record.getMessage()
        record.msg = self._redact_value(formatted_msg)
        record.args = ()

        for field_name in _SAFE_CONTEXT_FIELDS:
            val = getattr(record, field_name, None)
            if isinstance(val, str):
                setattr(record, field_name, self._redact_value(val))

        return True


class StructuredFormatter(logging.Formatter):
    """Formats logs consistently in structured text or single-line JSON."""

    def __init__(
        self,
        *,
        mode: LogFormatName = "text",
        settings: Settings | None = None,
    ) -> None:
        super().__init__()
        self.mode = mode
        self._settings = settings

    def formatException(self, ei: object) -> str:
        raw_tb = super().formatException(ei)  # type: ignore[arg-type]
        return redact_sensitive_text(raw_tb, collect_configured_secrets(self._settings))

    def _build_payload(self, record: logging.LogRecord) -> dict[str, object]:
        created_dt = datetime.fromtimestamp(record.created, tz=timezone.utc)
        payload: dict[str, object] = {
            "timestamp": created_dt.isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", None) or get_request_id(),
            "message": redact_sensitive_text(
                record.getMessage(), collect_configured_secrets(self._settings)
            ),
        }
        for field_name in _SAFE_CONTEXT_FIELDS:
            val = getattr(record, field_name, None)
            if val is not None:
                payload[field_name] = val

        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        elif record.exc_text:
            payload["exception"] = redact_sensitive_text(
                record.exc_text, collect_configured_secrets(self._settings)
            )
        return payload

    def format(self, record: logging.LogRecord) -> str:
        payload = self._build_payload(record)
        if self.mode == "json":
            return json.dumps(payload, default=str, ensure_ascii=False)

        context_parts = [
            f"{key}={payload[key]}"
            for key in _SAFE_CONTEXT_FIELDS
            if key in payload
        ]
        line = (
            f"{payload['timestamp']} | {payload['level']} | "
            f"{payload['logger']} | req={payload['request_id']} | {payload['message']}"
        )
        if context_parts:
            line = f"{line} | {' '.join(context_parts)}"
        if "exception" in payload:
            line = f"{line}\n{payload['exception']}"
        return line


def _remove_managed_handlers(target_logger: logging.Logger) -> None:
    """Close and detach any previously configured Smart Kirana handlers."""
    remaining: list[logging.Handler] = []
    for handler in target_logger.handlers:
        if getattr(handler, _HANDLER_MARKER_ATTR, False):
            handler.close()
        else:
            remaining.append(handler)
    target_logger.handlers = remaining


def configure_logging(settings: Settings | None = None) -> logging.Logger:
    """Configure centralized console and rotating file logging idempotently."""
    cfg = settings or get_settings()
    base_logger = logging.getLogger(LOGGER_NAMESPACE)
    _remove_managed_handlers(base_logger)

    for logger_name, logger_obj in list(logging.Logger.manager.loggerDict.items()):
        if isinstance(logger_obj, logging.Logger) and (
            logger_name == LOGGER_NAMESPACE
            or logger_name.startswith(f"{LOGGER_NAMESPACE}.")
        ):
            logger_obj.disabled = False

    base_logger.setLevel(getattr(logging, cfg.LOG_LEVEL, logging.INFO))
    # Keep propagate=True so pytest caplog observes records while avoiding duplicate Uvicorn handlers.
    base_logger.propagate = True

    redacting_filter = SecretRedactingFilter(settings=cfg)
    formatter = StructuredFormatter(mode=cfg.LOG_FORMAT, settings=cfg)

    console_handler = logging.StreamHandler(sys.stdout)
    console_handler.setLevel(getattr(logging, cfg.LOG_LEVEL, logging.INFO))
    console_handler.setFormatter(formatter)
    console_handler.addFilter(redacting_filter)
    setattr(console_handler, _HANDLER_MARKER_ATTR, True)
    base_logger.addHandler(console_handler)

    if cfg.LOG_TO_FILE:
        log_path = Path(cfg.LOG_FILE_PATH)
        log_path.parent.mkdir(parents=True, exist_ok=True)
        file_handler = RotatingFileHandler(
            filename=str(log_path),
            maxBytes=cfg.LOG_MAX_BYTES,
            backupCount=cfg.LOG_BACKUP_COUNT,
            encoding="utf-8",
        )
        file_handler.setLevel(getattr(logging, cfg.LOG_LEVEL, logging.INFO))
        file_handler.setFormatter(formatter)
        file_handler.addFilter(redacting_filter)
        setattr(file_handler, _HANDLER_MARKER_ATTR, True)
        base_logger.addHandler(file_handler)

    return base_logger


def shutdown_logging() -> None:
    """Close and detach all managed Smart Kirana log handlers (for shutdown/tests)."""
    _remove_managed_handlers(logging.getLogger(LOGGER_NAMESPACE))


def get_logger(name: str) -> logging.Logger:
    """Return a namespaced logger under smart_kirana."""
    if name == LOGGER_NAMESPACE or name.startswith(f"{LOGGER_NAMESPACE}."):
        return logging.getLogger(name)
    return logging.getLogger(f"{LOGGER_NAMESPACE}.{name}")
