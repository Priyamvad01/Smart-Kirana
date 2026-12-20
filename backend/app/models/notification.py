"""ORM models for Domain 6: Notifications, Transactional Outbox & WhatsApp Sharing."""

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
    StoreOwnedMixin,
    TimestampMixin,
    TimestampTZ,
    UUIDPrimaryKeyMixin,
)

if TYPE_CHECKING:
    from app.models.billing import Invoice
    from app.models.store_auth import Store, User


class FcmDeviceToken(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Android Firebase Cloud Messaging device token registry."""

    __tablename__ = "fcm_device_tokens"
    __table_args__ = (
        UniqueConstraint(
            "store_id", "fcm_token", name="uq_fcm_device_tokens_store_id_fcm_token"
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    fcm_token: Mapped[str] = mapped_column(Text, nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    last_seen_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="fcm_device_tokens")
    user: Mapped["User"] = relationship(back_populates="fcm_device_tokens")


class Notification(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Bilingual in-app Notification Center record."""

    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint(
            "notification_type IN ('NEW_ORDER', 'INVOICE_GENERATED', 'PAYMENT_RECORDED')",
            name="notification_type_valid",
        ),
        CheckConstraint(
            "reference_type IN ('ORDER', 'INVOICE', 'PAYMENT')",
            name="reference_type_valid",
        ),
        Index(
            "ix_notifications_store_recipient_unread",
            "store_id",
            "recipient_user_id",
            "is_read",
            desc("created_at"),
        ),
    )

    recipient_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    notification_type: Mapped[str] = mapped_column(String(30), nullable=False)
    reference_type: Mapped[str] = mapped_column(String(20), nullable=False)
    reference_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), nullable=False
    )
    title_en: Mapped[str] = mapped_column(String(200), nullable=False)
    title_hi: Mapped[str] = mapped_column(String(200), nullable=False)
    body_en: Mapped[str] = mapped_column(Text, nullable=False)
    body_hi: Mapped[str] = mapped_column(Text, nullable=False)
    is_read: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    read_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="notifications")
    recipient_user: Mapped["User"] = relationship(back_populates="notifications")
    outbox_entry: Mapped["NotificationOutbox | None"] = relationship(
        back_populates="notification", uselist=False, passive_deletes=True
    )
    whatsapp_delivery: Mapped["WhatsappNotificationDelivery | None"] = relationship(
        back_populates="notification", uselist=False, passive_deletes=True
    )


class NotificationOutbox(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Durable transactional outbox guaranteeing zero lost FCM push events."""

    __tablename__ = "notification_outbox"
    __table_args__ = (
        CheckConstraint(
            "delivery_status IN ('PENDING', 'SENT', 'FAILED', 'FAILED_PERMANENT')",
            name="delivery_status_valid",
        ),
        CheckConstraint("retry_count >= 0", name="retry_count_non_negative"),
        Index(
            "ix_notification_outbox_pending_retry",
            "next_retry_at",
            postgresql_where=text("delivery_status IN ('PENDING', 'FAILED')"),
        ),
    )

    notification_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("notifications.id", ondelete="RESTRICT"),
        nullable=False,
        unique=True,
    )
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    delivery_status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="PENDING",
        server_default=text("'PENDING'"),
    )
    retry_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    next_retry_at: Mapped[TimestampTZ | None] = mapped_column(
        nullable=True, server_default=func.now()
    )
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    sent_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="notification_outbox_entries")
    notification: Mapped["Notification"] = relationship(back_populates="outbox_entry")


class WhatsappShareLog(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Audit log of invoice PDF/summary shares via Android Share or future Cloud API."""

    __tablename__ = "whatsapp_share_logs"
    __table_args__ = (
        CheckConstraint(
            "channel IN ('ANDROID_SHARE', 'CLOUD_API')",
            name="channel_valid",
        ),
    )

    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="RESTRICT"),
        nullable=False,
    )
    channel: Mapped[str] = mapped_column(String(20), nullable=False)
    recipient_mobile: Mapped[str | None] = mapped_column(String(20), nullable=True)
    shared_by_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    delivery_status: Mapped[str] = mapped_column(String(20), nullable=False)

    store: Mapped["Store"] = relationship(back_populates="whatsapp_share_logs")
    invoice: Mapped["Invoice"] = relationship(back_populates="whatsapp_share_logs")
    shared_by_user: Mapped["User"] = relationship(back_populates="whatsapp_share_logs")


class WhatsappNotificationDelivery(
    UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base
):
    """Per-notification WhatsApp Cloud API delivery attempt & webhook status record (Phase 63)."""

    __tablename__ = "whatsapp_notification_deliveries"
    __table_args__ = (
        CheckConstraint(
            "event_type IN ('NEW_ORDER', 'INVOICE_GENERATED', 'PAYMENT_RECORDED')",
            name="event_type_valid",
        ),
        CheckConstraint(
            "template_language IN ('en', 'hi')",
            name="template_language_valid",
        ),
        CheckConstraint(
            "provider_name IN ('MOCK', 'META_CLOUD_API')",
            name="provider_name_valid",
        ),
        CheckConstraint(
            "delivery_status IN ('PENDING', 'PROCESSING', 'ACCEPTED', 'DELIVERED', 'READ', "
            "'FAILED_RETRYABLE', 'FAILED_PERMANENT', 'SKIPPED')",
            name="delivery_status_valid",
        ),
        CheckConstraint("attempt_count >= 0", name="attempt_count_non_negative"),
        Index(
            "uq_whatsapp_deliveries_provider_msg_id",
            "provider_message_id",
            unique=True,
            postgresql_where=text("provider_message_id IS NOT NULL"),
        ),
        Index(
            "ix_whatsapp_deliveries_due_retry",
            "next_retry_at",
            postgresql_where=text("delivery_status IN ('PENDING', 'FAILED_RETRYABLE')"),
        ),
        Index(
            "ix_whatsapp_deliveries_store_recipient",
            "store_id",
            "recipient_user_id",
            desc("created_at"),
        ),
    )

    notification_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("notifications.id", ondelete="RESTRICT"),
        nullable=False,
        unique=True,
    )
    recipient_user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    template_name: Mapped[str] = mapped_column(String(100), nullable=False)
    template_language: Mapped[str] = mapped_column(String(10), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    provider_name: Mapped[str] = mapped_column(
        String(30), nullable=False, default="MOCK", server_default=text("'MOCK'")
    )
    provider_message_id: Mapped[str | None] = mapped_column(String(150), nullable=True)
    delivery_status: Mapped[str] = mapped_column(
        String(25),
        nullable=False,
        default="PENDING",
        server_default=text("'PENDING'"),
    )
    attempt_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    next_retry_at: Mapped[TimestampTZ | None] = mapped_column(
        nullable=True, server_default=func.now()
    )
    last_error_category: Mapped[str | None] = mapped_column(String(60), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    provider_metadata_json: Mapped[dict[str, Any] | None] = mapped_column(
        JSONB, nullable=True
    )
    accepted_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    delivered_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    read_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    failed_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="whatsapp_notification_deliveries")
    notification: Mapped["Notification"] = relationship(back_populates="whatsapp_delivery")
    recipient_user: Mapped["User"] = relationship(
        back_populates="whatsapp_notification_deliveries"
    )
