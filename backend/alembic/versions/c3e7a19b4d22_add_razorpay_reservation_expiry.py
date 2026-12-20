"""add_razorpay_reservation_expiry

Revision ID: c3e7a19b4d22
Revises: a94c2f3e8d10
Create Date: 2026-12-21 03:15:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "c3e7a19b4d22"
down_revision: Union[str, Sequence[str], None] = "a94c2f3e8d10"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add Razorpay pending-order reservation expiry timestamp, EXPIRED status, and partial index."""
    op.add_column(
        "payments",
        sa.Column("reservation_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.drop_constraint(
        op.f("ck_payments_verification_status_valid"),
        "payments",
        type_="check",
    )
    op.create_check_constraint(
        op.f("ck_payments_verification_status_valid"),
        "payments",
        "verification_status IN ('PENDING', 'VERIFIED', 'FAILED', 'REJECTED', 'EXPIRED')",
    )
    op.create_check_constraint(
        op.f("ck_payments_expired_razorpay_only"),
        "payments",
        "payment_mode = 'RAZORPAY' OR verification_status != 'EXPIRED'",
    )
    op.create_index(
        "ix_payments_active_razorpay_reservations",
        "payments",
        ["store_id", "invoice_id", "reservation_expires_at"],
        unique=False,
        postgresql_where=sa.text(
            "payment_mode = 'RAZORPAY' AND verification_status = 'PENDING'"
        ),
    )


def downgrade() -> None:
    """Remove Razorpay reservation expiry column, EXPIRED status constraint, and partial index."""
    op.drop_index(
        "ix_payments_active_razorpay_reservations",
        table_name="payments",
    )
    op.drop_constraint(
        op.f("ck_payments_expired_razorpay_only"),
        "payments",
        type_="check",
    )
    # Revert any EXPIRED rows back to FAILED before restoring the 4-state check constraint.
    op.execute(
        sa.text(
            "UPDATE payments SET verification_status = 'FAILED' WHERE verification_status = 'EXPIRED'"
        )
    )
    op.drop_constraint(
        op.f("ck_payments_verification_status_valid"),
        "payments",
        type_="check",
    )
    op.create_check_constraint(
        op.f("ck_payments_verification_status_valid"),
        "payments",
        "verification_status IN ('PENDING', 'VERIFIED', 'FAILED', 'REJECTED')",
    )
    op.drop_column("payments", "reservation_expires_at")
