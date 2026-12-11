"""Service layer for Phase 39/41 Shopkeeper New-Order Notifications & Transactional Outbox."""

from datetime import UTC, datetime
import uuid

from sqlalchemy import and_, func, select, update
from sqlalchemy.orm import Session

from app.core.exceptions import (
    BusinessRuleException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.notification import Notification, NotificationOutbox
from app.models.order import Order
from app.models.store_auth import User
from app.schemas.common import PaginationMeta
from app.schemas.notifications import (
    MarkAllNotificationsReadData,
    MarkNotificationReadData,
    ShopkeeperNotificationData,
    ShopkeeperNotificationListData,
)
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)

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

    notifications_logger.info(
        "Queued NEW_ORDER notification_id=%s store=%s recipient=%s order_id=%s order_number=%s",
        notification.id,
        store_id,
        shopkeeper.id,
        order_id,
        order_number,
    )
    return notification, outbox_entry


def _count_unread_new_order_notifications(
    db: Session,
    *,
    store_id: uuid.UUID,
    recipient_user_id: uuid.UUID,
) -> int:
    """Count unread NEW_ORDER notifications strictly scoped by store and recipient."""
    return int(
        db.scalar(
            apply_store_scope(
                select(func.count(Notification.id)), Notification, store_id=store_id
            ).where(
                Notification.recipient_user_id == recipient_user_id,
                Notification.notification_type == "NEW_ORDER",
                Notification.is_read.is_(False),
            )
        )
        or 0
    )


def list_shopkeeper_notifications(
    db: Session,
    *,
    actor: ActorIdentity,
    page: int = 1,
    page_size: int = 20,
    unread_only: bool = False,
) -> tuple[ShopkeeperNotificationListData, PaginationMeta]:
    """List paginated NEW_ORDER notifications strictly for the authenticated shopkeeper."""
    store, shopkeeper = get_store_scoped_shopkeeper_context(db, actor=actor)

    base_filters = [
        Notification.recipient_user_id == shopkeeper.id,
        Notification.notification_type == "NEW_ORDER",
    ]
    if unread_only:
        base_filters.append(Notification.is_read.is_(False))

    total_items = int(
        db.scalar(
            apply_store_scope(
                select(func.count(Notification.id)), Notification, store_id=store.id
            ).where(*base_filters)
        )
        or 0
    )
    unread_count = _count_unread_new_order_notifications(
        db, store_id=store.id, recipient_user_id=shopkeeper.id
    )
    total_pages = (total_items + page_size - 1) // page_size if total_items > 0 else 0
    offset = (page - 1) * page_size

    stmt = (
        apply_store_scope(
            select(Notification, Order.order_number), Notification, store_id=store.id
        )
        .outerjoin(
            Order,
            and_(
                Order.id == Notification.reference_id,
                Order.store_id == store.id,
                Notification.reference_type == "ORDER",
            ),
        )
        .where(*base_filters)
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .offset(offset)
        .limit(page_size)
    )
    rows = db.execute(stmt).all()

    items = [
        ShopkeeperNotificationData(
            notification_id=notification.id,
            store_id=notification.store_id,
            recipient_user_id=notification.recipient_user_id,
            notification_type=notification.notification_type,  # type: ignore[arg-type]
            reference_type=notification.reference_type,  # type: ignore[arg-type]
            reference_id=notification.reference_id,
            order_number=order_number,
            title_en=notification.title_en,
            title_hi=notification.title_hi,
            body_en=notification.body_en,
            body_hi=notification.body_hi,
            is_read=notification.is_read,
            read_at=notification.read_at,
            created_at=notification.created_at,
        )
        for notification, order_number in rows
    ]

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
            store_id=store.id,
            unread_count=unread_count,
            notifications=items,
        ),
        meta,
    )


def mark_shopkeeper_notification_read(
    db: Session,
    *,
    actor: ActorIdentity,
    notification_id: uuid.UUID,
) -> MarkNotificationReadData:
    """Mark one NEW_ORDER notification owned by actor as read (idempotent if already read)."""
    store, shopkeeper = get_store_scoped_shopkeeper_context(db, actor=actor)

    notification = db.scalar(
        apply_store_scope(select(Notification), Notification, store_id=store.id)
        .where(
            Notification.id == notification_id,
            Notification.recipient_user_id == shopkeeper.id,
            Notification.notification_type == "NEW_ORDER",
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
                shopkeeper.id,
                store.id,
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
                    Order.store_id == store.id,
                    Order.id == notification.reference_id,
                    Order.is_read.is_(False),
                )
                .values(is_read=True, read_at=now_ts)
            )
        db.commit()
        db.refresh(notification)
        notifications_logger.info(
            "Marked notification_id=%s read store=%s recipient=%s order_id=%s",
            notification.id,
            store.id,
            shopkeeper.id,
            notification.reference_id,
        )

    order_number = None
    if notification.reference_type == "ORDER":
        order_number = db.scalar(
            apply_store_scope(select(Order.order_number), Order, store_id=store.id).where(
                Order.id == notification.reference_id
            )
        )

    unread_count = _count_unread_new_order_notifications(
        db, store_id=store.id, recipient_user_id=shopkeeper.id
    )
    return MarkNotificationReadData(
        notification_id=notification.id,
        store_id=notification.store_id,
        recipient_user_id=notification.recipient_user_id,
        notification_type=notification.notification_type,  # type: ignore[arg-type]
        reference_type=notification.reference_type,  # type: ignore[arg-type]
        reference_id=notification.reference_id,
        order_number=order_number,
        is_read=notification.is_read,
        read_at=notification.read_at,
        unread_count=unread_count,
    )


def mark_all_shopkeeper_notifications_read(
    db: Session,
    *,
    actor: ActorIdentity,
) -> MarkAllNotificationsReadData:
    """Atomically mark all unread NEW_ORDER notifications for the authenticated shopkeeper as read."""
    store, shopkeeper = get_store_scoped_shopkeeper_context(db, actor=actor)
    now_ts = datetime.now(UTC)

    updated_rows = db.execute(
        update(Notification)
        .where(
            Notification.store_id == store.id,
            Notification.recipient_user_id == shopkeeper.id,
            Notification.notification_type == "NEW_ORDER",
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
                Order.store_id == store.id,
                Order.id.in_(order_ids),
                Order.is_read.is_(False),
            )
            .values(is_read=True, read_at=now_ts)
        )

    db.commit()
    remaining_unread = _count_unread_new_order_notifications(
        db, store_id=store.id, recipient_user_id=shopkeeper.id
    )
    notifications_logger.info(
        "Marked all NEW_ORDER notifications read count=%s store=%s recipient=%s",
        len(updated_rows),
        store.id,
        shopkeeper.id,
    )
    return MarkAllNotificationsReadData(
        store_id=store.id,
        marked_count=len(updated_rows),
        unread_count=remaining_unread,
    )
