"""Service layer for Phase 15–16 Login, JWT Issuance, Refresh Rotation & Server-Side Logout."""

from datetime import datetime, timedelta, timezone
import secrets
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.exceptions import (
    BadRequestException,
    ForbiddenException,
    RateLimitException,
    UnauthorizedException,
)
from app.core.logging import get_logger
from app.models.catalog import Customer
from app.models.store_auth import Store, User, UserSession
from app.schemas.auth import (
    LoginData,
    LoginRequest,
    LogoutData,
    LogoutRequest,
    RefreshTokenData,
    RefreshTokenRequest,
)
from app.services.jwt_service import create_access_token
from app.utils.phone import mask_mobile_number
from app.utils.security import (
    generate_refresh_token_pair,
    parse_refresh_token_session_id,
    run_dummy_pin_verification,
    verify_pin,
    verify_refresh_token_hash,
)

auth_logger = get_logger("auth")

_GENERIC_INVALID_CREDENTIALS_MSG = "Invalid mobile number or PIN."


def verify_active_actor_for_store(
    db: Session,
    *,
    store_id: uuid.UUID,
    user_id: uuid.UUID,
    expected_role: str | None = None,
) -> tuple[Store, User, Customer | None]:
    """Validate active Store, User, role consistency, and Customer profile (no generic walk-in)."""
    store = db.scalar(select(Store).where(Store.id == store_id))
    if store is None or not store.is_active:
        raise ForbiddenException(
            "This account or store is inactive and cannot access this resource.",
            error_code="ACCOUNT_INACTIVE",
        )

    user = db.scalar(
        select(User).where(
            User.id == user_id,
            User.store_id == store.id,
        )
    )
    if user is None:
        raise UnauthorizedException(
            "Authenticated account was not found for this store.",
            error_code="INVALID_ACCESS_TOKEN",
        )
    if expected_role is not None and user.role != expected_role:
        raise UnauthorizedException(
            "Token role does not match account role.",
            error_code="INVALID_ACCESS_TOKEN",
        )
    if not user.is_active:
        raise ForbiddenException(
            "This account is inactive.",
            error_code="ACCOUNT_INACTIVE",
        )

    customer: Customer | None = None
    if user.role == "CUSTOMER":
        customer = db.scalar(
            select(Customer).where(
                Customer.store_id == store.id,
                Customer.user_id == user.id,
                Customer.is_walkin_cash_generic.is_(False),
            )
        )
        if customer is None or not customer.is_active:
            raise ForbiddenException(
                "Customer account is inactive or unauthorized.",
                error_code="ACCOUNT_INACTIVE",
            )
    elif user.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Account role is not authorized.",
            error_code="UNAUTHORIZED_ROLE",
        )

    return store, user, customer


def _resolve_login_store(
    db: Session,
    *,
    store_id: uuid.UUID | None,
    submitted_pin: str,
) -> Store:
    """Resolve the target store while enforcing store isolation and preventing enumeration."""
    if store_id is not None:
        store = db.scalar(select(Store).where(Store.id == store_id))
        if store is None:
            run_dummy_pin_verification(submitted_pin)
            raise UnauthorizedException(
                _GENERIC_INVALID_CREDENTIALS_MSG,
                error_code="INVALID_CREDENTIALS",
            )
        return store

    active_stores = list(
        db.scalars(
            select(Store)
            .where(Store.is_active.is_(True))
            .order_by(Store.created_at.asc())
            .limit(2)
        )
    )
    if len(active_stores) > 1:
        raise BadRequestException(
            "store_id is required when multiple active stores exist.",
            error_code="STORE_ID_REQUIRED",
        )
    if len(active_stores) == 1:
        return active_stores[0]

    # Single-store inactive scenario: allow resolving only if there is unambiguously 1 store row
    # so inactive-store rejection still happens ONLY after PIN verification.
    all_stores = list(
        db.scalars(select(Store).order_by(Store.created_at.asc()).limit(2))
    )
    if len(all_stores) > 1:
        raise BadRequestException(
            "store_id is required when multiple active stores exist.",
            error_code="STORE_ID_REQUIRED",
        )
    if len(all_stores) == 1:
        return all_stores[0]

    run_dummy_pin_verification(submitted_pin)
    raise UnauthorizedException(
        _GENERIC_INVALID_CREDENTIALS_MSG,
        error_code="INVALID_CREDENTIALS",
    )


def authenticate_user_with_pin(
    db: Session,
    *,
    payload: LoginRequest,
    settings: Settings,
) -> LoginData:
    """Authenticate Phone + PIN, create a UserSession, and issue JWT access + refresh tokens."""
    store = _resolve_login_store(
        db,
        store_id=payload.store_id,
        submitted_pin=payload.pin,
    )

    user = db.scalar(
        select(User)
        .where(
            User.store_id == store.id,
            User.mobile_number == payload.mobile_number,
        )
        .with_for_update()
    )
    if user is None:
        run_dummy_pin_verification(payload.pin)
        auth_logger.info(
            "Rejected login attempt for unknown mobile %s in store=%s",
            mask_mobile_number(payload.mobile_number),
            store.id,
        )
        raise UnauthorizedException(
            _GENERIC_INVALID_CREDENTIALS_MSG,
            error_code="INVALID_CREDENTIALS",
        )

    now = datetime.now(timezone.utc)

    # Inactive user or store: verify PIN first so wrong PINs never leak account/store existence.
    if not user.is_active or not store.is_active:
        if not verify_pin(payload.pin, user.pin_hash):
            auth_logger.warning(
                "Failed login attempt with invalid PIN on inactive user=%s store=%s",
                user.id,
                store.id,
            )
            raise UnauthorizedException(
                _GENERIC_INVALID_CREDENTIALS_MSG,
                error_code="INVALID_CREDENTIALS",
            )
        auth_logger.warning(
            "Blocked login for inactive account/store user=%s store=%s user_active=%s store_active=%s",
            user.id,
            store.id,
            user.is_active,
            store.is_active,
        )
        raise ForbiddenException(
            "This account or store is inactive and cannot log in.",
            error_code="ACCOUNT_INACTIVE",
        )

    # Enforce temporary PIN brute-force lockout configured in Settings (ARCH-06).
    if user.pin_locked_until is not None:
        if user.pin_locked_until > now:
            retry_after = max(int((user.pin_locked_until - now).total_seconds()), 1)
            auth_logger.warning(
                "Blocked login during temporary PIN lockout user=%s store=%s retry_after=%s",
                user.id,
                store.id,
                retry_after,
            )
            raise RateLimitException(
                "Too many failed PIN attempts. Please try again later.",
                error_code="PIN_TEMPORARILY_LOCKED",
                retry_after=retry_after,
            )
        user.failed_pin_attempts = 0
        user.pin_locked_until = None

    if not verify_pin(payload.pin, user.pin_hash):
        user.failed_pin_attempts += 1
        if user.failed_pin_attempts >= settings.LOGIN_MAX_FAILED_PIN_ATTEMPTS:
            user.pin_locked_until = now + timedelta(
                minutes=settings.LOGIN_PIN_LOCKOUT_MINUTES
            )
        # Commit failed PIN attempt counter / lockout before raising so dependency rollback preserves it.
        db.commit()
        auth_logger.warning(
            "Rejected login with invalid PIN user=%s store=%s failed_attempts=%s",
            user.id,
            store.id,
            user.failed_pin_attempts,
        )
        raise UnauthorizedException(
            _GENERIC_INVALID_CREDENTIALS_MSG,
            error_code="INVALID_CREDENTIALS",
        )

    customer_id: uuid.UUID | None = None
    if user.role == "CUSTOMER":
        customer = db.scalar(
            select(Customer).where(
                Customer.store_id == store.id,
                Customer.user_id == user.id,
                Customer.is_walkin_cash_generic.is_(False),
            )
        )
        if customer is None or not customer.is_active:
            auth_logger.warning(
                "Blocked login for missing or inactive customer profile user=%s store=%s",
                user.id,
                store.id,
            )
            raise ForbiddenException(
                "Customer account is inactive or unauthorized.",
                error_code="ACCOUNT_INACTIVE",
            )
        customer_id = customer.id
    elif user.role != "SHOPKEEPER":
        auth_logger.warning(
            "Blocked login for unsupported account role user=%s store=%s role=%s",
            user.id,
            store.id,
            user.role,
        )
        raise ForbiddenException(
            "Account role is not authorized to log in.",
            error_code="UNAUTHORIZED_ROLE",
        )

    # Create UserSession with PostgreSQL native uuidv7() primary key, then bind hashed refresh token.
    refresh_expires_delta = timedelta(days=settings.JWT_REFRESH_TOKEN_EXPIRE_DAYS)
    session = UserSession(
        store_id=store.id,
        user_id=user.id,
        refresh_token_hash=f"pending:{secrets.token_hex(16)}",
        device_label=payload.device_label,
        expires_at=now + refresh_expires_delta,
        revoked_at=None,
    )
    db.add(session)
    db.flush()

    raw_refresh_token, refresh_token_hash = generate_refresh_token_pair(session.id)
    session.refresh_token_hash = refresh_token_hash

    access_token, access_expires_in = create_access_token(
        user=user,
        store_id=store.id,
        session_id=session.id,
        settings=settings,
        now=now,
    )

    user.failed_pin_attempts = 0
    user.pin_locked_until = None
    user.last_login_at = now
    db.commit()
    db.refresh(user)

    auth_logger.info(
        "Authenticated role=%s user=%s mobile=%s store=%s session=%s",
        user.role,
        user.id,
        mask_mobile_number(user.mobile_number),
        store.id,
        session.id,
    )

    preferred_lang = "hi" if user.preferred_language == "hi" else "en"
    role_value = "SHOPKEEPER" if user.role == "SHOPKEEPER" else "CUSTOMER"
    return LoginData(
        user_id=user.id,
        customer_id=customer_id,
        store_id=store.id,
        store_name_en=store.name_en,
        role=role_value,
        full_name=user.full_name,
        mobile_number=user.mobile_number,
        preferred_language=preferred_lang,
        is_active=user.is_active,
        last_login_at=now,
        session_id=session.id,
        token_type="Bearer",
        access_token=access_token,
        expires_in=access_expires_in,
        refresh_token=raw_refresh_token,
        refresh_expires_in=int(refresh_expires_delta.total_seconds()),
    )


def refresh_access_token(
    db: Session,
    *,
    payload: RefreshTokenRequest,
    settings: Settings,
) -> RefreshTokenData:
    """Validate & atomically rotate a refresh token with strict replay/reuse detection."""
    session_id = parse_refresh_token_session_id(payload.refresh_token)
    if session_id is None:
        raise UnauthorizedException(
            "Invalid or malformed refresh token.",
            error_code="INVALID_REFRESH_TOKEN",
        )

    session = db.scalar(
        select(UserSession)
        .where(UserSession.id == session_id)
        .with_for_update()
    )
    if session is None:
        raise UnauthorizedException(
            "Refresh session was not found.",
            error_code="INVALID_REFRESH_TOKEN",
        )

    if payload.store_id is not None and session.store_id != payload.store_id:
        auth_logger.warning(
            "Rejected cross-store refresh attempt session=%s session_store=%s requested_store=%s",
            session.id,
            session.store_id,
            payload.store_id,
        )
        raise UnauthorizedException(
            "Refresh token does not belong to this store.",
            error_code="INVALID_REFRESH_TOKEN",
        )

    now = datetime.now(timezone.utc)
    if session.revoked_at is not None:
        auth_logger.warning(
            "Rejected refresh on revoked session=%s user=%s store=%s",
            session.id,
            session.user_id,
            session.store_id,
        )
        raise UnauthorizedException(
            "Refresh session has been revoked. Please log in again.",
            error_code="SESSION_REVOKED",
        )

    # Reuse / replay detection: stale token targets an unrevoked session whose hash already rotated.
    if not verify_refresh_token_hash(payload.refresh_token, session.refresh_token_hash):
        session.revoked_at = now
        db.commit()
        auth_logger.warning(
            "Detected refresh token reuse; revoked session=%s user=%s store=%s",
            session.id,
            session.user_id,
            session.store_id,
        )
        raise UnauthorizedException(
            "Refresh token reuse detected. Session has been revoked; please log in again.",
            error_code="REFRESH_TOKEN_REUSE_DETECTED",
        )

    if session.expires_at <= now:
        session.revoked_at = now
        db.commit()
        auth_logger.info(
            "Expired refresh session=%s user=%s store=%s",
            session.id,
            session.user_id,
            session.store_id,
        )
        raise UnauthorizedException(
            "Refresh token has expired. Please log in again.",
            error_code="REFRESH_TOKEN_EXPIRED",
        )

    try:
        store, user, customer = verify_active_actor_for_store(
            db,
            store_id=session.store_id,
            user_id=session.user_id,
        )
    except (ForbiddenException, UnauthorizedException):
        session.revoked_at = now
        db.commit()
        raise

    # Mandatory rotation: replace refresh_token_hash on every successful refresh.
    refresh_expires_delta = timedelta(days=settings.JWT_REFRESH_TOKEN_EXPIRE_DAYS)
    new_refresh_token, new_refresh_hash = generate_refresh_token_pair(session.id)
    session.refresh_token_hash = new_refresh_hash
    session.expires_at = now + refresh_expires_delta

    access_token, access_expires_in = create_access_token(
        user=user,
        store_id=store.id,
        session_id=session.id,
        settings=settings,
        now=now,
    )
    db.commit()

    auth_logger.info(
        "Rotated refresh token for role=%s user=%s store=%s session=%s",
        user.role,
        user.id,
        store.id,
        session.id,
    )

    role_value = "SHOPKEEPER" if user.role == "SHOPKEEPER" else "CUSTOMER"
    return RefreshTokenData(
        user_id=user.id,
        customer_id=customer.id if customer is not None else None,
        store_id=store.id,
        role=role_value,
        session_id=session.id,
        token_type="Bearer",
        access_token=access_token,
        expires_in=access_expires_in,
        refresh_token=new_refresh_token,
        refresh_expires_in=int(refresh_expires_delta.total_seconds()),
    )


def logout_authenticated_session(
    db: Session,
    *,
    session_id: uuid.UUID,
    user_id: uuid.UUID,
    store_id: uuid.UUID,
    payload: LogoutRequest | None = None,
) -> LogoutData:
    """Revoke the authenticated UserSession in PostgreSQL so access & refresh tokens stop working."""
    session = db.scalar(
        select(UserSession)
        .where(
            UserSession.id == session_id,
            UserSession.user_id == user_id,
            UserSession.store_id == store_id,
        )
        .with_for_update()
    )
    if session is None:
        raise UnauthorizedException(
            "Authentication session was not found.",
            error_code="SESSION_INVALID",
        )

    now = datetime.now(timezone.utc)
    if session.revoked_at is None:
        session.revoked_at = now
        db.commit()

    device_hint = (
        payload.device_label
        if payload and payload.device_label
        else (session.device_label or "unspecified")
    )
    auth_logger.info(
        "Revoked session=%s on server-side logout user=%s store=%s device=%s",
        session.id,
        user_id,
        store_id,
        device_hint,
    )
    return LogoutData(
        session_id=session.id,
        revoked_at=session.revoked_at,
    )
