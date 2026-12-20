"""Pydantic request and response schemas for Phase 18 Customer Profile Management."""

from datetime import datetime
from typing import Literal, Self
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class CustomerStoreInfoData(BaseModel):
    """Store contact and display details visible to an authenticated store customer."""

    store_id: uuid.UUID
    name_en: str
    name_hi: str | None = None
    phone_number: str
    address_line: str
    opening_hours: str | None = None
    is_active: bool


class CustomerProfileData(BaseModel):
    """Authenticated customer's profile and linked store information."""

    user_id: uuid.UUID
    customer_id: uuid.UUID
    store_id: uuid.UUID
    role: Literal["CUSTOMER"] = "CUSTOMER"
    full_name: str
    mobile_number: str
    preferred_language: Literal["en", "hi"]
    whatsapp_notifications_enabled: bool = False
    whatsapp_consent_updated_at: datetime | None = None
    is_active: bool
    created_at: datetime
    updated_at: datetime
    store: CustomerStoreInfoData


class CustomerProfileUpdateRequest(BaseModel):
    """Permitted customer self-update fields only; rejects restricted fields cleanly."""

    model_config = ConfigDict(extra="forbid")

    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    preferred_language: Literal["en", "hi"] | None = None
    whatsapp_notifications_enabled: bool | None = None

    @field_validator("full_name", mode="before")
    @classmethod
    def normalize_full_name(cls, value: object) -> object:
        if isinstance(value, str):
            return " ".join(value.strip().split())
        return value

    @field_validator("preferred_language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @model_validator(mode="after")
    def validate_permitted_updates(self) -> Self:
        if "full_name" in self.model_fields_set and self.full_name is None:
            raise ValueError("full_name cannot be null.")
        if (
            "preferred_language" in self.model_fields_set
            and self.preferred_language is None
        ):
            raise ValueError("preferred_language cannot be null.")
        if (
            "whatsapp_notifications_enabled" in self.model_fields_set
            and self.whatsapp_notifications_enabled is None
        ):
            raise ValueError("whatsapp_notifications_enabled cannot be null.")
        if (
            self.full_name is None
            and self.preferred_language is None
            and self.whatsapp_notifications_enabled is None
        ):
            raise ValueError(
                "At least one permitted profile field ('full_name', 'preferred_language', or 'whatsapp_notifications_enabled') must be provided."
            )
        return self
