"""Reusable Pydantic API response, pagination, and error schemas."""

from typing import Any, Generic, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")


class PaginationMeta(BaseModel):
    """Pagination metadata schema for list endpoints in upcoming phases."""

    page: int = Field(ge=1)
    page_size: int = Field(ge=1)
    total_items: int = Field(ge=0)
    total_pages: int = Field(ge=0)
    has_next: bool
    has_previous: bool


class ValidationFieldError(BaseModel):
    """Safe field-level validation error entry (never echoes submitted secret values)."""

    field: str
    message: str
    code: str


class ErrorDetail(BaseModel):
    """Structured error payload included when success is False."""

    code: str
    details: list[ValidationFieldError] | dict[str, Any] | None = None


class ApiResponse(BaseModel, Generic[T]):
    """Standard predictable API response envelope across all endpoints."""

    success: bool = True
    message: str = "Request successful."
    data: T | None = None
    error: ErrorDetail | None = None
    meta: PaginationMeta | dict[str, Any] | None = None


class ErrorResponse(ApiResponse[None]):
    """Standardized error response envelope (data is always null)."""

    success: bool = False
    data: None = None
    error: ErrorDetail
