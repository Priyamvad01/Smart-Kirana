"""Pydantic request and response schemas for Phase 15–16 Login, JWT Refresh & Logout."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.utils.phone import normalize_mobile_number
from app.utils.security import validate_numeric_pin


def _normalize_optional_device_label(value: str | None) -> str | None:
    if value is None:
        return None
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
        raise ValueError("Device label contains invalid control characters.")
    cleaned = " ".join(value.strip().split())
    return cleaned if cleaned else None


class LoginRequest(BaseModel):
    """Payload for Customer or Shopkeeper Phone + PIN login."""

    model_config = ConfigDict(extra="forbid")

    mobile_number: str = Field(max_length=20)
    pin: str = Field(min_length=4, max_length=6)
    store_id: uuid.UUID | None = None
    device_label: str | None = Field(default=None, max_length=100)

    @field_validator("mobile_number")
    @classmethod
    def validate_and_normalize_mobile(cls, value: str) -> str:
        return normalize_mobile_number(value)

    @field_validator("pin", mode="before")
    @classmethod
    def strip_pin_whitespace(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("pin")
    @classmethod
    def validate_pin(cls, value: str) -> str:
        return validate_numeric_pin(value)

    @field_validator("device_label")
    @classmethod
    def normalize_device_label(cls, value: str | None) -> str | None:
        return _normalize_optional_device_label(value)


class LoginData(BaseModel):
    """Authenticated account identity plus Phase 16 JWT access & rotatable refresh tokens."""

    user_id: uuid.UUID
    customer_id: uuid.UUID | None = None
    store_id: uuid.UUID
    store_name_en: str
    role: Literal["CUSTOMER", "SHOPKEEPER"]
    full_name: str
    mobile_number: str
    preferred_language: Literal["en", "hi"]
    is_active: bool
    last_login_at: datetime
    session_id: uuid.UUID
    token_type: Literal["Bearer"] = "Bearer"
    access_token: str
    expires_in: int
    refresh_token: str
    refresh_expires_in: int


class RefreshTokenRequest(BaseModel):
    """Payload to exchange a valid refresh token for rotated JWT + refresh credentials."""

    model_config = ConfigDict(extra="forbid")

    refresh_token: str = Field(min_length=20, max_length=512)
    store_id: uuid.UUID | None = None

    @field_validator("refresh_token")
    @classmethod
    def strip_refresh_token(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 20:
            raise ValueError("Refresh token is malformed.")
        return cleaned


class RefreshTokenData(BaseModel):
    """Rotated JWT access token and replacement opaque refresh token."""

    user_id: uuid.UUID
    customer_id: uuid.UUID | None = None
    store_id: uuid.UUID
    role: Literal["CUSTOMER", "SHOPKEEPER"]
    session_id: uuid.UUID
    token_type: Literal["Bearer"] = "Bearer"
    access_token: str
    expires_in: int
    refresh_token: str
    refresh_expires_in: int


class LogoutRequest(BaseModel):
    """Optional metadata supplied when revoking the authenticated session."""

    model_config = ConfigDict(extra="forbid")

    device_label: str | None = Field(default=None, max_length=100)

    @field_validator("device_label")
    @classmethod
    def normalize_device_label(cls, value: str | None) -> str | None:
        return _normalize_optional_device_label(value)


class LogoutData(BaseModel):
    """Server-side session revocation confirmation returned after authenticated logout."""

    logged_out: Literal[True] = True
    session_revoked: Literal[True] = True
    session_id: uuid.UUID
    revoked_at: datetime


class AuthenticatedUserData(BaseModel):
    """Authenticated caller identity returned by GET /api/v1/auth/me."""

    user_id: uuid.UUID
    customer_id: uuid.UUID | None = None
    store_id: uuid.UUID
    store_name_en: str
    role: Literal["CUSTOMER", "SHOPKEEPER"]
    full_name: str
    mobile_number: str
    preferred_language: Literal["en", "hi"]
    session_id: uuid.UUID
    is_active: bool
