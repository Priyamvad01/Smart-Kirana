"""Pydantic schemas for Phase 51 Shopkeeper Cash Recording & UPI Verification APIs."""

from datetime import datetime
from decimal import Decimal
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.customer_payments import (
    CustomerPaymentMethodCode,
    CustomerPaymentStatusLiteral,
    PaymentVerificationStatusLiteral,
    normalize_optional_upi_reference,
    validate_strict_positive_money,
)


def _normalize_optional_cash_note(value: object) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("notes must be a string.")
    collapsed = " ".join(value.strip().split())
    if not collapsed:
        return None
    if len(collapsed) > 100:
        raise ValueError("notes cannot exceed 100 characters.")
    return collapsed


def _normalize_required_adjustment_reason(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("reason must be a string.")
    collapsed = " ".join(value.strip().split())
    if len(collapsed) < 3:
        raise ValueError("reason must be at least 3 non-whitespace characters.")
    if len(collapsed) > 500:
        raise ValueError("reason cannot exceed 500 characters.")
    return collapsed


class ShopkeeperInvoiceAdjustmentData(BaseModel):
    """Audit-complete Credit/Debit adjustment note attached to a store-scoped invoice."""

    adjustment_id: uuid.UUID
    invoice_id: uuid.UUID
    store_id: uuid.UUID
    adjustment_number: str
    adjustment_type: Literal["CREDIT", "DEBIT"]
    amount: Decimal
    reason: str
    is_walkin_cash_generic: bool = False
    created_by_user_id: uuid.UUID
    created_at: datetime


class ShopkeeperPaymentRecordData(BaseModel):
    """Audit-complete payment record returned to the owning store's shopkeeper."""

    payment_id: uuid.UUID
    invoice_id: uuid.UUID
    customer_id: uuid.UUID
    store_id: uuid.UUID
    payment_mode: CustomerPaymentMethodCode
    amount: Decimal
    verification_status: PaymentVerificationStatusLiteral
    reference: str | None = None
    recorded_by_user_id: uuid.UUID
    verified_by_user_id: uuid.UUID | None = None
    verified_at: datetime | None = None
    created_at: datetime


class ShopkeeperInvoicePaymentsSummaryData(BaseModel):
    """Authoritative invoice balance and chronological payment history for shopkeepers."""

    invoice_id: uuid.UUID
    invoice_number: str
    invoice_source: Literal["APP_ORDER", "WALKIN_POS"]
    store_id: uuid.UUID
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    currency: Literal["INR"] = "INR"
    is_walkin_cash_generic: bool = False
    original_total: Decimal
    debit_adjustment_total: Decimal = Decimal("0.00")
    credit_adjustment_total: Decimal = Decimal("0.00")
    net_payable_total: Decimal
    paid_amount: Decimal
    pending_payment_amount: Decimal
    outstanding_amount: Decimal
    excess_paid_amount: Decimal = Decimal("0.00")
    has_excess_payment: bool = False
    payment_status: CustomerPaymentStatusLiteral
    is_immutable: bool = True
    adjustments: list[ShopkeeperInvoiceAdjustmentData] = Field(default_factory=list)
    payments: list[ShopkeeperPaymentRecordData] = Field(default_factory=list)


class ShopkeeperCashPaymentCreateRequest(BaseModel):
    """Shopkeeper cash payment recording payload against a store-scoped invoice."""

    model_config = ConfigDict(extra="forbid")

    amount: Decimal
    notes: str | None = Field(default=None, max_length=100)

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return validate_strict_positive_money(value, field_name="amount")

    @field_validator("notes", mode="before")
    @classmethod
    def validate_notes(cls, value: object) -> str | None:
        return _normalize_optional_cash_note(value)


class ShopkeeperCashPaymentCreatedData(BaseModel):
    """Result after recording a verified shopkeeper Cash payment."""

    recorded_payment: ShopkeeperPaymentRecordData
    summary: ShopkeeperInvoicePaymentsSummaryData


class ShopkeeperVerifyUpiPaymentRequest(BaseModel):
    """Shopkeeper decision payload after independently verifying a UPI payment in bank/UPI app."""

    model_config = ConfigDict(extra="forbid")

    decision: Literal["VERIFIED", "REJECTED"] = "VERIFIED"
    upi_reference: str | None = Field(default=None, max_length=64)

    @field_validator("upi_reference", mode="before")
    @classmethod
    def validate_upi_reference(cls, value: object) -> str | None:
        return normalize_optional_upi_reference(value)


class ShopkeeperVerifyUpiPaymentData(BaseModel):
    """Result after verifying or rejecting a pending customer UPI payment."""

    payment: ShopkeeperPaymentRecordData
    summary: ShopkeeperInvoicePaymentsSummaryData


class ShopkeeperInvoiceAdjustmentCreateRequest(BaseModel):
    """Credit/Debit adjustment note payload for controlled post-invoice corrections."""

    model_config = ConfigDict(extra="forbid")

    adjustment_type: Literal["CREDIT", "DEBIT"]
    amount: Decimal
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return validate_strict_positive_money(value, field_name="amount")

    @field_validator("reason", mode="before")
    @classmethod
    def validate_reason(cls, value: object) -> str:
        return _normalize_required_adjustment_reason(value)


class ShopkeeperInvoiceAdjustmentCreatedData(BaseModel):
    """Result returned after issuing an immutable Credit/Debit adjustment note."""

    adjustment: ShopkeeperInvoiceAdjustmentData
    summary: ShopkeeperInvoicePaymentsSummaryData
