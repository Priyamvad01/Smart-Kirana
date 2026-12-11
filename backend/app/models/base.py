"""SQLAlchemy 2.x declarative base, PostgreSQL naming conventions, and shared ORM mixins."""

from datetime import datetime
from decimal import Decimal
from typing import Annotated
import uuid

from sqlalchemy import DateTime, ForeignKey, MetaData, Numeric, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# Deterministic PostgreSQL constraint and index naming convention (used by Alembic in Phase 9)
NAMING_CONVENTION: dict[str, str] = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

Money = Annotated[Decimal, mapped_column(Numeric(12, 2))]
Quantity = Annotated[Decimal, mapped_column(Numeric(10, 3))]
TimestampTZ = Annotated[datetime, mapped_column(DateTime(timezone=True))]
JsonDict = Annotated[dict[str, object], mapped_column(JSONB)]


class Base(DeclarativeBase):
    """Shared declarative base for all 24 Smart Kirana PostgreSQL ORM models."""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)
    type_annotation_map = {
        uuid.UUID: PGUUID(as_uuid=True),
        Decimal: Numeric(12, 2),
        datetime: DateTime(timezone=True),
        dict: JSONB,
    }


class UUIDPrimaryKeyMixin:
    """Provides a PostgreSQL 19 native uuidv7() primary key per approved DB-01 strategy."""

    id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        primary_key=True,
        server_default=text("uuidv7()"),
    )


class CreatedAtMixin:
    """Provides an immutable UTC creation timestamp."""

    created_at: Mapped[TimestampTZ] = mapped_column(
        nullable=False,
        server_default=func.now(),
    )


class TimestampMixin(CreatedAtMixin):
    """Provides UTC created_at and updated_at timestamps."""

    updated_at: Mapped[TimestampTZ] = mapped_column(
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class StoreOwnedMixin:
    """Provides strict store ownership foreign key referencing root stores(id)."""

    store_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("stores.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
