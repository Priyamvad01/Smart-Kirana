"""Service layer for Phase 61 FCM Device Token registration, rotation, and deactivation."""

from datetime import UTC, datetime
import uuid

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.exceptions import (
    ConflictException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.notification import FcmDeviceToken
from app.models.store_auth import Store
from app.schemas.fcm import (
    FcmDeviceTokenRegisterRequest,
    FcmDeviceTokenStatusData,
    mask_fcm_token,
)
from app.services.rbac import ActorIdentity, apply_store_scope

fcm_tokens_logger = get_logger("fcm_tokens")


def _to_token_status_data(
    token_row: FcmDeviceToken,
    *,
    role: str,
) -> FcmDeviceTokenStatusData:
    normalized_role = "SHOPKEEPER" if role == "SHOPKEEPER" else "CUSTOMER"
    return FcmDeviceTokenStatusData(
        token_id=token_row.id,
        store_id=token_row.store_id,
        user_id=token_row.user_id,
        role=normalized_role,
        fcm_token_masked=mask_fcm_token(token_row.fcm_token),
        is_active=token_row.is_active,
        last_seen_at=token_row.last_seen_at,
        created_at=token_row.created_at,
        updated_at=token_row.updated_at,
    )


def _assert_actor_store_active(db: Session, *, actor: ActorIdentity) -> Store:
    store = db.scalar(
        select(Store).where(Store.id == actor.store_id, Store.is_active.is_(True))
    )
    if store is None:
        raise NotFoundException(
            "Active store was not found.",
            error_code="STORE_NOT_FOUND",
        )
    return store


def register_fcm_device_token(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: FcmDeviceTokenRegisterRequest,
) -> tuple[FcmDeviceTokenStatusData, bool]:
    """Register or refresh an authenticated user's Android FCM device token inside store_id.

    Returns (status_data, created_new_record). Never trusts client user_id/store_id and
    never logs or exposes full FCM tokens.
    """
    _assert_actor_store_active(db, actor=actor)
    now_utc = datetime.now(UTC)

    try:
        # Handle seamless FCM token refresh by deactivating the superseded token owned by actor.
        if (
            payload.previous_fcm_token is not None
            and payload.previous_fcm_token != payload.fcm_token
        ):
            db.execute(
                update(FcmDeviceToken)
                .where(
                    FcmDeviceToken.store_id == actor.store_id,
                    FcmDeviceToken.user_id == actor.user_id,
                    FcmDeviceToken.fcm_token == payload.previous_fcm_token,
                    FcmDeviceToken.is_active.is_(True),
                )
                .values(is_active=False, updated_at=now_utc)
            )

        existing = db.scalar(
            apply_store_scope(select(FcmDeviceToken), FcmDeviceToken, store_id=actor.store_id)
            .where(FcmDeviceToken.fcm_token == payload.fcm_token)
            .with_for_update()
        )

        created = False
        if existing is not None:
            if existing.user_id != actor.user_id:
                if existing.is_active:
                    raise ConflictException(
                        "Device token is already registered to another user account.",
                        error_code="FCM_TOKEN_OWNED_BY_OTHER_USER",
                    )
                existing.user_id = actor.user_id
            existing.is_active = True
            existing.last_seen_at = now_utc
            token_row = existing
        else:
            token_row = FcmDeviceToken(
                store_id=actor.store_id,
                user_id=actor.user_id,
                fcm_token=payload.fcm_token,
                is_active=True,
                last_seen_at=now_utc,
            )
            db.add(token_row)
            created = True

        db.commit()
    except ConflictException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        # Handle concurrent same-user duplicate registration idempotently.
        race_row = db.scalar(
            apply_store_scope(select(FcmDeviceToken), FcmDeviceToken, store_id=actor.store_id)
            .where(FcmDeviceToken.fcm_token == payload.fcm_token)
            .with_for_update()
        )
        if race_row is None:
            raise ConflictException(
                "Could not register device token due to a concurrent update.",
                error_code="FCM_TOKEN_CONFLICT",
            ) from exc
        if race_row.user_id != actor.user_id and race_row.is_active:
            raise ConflictException(
                "Device token is already registered to another user account.",
                error_code="FCM_TOKEN_OWNED_BY_OTHER_USER",
            ) from exc
        race_row.user_id = actor.user_id
        race_row.is_active = True
        race_row.last_seen_at = now_utc
        db.commit()
        token_row = race_row
        created = False
    except SQLAlchemyError:
        db.rollback()
        fcm_tokens_logger.exception(
            "Database failure registering FCM token store=%s user=%s",
            actor.store_id,
            actor.user_id,
        )
        raise

    db.refresh(token_row)
    fcm_tokens_logger.info(
        "%s FCM device token token_id=%s store=%s user=%s role=%s suffix=%s",
        "Registered" if created else "Refreshed",
        token_row.id,
        actor.store_id,
        actor.user_id,
        actor.role,
        mask_fcm_token(token_row.fcm_token),
    )
    return _to_token_status_data(token_row, role=actor.role), created


def unregister_fcm_device_token(
    db: Session,
    *,
    actor: ActorIdentity,
    fcm_token: str,
) -> FcmDeviceTokenStatusData:
    """Deactivate one registered FCM device token owned strictly by actor."""
    _assert_actor_store_active(db, actor=actor)
    cleaned_token = fcm_token.strip()

    existing = db.scalar(
        apply_store_scope(select(FcmDeviceToken), FcmDeviceToken, store_id=actor.store_id)
        .where(FcmDeviceToken.fcm_token == cleaned_token)
        .with_for_update()
    )
    if existing is None:
        raise NotFoundException(
            "Device token was not found.",
            error_code="FCM_TOKEN_NOT_FOUND",
        )
    if existing.user_id != actor.user_id:
        fcm_tokens_logger.warning(
            "Blocked cross-user FCM token unregister store=%s actor=%s owner=%s token_id=%s",
            actor.store_id,
            actor.user_id,
            existing.user_id,
            existing.id,
        )
        raise ForbiddenException(
            "You do not have permission to deactivate this device token.",
            error_code="FCM_TOKEN_FORBIDDEN",
        )

    if existing.is_active:
        existing.is_active = False
        db.commit()
        db.refresh(existing)

    fcm_tokens_logger.info(
        "Deactivated FCM device token token_id=%s store=%s user=%s suffix=%s",
        existing.id,
        actor.store_id,
        actor.user_id,
        mask_fcm_token(existing.fcm_token),
    )
    return _to_token_status_data(existing, role=actor.role)


def deactivate_invalid_fcm_tokens(
    db: Session,
    *,
    store_id: uuid.UUID,
    token_ids: list[uuid.UUID],
) -> int:
    """Mark permanently invalid or unregistered FCM tokens inactive inside active session."""
    if not token_ids:
        return 0
    now_utc = datetime.now(UTC)
    result = db.execute(
        update(FcmDeviceToken)
        .where(
            FcmDeviceToken.store_id == store_id,
            FcmDeviceToken.id.in_(token_ids),
            FcmDeviceToken.is_active.is_(True),
        )
        .values(is_active=False, updated_at=now_utc)
    )
    return int(result.rowcount or 0)
