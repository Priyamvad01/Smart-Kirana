"""Service layer for Phase 60 Walk-in Customer Billing POS Invoice & Payment Processing."""

from collections import OrderedDict
from datetime import UTC, datetime
from decimal import Decimal
import hashlib
import json
from threading import Lock
import time
import uuid

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.exceptions import (
    AppException,
    BusinessRuleException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.billing import Invoice, InvoiceItem, Payment
from app.models.catalog import Customer, Product
from app.models.order import Order
from app.models.store_auth import Store
from app.schemas.walkin_pos import (
    ShopkeeperUpiClaimCreatedData,
    ShopkeeperUpiClaimCreateRequest,
    WalkinInvoiceCreatedData,
    WalkinInvoiceCreateRequest,
)
from app.services.customer_payments import (
    ZERO_MONEY,
    clean_optional_text,
    compute_invoice_financials,
    ensure_upi_reference_unique_in_store,
    normalize_idempotency_key,
)
from app.services.fcm_outbox import trigger_outbox_dispatch_async
from app.services.notifications import (
    create_invoice_generated_notification,
    create_payment_recorded_notification,
)
from app.services.orders import _build_shopkeeper_invoice_data
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)
from app.services.shopkeeper_payments import (
    _build_shopkeeper_invoice_payments_summary,
    _to_shopkeeper_payment_record,
)
from app.services.udhaar import (
    record_invoice_debit_entry,
    record_payment_credit_entry,
)

walkin_pos_logger = get_logger("walkin_pos")

_IDEMPOTENCY_TTL_SECONDS = 300.0
_IDEMPOTENCY_MAX_ENTRIES = 1024

_walkin_idempotency_lock = Lock()
# Maps (store_id_str, actor_user_id_str, idempotency_key) -> (expires_at, payload_hash, invoice_id, initial_payment_id)
_walkin_idempotency_cache: OrderedDict[
    tuple[str, str, str], tuple[float, str, uuid.UUID, uuid.UUID | None]
] = OrderedDict()


def clear_walkin_idempotency_cache() -> None:
    """Reset the in-process walk-in invoice idempotency cache (used cleanly between tests)."""
    with _walkin_idempotency_lock:
        _walkin_idempotency_cache.clear()


def _prune_idempotency_cache_locked(now: float) -> None:
    expired_keys = [
        key for key, (expires_at, _, _, _) in _walkin_idempotency_cache.items() if expires_at <= now
    ]
    for key in expired_keys:
        _walkin_idempotency_cache.pop(key, None)
    while len(_walkin_idempotency_cache) > _IDEMPOTENCY_MAX_ENTRIES:
        _walkin_idempotency_cache.popitem(last=False)


def _compute_walkin_payload_fingerprint(
    payload: WalkinInvoiceCreateRequest,
    *,
    store_id: uuid.UUID,
) -> str:
    canonical_items = [
        {
            "item_type": item.item_type,
            "product_id": str(item.product_id) if item.product_id else None,
            "description_en": item.description_en,
            "description_hi": item.description_hi,
            "fulfilled_qty": str(item.fulfilled_qty),
            "unit_label": item.unit_label,
            "line_amount": str(item.line_amount),
        }
        for item in payload.items
    ]
    payment_part: dict[str, object] | None = None
    if payload.initial_payment is not None:
        payment_part = {
            "mode": payload.initial_payment.mode,
            "cash_amount": (
                str(payload.initial_payment.cash_amount)
                if payload.initial_payment.cash_amount is not None
                else None
            ),
            "upi_amount": (
                str(payload.initial_payment.upi_amount)
                if payload.initial_payment.upi_amount is not None
                else None
            ),
            "upi_reference": payload.initial_payment.upi_reference,
            "notes": payload.initial_payment.notes,
        }
    encoded = json.dumps(
        {
            "store_id": str(store_id),
            "customer_mode": payload.customer_mode,
            "customer_id": str(payload.customer_id) if payload.customer_id else None,
            "items": canonical_items,
            "initial_payment": payment_part,
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _resolve_or_create_generic_walkin_customer(
    db: Session,
    *,
    store_id: uuid.UUID,
) -> Customer:
    """Resolve (or lazily provision) the single store-scoped Generic Walk-in Cash Customer."""
    generic_customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=store_id)
        .where(Customer.is_walkin_cash_generic.is_(True))
        .with_for_update()
    )
    if generic_customer is not None:
        if not generic_customer.is_active:
            raise BusinessRuleException(
                "Generic walk-in billing customer is inactive for this store.",
                error_code="WALKIN_GENERIC_CUSTOMER_INACTIVE",
            )
        return generic_customer

    try:
        with db.begin_nested():
            generic_customer = Customer(
                store_id=store_id,
                user_id=None,
                mobile_number=None,
                full_name="Walk-in Cash Customer",
                is_walkin_cash_generic=True,
                is_active=True,
            )
            db.add(generic_customer)
            db.flush()
            return generic_customer
    except IntegrityError:
        generic_customer = db.scalar(
            apply_store_scope(select(Customer), Customer, store_id=store_id)
            .where(Customer.is_walkin_cash_generic.is_(True))
            .with_for_update()
        )
        if generic_customer is None:
            raise
        if not generic_customer.is_active:
            raise BusinessRuleException(
                "Generic walk-in billing customer is inactive for this store.",
                error_code="WALKIN_GENERIC_CUSTOMER_INACTIVE",
            )
        return generic_customer


def _build_walkin_invoice_created_data(
    db: Session,
    *,
    store: Store,
    invoice: Invoice,
    initial_payment: Payment | None = None,
) -> WalkinInvoiceCreatedData:
    invoice_data = _build_shopkeeper_invoice_data(
        db,
        store_id=store.id,
        invoice=invoice,
        order_number=None,
        store=store,
    )
    payment_summary = _build_shopkeeper_invoice_payments_summary(
        db,
        store_id=store.id,
        invoice=invoice,
    )
    return WalkinInvoiceCreatedData(
        invoice=invoice_data,
        payment_summary=payment_summary,
        initial_payment=(
            _to_shopkeeper_payment_record(initial_payment)
            if initial_payment is not None
            else None
        ),
        store_upi_id=clean_optional_text(store.upi_id),
        store_upi_display_name=(
            clean_optional_text(store.upi_display_name) or clean_optional_text(store.name_en)
        ),
    )


def create_walkin_invoice(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: WalkinInvoiceCreateRequest,
    idempotency_key: str | None = None,
) -> tuple[WalkinInvoiceCreatedData, bool]:
    """Atomically generate an immutable WALKIN_POS invoice and optional initial payment."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    normalized_key = normalize_idempotency_key(idempotency_key)
    payload_hash = _compute_walkin_payload_fingerprint(payload, store_id=store.id)

    if normalized_key is not None:
        cache_key = (str(store.id), str(actor.user_id), normalized_key)
        now_monotonic = time.monotonic()
        with _walkin_idempotency_lock:
            _prune_idempotency_cache_locked(now_monotonic)
            cached = _walkin_idempotency_cache.get(cache_key)
        if cached is not None:
            _, cached_hash, cached_invoice_id, cached_payment_id = cached
            if cached_hash != payload_hash:
                raise ConflictException(
                    "Idempotency-Key cannot be reused with a different walk-in bill payload.",
                    error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
                )
            existing_invoice = db.scalar(
                apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
                    Invoice.id == cached_invoice_id
                )
            )
            if existing_invoice is not None:
                existing_payment: Payment | None = None
                if cached_payment_id is not None:
                    existing_payment = db.scalar(
                        apply_store_scope(select(Payment), Payment, store_id=store.id).where(
                            Payment.id == cached_payment_id
                        )
                    )
                return (
                    _build_walkin_invoice_created_data(
                        db,
                        store=store,
                        invoice=existing_invoice,
                        initial_payment=existing_payment,
                    ),
                    True,
                )

    payment_init_idempotency_key = (
        f"walkin:{normalized_key}" if normalized_key is not None else None
    )
    if payment_init_idempotency_key is not None and len(payment_init_idempotency_key) > 100:
        payment_init_idempotency_key = hashlib.sha256(
            payment_init_idempotency_key.encode("utf-8")
        ).hexdigest()

    if payment_init_idempotency_key is not None:
        existing_payment = db.scalar(
            apply_store_scope(select(Payment), Payment, store_id=store.id).where(
                Payment.idempotency_key == payment_init_idempotency_key
            )
        )
        if existing_payment is not None:
            existing_invoice = db.scalar(
                apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
                    Invoice.id == existing_payment.invoice_id
                )
            )
            if existing_invoice is not None:
                return (
                    _build_walkin_invoice_created_data(
                        db,
                        store=store,
                        invoice=existing_invoice,
                        initial_payment=existing_payment,
                    ),
                    True,
                )

    # 1. Resolve customer strictly within actor.store_id.
    if payload.customer_mode == "ANONYMOUS_WALKIN":
        customer = _resolve_or_create_generic_walkin_customer(db, store_id=store.id)
    else:
        customer = db.scalar(
            apply_store_scope(select(Customer), Customer, store_id=store.id)
            .where(Customer.id == payload.customer_id)
            .with_for_update()
        )
        if (
            customer is None
            or not customer.is_active
            or customer.is_walkin_cash_generic
        ):
            raise NotFoundException(
                "Customer was not found.",
                error_code="CUSTOMER_NOT_FOUND",
            )

    # 2. Validate catalog products strictly inside store scope (never read internal_reference_price).
    catalog_product_ids = list(
        {item.product_id for item in payload.items if item.item_type == "CATALOG" and item.product_id}
    )
    products_by_id: dict[uuid.UUID, Product] = {}
    if catalog_product_ids:
        product_rows = list(
            db.scalars(
                apply_store_scope(select(Product), Product, store_id=store.id).where(
                    Product.id.in_(catalog_product_ids),
                    Product.is_active.is_(True),
                )
            )
        )
        products_by_id = {prod.id: prod for prod in product_rows}
        missing_ids = [pid for pid in catalog_product_ids if pid not in products_by_id]
        if missing_ids:
            raise BusinessRuleException(
                "One or more selected catalog products are unavailable in your store.",
                error_code="PRODUCT_UNAVAILABLE",
            )

    # 3. Calculate authoritative total purely by summing manually entered line_amounts (Decimal).
    original_total = sum(
        (item.line_amount for item in payload.items), ZERO_MONEY
    ).quantize(ZERO_MONEY)
    if original_total <= ZERO_MONEY:
        raise BusinessRuleException(
            "Invoice total must be greater than 0.00.",
            error_code="INVALID_INVOICE_TOTAL",
        )

    # 4. Enforce Phase 60 anonymous vs registered payment rules BEFORE mutating state.
    payment_mode = payload.initial_payment.mode if payload.initial_payment else "NONE"
    if customer.is_walkin_cash_generic:
        if payment_mode == "UPI_CLAIM":
            raise BusinessRuleException(
                "UPI payment is not allowed for anonymous walk-in customers.",
                error_code="WALKIN_UPI_NOT_ALLOWED",
            )
        if (
            payment_mode != "CASH"
            or payload.initial_payment is None
            or payload.initial_payment.cash_amount != original_total
        ):
            raise BusinessRuleException(
                "Anonymous walk-in invoices require 100% immediate full Cash payment.",
                error_code="WALKIN_FULL_CASH_REQUIRED",
            )
    else:
        if payment_mode == "CASH":
            assert payload.initial_payment is not None and payload.initial_payment.cash_amount is not None
            if payload.initial_payment.cash_amount > original_total:
                raise BusinessRuleException(
                    "Cash payment amount cannot exceed the total invoice amount.",
                    error_code="PAYMENT_EXCEEDS_OUTSTANDING",
                )
        elif payment_mode == "UPI_CLAIM":
            assert payload.initial_payment is not None and payload.initial_payment.upi_amount is not None
            if clean_optional_text(store.upi_id) is None:
                raise BusinessRuleException(
                    "Store UPI ID is not configured for Direct UPI payments.",
                    error_code="STORE_UPI_NOT_CONFIGURED",
                )
            if payload.initial_payment.upi_amount > original_total:
                raise BusinessRuleException(
                    "UPI payment amount cannot exceed the total invoice amount.",
                    error_code="PAYMENT_EXCEEDS_OUTSTANDING",
                )
            if payload.initial_payment.upi_reference is not None:
                ensure_upi_reference_unique_in_store(
                    db,
                    store_id=store.id,
                    upi_reference=payload.initial_payment.upi_reference,
                )

    created_payment: Payment | None = None
    try:
        seq_val = db.execute(text("SELECT nextval('seq_invoice_number')")).scalar_one()
        invoice_number = f"INV-{int(seq_val):06d}"

        invoice = Invoice(
            store_id=store.id,
            order_id=None,
            customer_id=customer.id,
            invoice_number=invoice_number,
            invoice_source="WALKIN_POS",
            original_total=original_total,
            is_walkin_cash_generic=customer.is_walkin_cash_generic,
            created_by_user_id=actor.user_id,
        )
        db.add(invoice)
        db.flush()

        invoice_items: list[InvoiceItem] = []
        for bill_item in payload.items:
            if bill_item.item_type == "CATALOG" and bill_item.product_id is not None:
                product = products_by_id[bill_item.product_id]
                desc_en = (product.name_en or bill_item.description_en).strip()[:255]
                desc_hi = clean_optional_text(product.name_hi) or bill_item.description_hi
                product_id_val: uuid.UUID | None = product.id
            else:
                desc_en = bill_item.description_en
                desc_hi = bill_item.description_hi
                product_id_val = None

            invoice_items.append(
                InvoiceItem(
                    store_id=store.id,
                    invoice_id=invoice.id,
                    order_item_id=None,
                    item_type=bill_item.item_type,
                    product_id=product_id_val,
                    description_en=desc_en,
                    description_hi=desc_hi,
                    fulfilled_qty=bill_item.fulfilled_qty,
                    unit_label=bill_item.unit_label,
                    line_amount=bill_item.line_amount.quantize(ZERO_MONEY),
                )
            )
        db.add_all(invoice_items)
        db.flush()

        # Append INVOICE_DEBIT only for registered non-generic customers.
        record_invoice_debit_entry(
            db,
            store_id=store.id,
            invoice=invoice,
            created_by_user_id=actor.user_id,
        )

        if payment_mode == "CASH" and payload.initial_payment is not None:
            cash_amt = payload.initial_payment.cash_amount
            assert cash_amt is not None
            now_utc = datetime.now(UTC)
            created_payment = Payment(
                store_id=store.id,
                invoice_id=invoice.id,
                customer_id=customer.id,
                payment_mode="CASH",
                amount=cash_amt.quantize(ZERO_MONEY),
                verification_status="VERIFIED",
                upi_reference=payload.initial_payment.notes,
                idempotency_key=payment_init_idempotency_key,
                recorded_by_user_id=actor.user_id,
                verified_by_user_id=actor.user_id,
                verified_at=now_utc,
            )
            db.add(created_payment)
            db.flush()
            record_payment_credit_entry(
                db,
                store_id=store.id,
                invoice=invoice,
                payment=created_payment,
                verified_by_user_id=actor.user_id,
            )
        elif payment_mode == "UPI_CLAIM" and payload.initial_payment is not None:
            upi_amt = payload.initial_payment.upi_amount
            assert upi_amt is not None
            created_payment = Payment(
                store_id=store.id,
                invoice_id=invoice.id,
                customer_id=customer.id,
                payment_mode="UPI",
                amount=upi_amt.quantize(ZERO_MONEY),
                verification_status="PENDING",
                upi_reference=payload.initial_payment.upi_reference,
                idempotency_key=payment_init_idempotency_key,
                recorded_by_user_id=actor.user_id,
                verified_by_user_id=None,
                verified_at=None,
            )
            db.add(created_payment)
            db.flush()
            # Pending UPI claim MUST NOT post PAYMENT_CREDIT until shopkeeper verification.

        create_invoice_generated_notification(
            db,
            store_id=store.id,
            invoice=invoice,
        )
        if (
            created_payment is not None
            and created_payment.verification_status == "VERIFIED"
        ):
            create_payment_recorded_notification(
                db,
                store_id=store.id,
                invoice=invoice,
                payment=created_payment,
            )

        db.commit()
        trigger_outbox_dispatch_async()
    except AppException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        walkin_pos_logger.exception(
            "Database integrity failure generating walk-in invoice store=%s", store.id
        )
        raise ConflictException(
            "Could not complete walk-in invoice generation cleanly due to a concurrent conflict.",
            error_code="WALKIN_INVOICE_CONFLICT",
        ) from exc
    except SQLAlchemyError:
        db.rollback()
        walkin_pos_logger.exception(
            "Database failure generating walk-in invoice store=%s", store.id
        )
        raise

    db.refresh(invoice)
    if created_payment is not None:
        db.refresh(created_payment)

    if normalized_key is not None:
        cache_key = (str(store.id), str(actor.user_id), normalized_key)
        with _walkin_idempotency_lock:
            _prune_idempotency_cache_locked(time.monotonic())
            _walkin_idempotency_cache[cache_key] = (
                time.monotonic() + _IDEMPOTENCY_TTL_SECONDS,
                payload_hash,
                invoice.id,
                created_payment.id if created_payment is not None else None,
            )

    walkin_pos_logger.info(
        "Generated walk-in POS invoice store=%s invoice_id=%s invoice_number=%s generic=%s total=%s payment_mode=%s",
        store.id,
        invoice.id,
        invoice.invoice_number,
        invoice.is_walkin_cash_generic,
        invoice.original_total,
        payment_mode,
    )
    return (
        _build_walkin_invoice_created_data(
            db,
            store=store,
            invoice=invoice,
            initial_payment=created_payment,
        ),
        False,
    )


def get_walkin_invoice_detail(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
) -> WalkinInvoiceCreatedData:
    """Retrieve a store-scoped walk-in POS invoice and its authoritative payment summary."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
            Invoice.id == invoice_id,
            Invoice.invoice_source == "WALKIN_POS",
        )
    )
    if invoice is None:
        raise NotFoundException(
            "Walk-in invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    return _build_walkin_invoice_created_data(
        db,
        store=store,
        invoice=invoice,
        initial_payment=None,
    )


def create_shopkeeper_invoice_upi_claim(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    payload: ShopkeeperUpiClaimCreateRequest,
    idempotency_key: str | None = None,
) -> tuple[ShopkeeperUpiClaimCreatedData, bool]:
    """Create a PENDING Direct UPI claim on a registered store invoice for verification."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    normalized_key = normalize_idempotency_key(idempotency_key)

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id)
        .where(Invoice.id == invoice_id)
        .with_for_update()
    )
    if invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    if invoice.order_id is not None:
        is_cancelled = db.scalar(
            apply_store_scope(select(Order.is_cancelled), Order, store_id=store.id).where(
                Order.id == invoice.order_id
            )
        )
        if is_cancelled:
            raise ConflictException(
                "Payments cannot be recorded on a cancelled order invoice.",
                error_code="ORDER_CANCELLED",
            )

    if invoice.is_walkin_cash_generic:
        raise BusinessRuleException(
            "UPI payment is not allowed for anonymous walk-in customers.",
            error_code="WALKIN_UPI_NOT_ALLOWED",
        )

    if clean_optional_text(store.upi_id) is None:
        raise BusinessRuleException(
            "Store UPI ID is not configured for Direct UPI payments.",
            error_code="STORE_UPI_NOT_CONFIGURED",
        )

    if normalized_key is not None:
        existing_payment = db.scalar(
            apply_store_scope(select(Payment), Payment, store_id=store.id).where(
                Payment.idempotency_key == normalized_key
            )
        )
        if existing_payment is not None:
            if (
                existing_payment.invoice_id != invoice.id
                or existing_payment.payment_mode != "UPI"
                or existing_payment.amount.quantize(ZERO_MONEY) != payload.amount
                or (
                    payload.upi_reference is not None
                    and existing_payment.upi_reference != payload.upi_reference
                )
            ):
                raise ConflictException(
                    "Idempotency-Key cannot be reused with a different UPI claim.",
                    error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
                )
            summary = _build_shopkeeper_invoice_payments_summary(
                db, store_id=store.id, invoice=invoice
            )
            return (
                ShopkeeperUpiClaimCreatedData(
                    payment=_to_shopkeeper_payment_record(existing_payment),
                    summary=summary,
                ),
                True,
            )

    financials = compute_invoice_financials(db, store_id=store.id, invoice=invoice)
    if financials.outstanding_amount <= ZERO_MONEY:
        raise ConflictException(
            "This invoice is already fully settled.",
            error_code="INVOICE_ALREADY_SETTLED",
        )
    if payload.amount > financials.outstanding_amount:
        raise BusinessRuleException(
            "UPI payment amount cannot exceed the current outstanding invoice balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )

    if payload.upi_reference is not None:
        ensure_upi_reference_unique_in_store(
            db,
            store_id=store.id,
            upi_reference=payload.upi_reference,
        )

    payment = Payment(
        store_id=store.id,
        invoice_id=invoice.id,
        customer_id=invoice.customer_id,
        payment_mode="UPI",
        amount=payload.amount.quantize(ZERO_MONEY),
        verification_status="PENDING",
        upi_reference=payload.upi_reference,
        idempotency_key=normalized_key,
        recorded_by_user_id=actor.user_id,
        verified_by_user_id=None,
        verified_at=None,
    )
    try:
        db.add(payment)
        db.flush()
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if normalized_key is not None:
            existing_payment = db.scalar(
                apply_store_scope(select(Payment), Payment, store_id=store.id).where(
                    Payment.idempotency_key == normalized_key
                )
            )
            if existing_payment is not None:
                summary = _build_shopkeeper_invoice_payments_summary(
                    db, store_id=store.id, invoice=invoice
                )
                return (
                    ShopkeeperUpiClaimCreatedData(
                        payment=_to_shopkeeper_payment_record(existing_payment),
                        summary=summary,
                    ),
                    True,
                )
        raise ConflictException(
            "Could not create UPI payment claim due to a conflicting duplicate request.",
            error_code="PAYMENT_CONFLICT",
        ) from exc
    except SQLAlchemyError:
        db.rollback()
        walkin_pos_logger.exception(
            "Database failure creating shopkeeper UPI claim store=%s invoice_id=%s",
            store.id,
            invoice.id,
        )
        raise

    db.refresh(payment)
    summary = _build_shopkeeper_invoice_payments_summary(
        db, store_id=store.id, invoice=invoice
    )
    return (
        ShopkeeperUpiClaimCreatedData(
            payment=_to_shopkeeper_payment_record(payment),
            summary=summary,
        ),
        False,
    )
