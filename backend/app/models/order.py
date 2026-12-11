"""ORM models for Domain 4: Orders (no order status or pickup-tracking columns)."""

from typing import TYPE_CHECKING
import uuid

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    desc,
    text,
)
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
    from app.models.billing import Invoice, InvoiceItem
    from app.models.catalog import Customer, Product
    from app.models.store_auth import Store


class Order(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """App-submitted customer order (strictly tracks unread & pre-invoice cancellation only)."""

    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint(
            "store_id", "order_number", name="uq_orders_store_id_order_number"
        ),
        Index(
            "ix_orders_store_unread_dashboard",
            "store_id",
            "is_read",
            "is_cancelled",
            desc("created_at"),
        ),
        Index(
            "ix_orders_store_customer_created",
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
    order_number: Mapped[str] = mapped_column(String(40), nullable=False)
    is_read: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    read_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)
    is_cancelled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    cancelled_at: Mapped[TimestampTZ | None] = mapped_column(nullable=True)

    store: Mapped["Store"] = relationship(back_populates="orders")
    customer: Mapped["Customer"] = relationship(back_populates="orders")
    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order", passive_deletes=True
    )
    invoice: Mapped["Invoice | None"] = relationship(
        back_populates="order", uselist=False, passive_deletes=True
    )


class OrderItem(UUIDPrimaryKeyMixin, StoreOwnedMixin, CreatedAtMixin, Base):
    """Order line snapshot with shopkeeper review fields and manual line amount."""

    __tablename__ = "order_items"
    __table_args__ = (
        CheckConstraint(
            "item_type IN ('CATALOG', 'CUSTOM_REQUEST')",
            name="item_type_valid",
        ),
        CheckConstraint("requested_qty > 0", name="requested_qty_positive"),
        CheckConstraint(
            "fulfilled_qty IS NULL OR fulfilled_qty >= 0",
            name="fulfilled_qty_non_negative",
        ),
        CheckConstraint(
            "manual_line_amount IS NULL OR manual_line_amount >= 0",
            name="manual_line_amount_non_negative",
        ),
        CheckConstraint(
            "(item_type = 'CATALOG' AND product_id IS NOT NULL) "
            "OR (item_type = 'CUSTOM_REQUEST' AND product_id IS NULL)",
            name="item_type_product_ref",
        ),
    )

    order_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("orders.id", ondelete="RESTRICT"),
        nullable=False,
    )
    item_type: Mapped[str] = mapped_column(String(20), nullable=False)
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("products.id", ondelete="RESTRICT"),
        nullable=True,
    )
    item_name_en_snapshot: Mapped[str] = mapped_column(String(180), nullable=False)
    item_name_hi_snapshot: Mapped[str | None] = mapped_column(
        String(180), nullable=True
    )
    requested_qty: Mapped[Quantity] = mapped_column(nullable=False)
    requested_unit: Mapped[str] = mapped_column(String(30), nullable=False)
    fulfilled_qty: Mapped[Quantity | None] = mapped_column(nullable=True)
    fulfilled_unit: Mapped[str | None] = mapped_column(String(30), nullable=True)
    is_available: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    manual_line_amount: Mapped[Money | None] = mapped_column(nullable=True)
    notes: Mapped[str | None] = mapped_column(String(250), nullable=True)

    store: Mapped["Store"] = relationship(back_populates="order_items")
    order: Mapped["Order"] = relationship(back_populates="items")
    product: Mapped["Product | None"] = relationship(back_populates="order_items")
    invoice_item: Mapped["InvoiceItem | None"] = relationship(
        back_populates="order_item", uselist=False, passive_deletes=True
    )
