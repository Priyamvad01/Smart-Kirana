"""Central ORM model registry importing all 24 Smart Kirana PostgreSQL models."""

from app.models.base import Base
from app.models.billing import (
    GatewayExpense,
    Invoice,
    InvoiceAdjustment,
    InvoiceAdjustmentAuditLog,
    InvoiceItem,
    OcrSession,
    Payment,
    RazorpayDispute,
    RazorpayRefund,
    RazorpayWebhookEvent,
    UdhaarLedgerEntry,
)
from app.models.catalog import Category, Customer, Product
from app.models.notification import (
    FcmDeviceToken,
    Notification,
    NotificationOutbox,
    WhatsappNotificationDelivery,
    WhatsappShareLog,
)
from app.models.order import Order, OrderItem
from app.models.shopping_list import ShoppingList, ShoppingListItem
from app.models.store_auth import (
    AdminInvitationCode,
    OtpVerification,
    Store,
    User,
    UserSession,
)

__all__ = [
    "Base",
    "Store",
    "User",
    "UserSession",
    "AdminInvitationCode",
    "OtpVerification",
    "Customer",
    "Category",
    "Product",
    "ShoppingList",
    "ShoppingListItem",
    "Order",
    "OrderItem",
    "OcrSession",
    "Invoice",
    "InvoiceItem",
    "InvoiceAdjustment",
    "InvoiceAdjustmentAuditLog",
    "Payment",
    "RazorpayRefund",
    "RazorpayDispute",
    "RazorpayWebhookEvent",
    "GatewayExpense",
    "UdhaarLedgerEntry",
    "FcmDeviceToken",
    "Notification",
    "NotificationOutbox",
    "WhatsappNotificationDelivery",
    "WhatsappShareLog",
]
