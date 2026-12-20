"""Pydantic schemas for Shopkeeper Registration, Invitation Verification, and OTP flow."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.utils.phone import normalize_mobile_number
from app.utils.security import normalize_invitation_code


class ShopkeeperRegistrationOtpRequest(BaseModel):
    """Payload to authorize an invitation code and request a SHOPKEEPER_ACTIVATE OTP."""

    model_config = ConfigDict(extra="forbid")

    store_id: uuid.UUID
    invitation_code: str = Field(min_length=8, max_length=128)
    mobile_number: str = Field(max_length=20)

    @field_validator("invitation_code")
    @classmethod
    def validate_invitation_code(cls, value: str) -> str:
        cleaned = normalize_invitation_code(value)
        if len(cleaned) < 8:
            raise ValueError("Invitation code is invalid.")
        return cleaned

    @field_validator("mobile_number")
    @classmethod
    def validate_mobile(cls, value: str) -> str:
        return normalize_mobile_number(value)


class ShopkeeperRegistrationOtpData(BaseModel):
    """Non-sensitive confirmation returned after dispatching a shopkeeper activation OTP."""

    store_id: uuid.UUID
    store_name: str
    mobile_number_masked: str
    delivery_channel: Literal["WHATSAPP", "SMS", "MOCK"]
    delivery_status: Literal["SENT", "FALLBACK_SENT"]
    expires_in_seconds: int
    dev_mock_otp: str | None = None


class ShopkeeperRegistrationRequest(BaseModel):
    """Payload to verify invitation code + OTP and register the SHOPKEEPER account."""

    model_config = ConfigDict(extra="forbid")

    store_id: uuid.UUID
    invitation_code: str = Field(min_length=8, max_length=128)
    mobile_number: str = Field(max_length=20)
    otp_code: str = Field(min_length=6, max_length=6)
    full_name: str = Field(min_length=2, max_length=120)
    pin: str = Field(min_length=4, max_length=6)
    preferred_language: Literal["en", "hi"] = "en"
    store_address_line: str | None = Field(default=None, min_length=5, max_length=500)
    store_opening_hours: str | None = Field(default=None, min_length=2, max_length=150)
    upi_id: str | None = Field(default=None, min_length=3, max_length=100)
    upi_display_name: str | None = Field(default=None, min_length=2, max_length=120)

    @field_validator("invitation_code")
    @classmethod
    def validate_invitation_code(cls, value: str) -> str:
        cleaned = normalize_invitation_code(value)
        if len(cleaned) < 8:
            raise ValueError("Invitation code is invalid.")
        return cleaned

    @field_validator("mobile_number")
    @classmethod
    def validate_mobile(cls, value: str) -> str:
        return normalize_mobile_number(value)

    @field_validator("otp_code")
    @classmethod
    def validate_otp_digits(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned.isdigit() or len(cleaned) != 6:
            raise ValueError("OTP code must be a 6-digit numeric code.")
        return cleaned

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str) -> str:
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
            raise ValueError("Full name contains invalid control characters.")
        cleaned = " ".join(value.strip().split())
        if len(cleaned) < 2:
            raise ValueError("Full name must contain at least 2 characters.")
        return cleaned

    @field_validator("pin")
    @classmethod
    def validate_numeric_pin(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned.isdigit() or not (4 <= len(cleaned) <= 6):
            raise ValueError("PIN must be a 4 to 6 digit numeric code.")
        return cleaned

    @field_validator("store_address_line", "store_opening_hours", "upi_id", "upi_display_name")
    @classmethod
    def normalize_optional_strings(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.strip().split())
        return cleaned if cleaned else None


class ShopkeeperRegistrationData(BaseModel):
    """Safe shopkeeper registration confirmation (never exposes PIN, hashes, OTP, or invitation code)."""

    user_id: uuid.UUID
    store_id: uuid.UUID
    store_name_en: str
    role: Literal["SHOPKEEPER"] = "SHOPKEEPER"
    full_name: str
    mobile_number: str
    preferred_language: Literal["en", "hi"]
    registered_at: datetime
