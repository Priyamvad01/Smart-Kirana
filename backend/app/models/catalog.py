"""ORM models for Domain 2: Customer & Bilingual Catalog."""

from typing import TYPE_CHECKING
import uuid

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import (
    Base,
    Money,
    StoreOwnedMixin,
    TimestampMixin,
    UUIDPrimaryKeyMixin,
)

if TYPE_CHECKING:
    from app.models.billing import Invoice, InvoiceItem, Payment, UdhaarLedgerEntry
    from app.models.order import Order, OrderItem
    from app.models.shopping_list import ShoppingList, ShoppingListItem
    from app.models.store_auth import Store, User


class Customer(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Per-mobile-number customer profile or single generic Walk-in Cash Customer per store."""

    __tablename__ = "customers"
    __table_args__ = (
        CheckConstraint(
            "(is_walkin_cash_generic = true AND mobile_number IS NULL AND user_id IS NULL) "
            "OR (is_walkin_cash_generic = false AND mobile_number IS NOT NULL)",
            name="walkin_or_registered_identity",
        ),
        Index(
            "uq_customers_store_mobile",
            "store_id",
            "mobile_number",
            unique=True,
            postgresql_where=text("is_walkin_cash_generic = false"),
        ),
        Index(
            "uq_customers_generic_walkin",
            "store_id",
            unique=True,
            postgresql_where=text("is_walkin_cash_generic = true"),
        ),
        Index("ix_customers_store_mobile", "store_id", "mobile_number"),
        Index("ix_customers_store_full_name", "store_id", "full_name"),
    )

    user_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
        unique=True,
    )
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    mobile_number: Mapped[str | None] = mapped_column(String(20), nullable=True)
    is_walkin_cash_generic: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    identification_note: Mapped[str | None] = mapped_column(
        String(200), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    store: Mapped["Store"] = relationship(back_populates="customers")
    user: Mapped["User | None"] = relationship(back_populates="customer_profile")
    shopping_lists: Mapped[list["ShoppingList"]] = relationship(
        back_populates="customer", passive_deletes=True
    )
    orders: Mapped[list["Order"]] = relationship(
        back_populates="customer", passive_deletes=True
    )
    invoices: Mapped[list["Invoice"]] = relationship(
        back_populates="customer", passive_deletes=True
    )
    payments: Mapped[list["Payment"]] = relationship(
        back_populates="customer", passive_deletes=True
    )
    udhaar_ledger_entries: Mapped[list["UdhaarLedgerEntry"]] = relationship(
        back_populates="customer", passive_deletes=True
    )


class Category(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Bilingual product category (9 initial seeded + future shopkeeper categories)."""

    __tablename__ = "categories"
    __table_args__ = (
        UniqueConstraint("store_id", "name_en", name="uq_categories_store_id_name_en"),
    )

    name_en: Mapped[str] = mapped_column(String(100), nullable=False)
    name_hi: Mapped[str] = mapped_column(String(100), nullable=False)
    sort_order: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    is_system_seeded: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    store: Mapped["Store"] = relationship(back_populates="categories")
    products: Mapped[list["Product"]] = relationship(
        back_populates="category", passive_deletes=True
    )


class Product(UUIDPrimaryKeyMixin, StoreOwnedMixin, TimestampMixin, Base):
    """Official bilingual store catalog item (no image URLs; reference price shopkeeper-only)."""

    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint(
            "internal_reference_price IS NULL OR internal_reference_price >= 0",
            name="internal_reference_price_non_negative",
        ),
        Index(
            "ix_products_store_cat_active_avail",
            "store_id",
            "category_id",
            "is_active",
            "is_available",
        ),
        # DB-04 approved PostgreSQL pg_trgm GIN indexes for Hindi/English partial search
        Index(
            "ix_products_name_en_trgm",
            "name_en",
            postgresql_using="gin",
            postgresql_ops={"name_en": "gin_trgm_ops"},
        ),
        Index(
            "ix_products_name_hi_trgm",
            "name_hi",
            postgresql_using="gin",
            postgresql_ops={"name_hi": "gin_trgm_ops"},
        ),
    )

    category_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("categories.id", ondelete="RESTRICT"),
        nullable=False,
    )
    name_en: Mapped[str] = mapped_column(String(150), nullable=False)
    name_hi: Mapped[str] = mapped_column(String(150), nullable=False)
    default_unit: Mapped[str] = mapped_column(String(30), nullable=False)
    internal_reference_price: Mapped[Money | None] = mapped_column(nullable=True)
    is_available: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    store: Mapped["Store"] = relationship(back_populates="products")
    category: Mapped["Category"] = relationship(back_populates="products")
    shopping_list_items: Mapped[list["ShoppingListItem"]] = relationship(
        back_populates="product", passive_deletes=True
    )
    order_items: Mapped[list["OrderItem"]] = relationship(
        back_populates="product", passive_deletes=True
    )
    invoice_items: Mapped[list["InvoiceItem"]] = relationship(
        back_populates="product", passive_deletes=True
    )
