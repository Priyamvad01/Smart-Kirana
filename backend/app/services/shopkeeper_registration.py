"""Service layer for Phase 14 Shopkeeper Registration, Account Setup & Local Bootstrap."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import uuid

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import ConfigurationError, Settings
from app.core.exceptions import (
    BadRequestException,
    BusinessRuleException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.catalog import Customer
from app.models.store_auth import AdminInvitationCode, Store, User
from app.schemas.shopkeeper_registration import (
    ShopkeeperRegistrationData,
    ShopkeeperRegistrationOtpData,
    ShopkeeperRegistrationOtpRequest,
    ShopkeeperRegistrationRequest,
)
from app.services.otp_delivery import (
    OtpDeliveryService,
    create_and_dispatch_otp,
    lock_latest_otp_row,
    verify_locked_otp_row,
)
from app.utils.phone import mask_mobile_number
from app.utils.security import (
    generate_invitation_code,
    hash_invitation_code,
    hash_pin,
)

shopkeeper_auth_logger = get_logger("shopkeeper_registration")

ORIGINAL_STORE_NAME_EN = "Smart Kirana"
_SHOPKEEPER_OTP_PURPOSE = "SHOPKEEPER_ACTIVATE"
_DEV_PLACEHOLDER_PREFIX = "[DEV PLACEHOLDER]"
_DEV_PLACEHOLDER_OWNER = "[DEV PLACEHOLDER] Pending Shopkeeper Setup"
_DEV_PLACEHOLDER_PHONE = "+910000000000"
_DEV_PLACEHOLDER_ADDRESS = (
    "[DEV PLACEHOLDER] Local development store address (pending real shopkeeper setup)"
)
_DEV_PLACEHOLDER_HOURS = "[DEV PLACEHOLDER] Local development hours"


@dataclass(frozen=True, slots=True)
class LocalBootstrapResult:
    """Outcome of the strictly local store + one-time invitation code bootstrap."""

    store_id: uuid.UUID
    store_name_en: str
    store_created: bool
    invitation_id: uuid.UUID
    plaintext_invitation_code: str
    expires_at: datetime


def bootstrap_local_store_invitation(
    db: Session,
    *,
    settings: Settings,
    expires_hours: int = 24,
) -> LocalBootstrapResult:
    """Create the 'Smart Kirana' store shell (idempotently) and one single-use AdminInvitationCode.

    Strictly restricted to ENVIRONMENT=local so staging/production cannot auto-provision stores
    or generate unauthenticated admin invitation codes.
    """
    if settings.ENVIRONMENT != "local":
        raise ConfigurationError(
            "Local shopkeeper invitation bootstrap is strictly permitted only when ENVIRONMENT=local."
        )
    if expires_hours < 1 or expires_hours > 168:
        raise BadRequestException(
            "expires_hours must be between 1 and 168 hours.",
            error_code="INVALID_EXPIRY_WINDOW",
        )

    store = db.scalar(
        select(Store).where(Store.name_en == ORIGINAL_STORE_NAME_EN).limit(1)
    )
    store_created = False
    if store is None:
        store = Store(
            name_en=ORIGINAL_STORE_NAME_EN,
            name_hi=None,
            owner_name=_DEV_PLACEHOLDER_OWNER,
            phone_number=_DEV_PLACEHOLDER_PHONE,
            address_line=_DEV_PLACEHOLDER_ADDRESS,
            opening_hours=_DEV_PLACEHOLDER_HOURS,
            is_active=True,
        )
        db.add(store)
        db.flush()
        store_created = True

    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(hours=expires_hours)
    plain_code = generate_invitation_code()
    invitation = AdminInvitationCode(
        store_id=store.id,
        code_hash=hash_invitation_code(plain_code),
        target_role="SHOPKEEPER",
        max_uses=1,
        used_count=0,
        expires_at=expires_at,
        is_active=True,
    )
    db.add(invitation)
    db.commit()
    db.refresh(store)
    db.refresh(invitation)

    shopkeeper_auth_logger.info(
        "Issued local AdminInvitationCode invitation_id=%s store_id=%s store_created=%s",
        invitation.id,
        store.id,
        store_created,
    )

    return LocalBootstrapResult(
        store_id=store.id,
        store_name_en=store.name_en,
        store_created=store_created,
        invitation_id=invitation.id,
        plaintext_invitation_code=plain_code,
        expires_at=expires_at,
    )


def _get_active_store(
    db: Session,
    *,
    store_id: uuid.UUID,
    for_update: bool = False,
) -> Store:
    """Fetch an active Store row or raise NotFoundException."""
    stmt = select(Store).where(Store.id == store_id, Store.is_active.is_(True))
    if for_update:
        stmt = stmt.with_for_update()
    store = db.scalar(stmt)
    if store is None:
        raise NotFoundException("Active store was not found.")
    return store


def _get_valid_invitation_code(
    db: Session,
    *,
    store_id: uuid.UUID,
    raw_invitation_code: str,
    for_update: bool = False,
) -> AdminInvitationCode:
    """Validate and optionally row-lock an authorized SHOPKEEPER AdminInvitationCode."""
    code_digest = hash_invitation_code(raw_invitation_code)
    stmt = select(AdminInvitationCode).where(
        AdminInvitationCode.store_id == store_id,
        AdminInvitationCode.code_hash == code_digest,
    )
    if for_update:
        stmt = stmt.with_for_update()

    invitation = db.scalar(stmt)
    if (
        invitation is None
        or not invitation.is_active
        or invitation.target_role != "SHOPKEEPER"
    ):
        raise ForbiddenException(
            "Invalid or unauthorized Admin Invitation Code.",
            error_code="INVALID_INVITATION_CODE",
        )

    now = datetime.now(timezone.utc)
    if invitation.used_count >= invitation.max_uses:
        raise ConflictException(
            "This Admin Invitation Code has already been used.",
            error_code="INVITATION_CODE_ALREADY_USED",
        )
    if invitation.expires_at <= now:
        raise ForbiddenException(
            "This Admin Invitation Code has expired.",
            error_code="INVITATION_CODE_EXPIRED",
        )
    return invitation


def _check_shopkeeper_eligibility(
    db: Session,
    *,
    store_id: uuid.UUID,
    mobile_number: str,
) -> None:
    """Block duplicate Shopkeeper registration and prevent Customer->Shopkeeper conversion."""
    existing_user = db.scalar(
        select(User).where(
            User.store_id == store_id,
            User.mobile_number == mobile_number,
        )
    )
    if existing_user is not None:
        if existing_user.role == "CUSTOMER":
            raise ConflictException(
                "This mobile number is already registered as a Customer account and cannot be converted into a Shopkeeper.",
                error_code="CUSTOMER_ACCOUNT_CONFLICT",
            )
        raise ConflictException(
            "A Shopkeeper account with this mobile number is already registered in this store.",
            error_code="SHOPKEEPER_ALREADY_REGISTERED",
        )

    existing_customer_profile = db.scalar(
        select(Customer).where(
            Customer.store_id == store_id,
            Customer.mobile_number == mobile_number,
            Customer.is_walkin_cash_generic.is_(False),
        )
    )
    if existing_customer_profile is not None:
        raise ConflictException(
            "This mobile number already belongs to a customer profile in this store.",
            error_code="CUSTOMER_ACCOUNT_CONFLICT",
        )


def request_shopkeeper_registration_otp(
    db: Session,
    *,
    payload: ShopkeeperRegistrationOtpRequest,
    settings: Settings,
    otp_service: OtpDeliveryService,
) -> ShopkeeperRegistrationOtpData:
    """Validate store + Admin Invitation Code, check mobile eligibility, and dispatch Q-01 OTP."""
    store = _get_active_store(db, store_id=payload.store_id)
    _get_valid_invitation_code(
        db,
        store_id=store.id,
        raw_invitation_code=payload.invitation_code,
        for_update=False,
    )
    _check_shopkeeper_eligibility(
        db,
        store_id=store.id,
        mobile_number=payload.mobile_number,
    )

    otp_code, delivery, expires_in_seconds = create_and_dispatch_otp(
        db,
        store_id=store.id,
        mobile_number=payload.mobile_number,
        purpose=_SHOPKEEPER_OTP_PURPOSE,
        settings=settings,
        otp_service=otp_service,
    )
    db.commit()

    shopkeeper_auth_logger.info(
        "Created shopkeeper activation OTP store_id=%s mobile=%s channel=%s status=%s",
        store.id,
        mask_mobile_number(payload.mobile_number),
        delivery.channel_used,
        delivery.delivery_status,
    )

    # Strictly local-dev convenience only; never exposed in testing/staging/production or logs.
    dev_mock_otp = (
        otp_code
        if settings.ENVIRONMENT == "local" and settings.OTP_DELIVERY_MODE == "mock"
        else None
    )

    return ShopkeeperRegistrationOtpData(
        store_id=store.id,
        store_name=store.name_en,
        mobile_number_masked=mask_mobile_number(payload.mobile_number),
        delivery_channel=delivery.channel_used,
        delivery_status=delivery.delivery_status,
        expires_in_seconds=expires_in_seconds,
        dev_mock_otp=dev_mock_otp,
    )


def register_shopkeeper_with_invitation_and_otp(
    db: Session,
    *,
    payload: ShopkeeperRegistrationRequest,
    settings: Settings,
) -> ShopkeeperRegistrationData:
    """Verify Admin Invitation Code + OTP, create SHOPKEEPER User, update Store, and consume invite atomically."""
    store = _get_active_store(db, store_id=payload.store_id, for_update=True)

    # Reject dev-only placeholder store data from ever being activated in production without real details.
    if settings.ENVIRONMENT == "production":
        effective_address = payload.store_address_line or store.address_line
        if effective_address.startswith(_DEV_PLACEHOLDER_PREFIX):
            raise BusinessRuleException(
                "Development placeholder store address cannot be used in production.",
                error_code="PRODUCTION_STORE_DETAILS_REQUIRED",
            )

    invitation = _get_valid_invitation_code(
        db,
        store_id=store.id,
        raw_invitation_code=payload.invitation_code,
        for_update=True,
    )
    otp_row = lock_latest_otp_row(
        db,
        store_id=store.id,
        mobile_number=payload.mobile_number,
        purpose=_SHOPKEEPER_OTP_PURPOSE,
    )
    _check_shopkeeper_eligibility(
        db,
        store_id=store.id,
        mobile_number=payload.mobile_number,
    )
    verify_locked_otp_row(db, otp_row=otp_row, submitted_otp=payload.otp_code)

    new_user = User(
        store_id=store.id,
        role="SHOPKEEPER",
        mobile_number=payload.mobile_number,
        full_name=payload.full_name,
        pin_hash=hash_pin(payload.pin),
        preferred_language=payload.preferred_language,
        is_active=True,
    )
    db.add(new_user)

    try:
        db.flush()

        invitation.used_count += 1
        invitation.used_by_user_id = new_user.id
        invitation.used_at = datetime.now(timezone.utc)

        # Update store contact/setup fields while strictly preserving original store.name_en.
        store.owner_name = payload.full_name
        store.phone_number = payload.mobile_number
        if payload.store_address_line is not None:
            store.address_line = payload.store_address_line
        if payload.store_opening_hours is not None:
            store.opening_hours = payload.store_opening_hours
        if payload.upi_id is not None:
            store.upi_id = payload.upi_id
        if payload.upi_display_name is not None:
            store.upi_display_name = payload.upi_display_name

        db.commit()
        db.refresh(new_user)
        db.refresh(store)
    except IntegrityError:
        db.rollback()
        raise ConflictException(
            "Shopkeeper registration conflicted with an existing account or invitation state."
        ) from None
    except Exception:
        db.rollback()
        raise

    shopkeeper_auth_logger.info(
        "Registered shopkeeper user_id=%s store_id=%s store_name=%s mobile=%s",
        new_user.id,
        store.id,
        store.name_en,
        mask_mobile_number(payload.mobile_number),
    )

    return ShopkeeperRegistrationData(
        user_id=new_user.id,
        store_id=store.id,
        store_name_en=store.name_en,
        role="SHOPKEEPER",
        full_name=new_user.full_name,
        mobile_number=new_user.mobile_number,
        preferred_language=new_user.preferred_language,  # type: ignore[arg-type]
        registered_at=new_user.created_at,
    )
