"""Pydantic schemas for Phase 60 Walk-in Customer Billing POS Invoice & Payment APIs."""

from decimal import Decimal, InvalidOperation
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.customer_payments import (
    normalize_optional_upi_reference,
    validate_strict_positive_money,
)
from app.schemas.orders import ShopkeeperInvoiceData
from app.schemas.shopkeeper_payments import (
    ShopkeeperInvoicePaymentsSummaryData,
    ShopkeeperPaymentRecordData,
    _normalize_optional_cash_note,
)

WalkinCustomerModeLiteral = Literal["ANONYMOUS_WALKIN", "REGISTERED"]
WalkinBillItemTypeLiteral = Literal["CATALOG", "WALKIN_ADHOC"]
WalkinInitialPaymentModeLiteral = Literal["CASH", "UPI_CLAIM", "NONE"]

_MAX_QTY_DECIMAL = Decimal("9999999.999")


def _validate_positive_quantity(value: object) -> Decimal:
    if isinstance(value, bool):
        raise ValueError("fulfilled_qty must be a valid decimal number.")
    try:
        dec = (
            Decimal(str(value).strip())
            if isinstance(value, (str, int, float))
            else (value if isinstance(value, Decimal) else None)
        )
    except (InvalidOperation, ValueError) as exc:
        raise ValueError("fulfilled_qty must be a valid decimal number.") from exc

    if dec is None or not dec.is_finite():
        raise ValueError("fulfilled_qty must be a finite decimal number.")
    if dec <= Decimal("0"):
        raise ValueError("fulfilled_qty must be greater than 0.")
    if dec > _MAX_QTY_DECIMAL:
        raise ValueError("fulfilled_qty exceeds the maximum allowed limit.")

    exponent = dec.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -3:
        raise ValueError("fulfilled_qty cannot have more than 3 decimal places.")

    return dec.quantize(Decimal("0.001"))


def _normalize_required_text(value: object, *, field_name: str, max_len: int) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string.")
    collapsed = " ".join(value.strip().split())
    if not collapsed:
        raise ValueError(f"{field_name} cannot be empty.")
    if len(collapsed) > max_len:
        raise ValueError(f"{field_name} cannot exceed {max_len} characters.")
    return collapsed


def _normalize_optional_text(value: object, *, field_name: str, max_len: int) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string.")
    collapsed = " ".join(value.strip().split())
    if not collapsed:
        return None
    if len(collapsed) > max_len:
        raise ValueError(f"{field_name} cannot exceed {max_len} characters.")
    return collapsed


class WalkinBillItemRequest(BaseModel):
    """Validated walk-in POS invoice item line with manual line amount."""

    model_config = ConfigDict(extra="forbid")

    item_type: WalkinBillItemTypeLiteral
    product_id: uuid.UUID | None = None
    description_en: str = Field(min_length=1, max_length=255)
    description_hi: str | None = Field(default=None, max_length=255)
    fulfilled_qty: Decimal
    unit_label: str = Field(min_length=1, max_length=30)
    line_amount: Decimal

    @field_validator("description_en", mode="before")
    @classmethod
    def validate_description_en(cls, value: object) -> str:
        return _normalize_required_text(value, field_name="description_en", max_len=255)

    @field_validator("description_hi", mode="before")
    @classmethod
    def validate_description_hi(cls, value: object) -> str | None:
        return _normalize_optional_text(value, field_name="description_hi", max_len=255)

    @field_validator("fulfilled_qty", mode="before")
    @classmethod
    def validate_fulfilled_qty(cls, value: object) -> Decimal:
        return _validate_positive_quantity(value)

    @field_validator("unit_label", mode="before")
    @classmethod
    def validate_unit_label(cls, value: object) -> str:
        return _normalize_required_text(value, field_name="unit_label", max_len=30)

    @field_validator("line_amount", mode="before")
    @classmethod
    def validate_line_amount(cls, value: object) -> Decimal:
        return validate_strict_positive_money(value, field_name="line_amount")

    @model_validator(mode="after")
    def validate_item_type_and_product(self) -> "WalkinBillItemRequest":
        if self.item_type == "CATALOG" and self.product_id is None:
            raise ValueError("product_id is required when item_type is CATALOG.")
        if self.item_type == "WALKIN_ADHOC" and self.product_id is not None:
            raise ValueError("product_id must be omitted when item_type is WALKIN_ADHOC.")
        return self


class WalkinInitialPaymentRequest(BaseModel):
    """Initial payment instruction executed atomically with walk-in invoice generation."""

    model_config = ConfigDict(extra="forbid")

    mode: WalkinInitialPaymentModeLiteral
    cash_amount: Decimal | None = None
    upi_amount: Decimal | None = None
    upi_reference: str | None = Field(default=None, max_length=64)
    notes: str | None = Field(default=None, max_length=100)

    @field_validator("cash_amount", mode="before")
    @classmethod
    def validate_cash_amount(cls, value: object) -> Decimal | None:
        if value is None:
            return None
        return validate_strict_positive_money(value, field_name="cash_amount")

    @field_validator("upi_amount", mode="before")
    @classmethod
    def validate_upi_amount(cls, value: object) -> Decimal | None:
        if value is None:
            return None
        return validate_strict_positive_money(value, field_name="upi_amount")

    @field_validator("upi_reference", mode="before")
    @classmethod
    def validate_upi_reference(cls, value: object) -> str | None:
        return normalize_optional_upi_reference(value)

    @field_validator("notes", mode="before")
    @classmethod
    def validate_notes(cls, value: object) -> str | None:
        return _normalize_optional_cash_note(value)

    @model_validator(mode="after")
    def validate_mode_fields(self) -> "WalkinInitialPaymentRequest":
        if self.mode == "CASH":
            if self.cash_amount is None:
                raise ValueError("cash_amount is required when payment mode is CASH.")
            if self.upi_amount is not None or self.upi_reference is not None:
                raise ValueError("UPI fields are not allowed when payment mode is CASH.")
        elif self.mode == "UPI_CLAIM":
            if self.upi_amount is None:
                raise ValueError("upi_amount is required when payment mode is UPI_CLAIM.")
            if self.cash_amount is not None:
                raise ValueError("cash_amount is not allowed when payment mode is UPI_CLAIM.")
        else:
            if (
                self.cash_amount is not None
                or self.upi_amount is not None
                or self.upi_reference is not None
            ):
                raise ValueError("Payment amounts are not allowed when payment mode is NONE.")
        return self


class WalkinInvoiceCreateRequest(BaseModel):
    """Shopkeeper request to generate a Walk-in POS invoice and optional initial payment."""

    model_config = ConfigDict(extra="forbid")

    customer_mode: WalkinCustomerModeLiteral
    customer_id: uuid.UUID | None = None
    items: list[WalkinBillItemRequest] = Field(min_length=1, max_length=100)
    initial_payment: WalkinInitialPaymentRequest | None = None

    @model_validator(mode="after")
    def validate_customer_selection(self) -> "WalkinInvoiceCreateRequest":
        if self.customer_mode == "REGISTERED" and self.customer_id is None:
            raise ValueError("customer_id is required when customer_mode is REGISTERED.")
        if self.customer_mode == "ANONYMOUS_WALKIN" and self.customer_id is not None:
            raise ValueError("customer_id must be omitted when customer_mode is ANONYMOUS_WALKIN.")
        return self


class WalkinInvoiceCreatedData(BaseModel):
    """Authoritative walk-in POS invoice, payment summary, and optional store UPI metadata."""

    invoice: ShopkeeperInvoiceData
    payment_summary: ShopkeeperInvoicePaymentsSummaryData
    initial_payment: ShopkeeperPaymentRecordData | None = None
    store_upi_id: str | None = None
    store_upi_display_name: str | None = None


class ShopkeeperUpiClaimCreateRequest(BaseModel):
    """Shopkeeper request to initiate a pending Direct UPI claim on a registered store invoice."""

    model_config = ConfigDict(extra="forbid")

    amount: Decimal
    upi_reference: str | None = Field(default=None, max_length=64)

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return validate_strict_positive_money(value, field_name="amount")

    @field_validator("upi_reference", mode="before")
    @classmethod
    def validate_upi_reference(cls, value: object) -> str | None:
        return normalize_optional_upi_reference(value)


class ShopkeeperUpiClaimCreatedData(BaseModel):
    """Result after recording a PENDING Direct UPI claim awaiting shopkeeper verification."""

    payment: ShopkeeperPaymentRecordData
    summary: ShopkeeperInvoicePaymentsSummaryData
