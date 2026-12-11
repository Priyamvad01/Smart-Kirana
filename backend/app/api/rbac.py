"""Role-protected Customer and Shopkeeper RBAC endpoints (Phase 17)."""

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_customer, require_shopkeeper
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.rbac import (
    CustomerAccessContextData,
    ScopedCustomerAccessCheckData,
    ShopkeeperAccessContextData,
)
from app.services.rbac import (
    get_store_scoped_customer,
    get_store_scoped_shopkeeper_context,
)
from app.utils.responses import success_response

customer_rbac_router = APIRouter(prefix="/customer", tags=["Customer RBAC"])
shopkeeper_rbac_router = APIRouter(prefix="/shopkeeper", tags=["Shopkeeper RBAC"])


@customer_rbac_router.get(
    "/rbac-context",
    response_model=ApiResponse[CustomerAccessContextData],
    status_code=status.HTTP_200_OK,
    summary="Verify Customer role authorization and store/ownership isolation",
)
def customer_rbac_context_endpoint(
    store_id: uuid.UUID | None = Query(default=None),
    customer_id: uuid.UUID | None = Query(default=None),
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Enforce CUSTOMER role, own customer_id ownership, and store_id query isolation."""
    customer = get_store_scoped_customer(
        db,
        actor=actor,
        target_customer_id=customer_id,
        target_store_id=store_id,
    )
    data = CustomerAccessContextData(
        user_id=actor.user_id,
        customer_id=customer.id,
        store_id=customer.store_id,
        store_name_en=actor.store.name_en,
        is_active=customer.is_active,
    )
    return success_response(
        data=data,
        message="Customer role access verified.",
    )


@shopkeeper_rbac_router.get(
    "/rbac-context",
    response_model=ApiResponse[ShopkeeperAccessContextData],
    status_code=status.HTTP_200_OK,
    summary="Verify Shopkeeper role authorization and store isolation",
)
def shopkeeper_rbac_context_endpoint(
    store_id: uuid.UUID | None = Query(default=None),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Enforce SHOPKEEPER role and strict store_id isolation."""
    store, user = get_store_scoped_shopkeeper_context(
        db,
        actor=actor,
        target_store_id=store_id,
    )
    data = ShopkeeperAccessContextData(
        user_id=user.id,
        store_id=store.id,
        store_name_en=store.name_en,
        is_active=user.is_active and store.is_active,
    )
    return success_response(
        data=data,
        message="Shopkeeper role access verified.",
    )


@shopkeeper_rbac_router.get(
    "/rbac-context/customers/{customer_id}",
    response_model=ApiResponse[ScopedCustomerAccessCheckData],
    status_code=status.HTTP_200_OK,
    summary="Verify Shopkeeper query-level store isolation for a target customer",
)
def shopkeeper_scoped_customer_check_endpoint(
    customer_id: uuid.UUID,
    store_id: uuid.UUID | None = Query(default=None),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Verify a Shopkeeper can access registered customers only within their own store."""
    customer = get_store_scoped_customer(
        db,
        actor=actor,
        target_customer_id=customer_id,
        target_store_id=store_id,
    )
    data = ScopedCustomerAccessCheckData(
        store_id=customer.store_id,
        customer_id=customer.id,
        is_active=customer.is_active,
    )
    return success_response(
        data=data,
        message="Store-scoped customer access verified.",
    )
