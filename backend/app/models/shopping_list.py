"""ORM models for Domain 3: Shopping Lists & Wishlists."""

from typing import TYPE_CHECKING
import uuid

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, text
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import (
    Base,
    Quantity,
    StoreOwnedMixin,
    TimestampMixin,
    UUIDPrimaryKeyMixin,
)

if TYPE_CHECKING:
    from app.models.catalog import Customer, Product
    from app.models.store_auth import Store


class ShoppingList(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Customer active shopping list (cart) or saved reusable wishlist."""

    __tablename__ = "shopping_lists"
    __table_args__ = (
        CheckConstraint(
            "list_type IN ('ACTIVE_CART', 'WISHLIST')",
            name="list_type_valid",
        ),
        Index(
            "uq_shopping_lists_active_cart",
            "store_id",
            "customer_id",
            unique=True,
            postgresql_where=text("list_type = 'ACTIVE_CART'"),
        ),
    )

    customer_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("customers.id", ondelete="RESTRICT"),
        nullable=False,
    )
    list_type: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str | None] = mapped_column(String(100), nullable=True)

    store: Mapped["Store"] = relationship(back_populates="shopping_lists")
    customer: Mapped["Customer"] = relationship(back_populates="shopping_lists")
    items: Mapped[list["ShoppingListItem"]] = relationship(
        back_populates="shopping_list",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ShoppingListItem(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Line item inside an active shopping list or saved wishlist."""

    __tablename__ = "shopping_list_items"
    __table_args__ = (
        CheckConstraint(
            "item_type IN ('CATALOG', 'CUSTOM_REQUEST')",
            name="item_type_valid",
        ),
        CheckConstraint("quantity_value > 0", name="quantity_positive"),
        CheckConstraint(
            "(item_type = 'CATALOG' AND product_id IS NOT NULL AND custom_product_name IS NULL) "
            "OR (item_type = 'CUSTOM_REQUEST' AND product_id IS NULL AND custom_product_name IS NOT NULL)",
            name="item_type_payload",
        ),
    )

    shopping_list_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("shopping_lists.id", ondelete="CASCADE"),
        nullable=False,
    )
    item_type: Mapped[str] = mapped_column(String(20), nullable=False)
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("products.id", ondelete="RESTRICT"),
        nullable=True,
    )
    custom_product_name: Mapped[str | None] = mapped_column(String(180), nullable=True)
    quantity_value: Mapped[Quantity] = mapped_column(nullable=False)
    unit_label: Mapped[str] = mapped_column(String(30), nullable=False)
    notes: Mapped[str | None] = mapped_column(String(250), nullable=True)

    store: Mapped["Store"] = relationship(back_populates="shopping_list_items")
    shopping_list: Mapped["ShoppingList"] = relationship(back_populates="items")
    product: Mapped["Product | None"] = relationship(
        back_populates="shopping_list_items"
    )
