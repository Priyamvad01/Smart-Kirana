"""Authenticated shopkeeper Cash recording and Direct UPI verification endpoints (Phase 51)."""

import uuid

from fastapi import APIRouter, Depends, Header, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_shopkeeper
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.customer_payments import (
    CustomerPaymentMethodCode,
    PaymentVerificationStatusLiteral,
)
from app.schemas.payment_history import (
    ShopkeeperOutstandingInvoiceListData,
    ShopkeeperOutstandingSummaryData,
    ShopkeeperPaymentHistoryListData,
)
from app.schemas.shopkeeper_payments import (
    ShopkeeperCashPaymentCreatedData,
    ShopkeeperCashPaymentCreateRequest,
    ShopkeeperInvoiceAdjustmentCreatedData,
    ShopkeeperInvoiceAdjustmentCreateRequest,
    ShopkeeperInvoicePaymentsSummaryData,
    ShopkeeperVerifyUpiPaymentData,
    ShopkeeperVerifyUpiPaymentRequest,
)
from app.services.payment_history import (
    get_shopkeeper_customer_payment_history,
    get_shopkeeper_invoice_payment_history,
    get_shopkeeper_outstanding_summary,
    get_shopkeeper_payment_history,
    list_shopkeeper_outstanding_invoices,
    normalize_payment_history_filters,
)
from app.services.shopkeeper_payments import (
    create_shopkeeper_invoice_adjustment,
    get_shopkeeper_invoice_payments,
    record_shopkeeper_cash_payment,
    verify_shopkeeper_upi_payment,
)
from app.utils.responses import created_response, success_response

shopkeeper_invoice_payments_router = APIRouter(
    prefix="/shopkeeper/invoices",
    tags=["Shopkeeper Invoice Payments"],
)
shopkeeper_payments_router = APIRouter(
    prefix="/shopkeeper/payments",
    tags=["Shopkeeper Payments"],
)
shopkeeper_outstanding_router = APIRouter(
    prefix="/shopkeeper",
    tags=["Shopkeeper Outstanding Summary"],
)


@shopkeeper_invoice_payments_router.get(
    "/{invoice_id}/payments",
    response_model=ApiResponse[ShopkeeperInvoicePaymentsSummaryData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve authoritative invoice balance and payment history for a store invoice",
)
def get_shopkeeper_invoice_payments_endpoint(
    invoice_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped invoice balance breakdown and chronological payments."""
    data = get_shopkeeper_invoice_payments(
        db,
        actor=actor,
        invoice_id=invoice_id,
    )
    return success_response(
        data=data,
        message="Invoice payment summary retrieved successfully.",
    )


@shopkeeper_invoice_payments_router.post(
    "/{invoice_id}/payments/cash",
    response_model=ApiResponse[ShopkeeperCashPaymentCreatedData],
    status_code=status.HTTP_201_CREATED,
    summary="Record a verified Cash payment (full or partial) against a store-scoped invoice",
)
def record_shopkeeper_cash_payment_endpoint(
    invoice_id: uuid.UUID,
    payload: ShopkeeperCashPaymentCreateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    """Atomically record a shopkeeper-verified Cash payment strictly within actor.store_id."""
    data, is_replay = record_shopkeeper_cash_payment(
        db,
        actor=actor,
        invoice_id=invoice_id,
        payload=payload,
        idempotency_key=idempotency_key,
    )
    if is_replay:
        return success_response(
            data=data,
            message="Cash payment already recorded.",
            status_code=status.HTTP_200_OK,
        )
    return created_response(
        data=data,
        message="Cash payment recorded successfully.",
    )


@shopkeeper_invoice_payments_router.post(
    "/{invoice_id}/adjustments",
    response_model=ApiResponse[ShopkeeperInvoiceAdjustmentCreatedData],
    status_code=status.HTTP_201_CREATED,
    summary="Issue an immutable Credit/Debit adjustment note and recalculate remaining balance",
)
def create_shopkeeper_invoice_adjustment_endpoint(
    invoice_id: uuid.UUID,
    payload: ShopkeeperInvoiceAdjustmentCreateRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    """Create a Credit/Debit Adjustment Note strictly within actor.store_id without altering original invoice."""
    data, is_replay = create_shopkeeper_invoice_adjustment(
        db,
        actor=actor,
        invoice_id=invoice_id,
        payload=payload,
        idempotency_key=idempotency_key,
    )
    if is_replay:
        return success_response(
            data=data,
            message="Invoice adjustment note already recorded.",
            status_code=status.HTTP_200_OK,
        )
    return created_response(
        data=data,
        message="Invoice adjustment note recorded and balance recalculated.",
    )


@shopkeeper_payments_router.post(
    "/{payment_id}/verify-upi",
    response_model=ApiResponse[ShopkeeperVerifyUpiPaymentData],
    status_code=status.HTTP_200_OK,
    summary="Verify or reject a pending Direct UPI payment after bank/UPI app check",
)
def verify_shopkeeper_upi_payment_endpoint(
    payment_id: uuid.UUID,
    payload: ShopkeeperVerifyUpiPaymentRequest,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    """Transition a PENDING UPI payment to VERIFIED or REJECTED strictly within actor.store_id."""
    data = verify_shopkeeper_upi_payment(
        db,
        actor=actor,
        payment_id=payment_id,
        payload=payload,
        idempotency_key=idempotency_key,
    )
    return success_response(
        data=data,
        message="UPI payment verification status updated successfully.",
    )


@shopkeeper_payments_router.get(
    "/history",
    response_model=ApiResponse[ShopkeeperPaymentHistoryListData],
    status_code=status.HTTP_200_OK,
    summary="List paginated & filtered store-wide payment history for shopkeepers",
)
def list_shopkeeper_payment_history_endpoint(
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    payment_mode: CustomerPaymentMethodCode | None = Query(default=None),
    verification_status: PaymentVerificationStatusLiteral | None = Query(default=None),
    invoice_number: str | None = Query(default=None, max_length=60),
    search: str | None = Query(default=None, max_length=120),
    min_amount: str | None = Query(default=None, max_length=24),
    max_amount: str | None = Query(default=None, max_length=24),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped payment history including anonymous walk-in cash transactions cleanly."""
    filters = normalize_payment_history_filters(
        date_from=date_from,
        date_to=date_to,
        payment_mode=payment_mode,
        verification_status=verification_status,
        invoice_number=invoice_number,
        search=search,
        min_amount=min_amount,
        max_amount=max_amount,
    )
    data, meta = get_shopkeeper_payment_history(
        db,
        actor=actor,
        filters=filters,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Store payment history retrieved successfully.",
    )


@shopkeeper_invoice_payments_router.get(
    "/{invoice_id}/payments/history",
    response_model=ApiResponse[ShopkeeperPaymentHistoryListData],
    status_code=status.HTTP_200_OK,
    summary="List paginated & filtered payment history for one store invoice",
)
def list_shopkeeper_invoice_payment_history_endpoint(
    invoice_id: uuid.UUID,
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    payment_mode: CustomerPaymentMethodCode | None = Query(default=None),
    verification_status: PaymentVerificationStatusLiteral | None = Query(default=None),
    min_amount: str | None = Query(default=None, max_length=24),
    max_amount: str | None = Query(default=None, max_length=24),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated payment attempts for one store-owned invoice."""
    filters = normalize_payment_history_filters(
        date_from=date_from,
        date_to=date_to,
        payment_mode=payment_mode,
        verification_status=verification_status,
        min_amount=min_amount,
        max_amount=max_amount,
    )
    data, meta = get_shopkeeper_invoice_payment_history(
        db,
        actor=actor,
        invoice_id=invoice_id,
        filters=filters,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Invoice payment history retrieved successfully.",
    )


@shopkeeper_outstanding_router.get(
    "/customers/{customer_id}/payments/history",
    response_model=ApiResponse[ShopkeeperPaymentHistoryListData],
    status_code=status.HTTP_200_OK,
    summary="List paginated & filtered payment history for one registered store customer",
)
def list_shopkeeper_customer_payment_history_endpoint(
    customer_id: uuid.UUID,
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    payment_mode: CustomerPaymentMethodCode | None = Query(default=None),
    verification_status: PaymentVerificationStatusLiteral | None = Query(default=None),
    invoice_number: str | None = Query(default=None, max_length=60),
    min_amount: str | None = Query(default=None, max_length=24),
    max_amount: str | None = Query(default=None, max_length=24),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return payment history for one registered non-walkin customer within actor.store_id."""
    filters = normalize_payment_history_filters(
        date_from=date_from,
        date_to=date_to,
        payment_mode=payment_mode,
        verification_status=verification_status,
        invoice_number=invoice_number,
        min_amount=min_amount,
        max_amount=max_amount,
    )
    data, meta = get_shopkeeper_customer_payment_history(
        db,
        actor=actor,
        customer_id=customer_id,
        filters=filters,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Customer payment history retrieved successfully.",
    )


@shopkeeper_outstanding_router.get(
    "/outstanding-summary",
    response_model=ApiResponse[ShopkeeperOutstandingSummaryData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve store-wide outstanding Udhaar, collections, and pending UPI summary",
)
def get_shopkeeper_outstanding_summary_endpoint(
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return authoritative store-scoped financial summary strictly separating walk-in cash from Udhaar."""
    data = get_shopkeeper_outstanding_summary(
        db,
        actor=actor,
        date_from=date_from,
        date_to=date_to,
    )
    return success_response(
        data=data,
        message="Store outstanding summary retrieved successfully.",
    )


@shopkeeper_outstanding_router.get(
    "/outstanding-invoices",
    response_model=ApiResponse[ShopkeeperOutstandingInvoiceListData],
    status_code=status.HTTP_200_OK,
    summary="List paginated invoice-wise outstanding balances for registered customers",
)
def list_shopkeeper_outstanding_invoices_endpoint(
    only_outstanding: bool = Query(default=True),
    only_pending_upi: bool = Query(default=False),
    search: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped invoice-wise outstanding breakdown excluding walk-in cash invoices."""
    data, meta = list_shopkeeper_outstanding_invoices(
        db,
        actor=actor,
        only_outstanding=only_outstanding,
        only_pending_upi=only_pending_upi,
        search=search,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Store outstanding invoices retrieved successfully.",
    )
