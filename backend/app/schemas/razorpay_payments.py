"""Pydantic schemas for Phase 65 Razorpay Verification & Financial Reconciliation."""

from datetime import datetime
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
    reservation_expires_at: datetime | None = None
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
    webhook_event_id: uuid.UUID | None = None
    processing_status: str | None = None
    duplicate_event: bool = False


WebhookEventProcessingStatusLiteral = Literal[
    "RECEIVED",
    "PROCESSING",
    "PROCESSED",
    "IGNORED",
    "FAILED_RETRYABLE",
    "FAILED_PERMANENT",
]


class RazorpayWebhookEventAuditItemData(BaseModel):
    """Sanitized store-scoped webhook event audit entry for authorized shopkeeper inspection."""

    webhook_event_id: uuid.UUID
    provider_event_id: str
    event_id_source: Literal["HEADER", "BODY_HASH"]
    event_type: str
    processing_status: WebhookEventProcessingStatusLiteral
    outcome: str | None = None
    payment_id: uuid.UUID | None = None
    razorpay_order_id: str | None = None
    razorpay_payment_id: str | None = None
    received_at: datetime
    processing_started_at: datetime | None = None
    processed_at: datetime | None = None
    next_retry_at: datetime | None = None
    retry_count: int
    max_retries: int
    last_error_code: str | None = None
    last_error_message: str | None = None


class RazorpayWebhookEventListData(BaseModel):
    """Paginated list of sanitized store-scoped Razorpay webhook events."""

    store_id: uuid.UUID
    events: list[RazorpayWebhookEventAuditItemData]


RazorpayRefundStatusLiteral = Literal["PENDING", "PROCESSED", "FAILED", "UNKNOWN"]
RazorpayDisputeStatusLiteral = Literal[
    "open", "under_review", "won", "lost", "closed", "unknown"
]


class RazorpayRefundCreateRequest(BaseModel):
    """Shopkeeper request to initiate a full or partial refund on a verified Razorpay payment."""

    model_config = ConfigDict(extra="forbid")

    amount: Decimal = Field(gt=0)
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> Decimal:
        return validate_strict_positive_money(value, field_name="amount")

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, value: str) -> str:
        cleaned = " ".join(value.strip().split())
        if len(cleaned) < 3:
            raise ValueError("Refund reason must be at least 3 non-whitespace characters.")
        return cleaned


class RazorpayRefundRecordData(BaseModel):
    """Persistent refund audit record linked to a verified Razorpay payment."""

    refund_id: uuid.UUID
    store_id: uuid.UUID
    invoice_id: uuid.UUID
    payment_id: uuid.UUID
    customer_id: uuid.UUID
    razorpay_payment_id: str
    razorpay_refund_id: str | None = None
    amount_paise: int
    amount_inr: Decimal
    currency: Literal["INR"] = "INR"
    status: RazorpayRefundStatusLiteral
    speed: Literal["normal"] = "normal"
    reason: str
    initiated_by_user_id: uuid.UUID
    gateway_created_at: datetime | None = None
    last_verified_at: datetime | None = None
    processed_at: datetime | None = None
    last_error_code: str | None = None
    last_error_message: str | None = None
    created_at: datetime


class RazorpayPaymentRefundsListData(BaseModel):
    """Refund history and authoritative refundable balance for one verified Razorpay payment."""

    payment_id: uuid.UUID
    invoice_id: uuid.UUID
    razorpay_payment_id: str
    captured_amount_inr: Decimal
    refunded_amount_inr: Decimal
    reserved_pending_refund_inr: Decimal
    refundable_amount_inr: Decimal
    refunds: list[RazorpayRefundRecordData]


class RazorpayRefundVerifyData(BaseModel):
    """Result after independently verifying a Razorpay refund status against the gateway API."""

    refund: RazorpayRefundRecordData
    already_finalized: bool = False


class RazorpayDisputeRecordData(BaseModel):
    """Persistent Razorpay chargeback/dispute audit entry (webhook/read-tracked only)."""

    dispute_id: uuid.UUID
    store_id: uuid.UUID
    invoice_id: uuid.UUID
    payment_id: uuid.UUID
    customer_id: uuid.UUID
    razorpay_dispute_id: str
    razorpay_payment_id: str
    amount_paise: int
    amount_inr: Decimal
    currency: Literal["INR"] = "INR"
    reason_code: str | None = None
    phase: str | None = None
    status: RazorpayDisputeStatusLiteral
    raw_gateway_status: str | None = None
    respond_by: datetime | None = None
    resolved_at: datetime | None = None
    last_event_at: datetime | None = None
    ledger_entry_id: uuid.UUID | None = None
    created_at: datetime


class RazorpayDisputeListData(BaseModel):
    """Paginated list of store-scoped Razorpay chargebacks/disputes."""

    store_id: uuid.UUID
    disputes: list[RazorpayDisputeRecordData]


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
        "INVALID_RESERVATION_STATE",
        "MISSING_REFUND_DEBIT",
        "UNEXPECTED_NON_PROCESSED_REFUND_DEBIT",
        "REFUND_EXCEEDS_PAYMENT",
        "MISSING_CHARGEBACK_DEBIT",
        "UNEXPECTED_NON_LOST_CHARGEBACK_DEBIT",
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
    checked_refunds: int = 0
    checked_disputes: int = 0
    issue_count: int
    issues: list[FinancialReconciliationIssueData]
