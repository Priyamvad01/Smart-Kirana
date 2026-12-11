"""Business logic services package."""

from app.services.auth import (
    authenticate_user_with_pin,
    logout_authenticated_session,
    refresh_access_token,
    verify_active_actor_for_store,
)
from app.services.catalog import (
    APPROVED_CATEGORIES_Q07,
    APPROVED_CATEGORY_NAMES_EN,
    ApprovedCategorySpec,
    create_shopkeeper_product,
    ensure_store_approved_categories,
    get_customer_catalog,
    list_shopkeeper_categories,
    list_shopkeeper_products,
    set_shopkeeper_product_active_state,
    update_shopkeeper_product,
    update_shopkeeper_product_price,
)
from app.services.jwt_service import (
    AccessTokenClaims,
    create_access_token,
    decode_and_verify_access_token,
    resolve_jwt_signing_key,
)
from app.services.notifications import (
    create_new_order_notification,
    list_shopkeeper_notifications,
    mark_all_shopkeeper_notifications_read,
    mark_shopkeeper_notification_read,
    resolve_store_shopkeeper_recipient,
)
from app.services.customer_profile import (
    get_customer_profile,
    update_customer_profile,
)
from app.services.customer_registration import (
    register_customer_with_otp,
    request_customer_registration_otp,
)
from app.services.orders import (
    calculate_shopkeeper_order_bill_summary,
    clear_order_idempotency_cache,
    create_customer_order,
    generate_shopkeeper_order_invoice,
    get_shopkeeper_order_details,
    get_shopkeeper_order_invoice,
    list_shopkeeper_orders,
    review_shopkeeper_order_items,
    update_shopkeeper_order_manual_prices,
)
from app.services.otp_delivery import (
    OtpDeliveryResult,
    OtpDeliveryService,
    OtpDeliveryUnavailableException,
    OtpTransport,
)
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    ensure_customer_ownership,
    ensure_store_scope,
    get_store_scoped_customer,
    get_store_scoped_shopkeeper_context,
)
from app.services.shopkeeper_profile import (
    get_shopkeeper_profile,
    get_shopkeeper_store,
    update_shopkeeper_profile,
    update_shopkeeper_store,
)
from app.services.shopkeeper_registration import (
    ORIGINAL_STORE_NAME_EN,
    LocalBootstrapResult,
    bootstrap_local_store_invitation,
    register_shopkeeper_with_invitation_and_otp,
    request_shopkeeper_registration_otp,
)

__all__ = [
    "APPROVED_CATEGORIES_Q07",
    "APPROVED_CATEGORY_NAMES_EN",
    "AccessTokenClaims",
    "ApprovedCategorySpec",
    "LocalBootstrapResult",
    "ORIGINAL_STORE_NAME_EN",
    "OtpDeliveryResult",
    "OtpDeliveryService",
    "OtpDeliveryUnavailableException",
    "OtpTransport",
    "apply_store_scope",
    "authenticate_user_with_pin",
    "bootstrap_local_store_invitation",
    "calculate_shopkeeper_order_bill_summary",
    "clear_order_idempotency_cache",
    "create_access_token",
    "create_customer_order",
    "create_new_order_notification",
    "create_shopkeeper_product",
    "decode_and_verify_access_token",
    "ensure_customer_ownership",
    "ensure_store_approved_categories",
    "ensure_store_scope",
    "generate_shopkeeper_order_invoice",
    "get_customer_catalog",
    "get_customer_profile",
    "get_shopkeeper_order_details",
    "get_shopkeeper_order_invoice",
    "get_shopkeeper_profile",
    "get_shopkeeper_store",
    "get_store_scoped_customer",
    "get_store_scoped_shopkeeper_context",
    "list_shopkeeper_categories",
    "list_shopkeeper_notifications",
    "list_shopkeeper_orders",
    "list_shopkeeper_products",
    "logout_authenticated_session",
    "mark_all_shopkeeper_notifications_read",
    "mark_shopkeeper_notification_read",
    "refresh_access_token",
    "register_customer_with_otp",
    "register_shopkeeper_with_invitation_and_otp",
    "request_customer_registration_otp",
    "request_shopkeeper_registration_otp",
    "resolve_jwt_signing_key",
    "resolve_store_shopkeeper_recipient",
    "review_shopkeeper_order_items",
    "set_shopkeeper_product_active_state",
    "update_customer_profile",
    "update_shopkeeper_order_manual_prices",
    "update_shopkeeper_product",
    "update_shopkeeper_product_price",
    "update_shopkeeper_profile",
    "update_shopkeeper_store",
    "verify_active_actor_for_store",
]
