"""Customer API endpoints for Phase 13 registration and OTP verification."""

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.rate_limit import require_rate_limit
from app.schemas.common import ApiResponse
from app.schemas.customer_registration import (
    CustomerRegistrationData,
    CustomerRegistrationOtpData,
    CustomerRegistrationOtpRequest,
    CustomerRegistrationRequest,
)
from app.services.customer_registration import (
    register_customer_with_otp,
    request_customer_registration_otp,
)
from app.services.otp_delivery import OtpDeliveryService
from app.utils.responses import created_response, success_response

router = APIRouter(prefix="/customers", tags=["Customer Registration"])


def get_otp_delivery_service(
    settings: Settings = Depends(get_settings),
) -> OtpDeliveryService:
    """Dependency provider for Q-01 OTP delivery service."""
    return OtpDeliveryService(settings=settings)


@router.post(
    "/register/request-otp",
    response_model=ApiResponse[CustomerRegistrationOtpData],
    status_code=status.HTTP_200_OK,
    summary="Request OTP for customer registration",
    dependencies=[Depends(require_rate_limit("customer_otp", "RATE_LIMIT_OTP_REQUEST_PER_MINUTE"))],
)
def request_registration_otp_endpoint(
    payload: CustomerRegistrationOtpRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    otp_service: OtpDeliveryService = Depends(get_otp_delivery_service),
) -> Response:
    """Validate mobile number and dispatch a registration OTP via Q-01 channel policy."""
    result = request_customer_registration_otp(
        db,
        payload=payload,
        settings=settings,
        otp_service=otp_service,
    )
    return success_response(
        data=result,
        message="Registration OTP dispatched successfully.",
    )


@router.post(
    "/register",
    response_model=ApiResponse[CustomerRegistrationData],
    status_code=status.HTTP_201_CREATED,
    summary="Verify OTP and register a new customer account",
    dependencies=[Depends(require_rate_limit("customer_register", "RATE_LIMIT_REGISTER_PER_MINUTE"))],
)
def register_customer_endpoint(
    payload: CustomerRegistrationRequest,
    db: Session = Depends(get_db),
) -> Response:
    """Verify registration OTP, create Customer user + profile with Phone + PIN, and return 201."""
    result = register_customer_with_otp(db, payload=payload)
    return created_response(
        data=result,
        message="Customer account registered successfully.",
    )
