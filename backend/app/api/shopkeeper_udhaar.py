"""Authenticated shopkeeper store-scoped customer Udhaar ledger endpoints (Phase 54)."""

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_shopkeeper
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.payment_history import UdhaarCustomerStatusFilterLiteral
from app.schemas.udhaar import (
    ShopkeeperCustomerUdhaarEntriesListData,
    ShopkeeperCustomerUdhaarInvoicesListData,
    ShopkeeperCustomerUdhaarSummaryItemData,
    ShopkeeperUdhaarDashboardData,
)
from app.services.udhaar import (
    get_shopkeeper_customer_udhaar_summary,
    list_shopkeeper_customer_udhaar_entries,
    list_shopkeeper_customer_udhaar_invoices,
    list_shopkeeper_udhaar_customers,
)
from app.utils.responses import success_response

router = APIRouter(
    prefix="/shopkeeper/udhaar",
    tags=["Shopkeeper Udhaar Ledger"],
)


@router.get(
    "",
    response_model=ApiResponse[ShopkeeperUdhaarDashboardData],
    status_code=status.HTTP_200_OK,
    summary="List registered customers and store-wide Udhaar totals for the authenticated shopkeeper",
)
def list_shopkeeper_udhaar_customers_endpoint(
    search: str | None = Query(default=None, max_length=120),
    only_outstanding: bool = Query(default=False),
    status_filter: UdhaarCustomerStatusFilterLiteral = Query(default="ALL"),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped customer-wise Udhaar balances excluding generic walk-in accounts."""
    data, meta = list_shopkeeper_udhaar_customers(
        db,
        actor=actor,
        search=search,
        only_outstanding=only_outstanding,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Shopkeeper Udhaar ledger retrieved successfully.",
    )


@router.get(
    "/customers/{customer_id}",
    response_model=ApiResponse[ShopkeeperCustomerUdhaarSummaryItemData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve Udhaar summary for one registered customer in the shopkeeper's store",
)
def get_shopkeeper_customer_udhaar_summary_endpoint(
    customer_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return customer Udhaar totals scoped strictly to the authenticated shopkeeper's store."""
    data = get_shopkeeper_customer_udhaar_summary(
        db,
        actor=actor,
        customer_id=customer_id,
    )
    return success_response(
        data=data,
        message="Customer Udhaar summary retrieved successfully.",
    )


@router.get(
    "/customers/{customer_id}/entries",
    response_model=ApiResponse[ShopkeeperCustomerUdhaarEntriesListData],
    status_code=status.HTTP_200_OK,
    summary="List chronological Udhaar ledger entries for a store-owned registered customer",
)
def list_shopkeeper_customer_udhaar_entries_endpoint(
    customer_id: uuid.UUID,
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated customer ledger statement for the shopkeeper's store."""
    data, meta = list_shopkeeper_customer_udhaar_entries(
        db,
        actor=actor,
        customer_id=customer_id,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Customer Udhaar entries retrieved successfully.",
    )


@router.get(
    "/customers/{customer_id}/invoices",
    response_model=ApiResponse[ShopkeeperCustomerUdhaarInvoicesListData],
    status_code=status.HTTP_200_OK,
    summary="List invoice-wise Udhaar details for a store-owned registered customer",
)
def list_shopkeeper_customer_udhaar_invoices_endpoint(
    customer_id: uuid.UUID,
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated invoice-wise Udhaar details for the shopkeeper's store."""
    data, meta = list_shopkeeper_customer_udhaar_invoices(
        db,
        actor=actor,
        customer_id=customer_id,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Customer Udhaar invoices retrieved successfully.",
    )
