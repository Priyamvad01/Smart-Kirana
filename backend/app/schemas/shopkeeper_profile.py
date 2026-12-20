"""Pydantic request and response schemas for Phase 19 Shopkeeper Profile & Store Info."""

from datetime import datetime
import re
from typing import Literal, Self
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.utils.phone import normalize_mobile_number

_UPI_ID_RE = re.compile(r"^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$")


def _collapse_optional_whitespace(value: object) -> object:
    if isinstance(value, str):
        return " ".join(value.strip().split())
    return value


class ShopkeeperStoreInfoData(BaseModel):
    """Shopkeeper-visible Store information retrieved from the authenticated store record."""

    store_id: uuid.UUID
    name_en: str
    name_hi: str | None = None
    owner_name: str
    phone_number: str
    address_line: str
    opening_hours: str | None = None
    upi_id: str | None = None
    upi_display_name: str | None = None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class ShopkeeperProfileData(BaseModel):
    """Authenticated shopkeeper's profile and store details (omits email since not in schema)."""

    user_id: uuid.UUID
    store_id: uuid.UUID
    role: Literal["SHOPKEEPER"] = "SHOPKEEPER"
    full_name: str
    mobile_number: str
    preferred_language: Literal["en", "hi"]
    whatsapp_notifications_enabled: bool = False
    whatsapp_consent_updated_at: datetime | None = None
    is_active: bool
    created_at: datetime
    updated_at: datetime
    store: ShopkeeperStoreInfoData


class ShopkeeperProfileUpdateRequest(BaseModel):
    """Permitted shopkeeper profile update fields only; blocks mobile, role, IDs, status, PIN."""

    model_config = ConfigDict(extra="forbid")

    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    preferred_language: Literal["en", "hi"] | None = None
    whatsapp_notifications_enabled: bool | None = None

    @field_validator("full_name", mode="before")
    @classmethod
    def normalize_full_name(cls, value: object) -> object:
        return _collapse_optional_whitespace(value)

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


class ShopkeeperStoreUpdateRequest(BaseModel):
    """Permitted Store info update fields only; blocks owner_name, store_id, and is_active."""

    model_config = ConfigDict(extra="forbid")

    name_en: str | None = Field(default=None, min_length=2, max_length=150)
    name_hi: str | None = Field(default=None, min_length=2, max_length=150)
    phone_number: str | None = Field(default=None, max_length=20)
    address_line: str | None = Field(default=None, min_length=5, max_length=500)
    opening_hours: str | None = Field(default=None, min_length=2, max_length=150)
    upi_id: str | None = Field(default=None, min_length=5, max_length=100)
    upi_display_name: str | None = Field(default=None, min_length=2, max_length=120)

    @field_validator(
        "name_en",
        "name_hi",
        "address_line",
        "opening_hours",
        "upi_display_name",
        mode="before",
    )
    @classmethod
    def normalize_text_fields(cls, value: object) -> object:
        return _collapse_optional_whitespace(value)

    @field_validator("phone_number")
    @classmethod
    def validate_store_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return normalize_mobile_number(value)

    @field_validator("upi_id")
    @classmethod
    def validate_upi_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not _UPI_ID_RE.match(cleaned):
            raise ValueError("Enter a valid UPI ID (e.g., store@upi).")
        return cleaned

    @model_validator(mode="after")
    def validate_store_updates(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("At least one permitted store field must be provided.")
        for non_null_field in ("name_en", "phone_number", "address_line"):
            if (
                non_null_field in self.model_fields_set
                and getattr(self, non_null_field) is None
            ):
                raise ValueError(f"{non_null_field} cannot be null.")
        return self
