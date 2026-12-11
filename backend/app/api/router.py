"""Root API v1 router including liveness and database readiness endpoints."""

from fastapi import APIRouter, Response, status

from app.api.auth import router as auth_router
from app.api.catalog import customer_catalog_router, shopkeeper_catalog_router
from app.api.customer_profile import router as customer_profile_router
from app.api.customers import router as customers_router
from app.api.notifications import shopkeeper_notifications_router
from app.api.orders import router as orders_router
from app.api.orders import shopkeeper_orders_router
from app.api.rbac import customer_rbac_router, shopkeeper_rbac_router
from app.api.shopkeeper_profile import router as shopkeeper_profile_router
from app.api.shopkeepers import router as shopkeepers_router
from app.core.config import Settings, collect_configured_secrets, get_settings, redact_sensitive_text
from app.core.database import (
    DatabaseConfigurationError,
    DatabaseConnectionError,
    check_database_connection,
)
from app.core.logging import get_logger
from app.utils.responses import error_json_response, success_response

api_router = APIRouter()
api_router.include_router(auth_router)
api_router.include_router(customer_profile_router)
api_router.include_router(customer_catalog_router)
api_router.include_router(customers_router)
api_router.include_router(orders_router)
api_router.include_router(shopkeepers_router)
api_router.include_router(customer_rbac_router)
api_router.include_router(shopkeeper_profile_router)
api_router.include_router(shopkeeper_catalog_router)
api_router.include_router(shopkeeper_notifications_router)
api_router.include_router(shopkeeper_orders_router)
api_router.include_router(shopkeeper_rbac_router)
health_logger = get_logger("health")


def build_readiness_response(settings: Settings | None = None) -> Response:
    """Verify PostgreSQL readiness via check_database_connection without exposing secrets."""
    cfg = settings or get_settings()
    try:
        is_ready = check_database_connection()
    except (DatabaseConfigurationError, DatabaseConnectionError, Exception) as exc:
        safe_reason = redact_sensitive_text(str(exc), collect_configured_secrets(cfg))
        health_logger.warning("Database readiness check failed: %s", safe_reason)
        return error_json_response(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="SERVICE_NOT_READY",
            message="Service dependencies are not ready.",
            details={
                "status": "not_ready",
                "service": cfg.APP_NAME,
                "version": cfg.APP_VERSION,
                "environment": cfg.ENVIRONMENT,
                "checks": {"database": "down"},
            },
        )

    if not is_ready:
        health_logger.warning("Database readiness check returned non-ready status.")
        return error_json_response(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            error_code="SERVICE_NOT_READY",
            message="Service dependencies are not ready.",
            details={
                "status": "not_ready",
                "service": cfg.APP_NAME,
                "version": cfg.APP_VERSION,
                "environment": cfg.ENVIRONMENT,
                "checks": {"database": "down"},
            },
        )

    return success_response(
        data={
            "status": "ready",
            "service": cfg.APP_NAME,
            "version": cfg.APP_VERSION,
            "environment": cfg.ENVIRONMENT,
            "checks": {"database": "up"},
        },
        message="Service is ready.",
    )


@api_router.get("/health", tags=["Health"], summary="API v1 liveness check")
def api_v1_health_check() -> dict[str, str]:
    """Verify that the versioned API v1 router is responsive without touching the database."""
    settings = get_settings()
    return {
        "status": "ok",
        "api_version": "v1",
        "service": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "environment": settings.ENVIRONMENT,
    }


@api_router.get("/health/ready", tags=["Health"], summary="API v1 database readiness check")
def api_v1_readiness_check() -> Response:
    """Verify API v1 and PostgreSQL dependency readiness."""
    return build_readiness_response(get_settings())
