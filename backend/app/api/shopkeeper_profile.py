"""Authenticated shopkeeper profile & store management endpoints (Phase 19)."""

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_shopkeeper
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.shopkeeper_profile import (
    ShopkeeperProfileData,
    ShopkeeperProfileUpdateRequest,
    ShopkeeperStoreInfoData,
    ShopkeeperStoreUpdateRequest,
)
from app.services.shopkeeper_profile import (
    get_shopkeeper_profile,
    get_shopkeeper_store,
    update_shopkeeper_profile,
    update_shopkeeper_store,
)
from app.utils.responses import success_response

router = APIRouter(prefix="/shopkeeper", tags=["Shopkeeper Profile & Store"])


@router.get(
    "/profile",
    response_model=ApiResponse[ShopkeeperProfileData],
    status_code=status.HTTP_200_OK,
    summary="Get authenticated shopkeeper profile and linked store information",
)
def get_shopkeeper_profile_endpoint(
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Retrieve the logged-in shopkeeper's profile and store details."""
    data = get_shopkeeper_profile(db, actor=actor)
    return success_response(
        data=data,
        message="Shopkeeper profile retrieved successfully.",
    )


@router.patch(
    "/profile",
    response_model=ApiResponse[ShopkeeperProfileData],
    status_code=status.HTTP_200_OK,
    summary="Update authenticated shopkeeper's permitted profile fields",
)
def update_shopkeeper_profile_endpoint(
    payload: ShopkeeperProfileUpdateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Update shopkeeper full_name and/or preferred_language only."""
    data = update_shopkeeper_profile(db, actor=actor, payload=payload)
    return success_response(
        data=data,
        message="Shopkeeper profile updated successfully.",
    )


@router.get(
    "/store",
    response_model=ApiResponse[ShopkeeperStoreInfoData],
    status_code=status.HTTP_200_OK,
    summary="Get authenticated shopkeeper's store information",
)
def get_shopkeeper_store_endpoint(
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Retrieve store information strictly scoped to the shopkeeper's store_id."""
    data = get_shopkeeper_store(db, actor=actor)
    return success_response(
        data=data,
        message="Store information retrieved successfully.",
    )


@router.patch(
    "/store",
    response_model=ApiResponse[ShopkeeperStoreInfoData],
    status_code=status.HTTP_200_OK,
    summary="Update authenticated shopkeeper's permitted store information",
)
def update_shopkeeper_store_endpoint(
    payload: ShopkeeperStoreUpdateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Update bilingual store name, phone, address, opening hours, and UPI metadata."""
    data = update_shopkeeper_store(
        db,
        actor=actor,
        payload=payload,
        settings=settings,
    )
    return success_response(
        data=data,
        message="Store information updated successfully.",
    )
