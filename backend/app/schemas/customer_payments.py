"""Pydantic schemas for Phase 50–51 Customer Invoices, Payment Interface & Direct UPI Submission."""

from datetime import datetime
from decimal import Decimal, InvalidOperation
import re
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

CustomerPaymentStatusLiteral = Literal[
    "UNPAID",
    "PARTIALLY_PAID",
    "PAID",
    "PENDING_VERIFICATION",
    "EXCESS_PAID",
]
CustomerPaymentMethodCode = Literal["CASH", "UPI", "RAZORPAY"]
CustomerPaymentExecutionMode = Literal[
    "OFFLINE_SHOPKEEPER_VERIFIED",
    "DIRECT_STORE_UPI",
    "ONLINE_GATEWAY",
]
CustomerUnavailablePaymentMethodReason = Literal[
    "STORE_UPI_NOT_CONFIGURED",
    "GATEWAY_NOT_CONFIGURED",
    "INVOICE_ALREADY_SETTLED",
]
PaymentVerificationStatusLiteral = Literal[
    "PENDING",
    "VERIFIED",
    "FAILED",
    "REJECTED",
    "EXPIRED",
]

_UPI_REF_RE = re.compile(r"^[A-Za-z0-9._-]{6,64}$")
_MAX_MONEY_DECIMAL = Decimal("9999999999.99")


def validate_strict_positive_money(value: object, field_name: str = "amount") -> Decimal:
    """Validate finite positive INR monetary amount with at most 2 decimal places."""
    if isinstance(value, bool):
        raise ValueError(f"{field_name} must be a valid decimal number.")
    try:
        dec = Decimal(str(value).strip()) if isinstance(value, (str, int, float)) else (
            value if isinstance(value, Decimal) else None
        )
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"{field_name} must be a valid decimal number.") from exc

    if dec is None or not dec.is_finite():
        raise ValueError(f"{field_name} must be a finite decimal number.")
    if dec <= Decimal("0.00"):
        raise ValueError(f"{field_name} must be greater than 0.00.")
    if dec > _MAX_MONEY_DECIMAL:
        raise ValueError(f"{field_name} exceeds the maximum allowed limit.")

    exponent = dec.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -2:
        raise ValueError(f"{field_name} cannot have more than 2 decimal places.")

    return dec.quantize(Decimal("0.01"))


def normalize_optional_upi_reference(value: object) -> str | None:
    """Normalize and validate an optional UPI transaction reference / UTR."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("upi_reference must be a string.")
    stripped = value.strip()
    if not stripped:
        return None
    if not _UPI_REF_RE.fullmatch(stripped) or not re.search(r"\d", stripped):
        raise ValueError(
            "UPI reference must be 6-64 characters using letters, digits, '.', '_', or '-' and contain at least one digit."
        )
    return stripped


class CustomerInvoiceStoreSummaryData(BaseModel):
    """Store identity, contact, and optional public UPI fields visible on payment screen."""

    store_id: uuid.UUID
    name_en: str
    name_hi: str | None = None
    phone_number: str | None = None
    address_line: str | None = None
    opening_hours: str | None = None


class CustomerInvoiceItemSummaryData(BaseModel):
    """Read-only immutable invoice item snapshot visible to the owning customer."""

    invoice_item_id: uuid.UUID
    item_type: Literal["CATALOG", "CUSTOM_REQUEST", "WALKIN_ADHOC"]
    description_en: str
    description_hi: str | None = None
    fulfilled_qty: Decimal
    unit_label: str
    line_amount: Decimal


class CustomerPaymentMethodData(BaseModel):
    """Backend-approved available payment option (never exposes secrets or fake QR/txn refs)."""

    method_code: CustomerPaymentMethodCode
    execution_mode: CustomerPaymentExecutionMode
    is_available: bool = True
    requires_shopkeeper_verification: bool
    is_online_execution_ready: bool = False
    upi_id: str | None = None
    upi_display_name: str | None = None


class CustomerUnavailablePaymentMethodData(BaseModel):
    """Truthful disclosure explaining why a payment method is unavailable."""

    method_code: CustomerPaymentMethodCode
    reason_code: CustomerUnavailablePaymentMethodReason


class CustomerInvoicePaymentRecordData(BaseModel):
    """Read-only customer-visible payment entry on their own invoice."""

    payment_id: uuid.UUID
    invoice_id: uuid.UUID
    payment_mode: CustomerPaymentMethodCode
    amount: Decimal
    verification_status: PaymentVerificationStatusLiteral
    reference: str | None = None
    verified_at: datetime | None = None
    reservation_expires_at: datetime | None = None
    created_at: datetime


class CustomerInvoiceAdjustmentSummaryData(BaseModel):
    """Read-only Credit/Debit adjustment note allocated to a customer-owned invoice."""

    adjustment_id: uuid.UUID
    adjustment_number: str
    adjustment_type: Literal["CREDIT", "DEBIT"]
    amount: Decimal
    reason: str
    created_at: datetime


class CustomerInvoiceSummaryItemData(BaseModel):
    """Authoritative customer-owned invoice summary with Decimal balance figures."""

    invoice_id: uuid.UUID
    invoice_number: str
    invoice_source: Literal["APP_ORDER", "WALKIN_POS"]
    store_id: uuid.UUID
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    currency: Literal["INR"] = "INR"
    original_total: Decimal
    debit_adjustment_total: Decimal = Decimal("0.00")
    credit_adjustment_total: Decimal = Decimal("0.00")
    net_payable_total: Decimal
    paid_amount: Decimal
    pending_payment_amount: Decimal = Decimal("0.00")
    outstanding_amount: Decimal
    excess_paid_amount: Decimal = Decimal("0.00")
    has_excess_payment: bool = False
    payment_summary_reliable: bool = True
    payment_status: CustomerPaymentStatusLiteral
    item_count: int = Field(ge=0)
    created_at: datetime


class CustomerInvoiceListData(BaseModel):
    """Paginated read-only list of invoices belonging strictly to the authenticated customer."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    invoices: list[CustomerInvoiceSummaryItemData]


class CustomerInvoicePaymentInterfaceData(BaseModel):
    """Authoritative read-only invoice, balance, history, and payment-method context."""

    invoice_id: uuid.UUID
    invoice_number: str
    invoice_source: Literal["APP_ORDER", "WALKIN_POS"]
    store_id: uuid.UUID
    store: CustomerInvoiceStoreSummaryData
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    currency: Literal["INR"] = "INR"
    original_total: Decimal
    debit_adjustment_total: Decimal = Decimal("0.00")
    credit_adjustment_total: Decimal = Decimal("0.00")
    net_payable_total: Decimal
    paid_amount: Decimal
    pending_payment_amount: Decimal
    reserved_razorpay_amount: Decimal = Decimal("0.00")
    available_for_razorpay_amount: Decimal | None = None
    outstanding_amount: Decimal
    excess_paid_amount: Decimal = Decimal("0.00")
    has_excess_payment: bool = False
    payment_summary_reliable: bool = True
    payment_status: CustomerPaymentStatusLiteral
    allows_full_payment: bool
    allows_partial_payment: bool
    is_immutable: bool = True
    item_count: int = Field(ge=0)
    items: list[CustomerInvoiceItemSummaryData]
    adjustments: list[CustomerInvoiceAdjustmentSummaryData] = Field(default_factory=list)
    payments: list[CustomerInvoicePaymentRecordData] = Field(default_factory=list)
    available_payment_methods: list[CustomerPaymentMethodData]
    unavailable_payment_methods: list[CustomerUnavailablePaymentMethodData]
    created_at: datetime


class CustomerUpiPaymentSubmitRequest(BaseModel):
    """Customer Direct UPI payment claim payload (always persisted as PENDING verification)."""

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


class CustomerUpiPaymentCreatedData(BaseModel):
    """Response returned after submitting a customer Direct UPI payment claim (PENDING only)."""

    payment: CustomerInvoicePaymentRecordData
    payment_interface: CustomerInvoicePaymentInterfaceData
