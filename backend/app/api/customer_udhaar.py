"""Authenticated customer Udhaar ledger endpoints (Phase 54)."""

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_customer
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.udhaar import (
    CustomerUdhaarEntriesListData,
    CustomerUdhaarInvoicesListData,
    CustomerUdhaarSummaryData,
)
from app.services.udhaar import (
    get_customer_udhaar_summary,
    list_customer_udhaar_entries,
    list_customer_udhaar_invoices,
)
from app.utils.responses import success_response

router = APIRouter(
    prefix="/customer/udhaar",
    tags=["Customer Udhaar Ledger"],
)


@router.get(
    "",
    response_model=ApiResponse[CustomerUdhaarSummaryData],
    status_code=status.HTTP_200_OK,
    summary="Get authenticated customer's personal Udhaar summary within their store",
)
def get_customer_udhaar_summary_endpoint(
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return authoritative store-scoped Udhaar totals for the authenticated customer."""
    data = get_customer_udhaar_summary(db, actor=actor)
    return success_response(
        data=data,
        message="Customer Udhaar summary retrieved successfully.",
    )


@router.get(
    "/entries",
    response_model=ApiResponse[CustomerUdhaarEntriesListData],
    status_code=status.HTTP_200_OK,
    summary="List chronological append-only Udhaar ledger entries for the authenticated customer",
)
def list_customer_udhaar_entries_endpoint(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated customer-owned Udhaar statement entries."""
    data, meta = list_customer_udhaar_entries(
        db,
        actor=actor,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Customer Udhaar entries retrieved successfully.",
    )


@router.get(
    "/invoices",
    response_model=ApiResponse[CustomerUdhaarInvoicesListData],
    status_code=status.HTTP_200_OK,
    summary="List invoice-wise Udhaar balances for the authenticated customer",
)
def list_customer_udhaar_invoices_endpoint(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated invoice-wise Udhaar breakdown for the authenticated customer."""
    data, meta = list_customer_udhaar_invoices(
        db,
        actor=actor,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Customer Udhaar invoices retrieved successfully.",
    )
