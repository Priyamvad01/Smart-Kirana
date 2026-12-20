"""add_razorpay_refunds_and_disputes

Revision ID: e5a9c32d7f44
Revises: d4f8b21c6e33
Create Date: 2026-12-21 04:19:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "e5a9c32d7f44"
down_revision: Union[str, Sequence[str], None] = "d4f8b21c6e33"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add razorpay_refunds, razorpay_disputes, and expand Udhaar ledger constraints."""
    op.drop_constraint(
        op.f("ck_udhaar_ledger_entries_entry_type_valid"),
        "udhaar_ledger_entries",
        type_="check",
    )
    op.create_check_constraint(
        op.f("ck_udhaar_ledger_entries_entry_type_valid"),
        "udhaar_ledger_entries",
        "entry_type IN ('INVOICE_DEBIT', 'PAYMENT_CREDIT', 'ADJUSTMENT_DEBIT', "
        "'ADJUSTMENT_CREDIT', 'REFUND_DEBIT', 'CHARGEBACK_DEBIT')",
    )
    op.drop_constraint(
        op.f("ck_udhaar_ledger_entries_reference_type_valid"),
        "udhaar_ledger_entries",
        type_="check",
    )
    op.create_check_constraint(
        op.f("ck_udhaar_ledger_entries_reference_type_valid"),
        "udhaar_ledger_entries",
        "reference_type IN ('INVOICE', 'PAYMENT', 'ADJUSTMENT', 'REFUND', 'DISPUTE')",
    )

    op.create_table(
        "razorpay_refunds",
        sa.Column("invoice_id", sa.UUID(), nullable=False),
        sa.Column("payment_id", sa.UUID(), nullable=False),
        sa.Column("customer_id", sa.UUID(), nullable=False),
        sa.Column("razorpay_payment_id", sa.String(length=100), nullable=False),
        sa.Column("razorpay_refund_id", sa.String(length=100), nullable=True),
        sa.Column("amount_paise", sa.Integer(), nullable=False),
        sa.Column("amount_inr", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column(
            "currency",
            sa.String(length=10),
            server_default=sa.text("'INR'"),
            nullable=False,
        ),
        sa.Column("status", sa.String(length=30), nullable=False),
        sa.Column(
            "speed",
            sa.String(length=20),
            server_default=sa.text("'normal'"),
            nullable=False,
        ),
        sa.Column("reason", sa.String(length=500), nullable=False),
        sa.Column("idempotency_key", sa.String(length=100), nullable=True),
        sa.Column("initiated_by_user_id", sa.UUID(), nullable=False),
        sa.Column("gateway_created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error_code", sa.String(length=80), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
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
            "amount_paise > 0",
            name=op.f("ck_razorpay_refunds_amount_paise_positive"),
        ),
        sa.CheckConstraint(
            "amount_inr > 0",
            name=op.f("ck_razorpay_refunds_amount_inr_positive"),
        ),
        sa.CheckConstraint(
            "currency = 'INR'",
            name=op.f("ck_razorpay_refunds_currency_inr"),
        ),
        sa.CheckConstraint(
            "status IN ('PENDING', 'PROCESSED', 'FAILED', 'UNKNOWN')",
            name=op.f("ck_razorpay_refunds_status_valid"),
        ),
        sa.CheckConstraint(
            "speed IN ('normal')",
            name=op.f("ck_razorpay_refunds_speed_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.id"],
            name=op.f("fk_razorpay_refunds_customer_id_customers"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["initiated_by_user_id"],
            ["users.id"],
            name=op.f("fk_razorpay_refunds_initiated_by_user_id_users"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["invoice_id"],
            ["invoices.id"],
            name=op.f("fk_razorpay_refunds_invoice_id_invoices"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["payment_id"],
            ["payments.id"],
            name=op.f("fk_razorpay_refunds_payment_id_payments"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["store_id"],
            ["stores.id"],
            name=op.f("fk_razorpay_refunds_store_id_stores"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_razorpay_refunds")),
        sa.UniqueConstraint(
            "razorpay_refund_id",
            name=op.f("uq_razorpay_refunds_razorpay_refund_id"),
        ),
    )
    op.create_index(
        op.f("ix_razorpay_refunds_store_id"),
        "razorpay_refunds",
        ["store_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_razorpay_refunds_invoice_id"),
        "razorpay_refunds",
        ["invoice_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_razorpay_refunds_payment_id"),
        "razorpay_refunds",
        ["payment_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_razorpay_refunds_customer_id"),
        "razorpay_refunds",
        ["customer_id"],
        unique=False,
    )
    op.create_index(
        "uq_razorpay_refunds_store_idempotency_key",
        "razorpay_refunds",
        ["store_id", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
    )
    op.create_index(
        "ix_razorpay_refunds_store_payment_status",
        "razorpay_refunds",
        ["store_id", "payment_id", "status"],
        unique=False,
    )

    op.create_table(
        "razorpay_disputes",
        sa.Column("invoice_id", sa.UUID(), nullable=False),
        sa.Column("payment_id", sa.UUID(), nullable=False),
        sa.Column("customer_id", sa.UUID(), nullable=False),
        sa.Column("razorpay_dispute_id", sa.String(length=100), nullable=False),
        sa.Column("razorpay_payment_id", sa.String(length=100), nullable=False),
        sa.Column("amount_paise", sa.Integer(), nullable=False),
        sa.Column("amount_inr", sa.Numeric(precision=12, scale=2), nullable=False),
        sa.Column(
            "currency",
            sa.String(length=10),
            server_default=sa.text("'INR'"),
            nullable=False,
        ),
        sa.Column("reason_code", sa.String(length=100), nullable=True),
        sa.Column("phase", sa.String(length=40), nullable=True),
        sa.Column("status", sa.String(length=40), nullable=False),
        sa.Column("raw_gateway_status", sa.String(length=60), nullable=True),
        sa.Column("respond_by", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_event_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ledger_entry_id", sa.UUID(), nullable=True),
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
            "amount_paise > 0",
            name=op.f("ck_razorpay_disputes_amount_paise_positive"),
        ),
        sa.CheckConstraint(
            "amount_inr > 0",
            name=op.f("ck_razorpay_disputes_amount_inr_positive"),
        ),
        sa.CheckConstraint(
            "currency = 'INR'",
            name=op.f("ck_razorpay_disputes_currency_inr"),
        ),
        sa.CheckConstraint(
            "status IN ('open', 'under_review', 'won', 'lost', 'closed', 'unknown')",
            name=op.f("ck_razorpay_disputes_status_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.id"],
            name=op.f("fk_razorpay_disputes_customer_id_customers"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["invoice_id"],
            ["invoices.id"],
            name=op.f("fk_razorpay_disputes_invoice_id_invoices"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["ledger_entry_id"],
            ["udhaar_ledger_entries.id"],
            name=op.f("fk_razorpay_disputes_ledger_entry_id_udhaar_ledger_entries"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["payment_id"],
            ["payments.id"],
            name=op.f("fk_razorpay_disputes_payment_id_payments"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["store_id"],
            ["stores.id"],
            name=op.f("fk_razorpay_disputes_store_id_stores"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_razorpay_disputes")),
        sa.UniqueConstraint(
            "razorpay_dispute_id",
            name=op.f("uq_razorpay_disputes_razorpay_dispute_id"),
        ),
    )
    op.create_index(
        op.f("ix_razorpay_disputes_store_id"),
        "razorpay_disputes",
        ["store_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_razorpay_disputes_invoice_id"),
        "razorpay_disputes",
        ["invoice_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_razorpay_disputes_payment_id"),
        "razorpay_disputes",
        ["payment_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_razorpay_disputes_customer_id"),
        "razorpay_disputes",
        ["customer_id"],
        unique=False,
    )
    op.create_index(
        "ix_razorpay_disputes_store_status_created",
        "razorpay_disputes",
        ["store_id", "status", sa.literal_column("created_at DESC")],
        unique=False,
    )


def downgrade() -> None:
    """Drop razorpay_disputes, razorpay_refunds, and restore Udhaar ledger constraints."""
    op.drop_index("ix_razorpay_disputes_store_status_created", table_name="razorpay_disputes")
    op.drop_index(op.f("ix_razorpay_disputes_customer_id"), table_name="razorpay_disputes")
    op.drop_index(op.f("ix_razorpay_disputes_payment_id"), table_name="razorpay_disputes")
    op.drop_index(op.f("ix_razorpay_disputes_invoice_id"), table_name="razorpay_disputes")
    op.drop_index(op.f("ix_razorpay_disputes_store_id"), table_name="razorpay_disputes")
    op.drop_table("razorpay_disputes")

    op.drop_index("ix_razorpay_refunds_store_payment_status", table_name="razorpay_refunds")
    op.drop_index("uq_razorpay_refunds_store_idempotency_key", table_name="razorpay_refunds")
    op.drop_index(op.f("ix_razorpay_refunds_customer_id"), table_name="razorpay_refunds")
    op.drop_index(op.f("ix_razorpay_refunds_payment_id"), table_name="razorpay_refunds")
    op.drop_index(op.f("ix_razorpay_refunds_invoice_id"), table_name="razorpay_refunds")
    op.drop_index(op.f("ix_razorpay_refunds_store_id"), table_name="razorpay_refunds")
    op.drop_table("razorpay_refunds")

    op.drop_constraint(
        op.f("ck_udhaar_ledger_entries_reference_type_valid"),
        "udhaar_ledger_entries",
        type_="check",
    )
    op.create_check_constraint(
        op.f("ck_udhaar_ledger_entries_reference_type_valid"),
        "udhaar_ledger_entries",
        "reference_type IN ('INVOICE', 'PAYMENT', 'ADJUSTMENT')",
    )
    op.drop_constraint(
        op.f("ck_udhaar_ledger_entries_entry_type_valid"),
        "udhaar_ledger_entries",
        type_="check",
    )
    op.create_check_constraint(
        op.f("ck_udhaar_ledger_entries_entry_type_valid"),
        "udhaar_ledger_entries",
        "entry_type IN ('INVOICE_DEBIT', 'PAYMENT_CREDIT', 'ADJUSTMENT_DEBIT', 'ADJUSTMENT_CREDIT')",
    )
