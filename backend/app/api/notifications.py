"""Authenticated shopkeeper new-order notification endpoints (Phase 41)."""

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_shopkeeper
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.notifications import (
    MarkAllNotificationsReadData,
    MarkNotificationReadData,
    ShopkeeperNotificationListData,
)
from app.services.notifications import (
    list_shopkeeper_notifications,
    mark_all_shopkeeper_notifications_read,
    mark_shopkeeper_notification_read,
)
from app.utils.responses import success_response

shopkeeper_notifications_router = APIRouter(
    prefix="/shopkeeper/notifications",
    tags=["Shopkeeper Notifications"],
)


@shopkeeper_notifications_router.get(
    "",
    response_model=ApiResponse[ShopkeeperNotificationListData],
    status_code=status.HTTP_200_OK,
    summary="List store-scoped new-order notifications for the authenticated shopkeeper",
)
def list_shopkeeper_notifications_endpoint(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    unread_only: bool = Query(default=False),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return newest-first NEW_ORDER notifications strictly for actor.store_id and actor.user_id."""
    data, meta = list_shopkeeper_notifications(
        db,
        actor=actor,
        page=page,
        page_size=page_size,
        unread_only=unread_only,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Shopkeeper notifications retrieved successfully.",
    )


@shopkeeper_notifications_router.post(
    "/read-all",
    response_model=ApiResponse[MarkAllNotificationsReadData],
    status_code=status.HTTP_200_OK,
    summary="Mark all unread new-order notifications for the authenticated shopkeeper as read",
)
def mark_all_shopkeeper_notifications_read_endpoint(
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Atomically mark every unread NEW_ORDER notification owned by actor as read."""
    data = mark_all_shopkeeper_notifications_read(db, actor=actor)
    return success_response(
        data=data,
        message="All new-order notifications marked as read.",
    )


@shopkeeper_notifications_router.post(
    "/{notification_id}/read",
    response_model=ApiResponse[MarkNotificationReadData],
    status_code=status.HTTP_200_OK,
    summary="Mark a single shopkeeper new-order notification as read",
)
def mark_shopkeeper_notification_read_endpoint(
    notification_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Mark one NEW_ORDER notification owned by actor as read (idempotent)."""
    data = mark_shopkeeper_notification_read(
        db,
        actor=actor,
        notification_id=notification_id,
    )
    return success_response(
        data=data,
        message="Notification marked as read.",
    )
