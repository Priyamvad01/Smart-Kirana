"""FastAPI application entry point for Smart Kirana backend."""

from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router, build_readiness_response
from app.core.config import get_settings
from app.core.exception_handlers import register_exception_handlers
from app.core.logging import configure_logging
from app.core.middleware import RequestCorrelationLoggingMiddleware


def create_app() -> FastAPI:
    """Create and configure the FastAPI application instance."""
    settings = get_settings()
    configure_logging(settings)

    application = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description=settings.APP_DESCRIPTION,
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
    )

    if settings.ALLOWED_ORIGINS:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=settings.ALLOWED_ORIGINS,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=["X-Request-ID"],
        )

    application.add_middleware(RequestCorrelationLoggingMiddleware)
    register_exception_handlers(application)

    @application.get("/health", tags=["Health"], summary="Root liveness check")
    def health_check() -> dict[str, str]:
        """Return basic application liveness status without requiring a database."""
        return {
            "status": "ok",
            "service": settings.APP_NAME,
            "version": settings.APP_VERSION,
            "environment": settings.ENVIRONMENT,
        }

    @application.get("/health/ready", tags=["Health"], summary="Root database readiness check")
    def readiness_check() -> Response:
        """Return service and PostgreSQL dependency readiness status."""
        return build_readiness_response(settings)

    application.include_router(api_router, prefix=settings.API_V1_PREFIX)
    return application


app = create_app()
