"""Pydantic schemas for Phase 41 & Phase 62 In-App Notification Center APIs."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, Field

NotificationReadStatusFilterLiteral = Literal["ALL", "UNREAD", "READ"]


class ShopkeeperNotificationData(BaseModel):
    """Store- and recipient-scoped notification item returned in Notification Center lists."""

    notification_id: uuid.UUID
    store_id: uuid.UUID
    recipient_user_id: uuid.UUID
    notification_type: Literal["NEW_ORDER", "INVOICE_GENERATED", "PAYMENT_RECORDED"]
    reference_type: Literal["ORDER", "INVOICE", "PAYMENT"]
    reference_id: uuid.UUID
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    invoice_id: uuid.UUID | None = None
    invoice_number: str | None = None
    title_en: str
    title_hi: str
    body_en: str
    body_hi: str
    is_read: bool
    read_at: datetime | None
    created_at: datetime


class ShopkeeperNotificationListData(BaseModel):
    """Paginated notification list with store- and recipient-scoped unread count."""

    store_id: uuid.UUID
    unread_count: int = Field(ge=0)
    notifications: list[ShopkeeperNotificationData]


class UnreadNotificationCountData(BaseModel):
    """Lightweight persisted unread notification count scoped to authenticated actor."""

    store_id: uuid.UUID
    recipient_user_id: uuid.UUID
    unread_count: int = Field(ge=0)


class MarkNotificationReadData(BaseModel):
    """Updated state returned after marking one notification as read."""

    notification_id: uuid.UUID
    store_id: uuid.UUID
    recipient_user_id: uuid.UUID
    notification_type: Literal["NEW_ORDER", "INVOICE_GENERATED", "PAYMENT_RECORDED"]
    reference_type: Literal["ORDER", "INVOICE", "PAYMENT"]
    reference_id: uuid.UUID
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    invoice_id: uuid.UUID | None = None
    invoice_number: str | None = None
    is_read: bool
    read_at: datetime | None
    unread_count: int = Field(ge=0)


class MarkAllNotificationsReadData(BaseModel):
    """Result summary returned after marking all unread notifications as read."""

    store_id: uuid.UUID
    marked_count: int = Field(ge=0)
    unread_count: int = Field(ge=0)
