"""Authenticated shopkeeper Walk-in POS Invoice & UPI Claim API endpoints (Phase 60)."""

import uuid

from fastapi import APIRouter, Depends, Header, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_shopkeeper
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.walkin_pos import (
    ShopkeeperUpiClaimCreatedData,
    ShopkeeperUpiClaimCreateRequest,
    WalkinInvoiceCreatedData,
    WalkinInvoiceCreateRequest,
)
from app.services.walkin_pos import (
    create_shopkeeper_invoice_upi_claim,
    create_walkin_invoice,
    get_walkin_invoice_detail,
)
from app.utils.responses import created_response, success_response

shopkeeper_walkin_router = APIRouter(
    prefix="/shopkeeper/walkin", tags=["Shopkeeper Walk-in POS"]
)
shopkeeper_walkin_invoice_payments_router = APIRouter(
    prefix="/shopkeeper/invoices", tags=["Shopkeeper Invoice Payments"]
)


@shopkeeper_walkin_router.post(
    "/invoices",
    response_model=ApiResponse[WalkinInvoiceCreatedData],
    status_code=status.HTTP_201_CREATED,
    summary="Generate an immutable walk-in POS invoice and optional initial payment",
)
def create_walkin_invoice_endpoint(
    payload: WalkinInvoiceCreateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    """Create a walk-in POS invoice (and optional initial payment) for actor.store_id."""
    data, is_replay = create_walkin_invoice(
        db,
        actor=actor,
        payload=payload,
        idempotency_key=idempotency_key,
    )
    if is_replay:
        return success_response(
            data=data,
            message="Walk-in invoice already generated for this request.",
            status_code=status.HTTP_200_OK,
        )
    return created_response(
        data=data,
        message="Walk-in invoice generated successfully.",
    )


@shopkeeper_walkin_router.get(
    "/invoices/{invoice_id}",
    response_model=ApiResponse[WalkinInvoiceCreatedData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve an immutable walk-in POS invoice and its payment summary",
)
def get_walkin_invoice_endpoint(
    invoice_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Fetch a store-scoped walk-in POS invoice with live payment summary."""
    data = get_walkin_invoice_detail(
        db,
        actor=actor,
        invoice_id=invoice_id,
    )
    return success_response(
        data=data,
        message="Walk-in invoice loaded successfully.",
    )


@shopkeeper_walkin_invoice_payments_router.post(
    "/{invoice_id}/payments/upi-claim",
    response_model=ApiResponse[ShopkeeperUpiClaimCreatedData],
    status_code=status.HTTP_201_CREATED,
    summary="Initiate a PENDING Direct UPI claim for a registered store invoice",
)
def create_shopkeeper_invoice_upi_claim_endpoint(
    invoice_id: uuid.UUID,
    payload: ShopkeeperUpiClaimCreateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    """Create a pending UPI claim awaiting verification via /payments/{payment_id}/verify-upi."""
    data, is_replay = create_shopkeeper_invoice_upi_claim(
        db,
        actor=actor,
        invoice_id=invoice_id,
        payload=payload,
        idempotency_key=idempotency_key,
    )
    if is_replay:
        return success_response(
            data=data,
            message="UPI payment claim already recorded for this request.",
            status_code=status.HTTP_200_OK,
        )
    return created_response(
        data=data,
        message="Direct UPI payment claim recorded. Please verify UPI receipt before settling.",
    )
