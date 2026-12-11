"""Pydantic request and response schemas for Phases 43–44 Shopkeeper Product & Price Management & Customer Catalog APIs."""

from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_MAX_REFERENCE_PRICE = Decimal("9999999999.99")
_QUANTIZE_TWO_DP = Decimal("0.01")


def _normalize_required_text(value: object, *, field_label: str) -> object:
    if isinstance(value, str):
        trimmed = value.strip()
        if not trimmed:
            raise ValueError(f"{field_label} cannot be empty or whitespace.")
        return trimmed
    return value


def _validate_non_negative_price(value: object) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("internal_reference_price must be a valid non-negative number.")
    if isinstance(value, str):
        trimmed = value.strip()
        if not trimmed:
            return None
        try:
            dec = Decimal(trimmed)
        except InvalidOperation as exc:
            raise ValueError(
                "internal_reference_price must be a valid decimal monetary amount."
            ) from exc
    elif isinstance(value, (int, float, Decimal)):
        try:
            dec = value if isinstance(value, Decimal) else Decimal(str(value))
        except InvalidOperation as exc:
            raise ValueError(
                "internal_reference_price must be a valid decimal monetary amount."
            ) from exc
    else:
        raise ValueError("internal_reference_price must be a numeric or decimal string value.")

    if not dec.is_finite():
        raise ValueError("internal_reference_price must be a finite number.")
    if dec < Decimal("0"):
        raise ValueError("internal_reference_price cannot be negative.")
    if dec > _MAX_REFERENCE_PRICE:
        raise ValueError("internal_reference_price exceeds maximum allowed amount.")

    exponent = dec.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -2:
        raise ValueError(
            "internal_reference_price can have at most 2 decimal places."
        )
    return dec.quantize(_QUANTIZE_TWO_DP, rounding=ROUND_HALF_UP)


class ShopkeeperCategoryData(BaseModel):
    """Approved bilingual product category belonging to the shopkeeper's store."""

    id: uuid.UUID
    store_id: uuid.UUID
    name_en: str
    name_hi: str
    sort_order: int
    is_system_seeded: bool
    is_active: bool


class ShopkeeperCategoryListData(BaseModel):
    """Store-scoped list of approved categories."""

    store_id: uuid.UUID
    categories: list[ShopkeeperCategoryData]


class ShopkeeperProductData(BaseModel):
    """Shopkeeper-only product summary including optional internal reference price."""

    id: uuid.UUID
    store_id: uuid.UUID
    category_id: uuid.UUID
    category_name_en: str
    category_name_hi: str
    name_en: str
    name_hi: str
    default_unit: str
    internal_reference_price: Decimal | None = None
    is_active: bool
    is_available: bool
    created_at: datetime
    updated_at: datetime


class ShopkeeperProductListData(BaseModel):
    """Paginated shopkeeper catalog payload including store-scoped categories and products."""

    store_id: uuid.UUID
    categories: list[ShopkeeperCategoryData]
    products: list[ShopkeeperProductData]


class ShopkeeperProductCreateRequest(BaseModel):
    """Validated request body for creating a bilingual catalog product."""

    model_config = ConfigDict(extra="forbid")

    category_id: uuid.UUID
    name_en: str = Field(min_length=1, max_length=150)
    name_hi: str = Field(min_length=1, max_length=150)
    default_unit: str = Field(min_length=1, max_length=30)
    internal_reference_price: Decimal | None = None
    is_active: bool = True

    @field_validator("internal_reference_price", mode="before")
    @classmethod
    def validate_reference_price(cls, value: object) -> Decimal | None:
        return _validate_non_negative_price(value)

    @field_validator("name_en", mode="before")
    @classmethod
    def validate_name_en(cls, value: object) -> object:
        return _normalize_required_text(value, field_label="name_en")

    @field_validator("name_hi", mode="before")
    @classmethod
    def validate_name_hi(cls, value: object) -> object:
        return _normalize_required_text(value, field_label="name_hi")

    @field_validator("default_unit", mode="before")
    @classmethod
    def validate_default_unit(cls, value: object) -> object:
        return _normalize_required_text(value, field_label="default_unit")


class ShopkeeperProductUpdateRequest(BaseModel):
    """Validated partial update body for editing an existing catalog product."""

    model_config = ConfigDict(extra="forbid")

    category_id: uuid.UUID | None = None
    name_en: str | None = Field(default=None, min_length=1, max_length=150)
    name_hi: str | None = Field(default=None, min_length=1, max_length=150)
    default_unit: str | None = Field(default=None, min_length=1, max_length=30)
    internal_reference_price: Decimal | None = None
    is_active: bool | None = None

    @field_validator("internal_reference_price", mode="before")
    @classmethod
    def validate_reference_price(cls, value: object) -> Decimal | None:
        return _validate_non_negative_price(value)

    @field_validator("name_en", mode="before")
    @classmethod
    def validate_name_en(cls, value: object) -> object:
        if value is None:
            return None
        return _normalize_required_text(value, field_label="name_en")

    @field_validator("name_hi", mode="before")
    @classmethod
    def validate_name_hi(cls, value: object) -> object:
        if value is None:
            return None
        return _normalize_required_text(value, field_label="name_hi")

    @field_validator("default_unit", mode="before")
    @classmethod
    def validate_default_unit(cls, value: object) -> object:
        if value is None:
            return None
        return _normalize_required_text(value, field_label="default_unit")

    @model_validator(mode="after")
    def ensure_non_empty_patch(self) -> "ShopkeeperProductUpdateRequest":
        if (
            self.category_id is None
            and self.name_en is None
            and self.name_hi is None
            and self.default_unit is None
            and "internal_reference_price" not in self.model_fields_set
            and self.is_active is None
        ):
            raise ValueError("At least one product field must be provided for update.")
        return self


class ShopkeeperProductPriceUpdateRequest(BaseModel):
    """Dedicated shopkeeper-only request to set, update, or clear a product's reference price."""

    model_config = ConfigDict(extra="forbid")

    internal_reference_price: Decimal | None

    @field_validator("internal_reference_price", mode="before")
    @classmethod
    def validate_reference_price(cls, value: object) -> Decimal | None:
        return _validate_non_negative_price(value)


class CustomerCatalogCategoryData(BaseModel):
    """Customer-visible active bilingual product category (zero private fields)."""

    id: uuid.UUID
    store_id: uuid.UUID
    name_en: str
    name_hi: str
    sort_order: int
    is_system_seeded: bool
    is_active: bool


class CustomerCatalogProductData(BaseModel):
    """Customer-visible active product (deliberately excludes prices and image URLs)."""

    id: uuid.UUID
    store_id: uuid.UUID
    category_id: uuid.UUID
    name_en: str
    name_hi: str
    default_unit: str
    is_available: bool
    is_active: bool


class CustomerCatalogData(BaseModel):
    """Authenticated customer read-only catalog response strictly scoped to customer's store."""

    store_id: uuid.UUID
    categories: list[CustomerCatalogCategoryData]
    products: list[CustomerCatalogProductData]
