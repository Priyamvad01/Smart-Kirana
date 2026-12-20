"""Shopkeeper registration endpoints (requires authorized Admin Invitation Code + Q-01 OTP)."""

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.api.customers import get_otp_delivery_service
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.rate_limit import require_rate_limit
from app.schemas.common import ApiResponse
from app.schemas.shopkeeper_registration import (
    ShopkeeperRegistrationData,
    ShopkeeperRegistrationOtpData,
    ShopkeeperRegistrationOtpRequest,
    ShopkeeperRegistrationRequest,
)
from app.services.otp_delivery import OtpDeliveryService
from app.services.shopkeeper_registration import (
    register_shopkeeper_with_invitation_and_otp,
    request_shopkeeper_registration_otp,
)
from app.utils.responses import created_response, success_response

router = APIRouter(prefix="/shopkeepers", tags=["Shopkeeper Registration"])


@router.post(
    "/register/request-otp",
    response_model=ApiResponse[ShopkeeperRegistrationOtpData],
    status_code=status.HTTP_200_OK,
    summary="Authorize invitation code and request OTP for shopkeeper registration",
    dependencies=[Depends(require_rate_limit("shopkeeper_otp", "RATE_LIMIT_OTP_REQUEST_PER_MINUTE"))],
)
def request_shopkeeper_otp_endpoint(
    payload: ShopkeeperRegistrationOtpRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    otp_service: OtpDeliveryService = Depends(get_otp_delivery_service),
) -> Response:
    """Verify invitation code + eligibility and dispatch a Q-01 shopkeeper activation OTP."""
    result = request_shopkeeper_registration_otp(
        db,
        payload=payload,
        settings=settings,
        otp_service=otp_service,
    )
    return success_response(
        data=result,
        message="Shopkeeper registration OTP dispatched successfully.",
    )


@router.post(
    "/register",
    response_model=ApiResponse[ShopkeeperRegistrationData],
    status_code=status.HTTP_201_CREATED,
    summary="Verify invitation code + OTP and create Shopkeeper account",
    dependencies=[Depends(require_rate_limit("shopkeeper_register", "RATE_LIMIT_REGISTER_PER_MINUTE"))],
)
def register_shopkeeper_endpoint(
    payload: ShopkeeperRegistrationRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Verify invitation code + OTP, create SHOPKEEPER user, finalize store setup, and consume invite."""
    result = register_shopkeeper_with_invitation_and_otp(
        db,
        payload=payload,
        settings=settings,
    )
    return created_response(
        data=result,
        message="Shopkeeper account registered successfully.",
    )
