"""Role-based authorization, ownership checks, and store-scoped database queries (Phase 17)."""

from typing import Any, Protocol
import uuid

from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.core.exceptions import (
    BadRequestException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.catalog import Customer
from app.models.store_auth import Store, User

rbac_logger = get_logger("rbac")


class ActorIdentity(Protocol):
    """Structural protocol satisfied by AuthenticatedActor without circular API imports."""

    @property
    def user_id(self) -> uuid.UUID: ...

    @property
    def store_id(self) -> uuid.UUID: ...

    @property
    def customer_id(self) -> uuid.UUID | None: ...

    @property
    def role(self) -> str: ...


def ensure_store_scope(
    actor: ActorIdentity,
    target_store_id: uuid.UUID,
) -> uuid.UUID:
    """Verify that a requested store_id matches the authenticated actor's bound store_id."""
    if target_store_id != actor.store_id:
        rbac_logger.warning(
            "Blocked cross-store access role=%s user=%s actor_store=%s target_store=%s",
            actor.role,
            actor.user_id,
            actor.store_id,
            target_store_id,
        )
        raise ForbiddenException(
            "Cross-store access is forbidden.",
            error_code="CROSS_STORE_ACCESS_FORBIDDEN",
        )
    return actor.store_id


def ensure_customer_ownership(
    actor: ActorIdentity,
    *,
    resource_store_id: uuid.UUID,
    resource_customer_id: uuid.UUID | None = None,
    resource_user_id: uuid.UUID | None = None,
) -> None:
    """Enforce store isolation and ensure a CUSTOMER actor accesses only their own resources."""
    ensure_store_scope(actor, resource_store_id)
    if actor.role != "CUSTOMER":
        return

    if actor.customer_id is None:
        raise ForbiddenException(
            "Customer account is inactive or unauthorized.",
            error_code="ACCOUNT_INACTIVE",
        )
    if resource_customer_id is not None and resource_customer_id != actor.customer_id:
        rbac_logger.warning(
            "Blocked cross-customer resource access user=%s store=%s actor_customer=%s target_customer=%s",
            actor.user_id,
            actor.store_id,
            actor.customer_id,
            resource_customer_id,
        )
        raise ForbiddenException(
            "Customers can access only their own resources.",
            error_code="RESOURCE_ACCESS_FORBIDDEN",
        )
    if resource_user_id is not None and resource_user_id != actor.user_id:
        rbac_logger.warning(
            "Blocked cross-user resource access user=%s store=%s target_user=%s",
            actor.user_id,
            actor.store_id,
            resource_user_id,
        )
        raise ForbiddenException(
            "Customers can access only their own resources.",
            error_code="RESOURCE_ACCESS_FORBIDDEN",
        )


def apply_store_scope(
    stmt: Select[Any],
    model_cls: Any,
    *,
    store_id: uuid.UUID,
) -> Select[Any]:
    """Attach mandatory store_id isolation predicate to a SQLAlchemy SELECT query."""
    return stmt.where(model_cls.store_id == store_id)


def get_store_scoped_customer(
    db: Session,
    *,
    actor: ActorIdentity,
    target_customer_id: uuid.UUID | None = None,
    target_store_id: uuid.UUID | None = None,
) -> Customer:
    """Resolve a store-isolated Customer record enforcing both role ownership and DB query scope."""
    if target_store_id is not None:
        ensure_store_scope(actor, target_store_id)

    if actor.role == "CUSTOMER":
        if target_customer_id is not None:
            ensure_customer_ownership(
                actor,
                resource_store_id=actor.store_id,
                resource_customer_id=target_customer_id,
            )
        if actor.customer_id is None:
            raise ForbiddenException(
                "Customer account is inactive or unauthorized.",
                error_code="ACCOUNT_INACTIVE",
            )
        stmt = apply_store_scope(select(Customer), Customer, store_id=actor.store_id).where(
            Customer.id == actor.customer_id,
            Customer.user_id == actor.user_id,
            Customer.is_walkin_cash_generic.is_(False),
            Customer.is_active.is_(True),
        )
        customer = db.scalar(stmt)
        if customer is None:
            raise ForbiddenException(
                "Customer account is inactive or unauthorized.",
                error_code="ACCOUNT_INACTIVE",
            )
        return customer

    if target_customer_id is None:
        raise BadRequestException(
            "target_customer_id is required when querying a customer as Shopkeeper.",
            error_code="CUSTOMER_ID_REQUIRED",
        )

    stmt = apply_store_scope(select(Customer), Customer, store_id=actor.store_id).where(
        Customer.id == target_customer_id,
        Customer.is_walkin_cash_generic.is_(False),
    )
    customer = db.scalar(stmt)
    if customer is None:
        raise NotFoundException(
            "Customer was not found in this store.",
            error_code="CUSTOMER_NOT_FOUND",
        )
    return customer


def get_store_scoped_shopkeeper_context(
    db: Session,
    *,
    actor: ActorIdentity,
    target_store_id: uuid.UUID | None = None,
) -> tuple[Store, User]:
    """Load the Shopkeeper's Store and User strictly filtered by authenticated actor.store_id."""
    if target_store_id is not None:
        ensure_store_scope(actor, target_store_id)

    store = db.scalar(
        select(Store).where(
            Store.id == actor.store_id,
            Store.is_active.is_(True),
        )
    )
    user = db.scalar(
        apply_store_scope(select(User), User, store_id=actor.store_id).where(
            User.id == actor.user_id,
            User.role == "SHOPKEEPER",
            User.is_active.is_(True),
        )
    )
    if store is None or user is None:
        raise ForbiddenException(
            "Shopkeeper account or store is inactive.",
            error_code="ACCOUNT_INACTIVE",
        )
    return store, user
