"""Pydantic schemas for Phase 61 FCM Device Token Registration & Management APIs."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _validate_fcm_token_string(value: object, *, field_name: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string.")
    stripped = value.strip()
    if len(stripped) < 20 or len(stripped) > 4096:
        raise ValueError(f"{field_name} must be between 20 and 4096 characters.")
    if any(ch.isspace() for ch in stripped):
        raise ValueError(f"{field_name} must not contain whitespace.")
    return stripped


def mask_fcm_token(token: str) -> str:
    """Return a log-safe, API-safe masked token suffix without exposing full credentials."""
    cleaned = token.strip()
    if len(cleaned) <= 12:
        return "****"
    return f"****{cleaned[-8:]}"


class FcmDeviceTokenRegisterRequest(BaseModel):
    """Authenticated user's Android FCM device token registration / rotation payload."""

    model_config = ConfigDict(extra="forbid")

    fcm_token: str = Field(min_length=20, max_length=4096)
    previous_fcm_token: str | None = Field(default=None, max_length=4096)

    @field_validator("fcm_token", mode="before")
    @classmethod
    def validate_fcm_token(cls, value: object) -> str:
        return _validate_fcm_token_string(value, field_name="fcm_token")

    @field_validator("previous_fcm_token", mode="before")
    @classmethod
    def validate_previous_fcm_token(cls, value: object) -> str | None:
        if value is None:
            return None
        if isinstance(value, str) and not value.strip():
            return None
        return _validate_fcm_token_string(value, field_name="previous_fcm_token")


class FcmDeviceTokenUnregisterRequest(BaseModel):
    """Payload to deactivate one device's FCM token owned by the authenticated user."""

    model_config = ConfigDict(extra="forbid")

    fcm_token: str = Field(min_length=20, max_length=4096)

    @field_validator("fcm_token", mode="before")
    @classmethod
    def validate_fcm_token(cls, value: object) -> str:
        return _validate_fcm_token_string(value, field_name="fcm_token")


class FcmDeviceTokenStatusData(BaseModel):
    """Safe masked representation of a registered FCM device token."""

    token_id: uuid.UUID
    store_id: uuid.UUID
    user_id: uuid.UUID
    role: Literal["CUSTOMER", "SHOPKEEPER"]
    fcm_token_masked: str
    is_active: bool
    last_seen_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
