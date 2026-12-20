"""Service layer for Phase 13 Customer Registration with OTP verification and store isolation."""

import uuid

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.exceptions import (
    BadRequestException,
    BusinessRuleException,
    ConflictException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.catalog import Customer
from app.models.store_auth import Store, User
from app.schemas.customer_registration import (
    CustomerRegistrationData,
    CustomerRegistrationOtpData,
    CustomerRegistrationOtpRequest,
    CustomerRegistrationRequest,
)
from app.services.otp_delivery import (
    OtpDeliveryService,
    create_and_dispatch_otp,
    lock_latest_otp_row,
    verify_locked_otp_row,
)
from app.utils.phone import mask_mobile_number
from app.utils.security import hash_pin

auth_logger = get_logger("customer_registration")
_REGISTER_PURPOSE = "REGISTER"


def _resolve_active_store(db: Session, store_id: uuid.UUID | None) -> Store:
    """Resolve and validate the target active Store while preserving store isolation."""
    if store_id is not None:
        store = db.scalar(
            select(Store).where(Store.id == store_id, Store.is_active.is_(True))
        )
        if store is None:
            raise NotFoundException("Active store was not found.")
        return store

    active_stores = list(
        db.scalars(select(Store).where(Store.is_active.is_(True)).limit(2))
    )
    if not active_stores:
        raise NotFoundException("No active store is configured.")
    if len(active_stores) > 1:
        raise BadRequestException(
            "store_id is required when multiple active stores exist.",
            error_code="STORE_ID_REQUIRED",
        )
    return active_stores[0]


def _check_registration_eligibility(
    db: Session,
    *,
    store_id: uuid.UUID,
    mobile_number: str,
    lock_existing_customer: bool = False,
) -> Customer | None:
    """Ensure mobile_number is unregistered in this store; return unlinked POS customer if present."""
    existing_user = db.scalar(
        select(User).where(
            User.store_id == store_id,
            User.mobile_number == mobile_number,
        )
    )
    if existing_user is not None:
        raise ConflictException(
            "A customer account with this mobile number is already registered in this store."
        )

    cust_stmt = select(Customer).where(
        Customer.store_id == store_id,
        Customer.mobile_number == mobile_number,
        Customer.is_walkin_cash_generic.is_(False),
    )
    if lock_existing_customer:
        cust_stmt = cust_stmt.with_for_update()

    existing_customer = db.scalar(cust_stmt)
    if existing_customer is not None and existing_customer.user_id is not None:
        raise ConflictException(
            "A customer account with this mobile number is already registered in this store."
        )
    return existing_customer


def dispatch_customer_registration_otp(
    db: Session,
    *,
    payload: CustomerRegistrationOtpRequest,
    settings: Settings,
    otp_service: OtpDeliveryService,
) -> tuple[CustomerRegistrationOtpData, str]:
    """Generate, hash, dispatch (Q-01), and store a registration OTP, returning metadata + OTP."""
    store = _resolve_active_store(db, payload.store_id)
    _check_registration_eligibility(
        db,
        store_id=store.id,
        mobile_number=payload.mobile_number,
    )

    otp_code, delivery, expires_in_seconds = create_and_dispatch_otp(
        db,
        store_id=store.id,
        mobile_number=payload.mobile_number,
        purpose=_REGISTER_PURPOSE,
        settings=settings,
        otp_service=otp_service,
    )
    db.commit()

    auth_logger.info(
        "Created registration OTP record store_id=%s mobile=%s channel=%s status=%s",
        store.id,
        mask_mobile_number(payload.mobile_number),
        delivery.channel_used,
        delivery.delivery_status,
    )

    return (
        CustomerRegistrationOtpData(
            store_id=store.id,
            mobile_number_masked=mask_mobile_number(payload.mobile_number),
            delivery_channel=delivery.channel_used,
            delivery_status=delivery.delivery_status,
            expires_in_seconds=expires_in_seconds,
        ),
        otp_code,
    )


def request_customer_registration_otp(
    db: Session,
    *,
    payload: CustomerRegistrationOtpRequest,
    settings: Settings,
    otp_service: OtpDeliveryService,
) -> CustomerRegistrationOtpData:
    """Public registration OTP entrypoint preserving non-disclosure of mock OTPs."""
    result, _ = dispatch_customer_registration_otp(
        db,
        payload=payload,
        settings=settings,
        otp_service=otp_service,
    )
    return result


def register_customer_with_otp(
    db: Session,
    *,
    payload: CustomerRegistrationRequest,
) -> CustomerRegistrationData:
    """Verify registration OTP and atomically create the User and registered Customer profile."""
    store = _resolve_active_store(db, payload.store_id)

    otp_row = lock_latest_otp_row(
        db,
        store_id=store.id,
        mobile_number=payload.mobile_number,
        purpose=_REGISTER_PURPOSE,
    )
    existing_pos_customer = _check_registration_eligibility(
        db,
        store_id=store.id,
        mobile_number=payload.mobile_number,
        lock_existing_customer=True,
    )
    verify_locked_otp_row(db, otp_row=otp_row, submitted_otp=payload.otp_code)

    new_user = User(
        store_id=store.id,
        role="CUSTOMER",
        mobile_number=payload.mobile_number,
        full_name=payload.full_name,
        pin_hash=hash_pin(payload.pin),
        preferred_language=payload.preferred_language,
        is_active=True,
    )
    db.add(new_user)

    try:
        db.flush()
        if existing_pos_customer is not None:
            if existing_pos_customer.is_walkin_cash_generic:
                raise BusinessRuleException(
                    "Generic Walk-in Cash Customer cannot be converted into a registered account."
                )
            existing_pos_customer.user_id = new_user.id
            existing_pos_customer.full_name = payload.full_name
            customer = existing_pos_customer
        else:
            customer = Customer(
                store_id=store.id,
                user_id=new_user.id,
                full_name=payload.full_name,
                mobile_number=payload.mobile_number,
                is_walkin_cash_generic=False,
                is_active=True,
            )
            db.add(customer)

        db.commit()
        db.refresh(new_user)
        db.refresh(customer)
    except IntegrityError:
        db.rollback()
        raise ConflictException(
            "A customer account with this mobile number is already registered in this store."
        ) from None
    except Exception:
        db.rollback()
        raise

    auth_logger.info(
        "Registered customer user_id=%s customer_id=%s store_id=%s mobile=%s",
        new_user.id,
        customer.id,
        store.id,
        mask_mobile_number(payload.mobile_number),
    )

    return CustomerRegistrationData(
        user_id=new_user.id,
        customer_id=customer.id,
        store_id=store.id,
        role="CUSTOMER",
        full_name=customer.full_name,
        mobile_number=payload.mobile_number,
        preferred_language=new_user.preferred_language,  # type: ignore[arg-type]
        registered_at=new_user.created_at,
    )
