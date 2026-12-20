"""add_razorpay_webhook_events

Revision ID: d4f8b21c6e33
Revises: c3e7a19b4d22
Create Date: 2026-12-21 03:46:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "d4f8b21c6e33"
down_revision: Union[str, Sequence[str], None] = "c3e7a19b4d22"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create persistent Razorpay webhook event tracking and audit trail table."""
    op.create_table(
        "razorpay_webhook_events",
        sa.Column("store_id", sa.UUID(), nullable=True),
        sa.Column("payment_id", sa.UUID(), nullable=True),
        sa.Column("provider_event_id", sa.String(length=150), nullable=False),
        sa.Column("event_id_source", sa.String(length=20), nullable=False),
        sa.Column("event_type", sa.String(length=80), nullable=False),
        sa.Column("razorpay_order_id", sa.String(length=100), nullable=True),
        sa.Column("razorpay_payment_id", sa.String(length=100), nullable=True),
        sa.Column("processing_status", sa.String(length=30), nullable=False),
        sa.Column("outcome", sa.String(length=40), nullable=True),
        sa.Column(
            "received_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("processing_started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "retry_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column(
            "max_retries",
            sa.Integer(),
            server_default=sa.text("5"),
            nullable=False,
        ),
        sa.Column("last_error_code", sa.String(length=80), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column(
            "payload_summary_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
        ),
        sa.Column(
            "processing_metadata_json",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "id",
            sa.UUID(),
            server_default=sa.text("uuidv7()"),
            nullable=False,
        ),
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
            "event_id_source IN ('HEADER', 'BODY_HASH')",
            name=op.f("ck_razorpay_webhook_events_id_source_valid"),
        ),
        sa.CheckConstraint(
            "processing_status IN ('RECEIVED', 'PROCESSING', 'PROCESSED', "
            "'IGNORED', 'FAILED_RETRYABLE', 'FAILED_PERMANENT')",
            name=op.f("ck_razorpay_webhook_events_status_valid"),
        ),
        sa.CheckConstraint(
            "retry_count >= 0",
            name=op.f("ck_razorpay_webhook_events_retry_count_non_negative"),
        ),
        sa.CheckConstraint(
            "max_retries >= 0",
            name=op.f("ck_razorpay_webhook_events_max_retries_non_negative"),
        ),
        sa.ForeignKeyConstraint(
            ["payment_id"],
            ["payments.id"],
            name=op.f("fk_razorpay_webhook_events_payment_id_payments"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["store_id"],
            ["stores.id"],
            name=op.f("fk_razorpay_webhook_events_store_id_stores"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_razorpay_webhook_events")),
        sa.UniqueConstraint(
            "provider_event_id",
            name=op.f("uq_razorpay_webhook_events_provider_event_id"),
        ),
    )
    op.create_index(
        op.f("ix_razorpay_webhook_events_store_id"),
        "razorpay_webhook_events",
        ["store_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_razorpay_webhook_events_payment_id"),
        "razorpay_webhook_events",
        ["payment_id"],
        unique=False,
    )
    op.create_index(
        "ix_razorpay_webhook_events_retry_due",
        "razorpay_webhook_events",
        ["processing_status", "next_retry_at"],
        unique=False,
        postgresql_where=sa.text("processing_status = 'FAILED_RETRYABLE'"),
    )
    op.create_index(
        "ix_razorpay_webhook_events_stale_processing",
        "razorpay_webhook_events",
        ["processing_started_at"],
        unique=False,
        postgresql_where=sa.text("processing_status = 'PROCESSING'"),
    )
    op.create_index(
        "ix_razorpay_webhook_events_store_received",
        "razorpay_webhook_events",
        ["store_id", sa.literal_column("received_at DESC")],
        unique=False,
    )
    op.create_index(
        "ix_razorpay_webhook_events_order_id",
        "razorpay_webhook_events",
        ["razorpay_order_id"],
        unique=False,
    )


def downgrade() -> None:
    """Drop persistent Razorpay webhook event tracking table and indexes."""
    op.drop_index(
        "ix_razorpay_webhook_events_order_id",
        table_name="razorpay_webhook_events",
    )
    op.drop_index(
        "ix_razorpay_webhook_events_store_received",
        table_name="razorpay_webhook_events",
    )
    op.drop_index(
        "ix_razorpay_webhook_events_stale_processing",
        table_name="razorpay_webhook_events",
    )
    op.drop_index(
        "ix_razorpay_webhook_events_retry_due",
        table_name="razorpay_webhook_events",
    )
    op.drop_index(
        op.f("ix_razorpay_webhook_events_payment_id"),
        table_name="razorpay_webhook_events",
    )
    op.drop_index(
        op.f("ix_razorpay_webhook_events_store_id"),
        table_name="razorpay_webhook_events",
    )
    op.drop_table("razorpay_webhook_events")
