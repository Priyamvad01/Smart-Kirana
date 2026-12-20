"""Authentication endpoints for Phase 15–16 Login, JWT Refresh, Session Inspection & Logout."""

from fastapi import APIRouter, Body, Depends, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, get_current_user
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.rate_limit import require_rate_limit
from app.schemas.auth import (
    AuthenticatedUserData,
    LoginData,
    LoginRequest,
    LogoutData,
    LogoutRequest,
    RefreshTokenData,
    RefreshTokenRequest,
)
from app.schemas.common import ApiResponse
from app.services.auth import (
    authenticate_user_with_pin,
    logout_authenticated_session,
    refresh_access_token,
)
from app.utils.responses import success_response

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post(
    "/login",
    response_model=ApiResponse[LoginData],
    status_code=status.HTTP_200_OK,
    summary="Login with registered mobile number and PIN to receive JWT & refresh tokens",
    dependencies=[Depends(require_rate_limit("auth_login", "RATE_LIMIT_LOGIN_PER_MINUTE"))],
)
def login_endpoint(
    payload: LoginRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Verify Customer or Shopkeeper mobile + PIN credentials and create a UserSession."""
    result = authenticate_user_with_pin(
        db,
        payload=payload,
        settings=settings,
    )
    return success_response(
        data=result,
        message="Login successful.",
    )


@router.post(
    "/refresh",
    response_model=ApiResponse[RefreshTokenData],
    status_code=status.HTTP_200_OK,
    summary="Rotate refresh token and issue a fresh JWT access token",
    dependencies=[Depends(require_rate_limit("auth_refresh", "RATE_LIMIT_REFRESH_PER_MINUTE"))],
)
def refresh_token_endpoint(
    payload: RefreshTokenRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Exchange a valid refresh token for rotated access + refresh tokens with reuse detection."""
    result = refresh_access_token(
        db,
        payload=payload,
        settings=settings,
    )
    return success_response(
        data=result,
        message="Access token refreshed successfully.",
    )


@router.post(
    "/logout",
    response_model=ApiResponse[LogoutData],
    status_code=status.HTTP_200_OK,
    summary="Revoke active server-side UserSession on logout",
)
def logout_endpoint(
    payload: LogoutRequest | None = Body(default=None),
    actor: AuthenticatedActor = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Revoke the caller's active PostgreSQL UserSession immediately."""
    result = logout_authenticated_session(
        db,
        session_id=actor.session_id,
        user_id=actor.user_id,
        store_id=actor.store_id,
        payload=payload,
    )
    return success_response(
        data=result,
        message="Logged out and session revoked successfully.",
    )


@router.get(
    "/me",
    response_model=ApiResponse[AuthenticatedUserData],
    status_code=status.HTTP_200_OK,
    summary="Return verified identity and active session metadata for the current JWT bearer",
)
def get_me_endpoint(
    actor: AuthenticatedActor = Depends(get_current_user),
) -> Response:
    """Protected endpoint verifying JWT signature, expiry, session revocation, and store isolation."""
    preferred_lang = "hi" if actor.user.preferred_language == "hi" else "en"
    data = AuthenticatedUserData(
        user_id=actor.user_id,
        customer_id=actor.customer_id,
        store_id=actor.store_id,
        store_name_en=actor.store.name_en,
        role=actor.role,
        full_name=actor.user.full_name,
        mobile_number=actor.user.mobile_number,
        preferred_language=preferred_lang,
        session_id=actor.session_id,
        is_active=actor.user.is_active,
    )
    return success_response(
        data=data,
        message="Authenticated user profile retrieved successfully.",
    )
