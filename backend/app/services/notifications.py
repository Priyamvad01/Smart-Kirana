"""Service layer for Phase 39/41 Shopkeeper New-Order Notifications & Transactional Outbox."""

from datetime import UTC, datetime
from decimal import Decimal
import uuid

from sqlalchemy import and_, func, select, update
from sqlalchemy.orm import Session

from app.core.exceptions import (
    BusinessRuleException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.billing import Invoice, Payment
from app.models.catalog import Customer
from app.models.notification import Notification, NotificationOutbox
from app.models.order import Order
from app.models.store_auth import Store, User
from app.schemas.common import PaginationMeta
from app.schemas.notifications import (
    MarkAllNotificationsReadData,
    MarkNotificationReadData,
    NotificationReadStatusFilterLiteral,
    ShopkeeperNotificationData,
    ShopkeeperNotificationListData,
    UnreadNotificationCountData,
)
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_customer,
    get_store_scoped_shopkeeper_context,
)
from app.services.whatsapp_outbox import create_whatsapp_delivery_entry

notifications_logger = get_logger("notifications")


def resolve_store_shopkeeper_recipient(
    db: Session,
    *,
    store_id: uuid.UUID,
) -> User:
    """Resolve the active SHOPKEEPER user strictly scoped to the order's store_id."""
    shopkeeper = db.scalar(
        apply_store_scope(select(User), User, store_id=store_id)
        .where(
            User.role == "SHOPKEEPER",
            User.is_active.is_(True),
        )
        .order_by(User.created_at.asc(), User.id.asc())
    )
    if shopkeeper is None:
        raise BusinessRuleException(
            "Store shopkeeper account is inactive or unavailable to receive orders.",
            error_code="SHOPKEEPER_UNAVAILABLE",
        )
    return shopkeeper


def create_new_order_notification(
    db: Session,
    *,
    store_id: uuid.UUID,
    order_id: uuid.UUID,
    order_number: str,
    item_count: int,
) -> tuple[Notification, NotificationOutbox]:
    """Create an individual NEW_ORDER notification + PENDING outbox record inside the active transaction.

    Does not commit or deliver FCM pushes directly (delivery belongs to Phase 61), keeping order
    creation and notification persistence strictly atomic within the caller's DB transaction.
    """
    shopkeeper = resolve_store_shopkeeper_recipient(db, store_id=store_id)

    existing_notification = db.scalar(
        apply_store_scope(select(Notification), Notification, store_id=store_id).where(
            Notification.recipient_user_id == shopkeeper.id,
            Notification.notification_type == "NEW_ORDER",
            Notification.reference_type == "ORDER",
            Notification.reference_id == order_id,
        )
    )
    if existing_notification is not None:
        existing_outbox = db.scalar(
            apply_store_scope(
                select(NotificationOutbox), NotificationOutbox, store_id=store_id
            ).where(NotificationOutbox.notification_id == existing_notification.id)
        )
        if existing_outbox is not None:
            create_whatsapp_delivery_entry(
                db,
                notification=existing_notification,
                recipient=shopkeeper,
                store=None,
                event_type="NEW_ORDER",
                template_payload_data={
                    "order_number": order_number,
                    "item_count": item_count,
                },
            )
            return existing_notification, existing_outbox

    item_noun = "item" if item_count == 1 else "items"
    notification = Notification(
        store_id=store_id,
        recipient_user_id=shopkeeper.id,
        notification_type="NEW_ORDER",
        reference_type="ORDER",
        reference_id=order_id,
        title_en=f"New Order {order_number}",
        title_hi=f"नया ऑर्डर {order_number}",
        body_en=(
            f"New customer order {order_number} ({item_count} {item_noun}) "
            "has arrived for review."
        ),
        body_hi=(
            f"समीक्षा के लिए {item_count} आइटम वाला नया ग्राहक ऑर्डर "
            f"{order_number} आया है।"
        ),
        is_read=False,
        read_at=None,
    )
    db.add(notification)
    db.flush()

    outbox_entry = NotificationOutbox(
        store_id=store_id,
        notification_id=notification.id,
        event_type="NEW_ORDER",
        payload_json={
            "event_type": "NEW_ORDER",
            "store_id": str(store_id),
            "notification_id": str(notification.id),
            "recipient_user_id": str(shopkeeper.id),
            "reference_type": "ORDER",
            "order_id": str(order_id),
            "order_number": order_number,
            "item_count": item_count,
        },
        delivery_status="PENDING",
        retry_count=0,
    )
    db.add(outbox_entry)
    db.flush()

    create_whatsapp_delivery_entry(
        db,
        notification=notification,
        recipient=shopkeeper,
        store=None,
        event_type="NEW_ORDER",
        template_payload_data={
            "order_number": order_number,
            "item_count": item_count,
        },
    )

    notifications_logger.info(
        "Queued NEW_ORDER notification_id=%s store=%s recipient=%s order_id=%s order_number=%s",
        notification.id,
        store_id,
        shopkeeper.id,
        order_id,
        order_number,
    )
    return notification, outbox_entry


def _count_unread_notifications(
    db: Session,
    *,
    store_id: uuid.UUID,
    recipient_user_id: uuid.UUID,
    allowed_types: tuple[str, ...],
) -> int:
    """Count unread notifications strictly scoped by store, recipient user, and allowed types."""
    return int(
        db.scalar(
            apply_store_scope(
                select(func.count(Notification.id)), Notification, store_id=store_id
            ).where(
                Notification.recipient_user_id == recipient_user_id,
                Notification.notification_type.in_(allowed_types),
                Notification.is_read.is_(False),
            )
        )
        or 0
    )


def _count_unread_new_order_notifications(
    db: Session,
    *,
    store_id: uuid.UUID,
    recipient_user_id: uuid.UUID,
) -> int:
    """Count unread NEW_ORDER notifications strictly scoped by store and recipient."""
    return _count_unread_notifications(
        db,
        store_id=store_id,
        recipient_user_id=recipient_user_id,
        allowed_types=("NEW_ORDER",),
    )


def _resolve_actor_notification_scope(
    db: Session,
    *,
    actor: ActorIdentity,
) -> tuple[uuid.UUID, uuid.UUID, tuple[str, ...]]:
    """Resolve authoritative (store_id, recipient_user_id, allowed_notification_types) by role."""
    if actor.role == "SHOPKEEPER":
        store, shopkeeper = get_store_scoped_shopkeeper_context(db, actor=actor)
        return store.id, shopkeeper.id, ("NEW_ORDER",)

    customer = get_store_scoped_customer(db, actor=actor)
    if customer.is_walkin_cash_generic or customer.user_id is None:
        raise ForbiddenException(
            "Registered customer account access is required.",
            error_code="ACCOUNT_INACTIVE",
        )
    return customer.store_id, customer.user_id, ("INVOICE_GENERATED", "PAYMENT_RECORDED")


def _load_reference_metadata_map(
    db: Session,
    *,
    store_id: uuid.UUID,
    notifications: list[Notification],
) -> dict[uuid.UUID, tuple[uuid.UUID | None, str | None, uuid.UUID | None, str | None]]:
    """Batch-load safe navigation references (order/invoice IDs & numbers) with zero N+1 queries."""
    order_ids = [n.reference_id for n in notifications if n.reference_type == "ORDER"]
    invoice_ids = {n.reference_id for n in notifications if n.reference_type == "INVOICE"}
    payment_ids = [n.reference_id for n in notifications if n.reference_type == "PAYMENT"]

    orders_map: dict[uuid.UUID, str] = {}
    if order_ids:
        for oid, onum in db.execute(
            apply_store_scope(
                select(Order.id, Order.order_number), Order, store_id=store_id
            ).where(Order.id.in_(order_ids))
        ).all():
            orders_map[oid] = onum

    payment_invoice_map: dict[uuid.UUID, uuid.UUID] = {}
    if payment_ids:
        for pid, inv_id in db.execute(
            apply_store_scope(
                select(Payment.id, Payment.invoice_id), Payment, store_id=store_id
            ).where(Payment.id.in_(payment_ids))
        ).all():
            payment_invoice_map[pid] = inv_id
            invoice_ids.add(inv_id)

    invoices_map: dict[uuid.UUID, str] = {}
    if invoice_ids:
        for iid, inum in db.execute(
            apply_store_scope(
                select(Invoice.id, Invoice.invoice_number), Invoice, store_id=store_id
            ).where(Invoice.id.in_(invoice_ids))
        ).all():
            invoices_map[iid] = inum

    result: dict[uuid.UUID, tuple[uuid.UUID | None, str | None, uuid.UUID | None, str | None]] = {}
    for n in notifications:
        if n.reference_type == "ORDER":
            result[n.id] = (n.reference_id, orders_map.get(n.reference_id), None, None)
        elif n.reference_type == "INVOICE":
            result[n.id] = (None, None, n.reference_id, invoices_map.get(n.reference_id))
        else:
            linked_inv_id = payment_invoice_map.get(n.reference_id)
            result[n.id] = (
                None,
                None,
                linked_inv_id,
                invoices_map.get(linked_inv_id) if linked_inv_id is not None else None,
            )
    return result


def list_actor_notifications(
    db: Session,
    *,
    actor: ActorIdentity,
    page: int = 1,
    page_size: int = 20,
    read_status: NotificationReadStatusFilterLiteral = "ALL",
    unread_only: bool = False,
) -> tuple[ShopkeeperNotificationListData, PaginationMeta]:
    """List newest-first paginated notifications scoped strictly to actor's store, user, and role."""
    store_id, recipient_user_id, allowed_types = _resolve_actor_notification_scope(
        db, actor=actor
    )
    effective_status: NotificationReadStatusFilterLiteral = (
        "UNREAD" if unread_only else read_status
    )

    base_filters = [
        Notification.recipient_user_id == recipient_user_id,
        Notification.notification_type.in_(allowed_types),
    ]
    if effective_status == "UNREAD":
        base_filters.append(Notification.is_read.is_(False))
    elif effective_status == "READ":
        base_filters.append(Notification.is_read.is_(True))

    total_items = int(
        db.scalar(
            apply_store_scope(
                select(func.count(Notification.id)), Notification, store_id=store_id
            ).where(*base_filters)
        )
        or 0
    )
    unread_count = _count_unread_notifications(
        db,
        store_id=store_id,
        recipient_user_id=recipient_user_id,
        allowed_types=allowed_types,
    )
    total_pages = (total_items + page_size - 1) // page_size if total_items > 0 else 0
    offset = (page - 1) * page_size

    notification_rows = list(
        db.scalars(
            apply_store_scope(select(Notification), Notification, store_id=store_id)
            .where(*base_filters)
            .order_by(Notification.created_at.desc(), Notification.id.desc())
            .offset(offset)
            .limit(page_size)
        )
    )
    ref_meta = _load_reference_metadata_map(
        db, store_id=store_id, notifications=notification_rows
    )

    items: list[ShopkeeperNotificationData] = []
    for n in notification_rows:
        order_id, order_number, invoice_id, invoice_number = ref_meta.get(
            n.id, (None, None, None, None)
        )
        items.append(
            ShopkeeperNotificationData(
                notification_id=n.id,
                store_id=n.store_id,
                recipient_user_id=n.recipient_user_id,
                notification_type=n.notification_type,  # type: ignore[arg-type]
                reference_type=n.reference_type,  # type: ignore[arg-type]
                reference_id=n.reference_id,
                order_id=order_id,
                order_number=order_number,
                invoice_id=invoice_id,
                invoice_number=invoice_number,
                title_en=n.title_en,
                title_hi=n.title_hi,
                body_en=n.body_en,
                body_hi=n.body_hi,
                is_read=n.is_read,
                read_at=n.read_at,
                created_at=n.created_at,
            )
        )

    meta = PaginationMeta(
        page=page,
        page_size=page_size,
        total_items=total_items,
        total_pages=total_pages,
        has_next=page < total_pages,
        has_previous=page > 1 and total_items > 0,
    )
    return (
        ShopkeeperNotificationListData(
            store_id=store_id,
            unread_count=unread_count,
            notifications=items,
        ),
        meta,
    )


def get_actor_unread_notification_count(
    db: Session,
    *,
    actor: ActorIdentity,
) -> UnreadNotificationCountData:
    """Return accurate persisted unread count using indexed COUNT query only."""
    store_id, recipient_user_id, allowed_types = _resolve_actor_notification_scope(
        db, actor=actor
    )
    unread_count = _count_unread_notifications(
        db,
        store_id=store_id,
        recipient_user_id=recipient_user_id,
        allowed_types=allowed_types,
    )
    return UnreadNotificationCountData(
        store_id=store_id,
        recipient_user_id=recipient_user_id,
        unread_count=unread_count,
    )


def mark_actor_notification_read(
    db: Session,
    *,
    actor: ActorIdentity,
    notification_id: uuid.UUID,
) -> MarkNotificationReadData:
    """Mark one notification owned strictly by actor as read (idempotent, IDOR-safe)."""
    store_id, recipient_user_id, allowed_types = _resolve_actor_notification_scope(
        db, actor=actor
    )

    notification = db.scalar(
        apply_store_scope(select(Notification), Notification, store_id=store_id)
        .where(
            Notification.id == notification_id,
            Notification.recipient_user_id == recipient_user_id,
            Notification.notification_type.in_(allowed_types),
        )
        .with_for_update()
    )
    if notification is None:
        foreign_exists = db.scalar(
            select(Notification.id).where(Notification.id == notification_id)
        )
        if foreign_exists is not None:
            notifications_logger.warning(
                "Blocked cross-store/cross-recipient notification read actor=%s store=%s notification_id=%s",
                recipient_user_id,
                store_id,
                notification_id,
            )
            raise ForbiddenException(
                "You do not have permission to access this notification.",
                error_code="CROSS_STORE_ACCESS_FORBIDDEN",
            )
        raise NotFoundException(
            "Notification was not found.",
            error_code="NOTIFICATION_NOT_FOUND",
        )

    if not notification.is_read:
        now_ts = datetime.now(UTC)
        notification.is_read = True
        notification.read_at = now_ts
        if notification.reference_type == "ORDER":
            db.execute(
                update(Order)
                .where(
                    Order.store_id == store_id,
                    Order.id == notification.reference_id,
                    Order.is_read.is_(False),
                )
                .values(is_read=True, read_at=now_ts)
            )
        db.commit()
        db.refresh(notification)
        notifications_logger.info(
            "Marked notification_id=%s read store=%s recipient=%s type=%s",
            notification.id,
            store_id,
            recipient_user_id,
            notification.notification_type,
        )

    ref_meta = _load_reference_metadata_map(
        db, store_id=store_id, notifications=[notification]
    )
    order_id, order_number, invoice_id, invoice_number = ref_meta.get(
        notification.id, (None, None, None, None)
    )
    unread_count = _count_unread_notifications(
        db,
        store_id=store_id,
        recipient_user_id=recipient_user_id,
        allowed_types=allowed_types,
    )
    return MarkNotificationReadData(
        notification_id=notification.id,
        store_id=notification.store_id,
        recipient_user_id=notification.recipient_user_id,
        notification_type=notification.notification_type,  # type: ignore[arg-type]
        reference_type=notification.reference_type,  # type: ignore[arg-type]
        reference_id=notification.reference_id,
        order_id=order_id,
        order_number=order_number,
        invoice_id=invoice_id,
        invoice_number=invoice_number,
        is_read=notification.is_read,
        read_at=notification.read_at,
        unread_count=unread_count,
    )


def mark_all_actor_notifications_read(
    db: Session,
    *,
    actor: ActorIdentity,
) -> MarkAllNotificationsReadData:
    """Atomically mark every unread notification owned strictly by actor as read."""
    store_id, recipient_user_id, allowed_types = _resolve_actor_notification_scope(
        db, actor=actor
    )
    now_ts = datetime.now(UTC)

    updated_rows = db.execute(
        update(Notification)
        .where(
            Notification.store_id == store_id,
            Notification.recipient_user_id == recipient_user_id,
            Notification.notification_type.in_(allowed_types),
            Notification.is_read.is_(False),
        )
        .values(is_read=True, read_at=now_ts)
        .returning(
            Notification.id,
            Notification.reference_type,
            Notification.reference_id,
        )
    ).all()

    order_ids = [
        row.reference_id for row in updated_rows if row.reference_type == "ORDER"
    ]
    if order_ids:
        db.execute(
            update(Order)
            .where(
                Order.store_id == store_id,
                Order.id.in_(order_ids),
                Order.is_read.is_(False),
            )
            .values(is_read=True, read_at=now_ts)
        )

    db.commit()
    remaining_unread = _count_unread_notifications(
        db,
        store_id=store_id,
        recipient_user_id=recipient_user_id,
        allowed_types=allowed_types,
    )
    notifications_logger.info(
        "Marked all notifications read count=%s store=%s recipient=%s role=%s",
        len(updated_rows),
        store_id,
        recipient_user_id,
        actor.role,
    )
    return MarkAllNotificationsReadData(
        store_id=store_id,
        marked_count=len(updated_rows),
        unread_count=remaining_unread,
    )


def list_shopkeeper_notifications(
    db: Session,
    *,
    actor: ActorIdentity,
    page: int = 1,
    page_size: int = 20,
    read_status: NotificationReadStatusFilterLiteral = "ALL",
    unread_only: bool = False,
) -> tuple[ShopkeeperNotificationListData, PaginationMeta]:
    """List paginated NEW_ORDER notifications strictly for the authenticated shopkeeper."""
    return list_actor_notifications(
        db,
        actor=actor,
        page=page,
        page_size=page_size,
        read_status=read_status,
        unread_only=unread_only,
    )


def mark_shopkeeper_notification_read(
    db: Session,
    *,
    actor: ActorIdentity,
    notification_id: uuid.UUID,
) -> MarkNotificationReadData:
    """Mark one NEW_ORDER notification owned by actor as read (idempotent if already read)."""
    return mark_actor_notification_read(
        db,
        actor=actor,
        notification_id=notification_id,
    )


def mark_all_shopkeeper_notifications_read(
    db: Session,
    *,
    actor: ActorIdentity,
) -> MarkAllNotificationsReadData:
    """Atomically mark all unread NEW_ORDER notifications for the authenticated shopkeeper as read."""
    return mark_all_actor_notifications_read(db, actor=actor)


def _resolve_registered_customer_recipient_user(
    db: Session,
    *,
    store_id: uuid.UUID,
    customer_id: uuid.UUID,
) -> User | None:
    """Resolve an active registered customer's User row, strictly excluding generic walk-in."""
    customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=store_id).where(
            Customer.id == customer_id
        )
    )
    if (
        customer is None
        or customer.is_walkin_cash_generic
        or not customer.is_active
        or customer.user_id is None
    ):
        return None

    return db.scalar(
        apply_store_scope(select(User), User, store_id=store_id).where(
            User.id == customer.user_id,
            User.role == "CUSTOMER",
            User.is_active.is_(True),
        )
    )


def _resolve_registered_customer_recipient_user_id(
    db: Session,
    *,
    store_id: uuid.UUID,
    customer_id: uuid.UUID,
) -> uuid.UUID | None:
    """Resolve an active registered customer's User ID, strictly excluding generic walk-in."""
    user = _resolve_registered_customer_recipient_user(
        db, store_id=store_id, customer_id=customer_id
    )
    return user.id if user is not None else None


def create_invoice_generated_notification(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
) -> tuple[Notification, NotificationOutbox] | None:
    """Idempotently queue an INVOICE_GENERATED notification + outbox entry inside caller txn."""
    if invoice.is_walkin_cash_generic:
        return None

    recipient_user = _resolve_registered_customer_recipient_user(
        db, store_id=store_id, customer_id=invoice.customer_id
    )
    if recipient_user is None:
        return None
    recipient_user_id = recipient_user.id

    invoice_amount_text = str(invoice.original_total.quantize(Decimal("0.01")))
    existing_notification = db.scalar(
        apply_store_scope(select(Notification), Notification, store_id=store_id).where(
            Notification.recipient_user_id == recipient_user_id,
            Notification.notification_type == "INVOICE_GENERATED",
            Notification.reference_type == "INVOICE",
            Notification.reference_id == invoice.id,
        )
    )
    if existing_notification is not None:
        existing_outbox = db.scalar(
            apply_store_scope(
                select(NotificationOutbox), NotificationOutbox, store_id=store_id
            ).where(NotificationOutbox.notification_id == existing_notification.id)
        )
        if existing_outbox is not None:
            create_whatsapp_delivery_entry(
                db,
                notification=existing_notification,
                recipient=recipient_user,
                store=None,
                event_type="INVOICE_GENERATED",
                template_payload_data={
                    "invoice_number": invoice.invoice_number,
                    "invoice_amount": invoice_amount_text,
                },
            )
            return existing_notification, existing_outbox

    notification = Notification(
        store_id=store_id,
        recipient_user_id=recipient_user_id,
        notification_type="INVOICE_GENERATED",
        reference_type="INVOICE",
        reference_id=invoice.id,
        title_en=f"Invoice {invoice.invoice_number} Ready",
        title_hi=f"इनवॉइस {invoice.invoice_number} तैयार है",
        body_en=f"Your invoice {invoice.invoice_number} has been issued. Tap to view details.",
        body_hi=f"आपका इनवॉइस {invoice.invoice_number} जारी हो गया है। विवरण देखने के लिए टैप करें।",
        is_read=False,
        read_at=None,
    )
    db.add(notification)
    db.flush()

    outbox_entry = NotificationOutbox(
        store_id=store_id,
        notification_id=notification.id,
        event_type="INVOICE_GENERATED",
        payload_json={
            "event_type": "INVOICE_GENERATED",
            "store_id": str(store_id),
            "notification_id": str(notification.id),
            "recipient_user_id": str(recipient_user_id),
            "reference_type": "INVOICE",
            "invoice_id": str(invoice.id),
            "invoice_number": invoice.invoice_number,
        },
        delivery_status="PENDING",
        retry_count=0,
    )
    db.add(outbox_entry)
    db.flush()

    create_whatsapp_delivery_entry(
        db,
        notification=notification,
        recipient=recipient_user,
        store=None,
        event_type="INVOICE_GENERATED",
        template_payload_data={
            "invoice_number": invoice.invoice_number,
            "invoice_amount": invoice_amount_text,
        },
    )

    notifications_logger.info(
        "Queued INVOICE_GENERATED notification_id=%s store=%s recipient=%s invoice_id=%s",
        notification.id,
        store_id,
        recipient_user_id,
        invoice.id,
    )
    return notification, outbox_entry


def create_payment_recorded_notification(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
    payment: Payment,
) -> tuple[Notification, NotificationOutbox] | None:
    """Queue PAYMENT_RECORDED ONLY when payment is VERIFIED and invoice belongs to a registered user."""
    if payment.verification_status != "VERIFIED" or invoice.is_walkin_cash_generic:
        return None

    recipient_user = _resolve_registered_customer_recipient_user(
        db, store_id=store_id, customer_id=invoice.customer_id
    )
    if recipient_user is None:
        return None
    recipient_user_id = recipient_user.id

    amount_text = str(payment.amount.quantize(Decimal("0.01")))
    existing_notification = db.scalar(
        apply_store_scope(select(Notification), Notification, store_id=store_id).where(
            Notification.recipient_user_id == recipient_user_id,
            Notification.notification_type == "PAYMENT_RECORDED",
            Notification.reference_type == "PAYMENT",
            Notification.reference_id == payment.id,
        )
    )
    if existing_notification is not None:
        existing_outbox = db.scalar(
            apply_store_scope(
                select(NotificationOutbox), NotificationOutbox, store_id=store_id
            ).where(NotificationOutbox.notification_id == existing_notification.id)
        )
        if existing_outbox is not None:
            create_whatsapp_delivery_entry(
                db,
                notification=existing_notification,
                recipient=recipient_user,
                store=None,
                event_type="PAYMENT_RECORDED",
                template_payload_data={
                    "invoice_number": invoice.invoice_number,
                    "payment_mode": payment.payment_mode,
                    "amount": amount_text,
                },
            )
            return existing_notification, existing_outbox

    notification = Notification(
        store_id=store_id,
        recipient_user_id=recipient_user_id,
        notification_type="PAYMENT_RECORDED",
        reference_type="PAYMENT",
        reference_id=payment.id,
        title_en=f"Payment Confirmed ({invoice.invoice_number})",
        title_hi=f"भुगतान की पुष्टि ({invoice.invoice_number})",
        body_en=(
            f"Payment of INR {amount_text} for invoice {invoice.invoice_number} "
            "has been recorded."
        ),
        body_hi=(
            f"इनवॉइस {invoice.invoice_number} के लिए ₹{amount_text} का भुगतान "
            "सफलतापूर्वक दर्ज किया गया है।"
        ),
        is_read=False,
        read_at=None,
    )
    db.add(notification)
    db.flush()

    outbox_entry = NotificationOutbox(
        store_id=store_id,
        notification_id=notification.id,
        event_type="PAYMENT_RECORDED",
        payload_json={
            "event_type": "PAYMENT_RECORDED",
            "store_id": str(store_id),
            "notification_id": str(notification.id),
            "recipient_user_id": str(recipient_user_id),
            "reference_type": "PAYMENT",
            "payment_id": str(payment.id),
            "invoice_id": str(invoice.id),
            "invoice_number": invoice.invoice_number,
            "payment_mode": payment.payment_mode,
            "amount": amount_text,
        },
        delivery_status="PENDING",
        retry_count=0,
    )
    db.add(outbox_entry)
    db.flush()

    create_whatsapp_delivery_entry(
        db,
        notification=notification,
        recipient=recipient_user,
        store=None,
        event_type="PAYMENT_RECORDED",
        template_payload_data={
            "invoice_number": invoice.invoice_number,
            "payment_mode": payment.payment_mode,
            "amount": amount_text,
        },
    )

    notifications_logger.info(
        "Queued PAYMENT_RECORDED notification_id=%s store=%s recipient=%s payment_id=%s invoice_id=%s",
        notification.id,
        store_id,
        recipient_user_id,
        payment.id,
        invoice.id,
    )
    return notification, outbox_entry
