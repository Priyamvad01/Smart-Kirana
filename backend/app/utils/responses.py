"""Reusable FastAPI response builder helpers honoring HTTP body semantics."""

from typing import Any

from fastapi import Response, status
from fastapi.responses import JSONResponse

from app.schemas.common import ApiResponse, ErrorDetail, ErrorResponse, PaginationMeta

NO_BODY_STATUS_CODES: frozenset[int] = frozenset({204, 205, 304})


def allows_response_body(status_code: int) -> bool:
    """Return False for HTTP statuses that must not carry a response body."""
    return status_code >= 200 and status_code not in NO_BODY_STATUS_CODES


def success_response(
    data: Any = None,
    *,
    message: str = "Request successful.",
    meta: PaginationMeta | dict[str, Any] | None = None,
    status_code: int = status.HTTP_200_OK,
    headers: dict[str, str] | None = None,
) -> Response:
    """Build a standard JSON success response (or empty Response when status forbids a body)."""
    if not allows_response_body(status_code):
        return Response(status_code=status_code, headers=headers)

    envelope = ApiResponse[Any](
        success=True,
        message=message,
        data=data,
        error=None,
        meta=meta,
    )
    return JSONResponse(
        status_code=status_code,
        content=envelope.model_dump(mode="json"),
        headers=headers,
    )


def created_response(
    data: Any = None,
    *,
    message: str = "Resource created successfully.",
    meta: PaginationMeta | dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> Response:
    """Build a standard HTTP 201 Created response."""
    return success_response(
        data=data,
        message=message,
        meta=meta,
        status_code=status.HTTP_201_CREATED,
        headers=headers,
    )


def empty_response(
    *,
    status_code: int = status.HTTP_204_NO_CONTENT,
    message: str = "Request completed successfully.",
    meta: PaginationMeta | dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> Response:
    """Build an empty success response (body-free for 204/304, envelope for 200)."""
    if not allows_response_body(status_code):
        return Response(status_code=status_code, headers=headers)
    return success_response(
        data=None,
        message=message,
        meta=meta,
        status_code=status_code,
        headers=headers,
    )


def error_json_response(
    *,
    status_code: int,
    error_code: str,
    message: str,
    details: Any = None,
    meta: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> Response:
    """Build a standard JSON error response (or body-free Response if status requires it)."""
    if not allows_response_body(status_code):
        return Response(status_code=status_code, headers=headers)

    envelope = ErrorResponse(
        success=False,
        message=message,
        data=None,
        error=ErrorDetail(code=error_code, details=details),
        meta=meta,
    )
    return JSONResponse(
        status_code=status_code,
        content=envelope.model_dump(mode="json"),
        headers=headers,
    )
