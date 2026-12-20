"""Phase 65 Razorpay order/verification, signed webhook, and financial reconciliation endpoints."""

import json
import uuid

from fastapi import APIRouter, Depends, Header, Request, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_customer, require_shopkeeper
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.exceptions import BadRequestException, ForbiddenException
from app.core.logging import get_logger
from app.core.rate_limit import require_rate_limit
from app.schemas.common import ApiResponse
from app.schemas.razorpay_payments import (
    FinancialReconciliationReportData,
    RazorpayOrderCreatedData,
    RazorpayOrderCreateRequest,
    RazorpayPaymentVerifiedData,
    RazorpayPaymentVerifyRequest,
    RazorpayWebhookSummaryData,
)
from app.services.financial_reconciliation import run_store_financial_reconciliation
from app.services.razorpay_service import (
    create_customer_razorpay_order,
    process_razorpay_webhook_event,
    verify_customer_razorpay_payment,
    verify_razorpay_webhook_signature,
)
from app.utils.responses import created_response, success_response

razorpay_api_logger = get_logger("razorpay_api")

customer_razorpay_router = APIRouter(
    prefix="/customer",
    tags=["Customer Razorpay Payments"],
)

razorpay_webhook_router = APIRouter(
    prefix="/webhooks/razorpay",
    tags=["Razorpay Payment Webhooks"],
)

shopkeeper_reconciliation_router = APIRouter(
    prefix="/shopkeeper/financial-reconciliation",
    tags=["Shopkeeper Financial Reconciliation"],
)


@customer_razorpay_router.post(
    "/invoices/{invoice_id}/payments/razorpay/order",
    response_model=ApiResponse[RazorpayOrderCreatedData],
    status_code=status.HTTP_201_CREATED,
    summary="Create a PENDING Razorpay order for full or partial invoice payment",
)
def create_razorpay_order_endpoint(
    invoice_id: uuid.UUID,
    payload: RazorpayOrderCreateRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Create a PENDING Razorpay order strictly scoped to the authenticated customer invoice."""
    data, replayed = create_customer_razorpay_order(
        db,
        actor=actor,
        invoice_id=invoice_id,
        payload=payload,
        settings=settings,
        idempotency_key=idempotency_key,
    )
    if replayed:
        return success_response(
            data=data,
            message="Existing Razorpay payment order retrieved idempotently.",
        )
    return created_response(
        data=data,
        message="Razorpay payment order created and awaiting verification.",
    )


@customer_razorpay_router.post(
    "/payments/razorpay/verify",
    response_model=ApiResponse[RazorpayPaymentVerifiedData],
    status_code=status.HTTP_200_OK,
    summary="Verify Razorpay checkout payment via server-side HMAC-SHA256 signature",
)
def verify_razorpay_payment_endpoint(
    payload: RazorpayPaymentVerifyRequest,
    actor: AuthenticatedActor = Depends(require_customer),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Verify Razorpay HMAC-SHA256 signature server-side before marking payment VERIFIED."""
    data = verify_customer_razorpay_payment(
        db,
        actor=actor,
        payload=payload,
        settings=settings,
    )
    message = (
        "Razorpay payment was already verified."
        if data.already_verified
        else "Razorpay payment verified and applied to invoice."
    )
    return success_response(data=data, message=message)


@razorpay_webhook_router.post(
    "",
    response_model=ApiResponse[RazorpayWebhookSummaryData],
    status_code=status.HTTP_200_OK,
    summary="Ingest HMAC-SHA256 signed Razorpay webhook events idempotently",
    dependencies=[Depends(require_rate_limit("razorpay_webhook", "RATE_LIMIT_WEBHOOK_PER_MINUTE"))],
)
async def ingest_razorpay_webhook_endpoint(
    request: Request,
    x_razorpay_signature: str | None = Header(default=None, alias="X-Razorpay-Signature"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Verify X-Razorpay-Signature over raw body bytes and process event idempotently."""
    raw_body = await request.body()
    webhook_secret = (
        settings.RAZORPAY_WEBHOOK_SECRET.get_secret_value().strip()
        if settings.RAZORPAY_WEBHOOK_SECRET is not None
        else ""
    )
    if not verify_razorpay_webhook_signature(
        raw_body=raw_body,
        signature_header=x_razorpay_signature,
        webhook_secret=webhook_secret,
    ):
        razorpay_api_logger.warning(
            "Rejected Razorpay webhook due to missing or invalid signature."
        )
        raise ForbiddenException(
            "Invalid Razorpay webhook signature.",
            error_code="INVALID_WEBHOOK_SIGNATURE",
        )

    try:
        parsed_payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BadRequestException(
            "Malformed JSON payload in Razorpay webhook.",
            error_code="INVALID_WEBHOOK_PAYLOAD",
        ) from exc

    if not isinstance(parsed_payload, dict):
        raise BadRequestException(
            "Razorpay webhook payload must be a JSON object.",
            error_code="INVALID_WEBHOOK_PAYLOAD",
        )

    summary = process_razorpay_webhook_event(db, payload=parsed_payload)
    return success_response(
        data=summary,
        message="Razorpay webhook processed.",
    )


@shopkeeper_reconciliation_router.get(
    "",
    response_model=ApiResponse[FinancialReconciliationReportData],
    status_code=status.HTTP_200_OK,
    summary="Run a read-only financial reconciliation audit for the shopkeeper's store",
)
def get_financial_reconciliation_endpoint(
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Report store-scoped invoice, payment, adjustment, Udhaar, and gateway discrepancies."""
    report = run_store_financial_reconciliation(db, actor=actor)
    message = (
        "Store financial records are fully reconciled."
        if report.is_reconciled
        else "Financial reconciliation detected inconsistencies requiring review."
    )
    return success_response(data=report, message=message)
