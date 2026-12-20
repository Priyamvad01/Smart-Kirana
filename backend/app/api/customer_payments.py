"""Authenticated customer invoice, payment-interface, and Direct UPI claim endpoints (Phases 50–51)."""

import uuid

from fastapi import APIRouter, Depends, Header, Query, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_customer
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.schemas.common import ApiResponse
from app.schemas.customer_payments import (
    CustomerInvoiceListData,
    CustomerInvoicePaymentInterfaceData,
    CustomerPaymentMethodCode,
    CustomerUpiPaymentCreatedData,
    CustomerUpiPaymentSubmitRequest,
    PaymentVerificationStatusLiteral,
)
from app.schemas.payment_history import (
    CustomerOutstandingSummaryData,
    CustomerPaymentHistoryListData,
)
from app.services.customer_payments import (
    get_customer_invoice_payment_interface,
    list_customer_invoices,
    submit_customer_upi_payment_intent,
)
from app.services.payment_history import (
    get_customer_invoice_payment_history,
    get_customer_outstanding_summary,
    get_customer_payment_history,
    normalize_payment_history_filters,
)
from app.utils.responses import created_response, success_response

router = APIRouter(
    prefix="/customer/invoices",
    tags=["Customer Invoices & Payment Interface"],
)
customer_payment_history_router = APIRouter(
    prefix="/customer",
    tags=["Customer Payment History & Summary"],
)


@router.get(
    "",
    response_model=ApiResponse[CustomerInvoiceListData],
    status_code=status.HTTP_200_OK,
    summary="List issued invoices for the authenticated customer within their store",
)
def list_customer_invoices_endpoint(
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated customer-owned invoices with authoritative Decimal balances."""
    data, meta = list_customer_invoices(
        db,
        actor=actor,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Customer invoices retrieved successfully.",
    )


@router.get(
    "/{invoice_id}/payment-interface",
    response_model=ApiResponse[CustomerInvoicePaymentInterfaceData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve authoritative invoice details, balance, and available payment options",
)
def get_customer_invoice_payment_interface_endpoint(
    invoice_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Return store- and customer-scoped invoice details plus backend-configured payment options."""
    data = get_customer_invoice_payment_interface(
        db,
        actor=actor,
        invoice_id=invoice_id,
        settings=settings,
    )
    return success_response(
        data=data,
        message="Customer payment interface details retrieved successfully.",
    )


@router.post(
    "/{invoice_id}/payments/upi-intent",
    response_model=ApiResponse[CustomerUpiPaymentCreatedData],
    status_code=status.HTTP_201_CREATED,
    summary="Submit a PENDING Direct Store UPI payment claim awaiting shopkeeper verification",
)
def submit_customer_upi_payment_endpoint(
    invoice_id: uuid.UUID,
    payload: CustomerUpiPaymentSubmitRequest,
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> Response:
    """Persist a PENDING UPI claim against a customer-owned invoice without altering verified balance."""
    data, is_replay = submit_customer_upi_payment_intent(
        db,
        actor=actor,
        invoice_id=invoice_id,
        payload=payload,
        settings=settings,
        idempotency_key=idempotency_key,
    )
    if is_replay:
        return success_response(
            data=data,
            message="Direct UPI payment claim already submitted and pending verification.",
            status_code=status.HTTP_200_OK,
        )
    return created_response(
        data=data,
        message="Direct UPI payment claim submitted for shopkeeper verification.",
    )


@router.get(
    "/{invoice_id}/payments/history",
    response_model=ApiResponse[CustomerPaymentHistoryListData],
    status_code=status.HTTP_200_OK,
    summary="List paginated & filtered payment history for one customer-owned invoice",
)
def list_customer_invoice_payment_history_endpoint(
    invoice_id: uuid.UUID,
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    payment_mode: CustomerPaymentMethodCode | None = Query(default=None),
    verification_status: PaymentVerificationStatusLiteral | None = Query(default=None),
    min_amount: str | None = Query(default=None, max_length=24),
    max_amount: str | None = Query(default=None, max_length=24),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return store- and customer-scoped payment attempts for one invoice."""
    filters = normalize_payment_history_filters(
        date_from=date_from,
        date_to=date_to,
        payment_mode=payment_mode,
        verification_status=verification_status,
        min_amount=min_amount,
        max_amount=max_amount,
    )
    data, meta = get_customer_invoice_payment_history(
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


@customer_payment_history_router.get(
    "/payments/history",
    response_model=ApiResponse[CustomerPaymentHistoryListData],
    status_code=status.HTTP_200_OK,
    summary="List paginated & filtered payment history for the authenticated customer",
)
def list_customer_payment_history_endpoint(
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    payment_mode: CustomerPaymentMethodCode | None = Query(default=None),
    verification_status: PaymentVerificationStatusLiteral | None = Query(default=None),
    invoice_number: str | None = Query(default=None, max_length=60),
    min_amount: str | None = Query(default=None, max_length=24),
    max_amount: str | None = Query(default=None, max_length=24),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated customer-owned payments with safe masking & filters."""
    filters = normalize_payment_history_filters(
        date_from=date_from,
        date_to=date_to,
        payment_mode=payment_mode,
        verification_status=verification_status,
        invoice_number=invoice_number,
        min_amount=min_amount,
        max_amount=max_amount,
    )
    data, meta = get_customer_payment_history(
        db,
        actor=actor,
        filters=filters,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Customer payment history retrieved successfully.",
    )


@customer_payment_history_router.get(
    "/outstanding-summary",
    response_model=ApiResponse[CustomerOutstandingSummaryData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve authoritative outstanding balance and payment summary for the customer",
)
def get_customer_outstanding_summary_endpoint(
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
) -> Response:
    """Return consolidated customer-scoped Udhaar, payment, and adjustment summary."""
    data = get_customer_outstanding_summary(db, actor=actor)
    return success_response(
        data=data,
        message="Customer outstanding balance summary retrieved successfully.",
    )
