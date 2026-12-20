"""Service layer for Phase 18 Customer Profile Retrieval & Updates with DB store isolation."""

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ForbiddenException
from app.core.logging import get_logger
from app.models.catalog import Customer
from app.models.store_auth import Store, User
from app.schemas.customer_profile import (
    CustomerProfileData,
    CustomerProfileUpdateRequest,
    CustomerStoreInfoData,
)
from app.services.rbac import ActorIdentity, apply_store_scope

profile_logger = get_logger("customer_profile")


def _build_profile_response(
    *,
    user: User,
    customer: Customer,
    store: Store,
) -> CustomerProfileData:
    preferred_lang = "hi" if user.preferred_language == "hi" else "en"
    return CustomerProfileData(
        user_id=user.id,
        customer_id=customer.id,
        store_id=store.id,
        role="CUSTOMER",
        full_name=customer.full_name,
        mobile_number=user.mobile_number,
        preferred_language=preferred_lang,
        whatsapp_notifications_enabled=bool(user.whatsapp_notifications_enabled),
        whatsapp_consent_updated_at=user.whatsapp_consent_updated_at,
        is_active=user.is_active and customer.is_active,
        created_at=customer.created_at,
        updated_at=customer.updated_at,
        store=CustomerStoreInfoData(
            store_id=store.id,
            name_en=store.name_en,
            name_hi=store.name_hi,
            phone_number=store.phone_number,
            address_line=store.address_line,
            opening_hours=store.opening_hours,
            is_active=store.is_active,
        ),
    )


def _load_owned_customer_records(
    db: Session,
    *,
    actor: ActorIdentity,
    lock_for_update: bool = False,
) -> tuple[User, Customer, Store]:
    """Fetch store-isolated User, Customer, and Store rows bound strictly to the caller."""
    if actor.role != "CUSTOMER" or actor.customer_id is None:
        raise ForbiddenException(
            "Customer account is inactive or unauthorized.",
            error_code="ACCOUNT_INACTIVE",
        )

    store_stmt = select(Store).where(
        Store.id == actor.store_id,
        Store.is_active.is_(True),
    )
    user_stmt = apply_store_scope(select(User), User, store_id=actor.store_id).where(
        User.id == actor.user_id,
        User.role == "CUSTOMER",
        User.is_active.is_(True),
    )
    customer_stmt = apply_store_scope(
        select(Customer), Customer, store_id=actor.store_id
    ).where(
        Customer.id == actor.customer_id,
        Customer.user_id == actor.user_id,
        Customer.is_walkin_cash_generic.is_(False),
        Customer.is_active.is_(True),
    )

    if lock_for_update:
        user_stmt = user_stmt.with_for_update()
        customer_stmt = customer_stmt.with_for_update()

    store = db.scalar(store_stmt)
    user = db.scalar(user_stmt)
    customer = db.scalar(customer_stmt)

    if store is None or user is None or customer is None:
        raise ForbiddenException(
            "Customer account or store is inactive or unavailable.",
            error_code="ACCOUNT_INACTIVE",
        )
    return user, customer, store


def get_customer_profile(
    db: Session,
    *,
    actor: ActorIdentity,
) -> CustomerProfileData:
    """Return the authenticated customer's own profile and store contact details."""
    user, customer, store = _load_owned_customer_records(
        db,
        actor=actor,
        lock_for_update=False,
    )
    return _build_profile_response(user=user, customer=customer, store=store)


def update_customer_profile(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: CustomerProfileUpdateRequest,
) -> CustomerProfileData:
    """Update only permitted profile fields (full_name, preferred_language) atomically."""
    user, customer, store = _load_owned_customer_records(
        db,
        actor=actor,
        lock_for_update=True,
    )

    updated_fields: list[str] = []
    if payload.full_name is not None:
        user.full_name = payload.full_name
        customer.full_name = payload.full_name
        updated_fields.append("full_name")

    if payload.preferred_language is not None:
        user.preferred_language = payload.preferred_language
        updated_fields.append("preferred_language")

    if payload.whatsapp_notifications_enabled is not None:
        user.whatsapp_notifications_enabled = payload.whatsapp_notifications_enabled
        user.whatsapp_consent_updated_at = datetime.now(UTC)
        updated_fields.append("whatsapp_notifications_enabled")

    db.commit()
    db.refresh(user)
    db.refresh(customer)

    profile_logger.info(
        "Updated customer profile user=%s customer=%s store=%s fields=%s",
        user.id,
        customer.id,
        store.id,
        ",".join(updated_fields),
    )
    return _build_profile_response(user=user, customer=customer, store=store)
