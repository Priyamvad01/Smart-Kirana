"""Reusable application exception hierarchy separate from HTTP/transport handlers."""

from typing import Any

from fastapi import status


class AppException(Exception):
    """Base application exception carrying safe client-facing error metadata."""

    default_status_code: int = status.HTTP_400_BAD_REQUEST
    default_error_code: str = "APPLICATION_ERROR"
    default_message: str = "Application request could not be processed."

    def __init__(
        self,
        message: str | None = None,
        *,
        status_code: int | None = None,
        error_code: str | None = None,
        details: list[dict[str, Any]] | dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
        internal_detail: str | None = None,
    ) -> None:
        self.message = message or self.default_message
        self.status_code = (
            status_code if status_code is not None else self.default_status_code
        )
        self.error_code = error_code or self.default_error_code
        self.details = details
        self.headers = headers
        self.internal_detail = internal_detail
        super().__init__(self.message)


class BadRequestException(AppException):
    """Raised when the client request violates basic parameter expectations (400)."""

    default_status_code = status.HTTP_400_BAD_REQUEST
    default_error_code = "BAD_REQUEST"
    default_message = "Invalid request."


class BusinessRuleException(AppException):
    """Raised when a domain or financial business rule prevents execution (422)."""

    default_status_code = status.HTTP_422_UNPROCESSABLE_CONTENT
    default_error_code = "BUSINESS_RULE_VIOLATION"
    default_message = "Operation violates a business rule."


class UnauthorizedException(AppException):
    """Raised when authentication credentials are missing or invalid (401)."""

    default_status_code = status.HTTP_401_UNAUTHORIZED
    default_error_code = "UNAUTHORIZED"
    default_message = "Authentication is required."

    def __init__(self, message: str | None = None, **kwargs: Any) -> None:
        kwargs.setdefault("headers", {"WWW-Authenticate": "Bearer"})
        super().__init__(message, **kwargs)


class ForbiddenException(AppException):
    """Raised when an authenticated actor lacks permission for an operation (403)."""

    default_status_code = status.HTTP_403_FORBIDDEN
    default_error_code = "FORBIDDEN"
    default_message = "You do not have permission to perform this action."


class NotFoundException(AppException):
    """Raised when a requested resource does not exist (404)."""

    default_status_code = status.HTTP_404_NOT_FOUND
    default_error_code = "NOT_FOUND"
    default_message = "Requested resource was not found."


class ConflictException(AppException):
    """Raised on duplicate or conflicting resource state (409)."""

    default_status_code = status.HTTP_409_CONFLICT
    default_error_code = "CONFLICT"
    default_message = "Resource already exists or conflicts with current state."


class RateLimitException(AppException):
    """Raised when a client exceeds allowed request or attempt limits (429)."""

    default_status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_error_code = "RATE_LIMITED"
    default_message = "Too many requests. Please try again later."

    def __init__(
        self,
        message: str | None = None,
        *,
        retry_after: int | None = None,
        **kwargs: Any,
    ) -> None:
        headers = dict(kwargs.pop("headers", None) or {})
        if retry_after is not None and retry_after > 0:
            headers.setdefault("Retry-After", str(retry_after))
        super().__init__(message, headers=headers or None, **kwargs)
