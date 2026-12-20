"""add_whatsapp_consent_and_deliveries

Revision ID: a94c2f3e8d10
Revises: 713410bd5b63
Create Date: 2026-12-20 18:55:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "a94c2f3e8d10"
down_revision: Union[str, Sequence[str], None] = "713410bd5b63"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add explicit user WhatsApp opt-in consent fields and delivery tracking table."""
    op.add_column(
        "users",
        sa.Column(
            "whatsapp_notifications_enabled",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "whatsapp_consent_updated_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
    )

    op.create_table(
        "whatsapp_notification_deliveries",
        sa.Column("notification_id", sa.UUID(), nullable=False),
        sa.Column("recipient_user_id", sa.UUID(), nullable=False),
        sa.Column("event_type", sa.String(length=40), nullable=False),
        sa.Column("template_name", sa.String(length=100), nullable=False),
        sa.Column("template_language", sa.String(length=10), nullable=False),
        sa.Column(
            "payload_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
        ),
        sa.Column(
            "provider_name",
            sa.String(length=30),
            server_default=sa.text("'MOCK'"),
            nullable=False,
        ),
        sa.Column("provider_message_id", sa.String(length=150), nullable=True),
        sa.Column(
            "delivery_status",
            sa.String(length=25),
            server_default=sa.text("'PENDING'"),
            nullable=False,
        ),
        sa.Column(
            "attempt_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column(
            "next_retry_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=True,
        ),
        sa.Column("last_error_category", sa.String(length=60), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column(
            "provider_metadata_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("failed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "id",
            sa.UUID(),
            server_default=sa.text("uuidv7()"),
            nullable=False,
        ),
        sa.Column("store_id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "attempt_count >= 0",
            name=op.f(
                "ck_whatsapp_notification_deliveries_attempt_count_non_negative"
            ),
        ),
        sa.CheckConstraint(
            "delivery_status IN ('PENDING', 'PROCESSING', 'ACCEPTED', 'DELIVERED', "
            "'READ', 'FAILED_RETRYABLE', 'FAILED_PERMANENT', 'SKIPPED')",
            name=op.f("ck_whatsapp_notification_deliveries_delivery_status_valid"),
        ),
        sa.CheckConstraint(
            "event_type IN ('NEW_ORDER', 'INVOICE_GENERATED', 'PAYMENT_RECORDED')",
            name=op.f("ck_whatsapp_notification_deliveries_event_type_valid"),
        ),
        sa.CheckConstraint(
            "provider_name IN ('MOCK', 'META_CLOUD_API')",
            name=op.f("ck_whatsapp_notification_deliveries_provider_name_valid"),
        ),
        sa.CheckConstraint(
            "template_language IN ('en', 'hi')",
            name=op.f("ck_whatsapp_notification_deliveries_template_language_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["notification_id"],
            ["notifications.id"],
            name=op.f(
                "fk_whatsapp_notification_deliveries_notification_id_notifications"
            ),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["recipient_user_id"],
            ["users.id"],
            name=op.f("fk_whatsapp_notification_deliveries_recipient_user_id_users"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["store_id"],
            ["stores.id"],
            name=op.f("fk_whatsapp_notification_deliveries_store_id_stores"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint(
            "id", name=op.f("pk_whatsapp_notification_deliveries")
        ),
        sa.UniqueConstraint(
            "notification_id",
            name=op.f("uq_whatsapp_notification_deliveries_notification_id"),
        ),
    )

    op.create_index(
        op.f("ix_whatsapp_notification_deliveries_store_id"),
        "whatsapp_notification_deliveries",
        ["store_id"],
        unique=False,
    )
    op.create_index(
        "uq_whatsapp_deliveries_provider_msg_id",
        "whatsapp_notification_deliveries",
        ["provider_message_id"],
        unique=True,
        postgresql_where=sa.text("provider_message_id IS NOT NULL"),
    )
    op.create_index(
        "ix_whatsapp_deliveries_due_retry",
        "whatsapp_notification_deliveries",
        ["next_retry_at"],
        unique=False,
        postgresql_where=sa.text(
            "delivery_status IN ('PENDING', 'FAILED_RETRYABLE')"
        ),
    )
    op.create_index(
        "ix_whatsapp_deliveries_store_recipient",
        "whatsapp_notification_deliveries",
        ["store_id", "recipient_user_id", sa.literal_column("created_at DESC")],
        unique=False,
    )


def downgrade() -> None:
    """Remove WhatsApp notification delivery tracking table and user consent columns."""
    op.drop_index(
        "ix_whatsapp_deliveries_store_recipient",
        table_name="whatsapp_notification_deliveries",
    )
    op.drop_index(
        "ix_whatsapp_deliveries_due_retry",
        table_name="whatsapp_notification_deliveries",
    )
    op.drop_index(
        "uq_whatsapp_deliveries_provider_msg_id",
        table_name="whatsapp_notification_deliveries",
    )
    op.drop_index(
        op.f("ix_whatsapp_notification_deliveries_store_id"),
        table_name="whatsapp_notification_deliveries",
    )
    op.drop_table("whatsapp_notification_deliveries")
    op.drop_column("users", "whatsapp_consent_updated_at")
    op.drop_column("users", "whatsapp_notifications_enabled")
