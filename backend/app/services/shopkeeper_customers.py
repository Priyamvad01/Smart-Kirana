"""Read-only, store-isolated registered customer lookup for Shopkeeper Walk-in POS (Phase 57)."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.exceptions import (
    BadRequestException,
    NotFoundException,
    RateLimitException,
)
from app.core.logging import get_logger
from app.models.billing import Invoice
from app.models.catalog import Customer
from app.models.store_auth import OtpVerification
from app.schemas.common import PaginationMeta
from app.schemas.customer_registration import CustomerRegistrationOtpRequest
from app.schemas.shopkeeper_customers import (
    ShopkeeperCustomerRegistrationData,
    ShopkeeperCustomerRegistrationOtpData,
    ShopkeeperCustomerRegistrationOtpRequest,
    ShopkeeperCustomerRegistrationRequest,
    ShopkeeperCustomerSearchItemData,
    ShopkeeperCustomerSearchListData,
)
from app.services.customer_payments import ZERO_MONEY, compute_batch_invoice_financials
from app.services.customer_registration import (
    dispatch_customer_registration_otp,
    register_customer_with_otp,
)
from app.services.otp_delivery import OtpDeliveryService
from app.services.payment_history import _escape_like
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)
from app.utils.phone import mask_mobile_number, normalize_mobile_number

shopkeeper_customers_logger = get_logger("shopkeeper_customers")

_PHONE_CHARS_RE = re.compile(r"^[\d\s+\-()]+$")


@dataclass(frozen=True)
class NormalizedCustomerSearchQuery:
    """Validated customer search criteria distinguishing normalized E.164, partial digits, and name."""

    raw_query: str | None
    normalized_mobile: str | None
    partial_mobile_digits: str | None
    name_query: str | None


def _normalize_customer_search_query(
    raw_search: str | None,
) -> NormalizedCustomerSearchQuery:
    """Validate and normalize mobile-number or customer-name search input safely."""
    if raw_search is None:
        return NormalizedCustomerSearchQuery(None, None, None, None)

    trimmed = raw_search.strip()
    if not trimmed:
        return NormalizedCustomerSearchQuery(None, None, None, None)

    is_phone_like = bool(_PHONE_CHARS_RE.match(trimmed)) and any(
        ch.isdigit() for ch in trimmed
    )
    if is_phone_like:
        cleaned = re.sub(r"[\s\-()]+", "", trimmed)
        if cleaned.count("+") > 1 or ("+" in cleaned and not cleaned.startswith("+")):
            raise BadRequestException(
                "Invalid mobile number search query.",
                error_code="INVALID_SEARCH_QUERY",
            )
        digits = cleaned[1:] if cleaned.startswith("+") else cleaned
        if not digits.isdigit() or len(digits) > 15:
            raise BadRequestException(
                "Invalid mobile number search query.",
                error_code="INVALID_SEARCH_QUERY",
            )

        is_complete_mobile = (
            (cleaned.startswith("+91") and len(digits) >= 12)
            or (cleaned.startswith("+") and not cleaned.startswith("+91") and len(digits) >= 8)
            or (not cleaned.startswith("+") and digits.startswith("0") and len(digits) >= 11)
            or (
                not cleaned.startswith("+")
                and not digits.startswith("0")
                and not (len(digits) == 11 and digits.startswith("91"))
                and len(digits) >= 10
            )
        )
        if is_complete_mobile:
            try:
                canonical = normalize_mobile_number(trimmed)
            except ValueError as exc:
                raise BadRequestException(
                    str(exc),
                    error_code="INVALID_SEARCH_QUERY",
                ) from exc
            return NormalizedCustomerSearchQuery(
                raw_query=trimmed,
                normalized_mobile=canonical,
                partial_mobile_digits=None,
                name_query=None,
            )

        if cleaned.startswith("+91"):
            partial_digits = digits[2:]
        elif not cleaned.startswith("+") and digits.startswith("0") and len(digits) > 1:
            partial_digits = digits[1:]
        else:
            partial_digits = digits

        if len(partial_digits) < 2:
            raise BadRequestException(
                "Enter at least 2 digits or characters to search.",
                error_code="INVALID_SEARCH_QUERY",
            )
        return NormalizedCustomerSearchQuery(
            raw_query=trimmed,
            normalized_mobile=None,
            partial_mobile_digits=partial_digits,
            name_query=None,
        )

    if len(trimmed) < 2 or not any(ch.isalnum() for ch in trimmed):
        raise BadRequestException(
            "Enter at least 2 valid characters to search by customer name or mobile number.",
            error_code="INVALID_SEARCH_QUERY",
        )
    return NormalizedCustomerSearchQuery(
        raw_query=trimmed,
        normalized_mobile=None,
        partial_mobile_digits=None,
        name_query=trimmed,
    )


def _attach_udhaar_balances(
    db: Session,
    *,
    store_id: uuid.UUID,
    customers: list[Customer],
) -> list[ShopkeeperCustomerSearchItemData]:
    """Compute batch outstanding Udhaar totals without N+1 queries or sensitive auth fields."""
    if not customers:
        return []

    customer_ids = [cust.id for cust in customers]
    invoices = list(
        db.scalars(
            apply_store_scope(select(Invoice), Invoice, store_id=store_id).where(
                Invoice.customer_id.in_(customer_ids),
                Invoice.is_walkin_cash_generic.is_(False),
            )
        )
    )
    snapshots = compute_batch_invoice_financials(
        db, store_id=store_id, invoices=invoices
    )

    due_by_customer: dict[uuid.UUID, Decimal] = {cid: ZERO_MONEY for cid in customer_ids}
    due_count_by_customer: dict[uuid.UUID, int] = {cid: 0 for cid in customer_ids}
    for inv in invoices:
        fin = snapshots[inv.id]
        if fin.outstanding_amount > ZERO_MONEY:
            due_by_customer[inv.customer_id] = (
                due_by_customer[inv.customer_id] + fin.outstanding_amount
            ).quantize(ZERO_MONEY)
            due_count_by_customer[inv.customer_id] += 1

    items: list[ShopkeeperCustomerSearchItemData] = []
    for cust in customers:
        mobile = cust.mobile_number or ""
        items.append(
            ShopkeeperCustomerSearchItemData(
                customer_id=cust.id,
                store_id=cust.store_id,
                customer_name=cust.full_name,
                mobile_number=mobile,
                mobile_number_masked=mask_mobile_number(mobile),
                is_active=cust.is_active,
                total_outstanding_udhaar=due_by_customer[cust.id],
                outstanding_invoice_count=due_count_by_customer[cust.id],
                currency="INR",
            )
        )
    return items


def search_shopkeeper_registered_customers(
    db: Session,
    *,
    actor: ActorIdentity,
    search: str | None,
    page: int,
    page_size: int,
) -> tuple[ShopkeeperCustomerSearchListData, PaginationMeta]:
    """Return paginated active registered customers strictly inside the shopkeeper's store."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    parsed = _normalize_customer_search_query(search)

    base_clauses = [
        Customer.store_id == store.id,
        Customer.is_walkin_cash_generic.is_(False),
        Customer.is_active.is_(True),
    ]
    if parsed.normalized_mobile is not None:
        base_clauses.append(Customer.mobile_number == parsed.normalized_mobile)
    elif parsed.partial_mobile_digits is not None:
        pattern = f"%{_escape_like(parsed.partial_mobile_digits)}%"
        base_clauses.append(Customer.mobile_number.ilike(pattern, escape="\\"))
    elif parsed.name_query is not None:
        pattern = f"%{_escape_like(parsed.name_query)}%"
        base_clauses.append(Customer.full_name.ilike(pattern, escape="\\"))

    total_items = int(
        db.scalar(select(func.count()).select_from(Customer).where(*base_clauses)) or 0
    )

    offset = (page - 1) * page_size
    matched_customers = list(
        db.scalars(
            apply_store_scope(select(Customer), Customer, store_id=store.id)
            .where(*base_clauses)
            .order_by(Customer.full_name.asc(), Customer.id.asc())
            .offset(offset)
            .limit(page_size)
        )
    )
    items = _attach_udhaar_balances(
        db, store_id=store.id, customers=matched_customers
    )

    total_pages = (total_items + page_size - 1) // page_size if total_items > 0 else 0
    meta = PaginationMeta(
        page=page,
        page_size=page_size,
        total_items=total_items,
        total_pages=total_pages,
        has_next=page < total_pages,
        has_previous=page > 1 and total_items > 0,
    )
    shopkeeper_customers_logger.info(
        "Shopkeeper customer search store=%s page=%d results=%d total=%d",
        store.id,
        page,
        len(items),
        total_items,
    )
    return (
        ShopkeeperCustomerSearchListData(
            store_id=store.id,
            query=parsed.raw_query,
            normalized_mobile=parsed.normalized_mobile,
            customers=items,
        ),
        meta,
    )


def get_shopkeeper_registered_customer(
    db: Session,
    *,
    actor: ActorIdentity,
    customer_id: uuid.UUID,
) -> ShopkeeperCustomerSearchItemData:
    """Resolve one active registered customer scoped strictly to the shopkeeper's store."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=store.id).where(
            Customer.id == customer_id,
            Customer.is_walkin_cash_generic.is_(False),
            Customer.is_active.is_(True),
        )
    )
    if customer is None:
        raise NotFoundException(
            "Customer was not found in this store.",
            error_code="CUSTOMER_NOT_FOUND",
        )
    return _attach_udhaar_balances(db, store_id=store.id, customers=[customer])[0]


_MAX_OTP_REQUESTS_PER_WINDOW = 5


def request_shopkeeper_walkin_customer_otp(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: ShopkeeperCustomerRegistrationOtpRequest,
    settings: Settings,
    otp_service: OtpDeliveryService,
) -> ShopkeeperCustomerRegistrationOtpData:
    """Request registration OTP strictly scoped to the authenticated shopkeeper's active store."""
    store, _ = get_store_scoped_shopkeeper_context(
        db, actor=actor, target_store_id=payload.store_id
    )
    window_start = datetime.now(timezone.utc) - timedelta(
        minutes=settings.OTP_EXPIRE_MINUTES
    )
    recent_otp_count = int(
        db.scalar(
            apply_store_scope(
                select(func.count()).select_from(OtpVerification),
                OtpVerification,
                store_id=store.id,
            ).where(
                OtpVerification.mobile_number == payload.mobile_number,
                OtpVerification.purpose == "REGISTER",
                OtpVerification.created_at >= window_start,
            )
        )
        or 0
    )
    if recent_otp_count >= _MAX_OTP_REQUESTS_PER_WINDOW:
        raise RateLimitException(
            "Too many OTP requests for this mobile number. Please wait before trying again.",
            error_code="OTP_RATE_LIMIT_EXCEEDED",
        )

    otp_data, otp_code = dispatch_customer_registration_otp(
        db,
        payload=CustomerRegistrationOtpRequest(
            mobile_number=payload.mobile_number,
            store_id=store.id,
        ),
        settings=settings,
        otp_service=otp_service,
    )
    dev_mock_otp = (
        otp_code
        if settings.ENVIRONMENT == "local" and settings.OTP_DELIVERY_MODE == "mock"
        else None
    )
    return ShopkeeperCustomerRegistrationOtpData(
        store_id=otp_data.store_id,
        mobile_number_masked=otp_data.mobile_number_masked,
        delivery_channel=otp_data.delivery_channel,
        delivery_status=otp_data.delivery_status,
        expires_in_seconds=otp_data.expires_in_seconds,
        dev_mock_otp=dev_mock_otp,
    )


def register_shopkeeper_walkin_customer(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: ShopkeeperCustomerRegistrationRequest,
) -> ShopkeeperCustomerRegistrationData:
    """Verify OTP and atomically register a new store-scoped customer during walk-in billing."""
    store, _ = get_store_scoped_shopkeeper_context(
        db, actor=actor, target_store_id=payload.store_id
    )
    reg_data = register_customer_with_otp(
        db,
        payload=payload.to_public_registration_request(store_id=store.id),
    )
    summary = get_shopkeeper_registered_customer(
        db, actor=actor, customer_id=reg_data.customer_id
    )
    return ShopkeeperCustomerRegistrationData(
        user_id=reg_data.user_id,
        customer_id=summary.customer_id,
        store_id=summary.store_id,
        role="CUSTOMER",
        customer_name=summary.customer_name,
        mobile_number=summary.mobile_number,
        mobile_number_masked=summary.mobile_number_masked,
        preferred_language=reg_data.preferred_language,
        is_active=summary.is_active,
        total_outstanding_udhaar=summary.total_outstanding_udhaar,
        outstanding_invoice_count=summary.outstanding_invoice_count,
        currency="INR",
        registered_at=reg_data.registered_at,
    )
