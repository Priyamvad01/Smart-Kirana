"""Pydantic schemas for Phase 65 Razorpay Verification & Financial Reconciliation."""

from decimal import Decimal
import re
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.customer_payments import (
    CustomerInvoicePaymentInterfaceData,
    CustomerInvoicePaymentRecordData,
    validate_strict_positive_money,
)

_RAZORPAY_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{6,100}$")


class RazorpayOrderCreateRequest(BaseModel):
    """Customer request to initiate a PENDING Razorpay order for full or partial payment."""

    model_config = ConfigDict(extra="forbid")

    amount: Decimal = Field(gt=0)

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return validate_strict_positive_money(value, field_name="amount")


class RazorpayOrderCreatedData(BaseModel):
    """Safe checkout metadata returned after creating a PENDING Razorpay payment order.

    Never exposes RAZORPAY_KEY_SECRET or RAZORPAY_WEBHOOK_SECRET.
    """

    payment: CustomerInvoicePaymentRecordData
    razorpay_order_id: str
    razorpay_key_id: str
    amount_paise: int
    amount_inr: Decimal
    currency: Literal["INR"] = "INR"
    gateway_mode: Literal["live", "mock"]
    receipt: str
    payment_interface: CustomerInvoicePaymentInterfaceData


class RazorpayPaymentVerifyRequest(BaseModel):
    """Customer checkout callback verified strictly server-side via HMAC-SHA256."""

    model_config = ConfigDict(extra="forbid")

    razorpay_order_id: str = Field(min_length=6, max_length=100)
    razorpay_payment_id: str = Field(min_length=6, max_length=100)
    razorpay_signature: str = Field(min_length=32, max_length=256)

    @field_validator("razorpay_order_id", "razorpay_payment_id")
    @classmethod
    def validate_gateway_ids(cls, value: str) -> str:
        cleaned = value.strip()
        if not _RAZORPAY_ID_RE.fullmatch(cleaned):
            raise ValueError("Invalid Razorpay identifier format.")
        return cleaned

    @field_validator("razorpay_signature")
    @classmethod
    def validate_signature_hex(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not re.fullmatch(r"^[0-9a-f]{64}$", cleaned):
            raise ValueError("Razorpay signature must be a 64-character hexadecimal SHA-256 digest.")
        return cleaned


class RazorpayPaymentVerifiedData(BaseModel):
    """Authoritative result returned after verifying or replaying a Razorpay payment."""

    payment: CustomerInvoicePaymentRecordData
    already_verified: bool
    payment_interface: CustomerInvoicePaymentInterfaceData


class RazorpayWebhookSummaryData(BaseModel):
    """Idempotent summary returned to Razorpay webhook callbacks."""

    event_type: str
    status: Literal["processed", "duplicate_or_stale", "ignored"]
    payment_id: uuid.UUID | None = None
    verification_status: str | None = None
    gateway_expense_recorded: bool = False


class FinancialReconciliationIssueData(BaseModel):
    """Read-only inconsistency finding reported without mutating historical records."""

    category: Literal[
        "MISSING_INVOICE_DEBIT",
        "MISSING_PAYMENT_CREDIT",
        "MISSING_ADJUSTMENT_ENTRY",
        "UNEXPECTED_NON_VERIFIED_CREDIT",
        "LEDGER_BALANCE_MISMATCH",
        "DUPLICATE_PAYMENT_REFERENCE",
        "OWNERSHIP_MISMATCH",
        "GATEWAY_EXPENSE_MISMATCH",
        "NEGATIVE_NET_PAYABLE",
    ]
    severity: Literal["HIGH", "CRITICAL"]
    invoice_id: uuid.UUID | None = None
    payment_id: uuid.UUID | None = None
    adjustment_id: uuid.UUID | None = None
    detail: str


class FinancialReconciliationReportData(BaseModel):
    """Store-scoped read-only financial reconciliation report for the shopkeeper."""

    store_id: uuid.UUID
    is_reconciled: bool
    checked_invoices: int
    checked_payments: int
    checked_adjustments: int
    checked_ledger_entries: int
    checked_gateway_expenses: int
    issue_count: int
    issues: list[FinancialReconciliationIssueData]
