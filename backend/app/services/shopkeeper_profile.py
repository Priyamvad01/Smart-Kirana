"""Service layer for Phase 19 Shopkeeper Profile & Store Information Management."""

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.exceptions import BusinessRuleException, ForbiddenException
from app.core.logging import get_logger
from app.models.store_auth import Store, User
from app.schemas.shopkeeper_profile import (
    ShopkeeperProfileData,
    ShopkeeperProfileUpdateRequest,
    ShopkeeperStoreInfoData,
    ShopkeeperStoreUpdateRequest,
)
from app.services.rbac import ActorIdentity, apply_store_scope

shopkeeper_profile_logger = get_logger("shopkeeper_profile")
_DEV_PLACEHOLDER_PREFIX = "[DEV PLACEHOLDER]"


def _build_store_info(store: Store) -> ShopkeeperStoreInfoData:
    return ShopkeeperStoreInfoData(
        store_id=store.id,
        name_en=store.name_en,
        name_hi=store.name_hi,
        owner_name=store.owner_name,
        phone_number=store.phone_number,
        address_line=store.address_line,
        opening_hours=store.opening_hours,
        upi_id=store.upi_id,
        upi_display_name=store.upi_display_name,
        is_active=store.is_active,
        created_at=store.created_at,
        updated_at=store.updated_at,
    )


def _build_shopkeeper_profile(
    *,
    user: User,
    store: Store,
) -> ShopkeeperProfileData:
    preferred_lang = "hi" if user.preferred_language == "hi" else "en"
    return ShopkeeperProfileData(
        user_id=user.id,
        store_id=store.id,
        role="SHOPKEEPER",
        full_name=user.full_name,
        mobile_number=user.mobile_number,
        preferred_language=preferred_lang,
        whatsapp_notifications_enabled=bool(user.whatsapp_notifications_enabled),
        whatsapp_consent_updated_at=user.whatsapp_consent_updated_at,
        is_active=user.is_active,
        created_at=user.created_at,
        updated_at=user.updated_at,
        store=_build_store_info(store),
    )


def _load_shopkeeper_records(
    db: Session,
    *,
    actor: ActorIdentity,
    lock_user: bool = False,
    lock_store: bool = False,
) -> tuple[User, Store]:
    """Load store-isolated active SHOPKEEPER user and owning Store strictly by actor claims."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store_stmt = select(Store).where(
        Store.id == actor.store_id,
        Store.is_active.is_(True),
    )
    user_stmt = apply_store_scope(select(User), User, store_id=actor.store_id).where(
        User.id == actor.user_id,
        User.role == "SHOPKEEPER",
        User.is_active.is_(True),
    )
    if lock_store:
        store_stmt = store_stmt.with_for_update()
    if lock_user:
        user_stmt = user_stmt.with_for_update()

    store = db.scalar(store_stmt)
    user = db.scalar(user_stmt)
    if store is None or user is None:
        raise ForbiddenException(
            "Shopkeeper account or store is inactive or unavailable.",
            error_code="ACCOUNT_INACTIVE",
        )
    return user, store


def get_shopkeeper_profile(
    db: Session,
    *,
    actor: ActorIdentity,
) -> ShopkeeperProfileData:
    """Return the authenticated shopkeeper's profile and linked store information."""
    user, store = _load_shopkeeper_records(db, actor=actor)
    return _build_shopkeeper_profile(user=user, store=store)


def update_shopkeeper_profile(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: ShopkeeperProfileUpdateRequest,
) -> ShopkeeperProfileData:
    """Update only permitted shopkeeper user profile fields (full_name, preferred_language)."""
    user, store = _load_shopkeeper_records(db, actor=actor, lock_user=True)

    updated_fields: list[str] = []
    if payload.full_name is not None:
        user.full_name = payload.full_name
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

    shopkeeper_profile_logger.info(
        "Updated shopkeeper profile user=%s store=%s fields=%s",
        user.id,
        store.id,
        ",".join(updated_fields),
    )
    return _build_shopkeeper_profile(user=user, store=store)


def get_shopkeeper_store(
    db: Session,
    *,
    actor: ActorIdentity,
) -> ShopkeeperStoreInfoData:
    """Return the authenticated shopkeeper's store information strictly scoped to actor.store_id."""
    _, store = _load_shopkeeper_records(db, actor=actor)
    return _build_store_info(store)


def update_shopkeeper_store(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: ShopkeeperStoreUpdateRequest,
    settings: Settings,
) -> ShopkeeperStoreInfoData:
    """Update permitted Store fields strictly for the authenticated shopkeeper's own store."""
    user, store = _load_shopkeeper_records(db, actor=actor, lock_store=True)

    if settings.ENVIRONMENT == "production":
        effective_address = payload.address_line or store.address_line
        if effective_address.startswith(_DEV_PLACEHOLDER_PREFIX):
            raise BusinessRuleException(
                "Development placeholder store address cannot be used in production.",
                error_code="PRODUCTION_STORE_DETAILS_REQUIRED",
            )

    updated_fields: list[str] = []
    editable_fields = (
        "name_en",
        "name_hi",
        "phone_number",
        "address_line",
        "opening_hours",
        "upi_id",
        "upi_display_name",
    )
    for field_name in editable_fields:
        if field_name in payload.model_fields_set:
            setattr(store, field_name, getattr(payload, field_name))
            updated_fields.append(field_name)

    db.commit()
    db.refresh(store)

    shopkeeper_profile_logger.info(
        "Updated shopkeeper store info user=%s store=%s fields=%s",
        user.id,
        store.id,
        ",".join(updated_fields),
    )
    return _build_store_info(store)
