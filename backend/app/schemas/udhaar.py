"""Pydantic schemas for Phase 54 Customer-Wise Udhaar Ledger APIs."""

from datetime import datetime
from decimal import Decimal
from typing import Literal
import uuid

from pydantic import BaseModel, Field

from app.schemas.customer_payments import (
    CustomerInvoiceAdjustmentSummaryData,
    CustomerInvoicePaymentRecordData,
    CustomerPaymentMethodCode,
    CustomerPaymentStatusLiteral,
)

UdhaarEntryTypeLiteral = Literal[
    "INVOICE_DEBIT",
    "PAYMENT_CREDIT",
    "ADJUSTMENT_DEBIT",
    "ADJUSTMENT_CREDIT",
    "REFUND_DEBIT",
    "CHARGEBACK_DEBIT",
]
UdhaarReferenceTypeLiteral = Literal[
    "INVOICE",
    "PAYMENT",
    "ADJUSTMENT",
    "REFUND",
    "DISPUTE",
]


class UdhaarLedgerEntryData(BaseModel):
    """Immutable append-only Udhaar ledger entry with source document metadata."""

    ledger_entry_id: uuid.UUID
    store_id: uuid.UUID
    customer_id: uuid.UUID
    invoice_id: uuid.UUID
    invoice_number: str
    entry_type: UdhaarEntryTypeLiteral
    reference_type: UdhaarReferenceTypeLiteral
    reference_id: uuid.UUID
    reference_label: str | None = None
    payment_mode: CustomerPaymentMethodCode | None = None
    adjustment_reason: str | None = None
    debit_amount: Decimal
    credit_amount: Decimal
    created_by_user_id: uuid.UUID | None = None
    created_at: datetime


class UdhaarCustomerInvoiceDetailData(BaseModel):
    """Invoice-wise authoritative Udhaar summary with verified/pending payments & adjustments."""

    invoice_id: uuid.UUID
    invoice_number: str
    invoice_source: Literal["APP_ORDER", "WALKIN_POS"]
    store_id: uuid.UUID
    customer_id: uuid.UUID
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
    is_immutable: bool = True
    adjustments: list[CustomerInvoiceAdjustmentSummaryData] = Field(default_factory=list)
    payments: list[CustomerInvoicePaymentRecordData] = Field(default_factory=list)
    created_at: datetime


class CustomerUdhaarSummaryData(BaseModel):
    """Authoritative Udhaar ledger summary strictly for one registered mobile-number customer."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    customer_name: str
    mobile_number: str
    currency: Literal["INR"] = "INR"
    total_outstanding_udhaar: Decimal
    outstanding_invoice_count: int = Field(ge=0)
    total_invoice_count: int = Field(ge=0)
    total_excess_credit: Decimal = Decimal("0.00")
    total_debit_entries: Decimal
    total_credit_entries: Decimal
    total_verified_payments: Decimal
    pending_payment_amount: Decimal = Decimal("0.00")
    latest_activity_at: datetime | None = None
    ledger_reconciled: bool = True


class CustomerUdhaarEntriesListData(BaseModel):
    """Paginated chronological ledger statement belonging to the authenticated customer."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    entries: list[UdhaarLedgerEntryData]


class CustomerUdhaarInvoicesListData(BaseModel):
    """Paginated invoice-wise Udhaar details belonging to the authenticated customer."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    invoices: list[UdhaarCustomerInvoiceDetailData]


class ShopkeeperCustomerUdhaarSummaryItemData(BaseModel):
    """Customer row returned in Shopkeeper's Store Udhaar Dashboard."""

    customer_id: uuid.UUID
    customer_name: str
    mobile_number: str
    total_outstanding_udhaar: Decimal
    outstanding_invoice_count: int = Field(ge=0)
    total_invoice_count: int = Field(ge=0)
    total_excess_credit: Decimal = Decimal("0.00")
    total_debit_entries: Decimal
    total_credit_entries: Decimal
    total_verified_payments: Decimal
    pending_payment_amount: Decimal = Decimal("0.00")
    latest_activity_at: datetime | None = None
    ledger_reconciled: bool = True


class ShopkeeperUdhaarDashboardData(BaseModel):
    """Store-isolated Udhaar overview & paginated customer-wise balances for shopkeepers."""

    store_id: uuid.UUID
    currency: Literal["INR"] = "INR"
    total_store_udhaar_outstanding: Decimal
    customers_with_outstanding_count: int = Field(ge=0)
    total_registered_customers_count: int = Field(ge=0)
    total_excess_credit: Decimal = Decimal("0.00")
    customers: list[ShopkeeperCustomerUdhaarSummaryItemData]


class ShopkeeperCustomerUdhaarEntriesListData(BaseModel):
    """Paginated customer ledger entries strictly scoped to the shopkeeper's store."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    customer_name: str
    mobile_number: str
    entries: list[UdhaarLedgerEntryData]


class ShopkeeperCustomerUdhaarInvoicesListData(BaseModel):
    """Paginated customer invoice-wise Udhaar details scoped to the shopkeeper's store."""

    store_id: uuid.UUID
    customer_id: uuid.UUID
    customer_name: str
    mobile_number: str
    invoices: list[UdhaarCustomerInvoiceDetailData]
