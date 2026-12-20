"""Pydantic schemas for Phase 55 Payment History & Outstanding Balance APIs."""

from datetime import datetime
from decimal import Decimal
from typing import Literal
import uuid

from pydantic import BaseModel, Field

from app.schemas.customer_payments import (
    CustomerPaymentMethodCode,
    CustomerPaymentStatusLiteral,
    PaymentVerificationStatusLiteral,
)

UdhaarCustomerStatusFilterLiteral = Literal[
    "ALL",
    "OUTSTANDING",
    "FULLY_PAID",
    "PENDING_UPI",
]


class PaymentHistoryFilterSummaryData(BaseModel):
    """Aggregate totals strictly scoped to the matching filtered payment query."""

    currency: Literal["INR"] = "INR"
    total_matching_count: int = Field(ge=0)
    verified_cash_total: Decimal = Decimal("0.00")
    verified_upi_total: Decimal = Decimal("0.00")
    verified_razorpay_total: Decimal = Decimal("0.00")
    verified_total: Decimal = Decimal("0.00")
    pending_upi_total: Decimal = Decimal("0.00")
    rejected_or_failed_total: Decimal = Decimal("0.00")


class CustomerPaymentHistoryItemData(BaseModel):
    """Authoritative customer-facing payment history record with masked reference & verified balance tracking."""

    payment_id: uuid.UUID
    invoice_id: uuid.UUID
    invoice_number: str
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    store_id: uuid.UUID
    store_name_en: str
    store_name_hi: str | None = None
    currency: Literal["INR"] = "INR"
    payment_mode: CustomerPaymentMethodCode
    amount: Decimal
    verification_status: PaymentVerificationStatusLiteral
    reference_masked: str | None = None
    invoice_original_total: Decimal
    invoice_net_payable: Decimal
    invoice_current_outstanding: Decimal
    outstanding_after_payment: Decimal | None = None
    verified_at: datetime | None = None
    created_at: datetime


class CustomerPaymentHistoryListData(BaseModel):
    """Paginated customer payment history scoped strictly to actor.store_id and actor.customer_id."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    invoice_id: uuid.UUID | None = None
    summary: PaymentHistoryFilterSummaryData
    payments: list[CustomerPaymentHistoryItemData]


class CustomerOutstandingSummaryData(BaseModel):
    """Comprehensive authoritative customer outstanding balance and financial summary."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    customer_name: str
    mobile_number: str
    currency: Literal["INR"] = "INR"
    total_outstanding_udhaar: Decimal
    outstanding_invoice_count: int = Field(ge=0)
    settled_invoice_count: int = Field(ge=0)
    pending_upi_invoice_count: int = Field(ge=0)
    total_invoice_count: int = Field(ge=0)
    total_verified_payments: Decimal
    total_verified_cash_payments: Decimal
    total_verified_upi_payments: Decimal
    total_pending_upi_claims: Decimal
    total_rejected_or_failed_claims: Decimal
    total_debit_adjustments: Decimal
    total_credit_adjustments: Decimal
    total_excess_credit: Decimal = Decimal("0.00")
    latest_payment_at: datetime | None = None
    latest_activity_at: datetime | None = None
    ledger_reconciled: bool = True


class ShopkeeperPaymentHistoryItemData(BaseModel):
    """Store-scoped shopkeeper payment history record preserving anonymous walk-in privacy."""

    payment_id: uuid.UUID
    invoice_id: uuid.UUID
    invoice_number: str
    invoice_source: Literal["APP_ORDER", "WALKIN_POS"]
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    store_id: uuid.UUID
    customer_id: uuid.UUID
    customer_name: str
    customer_mobile: str | None = None
    is_walkin_cash_generic: bool = False
    currency: Literal["INR"] = "INR"
    payment_mode: CustomerPaymentMethodCode
    amount: Decimal
    verification_status: PaymentVerificationStatusLiteral
    reference_masked: str | None = None
    recorded_by_user_id: uuid.UUID
    recorded_by_name: str | None = None
    verified_by_user_id: uuid.UUID | None = None
    verified_by_name: str | None = None
    invoice_original_total: Decimal
    invoice_net_payable: Decimal
    invoice_current_outstanding: Decimal
    outstanding_after_payment: Decimal | None = None
    verified_at: datetime | None = None
    created_at: datetime


class ShopkeeperPaymentHistoryListData(BaseModel):
    """Paginated shopkeeper payment history strictly scoped to actor.store_id."""

    store_id: uuid.UUID
    customer_id: uuid.UUID | None = None
    invoice_id: uuid.UUID | None = None
    summary: PaymentHistoryFilterSummaryData
    payments: list[ShopkeeperPaymentHistoryItemData]


class ShopkeeperOutstandingSummaryData(BaseModel):
    """Authoritative store-level outstanding balance & collections summary for shopkeepers."""

    store_id: uuid.UUID
    currency: Literal["INR"] = "INR"
    total_outstanding_udhaar: Decimal
    customers_with_outstanding_count: int = Field(ge=0)
    fully_paid_customers_count: int = Field(ge=0)
    customers_with_pending_upi_count: int = Field(ge=0)
    total_registered_customers_count: int = Field(ge=0)
    outstanding_invoice_count: int = Field(ge=0)
    total_verified_cash_payments: Decimal
    registered_verified_cash_payments: Decimal
    walkin_verified_cash_payments: Decimal
    total_verified_upi_payments: Decimal
    total_pending_upi_claims: Decimal
    total_rejected_or_failed_claims: Decimal
    total_excess_credit: Decimal = Decimal("0.00")
    date_range_from: datetime | None = None
    date_range_to: datetime | None = None
    date_range_verified_collections: Decimal
    date_range_verified_cash_collections: Decimal
    date_range_verified_upi_collections: Decimal
    latest_payment_at: datetime | None = None


class ShopkeeperOutstandingInvoiceItemData(BaseModel):
    """Invoice-wise outstanding summary item for registered non-walkin store customers."""

    invoice_id: uuid.UUID
    invoice_number: str
    invoice_source: Literal["APP_ORDER", "WALKIN_POS"]
    store_id: uuid.UUID
    customer_id: uuid.UUID
    customer_name: str
    customer_mobile: str | None = None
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
    payment_status: CustomerPaymentStatusLiteral
    created_at: datetime


class ShopkeeperOutstandingInvoiceListData(BaseModel):
    """Paginated invoice-wise outstanding view strictly scoped to actor.store_id."""

    store_id: uuid.UUID
    invoices: list[ShopkeeperOutstandingInvoiceItemData]
