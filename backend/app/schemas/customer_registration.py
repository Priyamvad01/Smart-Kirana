"""Pydantic schemas for Customer Registration OTP request and account creation."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.utils.phone import normalize_mobile_number


class CustomerRegistrationOtpRequest(BaseModel):
    """Payload to request a registration OTP for a customer's mobile number."""

    model_config = ConfigDict(extra="forbid")

    mobile_number: str = Field(max_length=20)
    store_id: uuid.UUID | None = None

    @field_validator("mobile_number")
    @classmethod
    def validate_and_normalize_mobile(cls, value: str) -> str:
        return normalize_mobile_number(value)


class CustomerRegistrationOtpData(BaseModel):
    """Non-sensitive confirmation returned after dispatching a registration OTP."""

    store_id: uuid.UUID
    mobile_number_masked: str
    delivery_channel: Literal["WHATSAPP", "SMS", "MOCK"]
    delivery_status: Literal["SENT", "FALLBACK_SENT"]
    expires_in_seconds: int


class CustomerRegistrationRequest(BaseModel):
    """Payload to verify OTP and complete customer registration with Phone + PIN."""

    model_config = ConfigDict(extra="forbid")

    mobile_number: str = Field(max_length=20)
    otp_code: str = Field(min_length=4, max_length=8)
    full_name: str = Field(min_length=2, max_length=120)
    pin: str = Field(min_length=4, max_length=6)
    preferred_language: Literal["en", "hi"] = "en"
    store_id: uuid.UUID | None = None

    @field_validator("mobile_number")
    @classmethod
    def validate_and_normalize_mobile(cls, value: str) -> str:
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


class CustomerRegistrationData(BaseModel):
    """Safe customer registration response (never exposes PINs, hashes, or OTPs)."""

    user_id: uuid.UUID
    customer_id: uuid.UUID
    store_id: uuid.UUID
    role: Literal["CUSTOMER"] = "CUSTOMER"
    full_name: str
    mobile_number: str
    preferred_language: Literal["en", "hi"]
    registered_at: datetime
