"""Service layer for Phase 38 Customer Order Creation & Atomic PostgreSQL Storage."""

from collections import OrderedDict
from decimal import Decimal
import hashlib
import json
from threading import Lock
import time
import uuid

from sqlalchemy import and_, func, select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.core.exceptions import (
    AppException,
    BadRequestException,
    BusinessRuleException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.billing import Invoice, InvoiceItem
from app.models.catalog import Customer, Product
from app.models.notification import WhatsappShareLog
from app.models.order import Order, OrderItem
from app.models.store_auth import Store, User
from app.schemas.common import PaginationMeta
from app.schemas.orders import (
    CustomerOrderCreatedData,
    CustomerOrderCreateRequest,
    OrderCatalogLineRequest,
    OrderCreatedItemData,
    ShopkeeperBillableItemLineData,
    ShopkeeperInvoiceData,
    ShopkeeperInvoiceItemData,
    ShopkeeperInvoiceShareLogData,
    ShopkeeperInvoiceShareLogRequest,
    ShopkeeperInvoiceStoreData,
    ShopkeeperOrderBillSummaryData,
    ShopkeeperOrderCustomerDetailData,
    ShopkeeperOrderDetailData,
    ShopkeeperOrderItemDetailData,
    ShopkeeperOrderListData,
    ShopkeeperOrderManualPricesRequest,
    ShopkeeperOrderReviewRequest,
    ShopkeeperOrderSummaryData,
    ShopkeeperPendingPriceItemData,
    ShopkeeperUnfulfilledItemData,
    UNSPECIFIED_CUSTOM_UNIT,
)
from app.services.fcm_outbox import trigger_outbox_dispatch_async
from app.services.notifications import (
    create_invoice_generated_notification,
    create_new_order_notification,
)
from app.services.udhaar import record_invoice_debit_entry
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    ensure_customer_ownership,
    get_store_scoped_shopkeeper_context,
)

orders_logger = get_logger("orders")

_IDEMPOTENCY_TTL_SECONDS = 300.0
_IDEMPOTENCY_MAX_ENTRIES = 1024
_DEFAULT_CUSTOM_QTY = Decimal("1.000")

_idempotency_lock = Lock()
# Maps (store_id_str, customer_id_str, idempotency_key) -> (expires_at_monotonic, payload_hash, order_id)
_idempotency_cache: OrderedDict[tuple[str, str, str], tuple[float, str, uuid.UUID]] = (
    OrderedDict()
)


def clear_order_idempotency_cache() -> None:
    """Reset the in-process idempotency cache (used cleanly between test cases)."""
    with _idempotency_lock:
        _idempotency_cache.clear()


def _prune_idempotency_cache_locked(now: float) -> None:
    expired_keys = [k for k, (exp, _, _) in _idempotency_cache.items() if exp <= now]
    for k in expired_keys:
        _idempotency_cache.pop(k, None)
    while len(_idempotency_cache) > _IDEMPOTENCY_MAX_ENTRIES:
        _idempotency_cache.popitem(last=False)


def _compute_order_payload_fingerprint(
    payload: CustomerOrderCreateRequest,
    *,
    store_id: uuid.UUID,
    customer_id: uuid.UUID,
) -> str:
    canonical_items: list[dict[str, object]] = []
    for item in payload.items:
        if isinstance(item, OrderCatalogLineRequest):
            canonical_items.append(
                {
                    "item_type": "CATALOG",
                    "product_id": str(item.product_id),
                    "requested_qty": str(item.requested_qty),
                    "requested_unit": item.requested_unit.strip(),
                }
            )
        else:
            canonical_items.append(
                {
                    "item_type": "CUSTOM_REQUEST",
                    "custom_product_name": item.custom_product_name,
                    "requested_qty": (
                        str(item.requested_qty)
                        if item.requested_qty is not None
                        else None
                    ),
                    "requested_unit": item.requested_unit,
                    "notes": item.notes,
                }
            )
    encoded = json.dumps(
        {
            "store_id": str(store_id),
            "customer_id": str(customer_id),
            "items": canonical_items,
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _build_order_response(
    order: Order,
    items: list[OrderItem],
) -> CustomerOrderCreatedData:
    response_items = [
        OrderCreatedItemData(
            item_id=item.id,
            item_type="CATALOG" if item.item_type == "CATALOG" else "CUSTOM_REQUEST",
            product_id=item.product_id,
            item_name_en=item.item_name_en_snapshot,
            item_name_hi=item.item_name_hi_snapshot,
            requested_qty=item.requested_qty,
            requested_unit=item.requested_unit,
            is_quantity_specified=not (
                item.item_type == "CUSTOM_REQUEST"
                and item.requested_unit == UNSPECIFIED_CUSTOM_UNIT
                and item.requested_qty == _DEFAULT_CUSTOM_QTY
            ),
            notes=item.notes,
        )
        for item in items
    ]
    return CustomerOrderCreatedData(
        order_id=order.id,
        order_number=order.order_number,
        store_id=order.store_id,
        customer_id=order.customer_id,
        item_count=len(response_items),
        items=response_items,
        created_at=order.created_at,
    )


def _normalize_idempotency_key(raw_key: str | None) -> str | None:
    if raw_key is None:
        return None
    trimmed = raw_key.strip()
    if not trimmed:
        return None
    if len(trimmed) > 100:
        raise BadRequestException(
            "Idempotency-Key header must not exceed 100 characters.",
            error_code="INVALID_IDEMPOTENCY_KEY",
        )
    return trimmed


def _load_owned_active_customer_and_store(
    db: Session,
    *,
    actor: ActorIdentity,
    target_store_id: uuid.UUID,
) -> tuple[Store, Customer]:
    """Validate CUSTOMER actor, store isolation, and active DB rows with customer lock."""
    ensure_customer_ownership(
        actor,
        resource_store_id=target_store_id,
        resource_customer_id=actor.customer_id,
    )

    store = db.scalar(
        select(Store).where(
            Store.id == actor.store_id,
            Store.is_active.is_(True),
        )
    )
    user = db.scalar(
        apply_store_scope(select(User), User, store_id=actor.store_id).where(
            User.id == actor.user_id,
            User.role == "CUSTOMER",
            User.is_active.is_(True),
        )
    )
    customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=actor.store_id)
        .where(
            Customer.id == actor.customer_id,
            Customer.user_id == actor.user_id,
            Customer.is_walkin_cash_generic.is_(False),
            Customer.is_active.is_(True),
        )
        .with_for_update()
    )

    if store is None or user is None or customer is None:
        raise ForbiddenException(
            "Customer account or store is inactive or unavailable.",
            error_code="ACCOUNT_INACTIVE",
        )
    return store, customer


def create_customer_order(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: CustomerOrderCreateRequest,
    idempotency_key: str | None = None,
) -> tuple[CustomerOrderCreatedData, bool]:
    """Atomically validate catalog/custom order items and persist an Order + OrderItems.

    Returns ``(order_data, is_idempotent_replay)``.
    """
    normalized_idem_key = _normalize_idempotency_key(idempotency_key)
    store, customer = _load_owned_active_customer_and_store(
        db,
        actor=actor,
        target_store_id=payload.store_id,
    )

    fingerprint: str | None = None
    cache_key: tuple[str, str, str] | None = None
    if normalized_idem_key is not None:
        fingerprint = _compute_order_payload_fingerprint(
            payload,
            store_id=store.id,
            customer_id=customer.id,
        )
        cache_key = (str(store.id), str(customer.id), normalized_idem_key)
        now = time.monotonic()
        with _idempotency_lock:
            _prune_idempotency_cache_locked(now)
            cached = _idempotency_cache.get(cache_key)
        if cached is not None:
            _expires, cached_hash, cached_order_id = cached
            if cached_hash != fingerprint:
                raise ConflictException(
                    "Idempotency-Key was already used with different order items.",
                    error_code="IDEMPOTENCY_CONFLICT",
                )
            existing_order = db.scalar(
                apply_store_scope(select(Order), Order, store_id=store.id)
                .options(selectinload(Order.items))
                .where(
                    Order.id == cached_order_id,
                    Order.customer_id == customer.id,
                )
            )
            if existing_order is not None:
                return _build_order_response(existing_order, list(existing_order.items)), True

    # Validate catalog items: disallow duplicate product_ids and verify store-scoped DB records.
    seen_product_ids: set[uuid.UUID] = set()
    catalog_product_ids: list[uuid.UUID] = []
    for line in payload.items:
        if isinstance(line, OrderCatalogLineRequest):
            if line.product_id in seen_product_ids:
                raise BusinessRuleException(
                    "Duplicate catalog product lines in the same order are not allowed.",
                    error_code="DUPLICATE_ORDER_PRODUCT",
                )
            seen_product_ids.add(line.product_id)
            catalog_product_ids.append(line.product_id)

    products_by_id: dict[uuid.UUID, Product] = {}
    if catalog_product_ids:
        matched_products = list(
            db.scalars(
                apply_store_scope(select(Product), Product, store_id=store.id).where(
                    Product.id.in_(catalog_product_ids)
                )
            )
        )
        products_by_id = {product.id: product for product in matched_products}
        missing_ids = [pid for pid in catalog_product_ids if pid not in products_by_id]
        if missing_ids:
            foreign_exists = db.scalar(
                select(Product.id).where(Product.id.in_(missing_ids))
            )
            if foreign_exists is not None:
                orders_logger.warning(
                    "Blocked cross-store catalog order attempt store=%s customer=%s",
                    store.id,
                    customer.id,
                )
                raise ForbiddenException(
                    "One or more selected products do not belong to your store.",
                    error_code="CROSS_STORE_ACCESS_FORBIDDEN",
                )
            raise NotFoundException(
                "One or more selected catalog products were not found.",
                error_code="PRODUCT_NOT_FOUND",
            )

        for pid in catalog_product_ids:
            product = products_by_id[pid]
            if not product.is_active or not product.is_available:
                raise BusinessRuleException(
                    "One or more selected catalog products are currently unavailable for ordering.",
                    error_code="PRODUCT_UNAVAILABLE",
                )

    try:
        seq_val = db.execute(text("SELECT nextval('seq_order_number')")).scalar_one()
        order_number = f"ORD-{int(seq_val):06d}"

        order = Order(
            store_id=store.id,
            customer_id=customer.id,
            order_number=order_number,
        )
        db.add(order)
        db.flush()

        order_items: list[OrderItem] = []
        for line in payload.items:
            if isinstance(line, OrderCatalogLineRequest):
                product = products_by_id[line.product_id]
                order_items.append(
                    OrderItem(
                        store_id=store.id,
                        order_id=order.id,
                        item_type="CATALOG",
                        product_id=product.id,
                        item_name_en_snapshot=product.name_en,
                        item_name_hi_snapshot=product.name_hi,
                        requested_qty=line.requested_qty,
                        requested_unit=line.requested_unit.strip(),
                        is_available=True,
                        notes=None,
                    )
                )
            else:
                has_specified_qty = (
                    line.requested_qty is not None and line.requested_unit is not None
                )
                persisted_qty = (
                    line.requested_qty
                    if line.requested_qty is not None
                    else _DEFAULT_CUSTOM_QTY
                )
                persisted_unit = (
                    line.requested_unit.strip()
                    if has_specified_qty and line.requested_unit is not None
                    else UNSPECIFIED_CUSTOM_UNIT
                )
                order_items.append(
                    OrderItem(
                        store_id=store.id,
                        order_id=order.id,
                        item_type="CUSTOM_REQUEST",
                        product_id=None,
                        item_name_en_snapshot=line.custom_product_name,
                        item_name_hi_snapshot=None,
                        requested_qty=persisted_qty,
                        requested_unit=persisted_unit,
                        is_available=True,
                        notes=line.notes,
                    )
                )

        db.add_all(order_items)
        db.flush()

        create_new_order_notification(
            db,
            store_id=store.id,
            order_id=order.id,
            order_number=order.order_number,
            item_count=len(order_items),
        )

        db.commit()
        db.refresh(order)
        for item in order_items:
            db.refresh(item)
        trigger_outbox_dispatch_async()
    except AppException:
        db.rollback()
        raise
    except SQLAlchemyError:
        db.rollback()
        orders_logger.exception(
            "Database failure creating order store=%s customer=%s",
            store.id,
            customer.id,
        )
        raise AppException(
            "Unable to save your order right now. Please try again.",
            status_code=500,
            error_code="ORDER_PERSISTENCE_FAILED",
        )

    if cache_key is not None and fingerprint is not None:
        with _idempotency_lock:
            now = time.monotonic()
            _prune_idempotency_cache_locked(now)
            _idempotency_cache[cache_key] = (
                now + _IDEMPOTENCY_TTL_SECONDS,
                fingerprint,
                order.id,
            )

    orders_logger.info(
        "Created order order_id=%s order_number=%s store=%s customer=%s items=%d",
        order.id,
        order.order_number,
        store.id,
        customer.id,
        len(order_items),
    )
    return _build_order_response(order, order_items), False


def list_shopkeeper_orders(
    db: Session,
    *,
    actor: ActorIdentity,
    page: int = 1,
    page_size: int = 20,
) -> tuple[ShopkeeperOrderListData, PaginationMeta]:
    """Return paginated newest-first orders belonging strictly to the shopkeeper's store."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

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
            "Shopkeeper account or store is inactive or unauthorized.",
            error_code="ACCOUNT_INACTIVE",
        )

    total_items = int(
        db.scalar(
            apply_store_scope(select(func.count(Order.id)), Order, store_id=store.id)
        )
        or 0
    )
    total_pages = (total_items + page_size - 1) // page_size if total_items > 0 else 0
    offset = (page - 1) * page_size

    item_count_subq = (
        select(
            OrderItem.order_id.label("order_id"),
            func.count(OrderItem.id).label("item_count"),
        )
        .where(OrderItem.store_id == store.id)
        .group_by(OrderItem.order_id)
        .subquery()
    )

    stmt = (
        select(
            Order.id,
            Order.order_number,
            Order.store_id,
            Order.created_at,
            Customer.full_name,
            func.coalesce(item_count_subq.c.item_count, 0).label("item_count"),
        )
        .join(
            Customer,
            and_(
                Customer.id == Order.customer_id,
                Customer.store_id == store.id,
            ),
        )
        .outerjoin(item_count_subq, item_count_subq.c.order_id == Order.id)
        .where(Order.store_id == store.id)
        .order_by(Order.created_at.desc(), Order.id.desc())
        .offset(offset)
        .limit(page_size)
    )
    rows = db.execute(stmt).all()

    summaries = [
        ShopkeeperOrderSummaryData(
            order_id=row.id,
            order_number=row.order_number,
            store_id=row.store_id,
            customer_display_name=(row.full_name or "").strip() or "Customer",
            item_count=int(row.item_count or 0),
            created_at=row.created_at,
        )
        for row in rows
    ]

    meta = PaginationMeta(
        page=page,
        page_size=page_size,
        total_items=total_items,
        total_pages=total_pages,
        has_next=page < total_pages,
        has_previous=page > 1 and total_items > 0,
    )
    return ShopkeeperOrderListData(store_id=store.id, orders=summaries), meta


def _load_order_detail_rows(
    db: Session,
    *,
    store_id: uuid.UUID,
    order_id: uuid.UUID,
    lock_items: bool = False,
) -> tuple[bool, list[tuple[OrderItem, str | None, str | None]]]:
    has_invoice = (
        db.scalar(
            apply_store_scope(select(Invoice.id), Invoice, store_id=store_id).where(
                Invoice.order_id == order_id
            )
        )
        is not None
    )

    stmt = (
        apply_store_scope(
            select(OrderItem, Product.name_en, Product.name_hi),
            OrderItem,
            store_id=store_id,
        )
        .outerjoin(
            Product,
            and_(
                Product.id == OrderItem.product_id,
                Product.store_id == store_id,
                OrderItem.item_type == "CATALOG",
            ),
        )
        .where(OrderItem.order_id == order_id)
        .order_by(OrderItem.created_at.asc(), OrderItem.id.asc())
    )
    if lock_items:
        stmt = stmt.with_for_update(of=OrderItem)
    item_rows = db.execute(stmt).all()
    return has_invoice, [(row[0], row[1], row[2]) for row in item_rows]


def _build_customer_detail_for_order(
    db: Session,
    *,
    store_id: uuid.UUID,
    customer_id: uuid.UUID,
) -> ShopkeeperOrderCustomerDetailData:
    customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=store_id).where(
            Customer.id == customer_id
        )
    )
    if customer is None:
        return ShopkeeperOrderCustomerDetailData(
            customer_id=None,
            display_name="Customer",
            mobile_number=None,
            is_walkin_cash_generic=False,
            is_customer_available=False,
        )
    if customer.is_walkin_cash_generic:
        return ShopkeeperOrderCustomerDetailData(
            customer_id=customer.id,
            display_name=(customer.full_name or "").strip() or "Walk-in Cash Customer",
            mobile_number=None,
            is_walkin_cash_generic=True,
            is_customer_available=True,
        )
    normalized_mobile = (customer.mobile_number or "").strip() or None
    return ShopkeeperOrderCustomerDetailData(
        customer_id=customer.id,
        display_name=(customer.full_name or "").strip() or "Customer",
        mobile_number=normalized_mobile,
        is_walkin_cash_generic=False,
        is_customer_available=True,
    )


def _resolve_order_item_display_fields(
    item: OrderItem,
    product_name_en: str | None,
    product_name_hi: str | None,
) -> tuple[bool, str, str | None, bool]:
    is_catalog = item.item_type == "CATALOG"
    resolved_name_en = (
        product_name_en
        if is_catalog and product_name_en is not None
        else item.item_name_en_snapshot
    )
    resolved_name_hi = (
        product_name_hi
        if is_catalog and product_name_en is not None
        else item.item_name_hi_snapshot
    )
    is_qty_specified = not (
        not is_catalog
        and item.requested_unit == UNSPECIFIED_CUSTOM_UNIT
        and item.requested_qty == _DEFAULT_CUSTOM_QTY
    )
    return is_catalog, resolved_name_en, resolved_name_hi, is_qty_specified


def _build_shopkeeper_order_detail_data(
    db: Session,
    *,
    store_id: uuid.UUID,
    order: Order,
) -> ShopkeeperOrderDetailData:
    customer_detail = _build_customer_detail_for_order(
        db, store_id=store_id, customer_id=order.customer_id
    )

    has_invoice, item_rows = _load_order_detail_rows(
        db, store_id=store_id, order_id=order.id
    )

    detail_items: list[ShopkeeperOrderItemDetailData] = []
    for item, product_name_en, product_name_hi in item_rows:
        is_catalog, resolved_name_en, resolved_name_hi, is_qty_specified = (
            _resolve_order_item_display_fields(item, product_name_en, product_name_hi)
        )
        detail_items.append(
            ShopkeeperOrderItemDetailData(
                order_item_id=item.id,
                item_type="CATALOG" if is_catalog else "CUSTOM_REQUEST",
                product_id=item.product_id if is_catalog else None,
                item_name_en=resolved_name_en,
                item_name_hi=resolved_name_hi,
                requested_qty=item.requested_qty,
                requested_unit=item.requested_unit,
                is_quantity_specified=is_qty_specified,
                is_available=item.is_available,
                fulfilled_qty=item.fulfilled_qty,
                fulfilled_unit=item.fulfilled_unit,
                manual_line_amount=item.manual_line_amount,
                notes=item.notes,
            )
        )

    return ShopkeeperOrderDetailData(
        order_id=order.id,
        order_number=order.order_number,
        store_id=order.store_id,
        created_at=order.created_at,
        is_cancelled=order.is_cancelled,
        has_invoice=has_invoice,
        item_count=len(detail_items),
        customer=customer_detail,
        items=detail_items,
    )


def get_shopkeeper_order_details(
    db: Session,
    *,
    actor: ActorIdentity,
    order_id: uuid.UUID,
) -> ShopkeeperOrderDetailData:
    """Return store-scoped order details, customer info, and review status.

    Returns HTTP 404 for orders outside actor.store_id without leaking another store's data.
    """
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)

    order = db.scalar(
        apply_store_scope(select(Order), Order, store_id=store.id).where(
            Order.id == order_id
        )
    )
    if order is None:
        orders_logger.info(
            "Order detail lookup returned not found store=%s order_id=%s",
            store.id,
            order_id,
        )
        raise NotFoundException(
            "Order was not found.",
            error_code="ORDER_NOT_FOUND",
        )

    return _build_shopkeeper_order_detail_data(db, store_id=store.id, order=order)


def _lock_editable_order_and_items(
    db: Session,
    *,
    actor: ActorIdentity,
    order_id: uuid.UUID,
    requested_item_ids: list[uuid.UUID],
    cancelled_message: str,
    invoiced_message: str,
) -> tuple[Store, Order, dict[uuid.UUID, OrderItem]]:
    """Verify shopkeeper ownership, lock an uncancelled/uninvoiced order, and lock requested items."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)

    order = db.scalar(
        apply_store_scope(select(Order), Order, store_id=store.id)
        .where(Order.id == order_id)
        .with_for_update()
    )
    if order is None:
        raise NotFoundException(
            "Order was not found.",
            error_code="ORDER_NOT_FOUND",
        )

    if order.is_cancelled:
        raise ConflictException(
            cancelled_message,
            error_code="ORDER_CANCELLED",
        )

    existing_invoice_id = db.scalar(
        apply_store_scope(select(Invoice.id), Invoice, store_id=store.id).where(
            Invoice.order_id == order.id
        )
    )
    if existing_invoice_id is not None:
        raise ConflictException(
            invoiced_message,
            error_code="ORDER_ALREADY_INVOICED",
        )

    seen_item_ids: set[uuid.UUID] = set()
    unique_item_ids: list[uuid.UUID] = []
    for item_id in requested_item_ids:
        if item_id in seen_item_ids:
            raise BusinessRuleException(
                "Duplicate order_item_id in update payload is not allowed.",
                error_code="DUPLICATE_ORDER_ITEM",
            )
        seen_item_ids.add(item_id)
        unique_item_ids.append(item_id)

    db_items = list(
        db.scalars(
            apply_store_scope(select(OrderItem), OrderItem, store_id=store.id)
            .where(
                OrderItem.order_id == order.id,
                OrderItem.id.in_(unique_item_ids),
            )
            .with_for_update()
        )
    )
    items_by_id = {item.id: item for item in db_items}

    missing_ids = [item_id for item_id in unique_item_ids if item_id not in items_by_id]
    if missing_ids:
        raise NotFoundException(
            "One or more requested order items were not found in this order.",
            error_code="ORDER_ITEM_NOT_FOUND",
        )

    catalog_product_ids = [
        item.product_id
        for item in db_items
        if item.item_type == "CATALOG" and item.product_id is not None
    ]
    if catalog_product_ids:
        owned_product_ids = set(
            db.scalars(
                apply_store_scope(select(Product.id), Product, store_id=store.id).where(
                    Product.id.in_(catalog_product_ids)
                )
            )
        )
        for item in db_items:
            if item.item_type == "CATALOG" and (
                item.product_id is None or item.product_id not in owned_product_ids
            ):
                raise BusinessRuleException(
                    "Catalog order item references a missing or cross-store product.",
                    error_code="PRODUCT_OWNERSHIP_INVALID",
                )

    return store, order, items_by_id


def review_shopkeeper_order_items(
    db: Session,
    *,
    actor: ActorIdentity,
    order_id: uuid.UUID,
    payload: ShopkeeperOrderReviewRequest,
) -> ShopkeeperOrderDetailData:
    """Update fulfilled quantities & availability for order items strictly within store scope.

    Preserves requested_qty, requested_unit, custom-request separation, and clears stale manual_line_amount
    whenever an item is marked unavailable or its fulfilled quantity is cleared.
    """
    store, order, items_by_id = _lock_editable_order_and_items(
        db,
        actor=actor,
        order_id=order_id,
        requested_item_ids=[entry.order_item_id for entry in payload.items],
        cancelled_message="Cancelled orders cannot be reviewed.",
        invoiced_message="Invoiced orders cannot be reviewed; billing corrections require Credit/Debit Adjustment Notes.",
    )

    for entry in payload.items:
        item = items_by_id[entry.order_item_id]
        if not entry.is_available:
            item.is_available = False
            item.fulfilled_qty = None
            item.fulfilled_unit = None
            item.manual_line_amount = None
            continue

        item.is_available = True
        if entry.fulfilled_qty is None:
            item.fulfilled_qty = None
            item.fulfilled_unit = None
            item.manual_line_amount = None
            continue

        resolved_unit = entry.fulfilled_unit
        if resolved_unit is None:
            is_unspecified_custom = (
                item.item_type == "CUSTOM_REQUEST"
                and item.requested_unit == UNSPECIFIED_CUSTOM_UNIT
                and item.requested_qty == _DEFAULT_CUSTOM_QTY
            )
            if is_unspecified_custom:
                raise BusinessRuleException(
                    "Provide a valid unit when entering fulfilled quantity for a custom request.",
                    error_code="FULFILLED_UNIT_REQUIRED",
                )
            resolved_unit = item.requested_unit
        elif (
            item.item_type == "CUSTOM_REQUEST"
            and resolved_unit.strip().lower() == UNSPECIFIED_CUSTOM_UNIT
        ):
            raise BusinessRuleException(
                "Fulfilled unit cannot be 'unspecified'.",
                error_code="INVALID_FULFILLED_UNIT",
            )

        item.fulfilled_qty = entry.fulfilled_qty
        item.fulfilled_unit = resolved_unit

    db.commit()
    orders_logger.info(
        "Updated order review store=%s order_id=%s items=%d",
        store.id,
        order.id,
        len(payload.items),
    )
    return _build_shopkeeper_order_detail_data(db, store_id=store.id, order=order)


def update_shopkeeper_order_manual_prices(
    db: Session,
    *,
    actor: ActorIdentity,
    order_id: uuid.UUID,
    payload: ShopkeeperOrderManualPricesRequest,
) -> ShopkeeperOrderDetailData:
    """Persist shopkeeper-entered manual_line_amount values for eligible fulfilled order items.

    Rejects unavailable items and unfulfilled items, never copies internal_reference_price,
    preserves requested_qty/fulfilled_qty, and leaves total calculation & invoice creation for Phases 47-48.
    """
    store, order, items_by_id = _lock_editable_order_and_items(
        db,
        actor=actor,
        order_id=order_id,
        requested_item_ids=[entry.order_item_id for entry in payload.items],
        cancelled_message="Cancelled orders cannot receive manual prices.",
        invoiced_message="Invoiced orders cannot have manual line prices modified; billing corrections require Credit/Debit Adjustment Notes.",
    )

    for entry in payload.items:
        item = items_by_id[entry.order_item_id]
        if not item.is_available:
            raise BusinessRuleException(
                "Unavailable order items cannot receive a billable manual amount.",
                error_code="ITEM_UNAVAILABLE_FOR_PRICING",
            )
        if (
            item.fulfilled_qty is None
            or item.fulfilled_qty <= Decimal("0")
            or not (item.fulfilled_unit and item.fulfilled_unit.strip())
        ):
            raise BusinessRuleException(
                "Review and enter fulfilled quantity before setting a manual line amount.",
                error_code="ITEM_NOT_FULFILLED",
            )

        item.manual_line_amount = entry.manual_line_amount

    db.commit()
    orders_logger.info(
        "Updated order manual line prices store=%s order_id=%s items=%d",
        store.id,
        order.id,
        len(payload.items),
    )
    return _build_shopkeeper_order_detail_data(db, store_id=store.id, order=order)


def _compute_bill_summary_from_rows(
    *,
    order: Order,
    has_invoice: bool,
    item_rows: list[tuple[OrderItem, str | None, str | None]],
    require_complete: bool,
) -> ShopkeeperOrderBillSummaryData:
    unavailable_item_count = 0
    billable_items: list[ShopkeeperBillableItemLineData] = []
    missing_price_items: list[ShopkeeperPendingPriceItemData] = []
    unfulfilled_items: list[ShopkeeperUnfulfilledItemData] = []
    subtotal_sum = Decimal("0.00")

    for item, product_name_en, product_name_hi in item_rows:
        is_catalog, resolved_name_en, resolved_name_hi, is_qty_specified = (
            _resolve_order_item_display_fields(item, product_name_en, product_name_hi)
        )
        item_type = "CATALOG" if is_catalog else "CUSTOM_REQUEST"

        if not item.is_available:
            unavailable_item_count += 1
            continue

        fulfilled_unit = (item.fulfilled_unit or "").strip()
        has_valid_fulfillment = (
            item.fulfilled_qty is not None
            and item.fulfilled_qty > Decimal("0")
            and bool(fulfilled_unit)
            and fulfilled_unit.lower() != UNSPECIFIED_CUSTOM_UNIT
        )
        if not has_valid_fulfillment:
            unfulfilled_items.append(
                ShopkeeperUnfulfilledItemData(
                    order_item_id=item.id,
                    item_type=item_type,
                    item_name_en=resolved_name_en,
                    item_name_hi=resolved_name_hi,
                    requested_qty=item.requested_qty,
                    requested_unit=item.requested_unit,
                    is_quantity_specified=is_qty_specified,
                )
            )
            continue

        assert item.fulfilled_qty is not None
        if item.manual_line_amount is None:
            missing_price_items.append(
                ShopkeeperPendingPriceItemData(
                    order_item_id=item.id,
                    item_type=item_type,
                    item_name_en=resolved_name_en,
                    item_name_hi=resolved_name_hi,
                    fulfilled_qty=item.fulfilled_qty,
                    fulfilled_unit=fulfilled_unit,
                )
            )
            continue

        line_amount = item.manual_line_amount.quantize(Decimal("0.01"))
        subtotal_sum += line_amount
        billable_items.append(
            ShopkeeperBillableItemLineData(
                order_item_id=item.id,
                item_type=item_type,
                item_name_en=resolved_name_en,
                item_name_hi=resolved_name_hi,
                fulfilled_qty=item.fulfilled_qty,
                fulfilled_unit=fulfilled_unit,
                manual_line_amount=line_amount,
            )
        )

    priced_item_count = len(billable_items)
    pending_price_item_count = len(missing_price_items)
    unfulfilled_item_count = len(unfulfilled_items)
    eligible_item_count = priced_item_count + pending_price_item_count
    subtotal = (
        subtotal_sum.quantize(Decimal("0.01")) if priced_item_count > 0 else None
    )

    if order.is_cancelled:
        pricing_status = "CANCELLED"
        is_pricing_complete = False
        is_ready_for_billing = False
    elif unfulfilled_item_count > 0:
        pricing_status = "PENDING_QUANTITY_REVIEW"
        is_pricing_complete = False
        is_ready_for_billing = False
    elif eligible_item_count == 0:
        pricing_status = "NO_BILLABLE_ITEMS"
        is_pricing_complete = False
        is_ready_for_billing = False
    elif pending_price_item_count > 0:
        pricing_status = "INCOMPLETE_PRICES"
        is_pricing_complete = False
        is_ready_for_billing = False
    else:
        pricing_status = "COMPLETE"
        is_pricing_complete = True
        is_ready_for_billing = not has_invoice

    if require_complete:
        if order.is_cancelled:
            raise ConflictException(
                "Cancelled orders cannot calculate a final bill total.",
                error_code="ORDER_CANCELLED",
            )
        if unfulfilled_item_count > 0:
            raise BusinessRuleException(
                "Complete quantity review for all available items before calculating the final bill total.",
                error_code="PENDING_ORDER_REVIEW",
            )
        if eligible_item_count == 0:
            raise BusinessRuleException(
                "Order has no billable fulfilled items.",
                error_code="NO_BILLABLE_ITEMS",
            )
        if pending_price_item_count > 0:
            raise BusinessRuleException(
                "Enter manual amounts for all billable items before calculating the final bill total.",
                error_code="INCOMPLETE_BILL_PRICING",
            )

    return ShopkeeperOrderBillSummaryData(
        order_id=order.id,
        order_number=order.order_number,
        store_id=order.store_id,
        currency="INR",
        is_cancelled=order.is_cancelled,
        has_invoice=has_invoice,
        total_item_count=len(item_rows),
        eligible_item_count=eligible_item_count,
        priced_item_count=priced_item_count,
        pending_price_item_count=pending_price_item_count,
        unfulfilled_item_count=unfulfilled_item_count,
        unavailable_item_count=unavailable_item_count,
        is_pricing_complete=is_pricing_complete,
        is_ready_for_billing=is_ready_for_billing,
        pricing_status=pricing_status,
        subtotal=subtotal,
        billable_items=billable_items,
        missing_price_items=missing_price_items,
        unfulfilled_items=unfulfilled_items,
    )


def calculate_shopkeeper_order_bill_summary(
    db: Session,
    *,
    actor: ActorIdentity,
    order_id: uuid.UUID,
    require_complete: bool = False,
) -> ShopkeeperOrderBillSummaryData:
    """Calculate authoritative Decimal subtotal from manually entered order_item amounts.

    - Sums ONLY available, fulfilled items with valid fulfilled_qty/unit and manual_line_amount != NULL.
    - NEVER multiplies manual_line_amount by quantity and NEVER reads internal_reference_price.
    - Never silently treats missing manual_line_amount values as 0.00.
    - Read-only: creates zero invoices, payments, or Udhaar entries.
    """
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)

    order = db.scalar(
        apply_store_scope(select(Order), Order, store_id=store.id).where(
            Order.id == order_id
        )
    )
    if order is None:
        raise NotFoundException(
            "Order was not found.",
            error_code="ORDER_NOT_FOUND",
        )

    has_invoice, item_rows = _load_order_detail_rows(
        db, store_id=store.id, order_id=order.id
    )
    return _compute_bill_summary_from_rows(
        order=order,
        has_invoice=has_invoice,
        item_rows=item_rows,
        require_complete=require_complete,
    )


def _clean_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped if stripped else None


def _build_shopkeeper_invoice_data(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
    order_number: str | None,
    store: Store | None = None,
) -> ShopkeeperInvoiceData:
    resolved_store = store or db.scalar(select(Store).where(Store.id == store_id))
    store_data = (
        ShopkeeperInvoiceStoreData(
            store_id=resolved_store.id,
            name_en=resolved_store.name_en,
            name_hi=_clean_optional_text(resolved_store.name_hi),
            phone_number=_clean_optional_text(resolved_store.phone_number),
            address_line=_clean_optional_text(resolved_store.address_line),
            opening_hours=_clean_optional_text(resolved_store.opening_hours),
        )
        if resolved_store is not None
        else None
    )
    customer_detail = _build_customer_detail_for_order(
        db, store_id=store_id, customer_id=invoice.customer_id
    )
    persisted_items = list(
        db.scalars(
            apply_store_scope(select(InvoiceItem), InvoiceItem, store_id=store_id)
            .where(InvoiceItem.invoice_id == invoice.id)
            .order_by(InvoiceItem.created_at.asc(), InvoiceItem.id.asc())
        )
    )
    response_items = [
        ShopkeeperInvoiceItemData(
            invoice_item_id=inv_item.id,
            order_item_id=inv_item.order_item_id,
            item_type=inv_item.item_type,  # type: ignore[arg-type]
            product_id=inv_item.product_id,
            description_en=inv_item.description_en,
            description_hi=inv_item.description_hi,
            fulfilled_qty=inv_item.fulfilled_qty,
            unit_label=inv_item.unit_label,
            line_amount=inv_item.line_amount.quantize(Decimal("0.01")),
        )
        for inv_item in persisted_items
    ]
    return ShopkeeperInvoiceData(
        invoice_id=invoice.id,
        invoice_number=invoice.invoice_number,
        invoice_source=invoice.invoice_source,  # type: ignore[arg-type]
        store_id=invoice.store_id,
        store=store_data,
        order_id=invoice.order_id,
        order_number=order_number,
        customer=customer_detail,
        currency="INR",
        is_walkin_cash_generic=invoice.is_walkin_cash_generic,
        original_total=invoice.original_total.quantize(Decimal("0.01")),
        is_immutable=True,
        item_count=len(response_items),
        items=response_items,
        created_at=invoice.created_at,
    )


def get_shopkeeper_order_invoice(
    db: Session,
    *,
    actor: ActorIdentity,
    order_id: uuid.UUID,
) -> ShopkeeperInvoiceData:
    """Retrieve the immutable persisted invoice snapshot for a store-scoped order."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    order = db.scalar(
        apply_store_scope(select(Order), Order, store_id=store.id).where(
            Order.id == order_id
        )
    )
    if order is None:
        raise NotFoundException(
            "Order was not found.",
            error_code="ORDER_NOT_FOUND",
        )

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
            Invoice.order_id == order.id
        )
    )
    if invoice is None:
        raise NotFoundException(
            "No invoice has been generated for this order yet.",
            error_code="INVOICE_NOT_FOUND",
        )

    return _build_shopkeeper_invoice_data(
        db,
        store_id=store.id,
        invoice=invoice,
        order_number=order.order_number,
        store=store,
    )


def generate_shopkeeper_order_invoice(
    db: Session,
    *,
    actor: ActorIdentity,
    order_id: uuid.UUID,
) -> ShopkeeperInvoiceData:
    """Atomically generate an immutable Invoice + InvoiceItem snapshots for a reviewed & priced order.

    - Reuses Phase 47 _compute_bill_summary_from_rows(require_complete=True) as total authority.
    - Uses row locking (FOR UPDATE) and PostgreSQL seq_invoice_number for concurrency safety.
    - Creates zero Payment or UdhaarLedgerEntry records (deferred to Phase 50+).
    """
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)

    order = db.scalar(
        apply_store_scope(select(Order), Order, store_id=store.id)
        .where(Order.id == order_id)
        .with_for_update()
    )
    if order is None:
        raise NotFoundException(
            "Order was not found.",
            error_code="ORDER_NOT_FOUND",
        )

    if order.is_cancelled:
        raise ConflictException(
            "Cancelled orders cannot be invoiced.",
            error_code="ORDER_CANCELLED",
        )

    existing_invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
            Invoice.order_id == order.id
        )
    )
    if existing_invoice is not None:
        raise ConflictException(
            "An invoice has already been generated for this order.",
            error_code="ORDER_ALREADY_INVOICED",
        )

    customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=store.id).where(
            Customer.id == order.customer_id
        )
    )
    if customer is None or customer.is_walkin_cash_generic:
        raise BusinessRuleException(
            "App order invoice requires a valid registered store customer.",
            error_code="INVALID_INVOICE_CUSTOMER",
        )

    _, item_rows = _load_order_detail_rows(
        db, store_id=store.id, order_id=order.id, lock_items=True
    )
    summary = _compute_bill_summary_from_rows(
        order=order,
        has_invoice=False,
        item_rows=item_rows,
        require_complete=True,
    )
    if summary.subtotal is None or not summary.billable_items:
        raise BusinessRuleException(
            "Order is not eligible for invoice generation.",
            error_code="INCOMPLETE_BILL_PRICING",
        )

    items_by_id = {item.id: item for item, _, _ in item_rows}
    for billable in summary.billable_items:
        src_item = items_by_id.get(billable.order_item_id)
        if src_item is not None and src_item.item_type == "CATALOG" and src_item.product_id is None:
            raise BusinessRuleException(
                "Catalog billable item is missing a valid product reference.",
                error_code="PRODUCT_OWNERSHIP_INVALID",
            )

    try:
        seq_val = db.execute(text("SELECT nextval('seq_invoice_number')")).scalar_one()
        invoice_number = f"INV-{int(seq_val):06d}"

        invoice = Invoice(
            store_id=store.id,
            customer_id=order.customer_id,
            order_id=order.id,
            ocr_session_id=None,
            invoice_number=invoice_number,
            invoice_source="APP_ORDER",
            is_walkin_cash_generic=False,
            original_total=summary.subtotal.quantize(Decimal("0.01")),
            created_by_user_id=actor.user_id,
        )
        db.add(invoice)
        db.flush()

        invoice_items: list[InvoiceItem] = []
        for billable in summary.billable_items:
            src_item = items_by_id[billable.order_item_id]
            is_catalog = billable.item_type == "CATALOG"
            invoice_items.append(
                InvoiceItem(
                    store_id=store.id,
                    invoice_id=invoice.id,
                    order_item_id=src_item.id,
                    item_type=billable.item_type,
                    product_id=src_item.product_id if is_catalog else None,
                    description_en=billable.item_name_en,
                    description_hi=billable.item_name_hi,
                    fulfilled_qty=billable.fulfilled_qty,
                    unit_label=billable.fulfilled_unit,
                    line_amount=billable.manual_line_amount.quantize(Decimal("0.01")),
                )
            )
        db.add_all(invoice_items)
        db.flush()
        record_invoice_debit_entry(
            db,
            store_id=store.id,
            invoice=invoice,
            created_by_user_id=actor.user_id,
        )
        create_invoice_generated_notification(
            db,
            store_id=store.id,
            invoice=invoice,
        )
        db.commit()
        trigger_outbox_dispatch_async()
    except AppException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        constraint_name = getattr(getattr(exc, "orig", None), "diag", None)
        diag_name = getattr(constraint_name, "constraint_name", "") or ""
        if "order_id" in diag_name or "uq_invoices_order_id" in str(exc):
            raise ConflictException(
                "An invoice has already been generated for this order.",
                error_code="ORDER_ALREADY_INVOICED",
            ) from exc
        orders_logger.exception(
            "Database integrity failure during invoice generation store=%s order_id=%s",
            store.id,
            order.id,
        )
        raise
    except SQLAlchemyError:
        db.rollback()
        orders_logger.exception(
            "Database failure during atomic invoice generation store=%s order_id=%s",
            store.id,
            order.id,
        )
        raise

    db.refresh(invoice)
    orders_logger.info(
        "Generated final invoice store=%s order_id=%s invoice_id=%s items=%d",
        store.id,
        order.id,
        invoice.id,
        len(invoice_items),
    )
    return _build_shopkeeper_invoice_data(
        db,
        store_id=store.id,
        invoice=invoice,
        order_number=order.order_number,
        store=store,
    )


def record_shopkeeper_invoice_share_attempt(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    payload: ShopkeeperInvoiceShareLogRequest,
) -> ShopkeeperInvoiceShareLogData:
    """Persist a truthful Android share-sheet attempt log row in whatsapp_share_logs.

    - Strictly scoped to actor.store_id (returns 404 INVOICE_NOT_FOUND outside store).
    - Records only Android Share Sheet outcomes; never assumes WhatsApp delivery or read status.
    - Leaves recipient_mobile NULL to avoid storing unnecessary/unverified personal data.
    """
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
            Invoice.id == invoice_id
        )
    )
    if invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    share_log = WhatsappShareLog(
        store_id=store.id,
        invoice_id=invoice.id,
        channel=payload.channel,
        recipient_mobile=None,
        shared_by_user_id=actor.user_id,
        delivery_status=payload.share_outcome,
    )
    try:
        db.add(share_log)
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        orders_logger.exception(
            "Database failure recording invoice share log store=%s invoice_id=%s",
            store.id,
            invoice.id,
        )
        raise

    db.refresh(share_log)
    orders_logger.info(
        "Recorded invoice share attempt store=%s invoice_id=%s channel=%s outcome=%s",
        store.id,
        invoice.id,
        share_log.channel,
        share_log.delivery_status,
    )
    return ShopkeeperInvoiceShareLogData(
        share_log_id=share_log.id,
        store_id=share_log.store_id,
        invoice_id=share_log.invoice_id,
        channel=share_log.channel,  # type: ignore[arg-type]
        share_outcome=share_log.delivery_status,
        shared_by_user_id=share_log.shared_by_user_id,
        created_at=share_log.created_at,
    )
