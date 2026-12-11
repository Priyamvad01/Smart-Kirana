"""Centralized FastAPI exception handlers with secret redaction and safe logging."""

from http import HTTPStatus
import logging
import traceback
from fastapi import FastAPI, Request, Response, status
from fastapi.exceptions import RequestValidationError
from sqlalchemy.exc import IntegrityError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import collect_configured_secrets, redact_sensitive_text
from app.core.exceptions import AppException
from app.core.logging import get_request_id
from app.schemas.common import ValidationFieldError
from app.utils.responses import error_json_response

logger = logging.getLogger("smart_kirana.errors")

_HTTP_STATUS_ERROR_CODES: dict[int, str] = {
    status.HTTP_400_BAD_REQUEST: "BAD_REQUEST",
    status.HTTP_401_UNAUTHORIZED: "UNAUTHORIZED",
    status.HTTP_403_FORBIDDEN: "FORBIDDEN",
    status.HTTP_404_NOT_FOUND: "NOT_FOUND",
    status.HTTP_405_METHOD_NOT_ALLOWED: "METHOD_NOT_ALLOWED",
    status.HTTP_409_CONFLICT: "CONFLICT",
    status.HTTP_422_UNPROCESSABLE_CONTENT: "VALIDATION_ERROR",
    status.HTTP_429_TOO_MANY_REQUESTS: "RATE_LIMITED",
}

_INTEGRITY_SQLSTATE_MAP: dict[str, tuple[int, str, str]] = {
    "23505": (
        status.HTTP_409_CONFLICT,
        "CONFLICT",
        "A resource with the same unique identifier already exists.",
    ),
    "23503": (
        status.HTTP_409_CONFLICT,
        "FOREIGN_KEY_VIOLATION",
        "Operation references a missing or dependent resource.",
    ),
    "23514": (
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "CONSTRAINT_VIOLATION",
        "Submitted data violates a database constraint.",
    ),
    "23502": (
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "NOT_NULL_VIOLATION",
        "A required field cannot be empty.",
    ),
    "23P01": (
        status.HTTP_409_CONFLICT,
        "CONFLICT",
        "Operation conflicts with an existing resource constraint.",
    ),
}


def _redact(text_value: str) -> str:
    """Redact URL credentials and configured secrets from internal or diagnostic text."""
    return redact_sensitive_text(text_value, collect_configured_secrets())


def _safe_http_phrase(status_code: int) -> str:
    """Return standard HTTP status phrase without leaking internal error text."""
    try:
        return HTTPStatus(status_code).phrase
    except ValueError:
        return "Request error"


def _format_validation_field_errors(
    exc: RequestValidationError,
) -> tuple[str, list[dict[str, str]]]:
    """Extract safe field-level validation errors without echoing submitted input values."""
    field_errors: list[dict[str, str]] = []
    has_malformed_json = False

    for err in exc.errors():
        err_type = str(err.get("type", "validation_error"))
        raw_loc = tuple(err.get("loc", ()))

        if err_type == "json_invalid":
            has_malformed_json = True
            field_name = "body"
            message = "Malformed JSON request body."
        else:
            if len(raw_loc) > 1 and raw_loc[0] == "body":
                loc_parts = raw_loc[1:]
            else:
                loc_parts = raw_loc
            field_name = ".".join(str(part) for part in loc_parts) or "request"
            message = _redact(str(err.get("msg", "Invalid value.")))

        field_errors.append(
            ValidationFieldError(
                field=field_name,
                message=message,
                code=err_type,
            ).model_dump()
        )

    summary_message = (
        "Malformed JSON request body."
        if has_malformed_json and len(field_errors) == 1
        else "Request validation failed."
    )
    return summary_message, field_errors


def _extract_request_id(request: Request) -> str | None:
    """Return the active or state-preserved request correlation ID if present."""
    state_id = getattr(request.state, "request_id", None)
    if isinstance(state_id, str) and state_id.strip():
        return state_id
    ctx_id = get_request_id()
    return ctx_id if ctx_id and ctx_id != "-" else None


def _merge_request_id_header(
    request: Request, headers: dict[str, str] | None
) -> dict[str, str] | None:
    """Ensure X-Request-ID is preserved even on outermost ServerErrorMiddleware 500 responses."""
    merged = dict(headers) if headers else {}
    req_id = _extract_request_id(request)
    if req_id and not any(k.lower() == "x-request-id" for k in merged):
        merged["X-Request-ID"] = req_id
    return merged or None


def _log_internal_exception(request: Request, label: str, detail: str) -> None:
    """Log redacted internal diagnostics once without exposing plaintext secrets."""
    redacted_detail = _redact(detail)
    req_id = _extract_request_id(request) or "-"
    logger.error(
        "%s on %s %s: %s",
        label,
        request.method,
        request.url.path,
        redacted_detail,
        extra={"request_id": req_id},
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Register centralized exception handlers on the FastAPI application."""

    @app.exception_handler(AppException)
    async def handle_app_exception(
        request: Request, exc: AppException
    ) -> Response:
        if exc.status_code >= 500:
            diag = exc.internal_detail or str(exc)
            _log_internal_exception(request, exc.error_code, diag)
        return error_json_response(
            status_code=exc.status_code,
            error_code=exc.error_code,
            message=_redact(exc.message),
            details=exc.details,
            headers=exc.headers,
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        request: Request, exc: StarletteHTTPException
    ) -> Response:
        if exc.status_code >= 500:
            _log_internal_exception(
                request, f"HTTP_{exc.status_code}", str(exc.detail or "")
            )
            return error_json_response(
                status_code=exc.status_code,
                error_code="INTERNAL_SERVER_ERROR",
                message="Internal server error.",
                headers=dict(exc.headers) if exc.headers else None,
            )

        error_code = _HTTP_STATUS_ERROR_CODES.get(exc.status_code, "HTTP_ERROR")
        message = (
            _redact(exc.detail)
            if isinstance(exc.detail, str) and exc.detail.strip()
            else _safe_http_phrase(exc.status_code)
        )
        return error_json_response(
            status_code=exc.status_code,
            error_code=error_code,
            message=message,
            headers=dict(exc.headers) if exc.headers else None,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_request_validation_error(
        request: Request, exc: RequestValidationError
    ) -> Response:
        summary_message, field_errors = _format_validation_field_errors(exc)
        return error_json_response(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            error_code="VALIDATION_ERROR",
            message=summary_message,
            details=field_errors,
        )

    @app.exception_handler(IntegrityError)
    async def handle_integrity_error(
        request: Request, exc: IntegrityError
    ) -> Response:
        orig = getattr(exc, "orig", None)
        sqlstate = getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
        mapped = _INTEGRITY_SQLSTATE_MAP.get(
            str(sqlstate) if sqlstate is not None else "",
            (
                status.HTTP_409_CONFLICT,
                "INTEGRITY_ERROR",
                "Database integrity constraint violated.",
            ),
        )
        status_code, error_code, client_message = mapped
        _log_internal_exception(
            request,
            f"INTEGRITY_{sqlstate or 'UNKNOWN'}",
            str(orig or exc),
        )
        return error_json_response(
            status_code=status_code,
            error_code=error_code,
            message=client_message,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_exception(
        request: Request, exc: Exception
    ) -> Response:
        tb_text = traceback.format_exc()
        _log_internal_exception(request, type(exc).__name__, tb_text)
        return error_json_response(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            error_code="INTERNAL_SERVER_ERROR",
            message="Internal server error.",
            headers=_merge_request_id_header(request, None),
        )
