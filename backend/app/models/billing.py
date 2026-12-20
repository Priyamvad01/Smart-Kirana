"""ORM models for Domain 5: Billing, Walk-in POS, Adjustments & Udhaar Ledger."""

from decimal import Decimal
from typing import TYPE_CHECKING, Any
import uuid

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    desc,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import (
    Base,
    CreatedAtMixin,
    Money,
    Quantity,
    StoreOwnedMixin,
    TimestampMixin,
    TimestampTZ,
    UUIDPrimaryKeyMixin,
)

if TYPE_CHECKING:
    from app.models.catalog import Customer, Product
    from app.models.notification import WhatsappShareLog
    from app.models.order import Order, OrderItem
    from app.models.store_auth import Store, User


class OcrSession(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Tracks backend open-source OCR extraction & deletion auditability (no raw image bytes)."""

    __tablename__ = "ocr_sessions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('EXTRACTED', 'VERIFIED_BILLED', 'DISCARDED', 'EXPIRED')",
            name="status_valid",
        ),
    )

    created_by_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    extracted_payload_json: Mapped[Any] = mapped_column(JSONB, nullable=False)
    image_deleted_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="ocr_sessions")
    created_by_user: Mapped["User"] = relationship(back_populates="ocr_sessions")
    invoice: Mapped["Invoice | None"] = relationship(
        back_populates="ocr_session", uselist=False, passive_deletes=True
    )


class Invoice(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Immutable original invoice for app-submitted orders and Walk-in POS sales."""

    __tablename__ = "invoices"
    __table_args__ = (
        UniqueConstraint(
            "store_id", "invoice_number", name="uq_invoices_store_id_invoice_number"
        ),
        CheckConstraint(
            "invoice_source IN ('APP_ORDER', 'WALKIN_POS')",
            name="invoice_source_valid",
        ),
        CheckConstraint(
            "(invoice_source = 'APP_ORDER' AND order_id IS NOT NULL AND is_walkin_cash_generic = false) "
            "OR (invoice_source = 'WALKIN_POS' AND order_id IS NULL)",
            name="invoice_source_order_walkin",
        ),
        CheckConstraint("original_total >= 0", name="original_total_non_negative"),
        Index(
            "ix_invoices_store_customer_created",
            "store_id",
            "customer_id",
            desc("created_at"),
        ),
    )

    customer_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="RESTRICT"),
        nullable=False,
    )
    order_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("orders.id", ondelete="RESTRICT"),
        nullable=True,
        unique=True,
    )
    ocr_session_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("ocr_sessions.id", ondelete="RESTRICT"),
        nullable=True,
        unique=True,
    )
    invoice_number: Mapped[str] = mapped_column(String(40), nullable=False)
    invoice_source: Mapped[str] = mapped_column(String(20), nullable=False)
    is_walkin_cash_generic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    original_total: Mapped[Money] = mapped_column(nullable=False)
    created_by_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )

    store: Mapped["Store"] = relationship(back_populates="invoices")
    customer: Mapped["Customer"] = relationship(back_populates="invoices")
    order: Mapped["Order | None"] = relationship(back_populates="invoice")
    ocr_session: Mapped["OcrSession | None"] = relationship(back_populates="invoice")
    created_by_user: Mapped["User"] = relationship(back_populates="generated_invoices")
    items: Mapped[list["InvoiceItem"]] = relationship(
        back_populates="invoice", passive_deletes=True
    )
    adjustments: Mapped[list["InvoiceAdjustment"]] = relationship(
        back_populates="invoice", passive_deletes=True
    )
    adjustment_audit_logs: Mapped[list["InvoiceAdjustmentAuditLog"]] = relationship(
        back_populates="invoice", passive_deletes=True
    )
    payments: Mapped[list["Payment"]] = relationship(
        back_populates="invoice", passive_deletes=True
    )
    udhaar_ledger_entries: Mapped[list["UdhaarLedgerEntry"]] = relationship(
        back_populates="invoice", passive_deletes=True
    )
    whatsapp_share_logs: Mapped[list["WhatsappShareLog"]] = relationship(
        back_populates="invoice", passive_deletes=True
    )


class InvoiceItem(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Immutable line item captured on an original invoice."""

    __tablename__ = "invoice_items"
    __table_args__ = (
        CheckConstraint(
            "item_type IN ('CATALOG', 'CUSTOM_REQUEST', 'WALKIN_ADHOC')",
            name="item_type_valid",
        ),
        CheckConstraint(
            "(item_type = 'CATALOG' AND product_id IS NOT NULL) "
            "OR (item_type IN ('CUSTOM_REQUEST', 'WALKIN_ADHOC') AND product_id IS NULL)",
            name="item_type_product_ref",
        ),
        CheckConstraint("fulfilled_qty > 0", name="fulfilled_qty_positive"),
        CheckConstraint("line_amount >= 0", name="line_amount_non_negative"),
    )

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False,
    )
    order_item_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("order_items.id", ondelete="RESTRICT"),
        nullable=True,
    )
    item_type: Mapped[str] = mapped_column(String(20), nullable=False)
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("products.id", ondelete="RESTRICT"),
        nullable=True,
    )
    description_en: Mapped[str] = mapped_column(String(180), nullable=False)
    description_hi: Mapped[str | None] = mapped_column(String(180), nullable=True)
    fulfilled_qty: Mapped[Quantity] = mapped_column(nullable=False)
    unit_label: Mapped[str] = mapped_column(String(30), nullable=False)
    line_amount: Mapped[Money] = mapped_column(nullable=False)

    store: Mapped["Store"] = relationship(back_populates="invoice_items")
    invoice: Mapped["Invoice"] = relationship(back_populates="items")
    order_item: Mapped["OrderItem | None"] = relationship(back_populates="invoice_item")
    product: Mapped["Product | None"] = relationship(back_populates="invoice_items")


class InvoiceAdjustment(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Credit/Debit Adjustment Note for controlled post-invoice billing corrections."""

    __tablename__ = "invoice_adjustments"
    __table_args__ = (
        UniqueConstraint(
            "store_id",
            "adjustment_number",
            name="uq_invoice_adjustments_store_id_adjustment_number",
        ),
        CheckConstraint(
            "adjustment_type IN ('CREDIT', 'DEBIT')",
            name="adjustment_type_valid",
        ),
        CheckConstraint("amount > 0", name="amount_positive"),
        Index(
            "ix_invoice_adjustments_store_invoice_created",
            "store_id",
            "invoice_id",
            "created_at",
        ),
    )

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False,
    )
    adjustment_number: Mapped[str] = mapped_column(String(40), nullable=False)
    adjustment_type: Mapped[str] = mapped_column(String(10), nullable=False)
    amount: Mapped[Money] = mapped_column(nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    is_walkin_cash_generic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_by_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )

    store: Mapped["Store"] = relationship(back_populates="invoice_adjustments")
    invoice: Mapped["Invoice"] = relationship(back_populates="adjustments")
    created_by_user: Mapped["User"] = relationship(back_populates="created_adjustments")
    audit_logs: Mapped[list["InvoiceAdjustmentAuditLog"]] = relationship(
        back_populates="adjustment", passive_deletes=True
    )


class InvoiceAdjustmentAuditLog(
    UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base
):
    """Immutable audit trail entry for every Credit/Debit Adjustment Note."""

    __tablename__ = "invoice_adjustment_audit_logs"

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False,
    )
    adjustment_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoice_adjustments.id", ondelete="RESTRICT"),
        nullable=False,
    )
    action: Mapped[str] = mapped_column(
        String(40),
        nullable=False,
        default="ADJUSTMENT_CREATED",
        server_default=text("'ADJUSTMENT_CREATED'"),
    )
    actor_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    previous_net_payable: Mapped[Money] = mapped_column(nullable=False)
    new_net_payable: Mapped[Money] = mapped_column(nullable=False)
    adjustment_amount: Mapped[Money] = mapped_column(nullable=False)
    reason_snapshot: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )

    store: Mapped["Store"] = relationship(
        back_populates="invoice_adjustment_audit_logs"
    )
    invoice: Mapped["Invoice"] = relationship(back_populates="adjustment_audit_logs")
    adjustment: Mapped["InvoiceAdjustment"] = relationship(back_populates="audit_logs")
    actor_user: Mapped["User"] = relationship(back_populates="adjustment_audit_logs")


class Payment(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Invoice-allocated Cash, UPI, or Razorpay payment record."""

    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint(
            "payment_mode IN ('CASH', 'UPI', 'RAZORPAY')",
            name="payment_mode_valid",
        ),
        CheckConstraint("amount > 0", name="amount_positive"),
        CheckConstraint(
            "verification_status IN ('PENDING', 'VERIFIED', 'FAILED', 'REJECTED', 'EXPIRED')",
            name="verification_status_valid",
        ),
        CheckConstraint(
            "payment_mode = 'RAZORPAY' OR razorpay_signature_verified = false",
            name="non_razorpay_signature_false",
        ),
        CheckConstraint(
            "payment_mode = 'RAZORPAY' OR verification_status != 'EXPIRED'",
            name="expired_razorpay_only",
        ),
        Index(
            "uq_payments_store_idempotency_key",
            "store_id",
            "idempotency_key",
            unique=True,
            postgresql_where=text("idempotency_key IS NOT NULL"),
        ),
        Index(
            "ix_payments_store_invoice_status",
            "store_id",
            "invoice_id",
            "verification_status",
        ),
        Index(
            "ix_payments_active_razorpay_reservations",
            "store_id",
            "invoice_id",
            "reservation_expires_at",
            postgresql_where=text(
                "payment_mode = 'RAZORPAY' AND verification_status = 'PENDING'"
            ),
        ),
        Index(
            "ix_payments_store_customer_created",
            "store_id",
            "customer_id",
            desc("created_at"),
        ),
    )

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False,
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="RESTRICT"),
        nullable=False,
    )
    payment_mode: Mapped[str] = mapped_column(String(20), nullable=False)
    amount: Mapped[Money] = mapped_column(nullable=False)
    verification_status: Mapped[str] = mapped_column(String(20), nullable=False)
    upi_reference: Mapped[str | None] = mapped_column(String(100), nullable=True)
    razorpay_order_id: Mapped[str | None] = mapped_column(
        String(100), nullable=True, unique=True
    )
    razorpay_payment_id: Mapped[str | None] = mapped_column(
        String(100), nullable=True, unique=True
    )
    razorpay_signature_verified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(100), nullable=True)
    recorded_by_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    verified_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
    )
    verified_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    reservation_expires_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="payments")
    invoice: Mapped["Invoice"] = relationship(back_populates="payments")
    customer: Mapped["Customer"] = relationship(back_populates="payments")
    recorded_by_user: Mapped["User"] = relationship(
        back_populates="recorded_payments",
        foreign_keys=[recorded_by_user_id],
    )
    verified_by_user: Mapped["User | None"] = relationship(
        back_populates="verified_payments",
        foreign_keys=[verified_by_user_id],
    )
    gateway_expense: Mapped["GatewayExpense | None"] = relationship(
        back_populates="payment", uselist=False, passive_deletes=True
    )


class RazorpayWebhookEvent(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Persistent Razorpay webhook event audit log, deduplication guard, and retry tracker."""

    __tablename__ = "razorpay_webhook_events"
    __table_args__ = (
        UniqueConstraint(
            "provider_event_id",
            name="uq_razorpay_webhook_events_provider_event_id",
        ),
        CheckConstraint(
            "event_id_source IN ('HEADER', 'BODY_HASH')",
            name="id_source_valid",
        ),
        CheckConstraint(
            "processing_status IN ('RECEIVED', 'PROCESSING', 'PROCESSED', "
            "'IGNORED', 'FAILED_RETRYABLE', 'FAILED_PERMANENT')",
            name="status_valid",
        ),
        CheckConstraint("retry_count >= 0", name="retry_count_non_negative"),
        CheckConstraint("max_retries >= 0", name="max_retries_non_negative"),
        Index(
            "ix_razorpay_webhook_events_retry_due",
            "processing_status",
            "next_retry_at",
            postgresql_where=text("processing_status = 'FAILED_RETRYABLE'"),
        ),
        Index(
            "ix_razorpay_webhook_events_stale_processing",
            "processing_started_at",
            postgresql_where=text("processing_status = 'PROCESSING'"),
        ),
        Index(
            "ix_razorpay_webhook_events_store_received",
            "store_id",
            desc("received_at"),
        ),
        Index(
            "ix_razorpay_webhook_events_order_id",
            "razorpay_order_id",
        ),
    )

    store_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("stores.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    payment_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("payments.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    provider_event_id: Mapped[str] = mapped_column(String(150), nullable=False)
    event_id_source: Mapped[str] = mapped_column(String(20), nullable=False)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False)
    razorpay_order_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    razorpay_payment_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    processing_status: Mapped[str] = mapped_column(String(30), nullable=False)
    outcome: Mapped[str | None] = mapped_column(String(40), nullable=True)
    received_at: Mapped[TimestampTZ] = mapped_column(
        nullable=False, server_default=func.now()
    )
    processing_started_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    processed_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    next_retry_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    retry_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    max_retries: Mapped[int] = mapped_column(
        Integer, nullable=False, default=5, server_default=text("5")
    )
    last_error_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    payload_summary_json: Mapped[Any] = mapped_column(JSONB, nullable=False)
    processing_metadata_json: Mapped[Any] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )


class GatewayExpense(UUIDPrimaryKeyMixin, StoreOwnedMixin, Base):
    """Razorpay gateway charges recorded separately as shopkeeper business expenses."""

    __tablename__ = "gateway_expenses"
    __table_args__ = (
        CheckConstraint("gross_payment_amount > 0", name="gross_amount_positive"),
        CheckConstraint("gateway_fee_amount >= 0", name="fee_non_negative"),
        CheckConstraint("tax_amount >= 0", name="tax_non_negative"),
        CheckConstraint(
            "total_charge_amount = gateway_fee_amount + tax_amount",
            name="total_charge_matches_sum",
        ),
    )

    payment_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("payments.id", ondelete="RESTRICT"),
        nullable=False,
        unique=True,
    )
    provider: Mapped[str] = mapped_column(
        String(30), nullable=False, default="RAZORPAY", server_default=text("'RAZORPAY'")
    )
    gross_payment_amount: Mapped[Money] = mapped_column(nullable=False)
    gateway_fee_amount: Mapped[Money] = mapped_column(nullable=False)
    tax_amount: Mapped[Money] = mapped_column(nullable=False)
    total_charge_amount: Mapped[Money] = mapped_column(nullable=False)
    settlement_reference: Mapped[str | None] = mapped_column(
        String(100), nullable=True
    )
    recorded_at: Mapped[TimestampTZ] = mapped_column(
        nullable=False, server_default=func.now()
    )

    store: Mapped["Store"] = relationship(back_populates="gateway_expenses")
    payment: Mapped["Payment"] = relationship(back_populates="gateway_expense")


class UdhaarLedgerEntry(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Append-only Udhaar ledger statement strictly for registered mobile-number customers."""

    __tablename__ = "udhaar_ledger_entries"
    __table_args__ = (
        UniqueConstraint(
            "reference_type",
            "reference_id",
            "entry_type",
            name="uq_udhaar_ledger_entries_ref_type_ref_id_entry_type",
        ),
        CheckConstraint(
            "entry_type IN ('INVOICE_DEBIT', 'PAYMENT_CREDIT', 'ADJUSTMENT_DEBIT', "
            "'ADJUSTMENT_CREDIT', 'REFUND_DEBIT', 'CHARGEBACK_DEBIT')",
            name="entry_type_valid",
        ),
        CheckConstraint(
            "reference_type IN ('INVOICE', 'PAYMENT', 'ADJUSTMENT', 'REFUND', 'DISPUTE')",
            name="reference_type_valid",
        ),
        CheckConstraint("debit_amount >= 0", name="debit_non_negative"),
        CheckConstraint("credit_amount >= 0", name="credit_non_negative"),
        CheckConstraint(
            "(debit_amount > 0 AND credit_amount = 0) OR (credit_amount > 0 AND debit_amount = 0)",
            name="single_sided_entry",
        ),
        Index(
            "ix_udhaar_ledger_store_customer_created",
            "store_id",
            "customer_id",
            "created_at",
        ),
    )

    customer_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="RESTRICT"),
        nullable=False,
    )
    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False,
    )
    entry_type: Mapped[str] = mapped_column(String(30), nullable=False)
    reference_type: Mapped[str] = mapped_column(String(20), nullable=False)
    reference_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), nullable=False
    )
    debit_amount: Mapped[Money] = mapped_column(
        nullable=False, default=Decimal("0.00"), server_default=text("0")
    )
    credit_amount: Mapped[Money] = mapped_column(
        nullable=False, default=Decimal("0.00"), server_default=text("0")
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
    )

    store: Mapped["Store"] = relationship(back_populates="udhaar_ledger_entries")
    customer: Mapped["Customer"] = relationship(back_populates="udhaar_ledger_entries")
    invoice: Mapped["Invoice"] = relationship(back_populates="udhaar_ledger_entries")
    created_by_user: Mapped["User | None"] = relationship(
        back_populates="created_ledger_entries"
    )


class RazorpayRefund(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Persistent full/partial refund record linked to a verified Razorpay payment."""

    __tablename__ = "razorpay_refunds"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="amount_paise_positive"),
        CheckConstraint("amount_inr > 0", name="amount_inr_positive"),
        CheckConstraint("currency = 'INR'", name="currency_inr"),
        CheckConstraint(
            "status IN ('PENDING', 'PROCESSED', 'FAILED', 'UNKNOWN')",
            name="status_valid",
        ),
        CheckConstraint("speed IN ('normal')", name="speed_valid"),
        Index(
            "uq_razorpay_refunds_store_idempotency_key",
            "store_id",
            "idempotency_key",
            unique=True,
            postgresql_where=text("idempotency_key IS NOT NULL"),
        ),
        Index(
            "ix_razorpay_refunds_store_payment_status",
            "store_id",
            "payment_id",
            "status",
        ),
    )

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    payment_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("payments.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    razorpay_payment_id: Mapped[str] = mapped_column(String(100), nullable=False)
    razorpay_refund_id: Mapped[str | None] = mapped_column(
        String(100), nullable=True, unique=True
    )
    amount_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    amount_inr: Mapped[Money] = mapped_column(nullable=False)
    currency: Mapped[str] = mapped_column(
        String(10), nullable=False, default="INR", server_default=text("'INR'")
    )
    status: Mapped[str] = mapped_column(String(30), nullable=False)
    speed: Mapped[str] = mapped_column(
        String(20), nullable=False, default="normal", server_default=text("'normal'")
    )
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    idempotency_key: Mapped[str | None] = mapped_column(String(100), nullable=True)
    initiated_by_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    gateway_created_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    last_verified_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    processed_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    last_error_code: Mapped[str | None] = mapped_column(String(80), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)


class RazorpayDispute(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Persistent Razorpay chargeback/dispute record (webhook/read-tracked only)."""

    __tablename__ = "razorpay_disputes"
    __table_args__ = (
        CheckConstraint("amount_paise > 0", name="amount_paise_positive"),
        CheckConstraint("amount_inr > 0", name="amount_inr_positive"),
        CheckConstraint("currency = 'INR'", name="currency_inr"),
        CheckConstraint(
            "status IN ('open', 'under_review', 'won', 'lost', 'closed', 'unknown')",
            name="status_valid",
        ),
        Index(
            "ix_razorpay_disputes_store_status_created",
            "store_id",
            "status",
            desc("created_at"),
        ),
    )

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    payment_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("payments.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    customer_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    razorpay_dispute_id: Mapped[str] = mapped_column(
        String(100), nullable=False, unique=True
    )
    razorpay_payment_id: Mapped[str] = mapped_column(String(100), nullable=False)
    amount_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    amount_inr: Mapped[Money] = mapped_column(nullable=False)
    currency: Mapped[str] = mapped_column(
        String(10), nullable=False, default="INR", server_default=text("'INR'")
    )
    reason_code: Mapped[str | None] = mapped_column(String(100), nullable=True)
    phase: Mapped[str | None] = mapped_column(String(40), nullable=True)
    status: Mapped[str] = mapped_column(String(40), nullable=False)
    raw_gateway_status: Mapped[str | None] = mapped_column(String(60), nullable=True)
    respond_by: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    resolved_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    last_event_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    ledger_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("udhaar_ledger_entries.id", ondelete="RESTRICT"),
        nullable=True,
    )
