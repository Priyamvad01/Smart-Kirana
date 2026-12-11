"""Authenticated customer profile endpoints (Phase 18)."""

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_customer
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.customer_profile import (
    CustomerProfileData,
    CustomerProfileUpdateRequest,
)
from app.services.customer_profile import (
    get_customer_profile,
    update_customer_profile,
)
from app.utils.responses import success_response

router = APIRouter(prefix="/customer", tags=["Customer Profile"])


@router.get(
    "/profile",
    response_model=ApiResponse[CustomerProfileData],
    status_code=status.HTTP_200_OK,
    summary="Get authenticated customer's profile and store info",
)
def get_customer_profile_endpoint(
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Retrieve the logged-in customer's own profile and store contact information."""
    data = get_customer_profile(db, actor=actor)
    return success_response(
        data=data,
        message="Customer profile retrieved successfully.",
    )


@router.patch(
    "/profile",
    response_model=ApiResponse[CustomerProfileData],
    status_code=status.HTTP_200_OK,
    summary="Update authenticated customer's name or preferred language",
)
def update_customer_profile_endpoint(
    payload: CustomerProfileUpdateRequest,
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Update only permitted fields (full_name, preferred_language) for the logged-in customer."""
    data = update_customer_profile(db, actor=actor, payload=payload)
    return success_response(
        data=data,
        message="Customer profile updated successfully.",
    )
