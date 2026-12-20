"""ORM models for Domain 1: Store, Identity & Security."""

from typing import TYPE_CHECKING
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
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import (
    Base,
    CreatedAtMixin,
    StoreOwnedMixin,
    TimestampMixin,
    TimestampTZ,
    UUIDPrimaryKeyMixin,
)

if TYPE_CHECKING:
    from app.models.billing import (
        GatewayExpense,
        Invoice,
        InvoiceAdjustment,
        InvoiceAdjustmentAuditLog,
        InvoiceItem,
        OcrSession,
        Payment,
        UdhaarLedgerEntry,
    )
    from app.models.catalog import Category, Customer, Product
    from app.models.notification import (
        FcmDeviceToken,
        Notification,
        NotificationOutbox,
        WhatsappNotificationDelivery,
        WhatsappShareLog,
    )
    from app.models.order import Order, OrderItem
    from app.models.shopping_list import ShoppingList, ShoppingListItem


class Store(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """Root store ownership entity (no self-referencing store_id)."""

    __tablename__ = "stores"

    name_en: Mapped[str] = mapped_column(String(150), nullable=False)
    name_hi: Mapped[str | None] = mapped_column(String(150), nullable=True)
    owner_name: Mapped[str] = mapped_column(String(120), nullable=False)
    phone_number: Mapped[str] = mapped_column(String(20), nullable=False)
    address_line: Mapped[str] = mapped_column(Text, nullable=False)
    opening_hours: Mapped[str | None] = mapped_column(String(150), nullable=True)
    upi_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    upi_display_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    # Relationships (1:N ownership across all 23 dependent domain tables; no delete cascades)
    users: Mapped[list["User"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    user_sessions: Mapped[list["UserSession"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    admin_invitation_codes: Mapped[list["AdminInvitationCode"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    otp_verifications: Mapped[list["OtpVerification"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    customers: Mapped[list["Customer"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    categories: Mapped[list["Category"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    products: Mapped[list["Product"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    shopping_lists: Mapped[list["ShoppingList"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    shopping_list_items: Mapped[list["ShoppingListItem"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    orders: Mapped[list["Order"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    order_items: Mapped[list["OrderItem"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    ocr_sessions: Mapped[list["OcrSession"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    invoices: Mapped[list["Invoice"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    invoice_items: Mapped[list["InvoiceItem"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    invoice_adjustments: Mapped[list["InvoiceAdjustment"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    invoice_adjustment_audit_logs: Mapped[list["InvoiceAdjustmentAuditLog"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    payments: Mapped[list["Payment"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    gateway_expenses: Mapped[list["GatewayExpense"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    udhaar_ledger_entries: Mapped[list["UdhaarLedgerEntry"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    fcm_device_tokens: Mapped[list["FcmDeviceToken"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    notifications: Mapped[list["Notification"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    notification_outbox_entries: Mapped[list["NotificationOutbox"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    whatsapp_share_logs: Mapped[list["WhatsappShareLog"]] = relationship(
        back_populates="store", passive_deletes=True
    )
    whatsapp_notification_deliveries: Mapped[list["WhatsappNotificationDelivery"]] = relationship(
        back_populates="store", passive_deletes=True
    )


class User(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Authentication identity for CUSTOMER and SHOPKEEPER roles."""

    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("store_id", "mobile_number"),
        CheckConstraint("role IN ('CUSTOMER', 'SHOPKEEPER')", name="role_valid"),
        CheckConstraint(
            "preferred_language IN ('en', 'hi')", name="preferred_language_valid"
        ),
    )

    role: Mapped[str] = mapped_column(String(20), nullable=False)
    mobile_number: Mapped[str] = mapped_column(String(20), nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    pin_hash: Mapped[str] = mapped_column(Text, nullable=False)
    preferred_language: Mapped[str] = mapped_column(
        String(5), nullable=False, default="en", server_default=text("'en'")
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    failed_pin_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    pin_locked_until: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    last_login_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    whatsapp_notifications_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    whatsapp_consent_updated_at: Mapped[TimestampTZ | None] = mapped_column(
        nullable=True
    )

    store: Mapped["Store"] = relationship(back_populates="users")
    sessions: Mapped[list["UserSession"]] = relationship(
        back_populates="user", passive_deletes=True
    )
    redeemed_invitation_codes: Mapped[list["AdminInvitationCode"]] = relationship(
        back_populates="used_by_user", passive_deletes=True
    )
    customer_profile: Mapped["Customer | None"] = relationship(
        back_populates="user", uselist=False, passive_deletes=True
    )
    ocr_sessions: Mapped[list["OcrSession"]] = relationship(
        back_populates="created_by_user", passive_deletes=True
    )
    generated_invoices: Mapped[list["Invoice"]] = relationship(
        back_populates="created_by_user", passive_deletes=True
    )
    created_adjustments: Mapped[list["InvoiceAdjustment"]] = relationship(
        back_populates="created_by_user", passive_deletes=True
    )
    adjustment_audit_logs: Mapped[list["InvoiceAdjustmentAuditLog"]] = relationship(
        back_populates="actor_user", passive_deletes=True
    )
    recorded_payments: Mapped[list["Payment"]] = relationship(
        back_populates="recorded_by_user",
        foreign_keys="Payment.recorded_by_user_id",
        passive_deletes=True,
    )
    verified_payments: Mapped[list["Payment"]] = relationship(
        back_populates="verified_by_user",
        foreign_keys="Payment.verified_by_user_id",
        passive_deletes=True,
    )
    created_ledger_entries: Mapped[list["UdhaarLedgerEntry"]] = relationship(
        back_populates="created_by_user", passive_deletes=True
    )
    fcm_device_tokens: Mapped[list["FcmDeviceToken"]] = relationship(
        back_populates="user", passive_deletes=True
    )
    notifications: Mapped[list["Notification"]] = relationship(
        back_populates="recipient_user", passive_deletes=True
    )
    whatsapp_share_logs: Mapped[list["WhatsappShareLog"]] = relationship(
        back_populates="shared_by_user", passive_deletes=True
    )
    whatsapp_notification_deliveries: Mapped[list["WhatsappNotificationDelivery"]] = relationship(
        back_populates="recipient_user", passive_deletes=True
    )


class UserSession(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Rotatable JWT refresh token session for logout and PIN-reset revocation."""

    __tablename__ = "user_sessions"
    __table_args__ = (Index("ix_user_sessions_store_user", "store_id", "user_id"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    refresh_token_hash: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    device_label: Mapped[str | None] = mapped_column(String(100), nullable=True)
    expires_at: Mapped[TimestampTZ] = mapped_column(nullable=False)
    revoked_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="user_sessions")
    user: Mapped["User"] = relationship(back_populates="sessions")


class AdminInvitationCode(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Invitation codes authorizing restricted Shopkeeper account activation."""

    __tablename__ = "admin_invitation_codes"
    __table_args__ = (
        CheckConstraint("target_role = 'SHOPKEEPER'", name="target_role_shopkeeper"),
        CheckConstraint("max_uses >= 1", name="max_uses_positive"),
        CheckConstraint(
            "used_count >= 0 AND used_count <= max_uses", name="used_count_bounds"
        ),
    )

    code_hash: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    target_role: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="SHOPKEEPER",
        server_default=text("'SHOPKEEPER'"),
    )
    max_uses: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default=text("1")
    )
    used_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    expires_at: Mapped[TimestampTZ] = mapped_column(nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    used_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
    )
    used_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="admin_invitation_codes")
    used_by_user: Mapped["User | None"] = relationship(
        back_populates="redeemed_invitation_codes"
    )


class OtpVerification(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """OTP verification records for WhatsApp primary, SMS fallback, and mock dev."""

    __tablename__ = "otp_verifications"
    __table_args__ = (
        CheckConstraint(
            "purpose IN ('REGISTER', 'PIN_RESET', 'SHOPKEEPER_ACTIVATE')",
            name="purpose_valid",
        ),
        CheckConstraint(
            "delivery_channel_used IN ('WHATSAPP', 'SMS', 'MOCK')",
            name="channel_valid",
        ),
        CheckConstraint(
            "delivery_status IN ('SENT', 'FALLBACK_SENT', 'FAILED')",
            name="delivery_status_valid",
        ),
        CheckConstraint("attempt_count >= 0", name="attempt_count_non_negative"),
        Index(
            "ix_otp_verifications_store_mobile_created",
            "store_id",
            "mobile_number",
            "created_at",
        ),
    )

    mobile_number: Mapped[str] = mapped_column(String(20), nullable=False)
    purpose: Mapped[str] = mapped_column(String(30), nullable=False)
    otp_hash: Mapped[str] = mapped_column(Text, nullable=False)
    delivery_channel_used: Mapped[str] = mapped_column(String(20), nullable=False)
    delivery_status: Mapped[str] = mapped_column(String(20), nullable=False)
    attempt_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    max_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=5, server_default=text("5")
    )
    expires_at: Mapped[TimestampTZ] = mapped_column(nullable=False)
    verified_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="otp_verifications")
