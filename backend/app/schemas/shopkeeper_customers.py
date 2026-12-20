"""Pydantic schemas for Phase 57–58 Shopkeeper Customer Search & Walk-in Registration APIs."""

from datetime import datetime
from decimal import Decimal
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.customer_registration import (
    CustomerRegistrationOtpRequest,
    CustomerRegistrationRequest,
)
from app.utils.phone import normalize_mobile_number


class ShopkeeperCustomerSearchItemData(BaseModel):
    """Store-scoped registered customer summary for walk-in POS selection."""

    customer_id: uuid.UUID
    store_id: uuid.UUID
    customer_name: str
    mobile_number: str
    mobile_number_masked: str
    is_active: bool
    total_outstanding_udhaar: Decimal
    outstanding_invoice_count: int = Field(ge=0)
    currency: Literal["INR"] = "INR"


class ShopkeeperCustomerSearchListData(BaseModel):
    """Paginated registered customers belonging exclusively to the shopkeeper's store."""

    store_id: uuid.UUID
    query: str | None = None
    normalized_mobile: str | None = None
    customers: list[ShopkeeperCustomerSearchItemData]


class ShopkeeperCustomerRegistrationOtpRequest(BaseModel):
    """Shopkeeper-authenticated request to dispatch a registration OTP during walk-in billing."""

    model_config = ConfigDict(extra="forbid")

    mobile_number: str = Field(max_length=20)
    store_id: uuid.UUID | None = None

    @field_validator("mobile_number")
    @classmethod
    def validate_and_normalize_mobile(cls, value: str) -> str:
        return normalize_mobile_number(value)


class ShopkeeperCustomerRegistrationOtpData(BaseModel):
    """Safe confirmation metadata returned after dispatching a registration OTP in walk-in POS."""

    store_id: uuid.UUID
    mobile_number_masked: str
    delivery_channel: Literal["WHATSAPP", "SMS", "MOCK"]
    delivery_status: Literal["SENT", "FALLBACK_SENT"]
    expires_in_seconds: int
    dev_mock_otp: str | None = None


class ShopkeeperCustomerRegistrationRequest(BaseModel):
    """Shopkeeper-authenticated request to register a walk-in customer after OTP verification."""

    model_config = ConfigDict(extra="forbid")

    mobile_number: str = Field(max_length=20)
    otp_code: str = Field(min_length=4, max_length=8)
    full_name: str = Field(min_length=2, max_length=120)
    pin: str = Field(min_length=4, max_length=6)
    confirm_pin: str | None = Field(default=None, min_length=4, max_length=6)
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

    @model_validator(mode="after")
    def validate_pin_confirmation(self) -> "ShopkeeperCustomerRegistrationRequest":
        if self.confirm_pin is not None and self.confirm_pin.strip() != self.pin:
            raise ValueError("PIN confirmation does not match the entered PIN.")
        return self

    def to_public_otp_request(self, store_id: uuid.UUID) -> CustomerRegistrationOtpRequest:
        return CustomerRegistrationOtpRequest(
            mobile_number=self.mobile_number,
            store_id=store_id,
        )

    def to_public_registration_request(
        self, store_id: uuid.UUID
    ) -> CustomerRegistrationRequest:
        return CustomerRegistrationRequest(
            mobile_number=self.mobile_number,
            otp_code=self.otp_code,
            full_name=self.full_name,
            pin=self.pin,
            preferred_language=self.preferred_language,
            store_id=store_id,
        )


class ShopkeeperCustomerRegistrationData(BaseModel):
    """Registered walk-in customer profile returned for immediate POS auto-selection."""

    user_id: uuid.UUID
    customer_id: uuid.UUID
    store_id: uuid.UUID
    role: Literal["CUSTOMER"] = "CUSTOMER"
    customer_name: str
    mobile_number: str
    mobile_number_masked: str
    preferred_language: Literal["en", "hi"]
    is_active: bool
    total_outstanding_udhaar: Decimal
    outstanding_invoice_count: int = Field(ge=0)
    currency: Literal["INR"] = "INR"
    registered_at: datetime
