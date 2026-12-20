"""Authenticated shopkeeper store-scoped customer search & lookup endpoints (Phase 57)."""

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.api.customers import get_otp_delivery_service
from app.api.dependencies import AuthenticatedActor, require_shopkeeper
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.rate_limit import require_rate_limit
from app.schemas.common import ApiResponse
from app.schemas.shopkeeper_customers import (
    ShopkeeperCustomerRegistrationData,
    ShopkeeperCustomerRegistrationOtpData,
    ShopkeeperCustomerRegistrationOtpRequest,
    ShopkeeperCustomerRegistrationRequest,
    ShopkeeperCustomerSearchItemData,
    ShopkeeperCustomerSearchListData,
)
from app.services.otp_delivery import OtpDeliveryService
from app.services.shopkeeper_customers import (
    get_shopkeeper_registered_customer,
    register_shopkeeper_walkin_customer,
    request_shopkeeper_walkin_customer_otp,
    search_shopkeeper_registered_customers,
)
from app.utils.responses import created_response, success_response

router = APIRouter(
    prefix="/shopkeeper/customers",
    tags=["Shopkeeper Customers"],
)


@router.get(
    "",
    response_model=ApiResponse[ShopkeeperCustomerSearchListData],
    status_code=status.HTTP_200_OK,
    summary="Search active registered customers in the authenticated shopkeeper's store",
    dependencies=[Depends(require_rate_limit("customer_search", "RATE_LIMIT_SEARCH_PER_MINUTE"))],
)
def search_shopkeeper_customers_endpoint(
    search: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=50),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-isolated active registered customers excluding generic walk-in accounts."""
    data, meta = search_shopkeeper_registered_customers(
        db,
        actor=actor,
        search=search,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Store customers retrieved successfully.",
    )


@router.get(
    "/{customer_id}",
    response_model=ApiResponse[ShopkeeperCustomerSearchItemData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve one active registered customer belonging to the shopkeeper's store",
)
def get_shopkeeper_customer_endpoint(
    customer_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return selected store-scoped customer summary without cross-store leakage."""
    data = get_shopkeeper_registered_customer(
        db,
        actor=actor,
        customer_id=customer_id,
    )
    return success_response(
        data=data,
        message="Customer details retrieved successfully.",
    )


@router.post(
    "/register/request-otp",
    response_model=ApiResponse[ShopkeeperCustomerRegistrationOtpData],
    status_code=status.HTTP_200_OK,
    summary="Request Q-01 OTP to register a new customer during walk-in billing",
    dependencies=[Depends(require_rate_limit("walkin_customer_otp", "RATE_LIMIT_SHOPKEEPER_OTP_PER_MINUTE"))],
)
def request_shopkeeper_walkin_customer_otp_endpoint(
    payload: ShopkeeperCustomerRegistrationOtpRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    otp_service: OtpDeliveryService = Depends(get_otp_delivery_service),
) -> Response:
    """Validate store scope + uniqueness and dispatch customer registration OTP via Q-01."""
    data = request_shopkeeper_walkin_customer_otp(
        db,
        actor=actor,
        payload=payload,
        settings=settings,
        otp_service=otp_service,
    )
    return success_response(
        data=data,
        message="Customer registration OTP dispatched successfully.",
    )


@router.post(
    "/register",
    response_model=ApiResponse[ShopkeeperCustomerRegistrationData],
    status_code=status.HTTP_201_CREATED,
    summary="Verify OTP and register a new store-scoped customer during walk-in billing",
    dependencies=[Depends(require_rate_limit("walkin_customer_register", "RATE_LIMIT_REGISTER_PER_MINUTE"))],
)
def register_shopkeeper_walkin_customer_endpoint(
    payload: ShopkeeperCustomerRegistrationRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Verify OTP, atomically create Customer + User with hashed PIN, and return POS summary."""
    data = register_shopkeeper_walkin_customer(
        db,
        actor=actor,
        payload=payload,
    )
    return created_response(
        data=data,
        message="Walk-in customer registered successfully.",
    )
