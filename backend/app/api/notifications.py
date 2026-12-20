"""Authenticated shopkeeper new-order notification endpoints (Phase 41)."""

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import (
    AuthenticatedActor,
    require_customer,
    require_roles,
    require_shopkeeper,
)
from app.core.database import get_db
from app.core.rate_limit import require_rate_limit
from app.schemas.common import ApiResponse
from app.schemas.fcm import (
    FcmDeviceTokenRegisterRequest,
    FcmDeviceTokenStatusData,
    FcmDeviceTokenUnregisterRequest,
)
from app.schemas.notifications import (
    MarkAllNotificationsReadData,
    MarkNotificationReadData,
    NotificationReadStatusFilterLiteral,
    ShopkeeperNotificationListData,
    UnreadNotificationCountData,
)
from app.services.fcm_tokens import (
    register_fcm_device_token,
    unregister_fcm_device_token,
)
from app.services.notifications import (
    get_actor_unread_notification_count,
    list_actor_notifications,
    list_shopkeeper_notifications,
    mark_actor_notification_read,
    mark_all_actor_notifications_read,
    mark_all_shopkeeper_notifications_read,
    mark_shopkeeper_notification_read,
)
from app.utils.responses import created_response, success_response

notifications_center_router = APIRouter(
    prefix="/notifications",
    tags=["In-App Notification Center"],
)
notifications_device_router = APIRouter(
    prefix="/notifications/device-tokens",
    tags=["Push Notification Device Tokens"],
)
customer_notifications_router = APIRouter(
    prefix="/customer/notifications",
    tags=["Customer Notifications"],
)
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
    read_status: NotificationReadStatusFilterLiteral = Query(default="ALL"),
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
        read_status=read_status,
        unread_only=unread_only,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Shopkeeper notifications retrieved successfully.",
    )


@shopkeeper_notifications_router.get(
    "/unread-count",
    response_model=ApiResponse[UnreadNotificationCountData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve persisted unread notification count for the authenticated shopkeeper",
)
def get_shopkeeper_unread_notification_count_endpoint(
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return indexed unread NEW_ORDER notification count strictly for actor."""
    data = get_actor_unread_notification_count(db, actor=actor)
    return success_response(
        data=data,
        message="Unread notification count retrieved successfully.",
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


@customer_notifications_router.get(
    "",
    response_model=ApiResponse[ShopkeeperNotificationListData],
    status_code=status.HTTP_200_OK,
    summary="List paginated notifications for the authenticated registered customer",
)
def list_customer_notifications_endpoint(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    read_status: NotificationReadStatusFilterLiteral = Query(default="ALL"),
    unread_only: bool = Query(default=False),
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return newest-first INVOICE_GENERATED & PAYMENT_RECORDED notifications for customer."""
    data, meta = list_actor_notifications(
        db,
        actor=actor,
        page=page,
        page_size=page_size,
        read_status=read_status,
        unread_only=unread_only,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Customer notifications retrieved successfully.",
    )


@customer_notifications_router.get(
    "/unread-count",
    response_model=ApiResponse[UnreadNotificationCountData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve persisted unread notification count for the authenticated customer",
)
def get_customer_unread_notification_count_endpoint(
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return indexed unread notification count for the authenticated registered customer."""
    data = get_actor_unread_notification_count(db, actor=actor)
    return success_response(
        data=data,
        message="Unread notification count retrieved successfully.",
    )


@customer_notifications_router.post(
    "/read-all",
    response_model=ApiResponse[MarkAllNotificationsReadData],
    status_code=status.HTTP_200_OK,
    summary="Mark all unread customer notifications as read",
)
def mark_all_customer_notifications_read_endpoint(
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Atomically mark every unread notification owned by the authenticated customer as read."""
    data = mark_all_actor_notifications_read(db, actor=actor)
    return success_response(
        data=data,
        message="All notifications marked as read.",
    )


@customer_notifications_router.post(
    "/{notification_id}/read",
    response_model=ApiResponse[MarkNotificationReadData],
    status_code=status.HTTP_200_OK,
    summary="Mark one customer notification as read",
)
def mark_customer_notification_read_endpoint(
    notification_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Mark one notification owned by the authenticated customer as read (idempotent)."""
    data = mark_actor_notification_read(
        db,
        actor=actor,
        notification_id=notification_id,
    )
    return success_response(
        data=data,
        message="Notification marked as read.",
    )


@notifications_center_router.get(
    "",
    response_model=ApiResponse[ShopkeeperNotificationListData],
    status_code=status.HTTP_200_OK,
    summary="List paginated notifications for the authenticated Customer or Shopkeeper",
)
def list_unified_notifications_endpoint(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    read_status: NotificationReadStatusFilterLiteral = Query(default="ALL"),
    unread_only: bool = Query(default=False),
    actor: AuthenticatedActor = Depends(require_roles("CUSTOMER", "SHOPKEEPER")),
    db: Session = Depends(get_db),
) -> Response:
    """Role-aware paginated notifications strictly scoped to actor's store and account."""
    data, meta = list_actor_notifications(
        db,
        actor=actor,
        page=page,
        page_size=page_size,
        read_status=read_status,
        unread_only=unread_only,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Notifications retrieved successfully.",
    )


@notifications_center_router.get(
    "/unread-count",
    response_model=ApiResponse[UnreadNotificationCountData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve persisted unread notification count for the authenticated user",
)
def get_unified_unread_notification_count_endpoint(
    actor: AuthenticatedActor = Depends(require_roles("CUSTOMER", "SHOPKEEPER")),
    db: Session = Depends(get_db),
) -> Response:
    """Return indexed unread notification count for actor."""
    data = get_actor_unread_notification_count(db, actor=actor)
    return success_response(
        data=data,
        message="Unread notification count retrieved successfully.",
    )


@notifications_center_router.post(
    "/read-all",
    response_model=ApiResponse[MarkAllNotificationsReadData],
    status_code=status.HTTP_200_OK,
    summary="Mark all unread notifications for the authenticated user as read",
)
def mark_all_unified_notifications_read_endpoint(
    actor: AuthenticatedActor = Depends(require_roles("CUSTOMER", "SHOPKEEPER")),
    db: Session = Depends(get_db),
) -> Response:
    """Atomically mark all unread notifications owned by actor as read."""
    data = mark_all_actor_notifications_read(db, actor=actor)
    return success_response(
        data=data,
        message="All notifications marked as read.",
    )


@notifications_center_router.post(
    "/{notification_id}/read",
    response_model=ApiResponse[MarkNotificationReadData],
    status_code=status.HTTP_200_OK,
    summary="Mark a single notification owned by the authenticated user as read",
)
def mark_unified_notification_read_endpoint(
    notification_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_roles("CUSTOMER", "SHOPKEEPER")),
    db: Session = Depends(get_db),
) -> Response:
    """Mark one notification owned by actor as read (idempotent, IDOR-safe)."""
    data = mark_actor_notification_read(
        db,
        actor=actor,
        notification_id=notification_id,
    )
    return success_response(
        data=data,
        message="Notification marked as read.",
    )


@notifications_device_router.post(
    "",
    response_model=ApiResponse[FcmDeviceTokenStatusData],
    status_code=status.HTTP_201_CREATED,
    summary="Register or refresh an Android FCM device token for the authenticated user",
    dependencies=[Depends(require_rate_limit("fcm_device_token", "RATE_LIMIT_DEVICE_TOKEN_PER_MINUTE"))],
)
def register_fcm_device_token_endpoint(
    payload: FcmDeviceTokenRegisterRequest,
    actor: AuthenticatedActor = Depends(require_roles("CUSTOMER", "SHOPKEEPER")),
    db: Session = Depends(get_db),
) -> Response:
    """Register or refresh the authenticated user's Android FCM token within their store."""
    data, created = register_fcm_device_token(db, actor=actor, payload=payload)
    if created:
        return created_response(
            data=data,
            message="Device notification token registered successfully.",
        )
    return success_response(
        data=data,
        message="Device notification token refreshed successfully.",
        status_code=status.HTTP_200_OK,
    )


@notifications_device_router.post(
    "/unregister",
    response_model=ApiResponse[FcmDeviceTokenStatusData],
    status_code=status.HTTP_200_OK,
    summary="Deactivate an Android FCM device token owned by the authenticated user",
)
def unregister_fcm_device_token_post_endpoint(
    payload: FcmDeviceTokenUnregisterRequest,
    actor: AuthenticatedActor = Depends(require_roles("CUSTOMER", "SHOPKEEPER")),
    db: Session = Depends(get_db),
) -> Response:
    """Deactivate one registered device token on logout or notification opt-out."""
    data = unregister_fcm_device_token(
        db,
        actor=actor,
        fcm_token=payload.fcm_token,
    )
    return success_response(
        data=data,
        message="Device notification token deactivated successfully.",
    )


@notifications_device_router.delete(
    "",
    response_model=ApiResponse[FcmDeviceTokenStatusData],
    status_code=status.HTTP_200_OK,
    summary="Deactivate an Android FCM device token via query parameter",
)
def unregister_fcm_device_token_delete_endpoint(
    fcm_token: str = Query(..., min_length=20, max_length=4096),
    actor: AuthenticatedActor = Depends(require_roles("CUSTOMER", "SHOPKEEPER")),
    db: Session = Depends(get_db),
) -> Response:
    """RESTful DELETE endpoint deactivating one device token owned by actor."""
    data = unregister_fcm_device_token(
        db,
        actor=actor,
        fcm_token=fcm_token,
    )
    return success_response(
        data=data,
        message="Device notification token deactivated successfully.",
    )
