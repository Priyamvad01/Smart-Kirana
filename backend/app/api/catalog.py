"""Authenticated Shopkeeper Product Management and Customer Catalog endpoints (Phase 43)."""

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_customer, require_shopkeeper
from app.core.database import get_db
from app.schemas.catalog import (
    CustomerCatalogData,
    ShopkeeperCategoryListData,
    ShopkeeperProductCreateRequest,
    ShopkeeperProductData,
    ShopkeeperProductListData,
    ShopkeeperProductPriceUpdateRequest,
    ShopkeeperProductUpdateRequest,
)
from app.schemas.common import ApiResponse
from app.services.catalog import (
    create_shopkeeper_product,
    get_customer_catalog,
    list_shopkeeper_categories,
    list_shopkeeper_products,
    set_shopkeeper_product_active_state,
    update_shopkeeper_product,
    update_shopkeeper_product_price,
)
from app.utils.responses import created_response, success_response

shopkeeper_catalog_router = APIRouter(
    prefix="/shopkeeper",
    tags=["Shopkeeper Product Management"],
)
customer_catalog_router = APIRouter(
    prefix="/customer",
    tags=["Customer Catalog"],
)


@shopkeeper_catalog_router.get(
    "/categories",
    response_model=ApiResponse[ShopkeeperCategoryListData],
    status_code=status.HTTP_200_OK,
    summary="List approved bilingual Q-07 categories for the shopkeeper's store",
)
def list_shopkeeper_categories_endpoint(
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped approved categories (auto-seeding missing Q-07 defaults)."""
    data = list_shopkeeper_categories(db, actor=actor)
    return success_response(
        data=data,
        message="Store categories retrieved successfully.",
    )


@shopkeeper_catalog_router.get(
    "/products",
    response_model=ApiResponse[ShopkeeperProductListData],
    status_code=status.HTTP_200_OK,
    summary="List store-scoped products and approved categories for the shopkeeper",
)
def list_shopkeeper_products_endpoint(
    search: str | None = Query(default=None, max_length=150),
    category_id: uuid.UUID | None = Query(default=None),
    include_inactive: bool = Query(default=True),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=50, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated store products filtered strictly by actor.store_id."""
    data, meta = list_shopkeeper_products(
        db,
        actor=actor,
        search=search,
        category_id=category_id,
        include_inactive=include_inactive,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Shopkeeper products retrieved successfully.",
    )


@shopkeeper_catalog_router.post(
    "/products",
    response_model=ApiResponse[ShopkeeperProductData],
    status_code=status.HTTP_201_CREATED,
    summary="Add a new bilingual product to the authenticated shopkeeper's store",
)
def create_shopkeeper_product_endpoint(
    payload: ShopkeeperProductCreateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Validate and add a store-scoped bilingual catalog product."""
    data = create_shopkeeper_product(db, actor=actor, payload=payload)
    return created_response(
        data=data,
        message="Product created successfully.",
    )


@shopkeeper_catalog_router.patch(
    "/products/{product_id}",
    response_model=ApiResponse[ShopkeeperProductData],
    status_code=status.HTTP_200_OK,
    summary="Edit an existing bilingual product in the shopkeeper's store",
)
def update_shopkeeper_product_endpoint(
    product_id: uuid.UUID,
    payload: ShopkeeperProductUpdateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Update bilingual product attributes strictly for actor.store_id."""
    data = update_shopkeeper_product(
        db,
        actor=actor,
        product_id=product_id,
        payload=payload,
    )
    return success_response(
        data=data,
        message="Product updated successfully.",
    )


@shopkeeper_catalog_router.patch(
    "/products/{product_id}/price",
    response_model=ApiResponse[ShopkeeperProductData],
    status_code=status.HTTP_200_OK,
    summary="Set, update, or clear a product's shopkeeper-only reference price",
)
def update_shopkeeper_product_price_endpoint(
    product_id: uuid.UUID,
    payload: ShopkeeperProductPriceUpdateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Update shopkeeper-only internal_reference_price strictly for actor.store_id."""
    data = update_shopkeeper_product_price(
        db,
        actor=actor,
        product_id=product_id,
        payload=payload,
    )
    return success_response(
        data=data,
        message="Product reference price updated successfully.",
    )


@shopkeeper_catalog_router.post(
    "/products/{product_id}/activate",
    response_model=ApiResponse[ShopkeeperProductData],
    status_code=status.HTTP_200_OK,
    summary="Activate a product in the authenticated shopkeeper's catalog",
)
def activate_shopkeeper_product_endpoint(
    product_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Mark an existing store product active (idempotent)."""
    data = set_shopkeeper_product_active_state(
        db,
        actor=actor,
        product_id=product_id,
        is_active=True,
    )
    return success_response(
        data=data,
        message="Product activated successfully.",
    )


@shopkeeper_catalog_router.post(
    "/products/{product_id}/deactivate",
    response_model=ApiResponse[ShopkeeperProductData],
    status_code=status.HTTP_200_OK,
    summary="Deactivate a product in the authenticated shopkeeper's catalog",
)
def deactivate_shopkeeper_product_endpoint(
    product_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Mark an existing store product inactive (idempotent)."""
    data = set_shopkeeper_product_active_state(
        db,
        actor=actor,
        product_id=product_id,
        is_active=False,
    )
    return success_response(
        data=data,
        message="Product deactivated successfully.",
    )


@customer_catalog_router.get(
    "/catalog",
    response_model=ApiResponse[CustomerCatalogData],
    status_code=status.HTTP_200_OK,
    summary="Read active bilingual catalog categories and products for authenticated customer",
)
def get_customer_catalog_endpoint(
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return active catalog items strictly scoped to actor.store_id without prices or images."""
    data = get_customer_catalog(db, actor=actor)
    return success_response(
        data=data,
        message="Customer product catalog retrieved successfully.",
    )
