"""Phase 65 Razorpay order/verification, signed webhook, and financial reconciliation endpoints."""

import json
import uuid

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.api.dependencies import AuthenticatedActor, require_customer, require_shopkeeper
from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.exceptions import AppException, BadRequestException, ForbiddenException
from app.core.logging import get_logger
from app.core.rate_limit import require_customer_scoped_rate_limit, require_rate_limit
from app.schemas.common import ApiResponse
from app.schemas.razorpay_payments import (
    FinancialReconciliationReportData,
    RazorpayDisputeListData,
    RazorpayDisputeStatusLiteral,
    RazorpayOrderCreatedData,
    RazorpayOrderCreateRequest,
    RazorpayPaymentRefundsListData,
    RazorpayPaymentVerifiedData,
    RazorpayPaymentVerifyRequest,
    RazorpayRefundCreateRequest,
    RazorpayRefundRecordData,
    RazorpayRefundVerifyData,
    RazorpayWebhookEventListData,
    RazorpayWebhookSummaryData,
    WebhookEventProcessingStatusLiteral,
)
from app.services.financial_reconciliation import run_store_financial_reconciliation
from app.services.razorpay_refunds import (
    create_shopkeeper_razorpay_refund,
    list_shopkeeper_payment_refunds,
    list_store_razorpay_disputes,
    verify_shopkeeper_razorpay_refund,
)
from app.services.razorpay_service import (
    create_customer_razorpay_order,
    list_store_razorpay_webhook_events,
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

shopkeeper_razorpay_refunds_router = APIRouter(
    prefix="/shopkeeper",
    tags=["Shopkeeper Razorpay Refunds & Disputes"],
)


@customer_razorpay_router.post(
    "/invoices/{invoice_id}/payments/razorpay/order",
    response_model=ApiResponse[RazorpayOrderCreatedData],
    status_code=status.HTTP_201_CREATED,
    summary="Create a PENDING Razorpay order for full or partial invoice payment",
    dependencies=[
        Depends(
            require_customer_scoped_rate_limit(
                bucket_prefix="razorpay_order",
                customer_limit_setting="RATE_LIMIT_RAZORPAY_ORDER_PER_CUSTOMER",
                store_limit_setting="RATE_LIMIT_RAZORPAY_ORDER_PER_STORE",
                ip_limit_setting="RATE_LIMIT_RAZORPAY_ORDER_PER_IP",
            )
        )
    ],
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
    dependencies=[
        Depends(
            require_customer_scoped_rate_limit(
                bucket_prefix="razorpay_verify",
                customer_limit_setting="RATE_LIMIT_RAZORPAY_VERIFY_PER_CUSTOMER",
                store_limit_setting="RATE_LIMIT_RAZORPAY_VERIFY_PER_STORE",
                ip_limit_setting="RATE_LIMIT_RAZORPAY_VERIFY_PER_IP",
            )
        )
    ],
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


async def _read_bounded_webhook_body(request: Request, *, max_bytes: int) -> bytes:
    """Stream raw webhook bytes up to ``max_bytes`` without buffering oversized payloads.

    Uses ``Content-Length`` only as an early rejection hint; always enforces the true
    limit by counting actual received bytes while streaming so missing, malformed,
    chunked, or spoofed headers cannot bypass the bound.
    """
    raw_content_length = request.headers.get("content-length")
    if raw_content_length is not None:
        try:
            declared_length = int(raw_content_length.strip())
        except ValueError:
            declared_length = -1
        if declared_length > max_bytes:
            razorpay_api_logger.warning(
                "Rejected oversized Razorpay webhook via Content-Length hint max_bytes=%s",
                max_bytes,
            )
            raise AppException(
                "Webhook request payload exceeds the maximum allowed size.",
                status_code=413,
                error_code="WEBHOOK_PAYLOAD_TOO_LARGE",
            )

    buffer = bytearray()
    total_bytes = 0
    async for chunk in request.stream():
        if not chunk:
            continue
        total_bytes += len(chunk)
        if total_bytes > max_bytes:
            buffer.clear()
            razorpay_api_logger.warning(
                "Rejected oversized Razorpay webhook during streaming max_bytes=%s",
                max_bytes,
            )
            raise AppException(
                "Webhook request payload exceeds the maximum allowed size.",
                status_code=413,
                error_code="WEBHOOK_PAYLOAD_TOO_LARGE",
            )
        buffer.extend(chunk)
    return bytes(buffer)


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
    x_razorpay_event_id: str | None = Header(default=None, alias="X-Razorpay-Event-Id"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Verify X-Razorpay-Signature over raw body bytes and process event idempotently."""
    raw_body = await _read_bounded_webhook_body(
        request,
        max_bytes=int(settings.RAZORPAY_WEBHOOK_MAX_BODY_BYTES),
    )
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

    summary = process_razorpay_webhook_event(
        db,
        payload=parsed_payload,
        raw_body=raw_body,
        provider_event_id=x_razorpay_event_id,
        settings=settings,
    )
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


@shopkeeper_reconciliation_router.get(
    "/webhook-events",
    response_model=ApiResponse[RazorpayWebhookEventListData],
    status_code=status.HTTP_200_OK,
    summary="Inspect sanitized store-scoped Razorpay webhook event audit logs",
)
def list_razorpay_webhook_events_endpoint(
    processing_status: WebhookEventProcessingStatusLiteral | None = Query(default=None),
    event_type: str | None = Query(default=None, max_length=80),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped sanitized webhook processing history (shopkeeper-only)."""
    data, meta = list_store_razorpay_webhook_events(
        db,
        actor=actor,
        processing_status=processing_status,
        event_type=event_type,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Razorpay webhook event audit trail retrieved.",
    )


@shopkeeper_razorpay_refunds_router.post(
    "/payments/{payment_id}/refunds",
    response_model=ApiResponse[RazorpayRefundRecordData],
    status_code=status.HTTP_201_CREATED,
    summary="Initiate a full or partial refund for a verified Razorpay payment",
)
def create_razorpay_refund_endpoint(
    payment_id: uuid.UUID,
    payload: RazorpayRefundCreateRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Reserve refundable balance, initiate Razorpay normal refund, and track state safely."""
    data, replayed = create_shopkeeper_razorpay_refund(
        db,
        actor=actor,
        payment_id=payment_id,
        payload=payload,
        settings=settings,
        idempotency_key=idempotency_key,
    )
    if replayed:
        return success_response(
            data=data,
            message="Existing Razorpay refund retrieved idempotently.",
        )
    return created_response(
        data=data,
        message="Razorpay refund initiated.",
    )


@shopkeeper_razorpay_refunds_router.get(
    "/payments/{payment_id}/refunds",
    response_model=ApiResponse[RazorpayPaymentRefundsListData],
    status_code=status.HTTP_200_OK,
    summary="Retrieve refund history and refundable balance for a Razorpay payment",
)
def list_razorpay_payment_refunds_endpoint(
    payment_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return store-scoped refund records and exact refundable balance."""
    data = list_shopkeeper_payment_refunds(db, actor=actor, payment_id=payment_id)
    return success_response(
        data=data,
        message="Razorpay payment refunds retrieved.",
    )


@shopkeeper_razorpay_refunds_router.post(
    "/refunds/{refund_id}/verify",
    response_model=ApiResponse[RazorpayRefundVerifyData],
    status_code=status.HTTP_200_OK,
    summary="Independently verify Razorpay refund status against gateway API",
)
def verify_razorpay_refund_endpoint(
    refund_id: uuid.UUID,
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> Response:
    """Fetch authoritative refund status from Razorpay and post REFUND_DEBIT once processed."""
    data = verify_shopkeeper_razorpay_refund(
        db,
        actor=actor,
        refund_id=refund_id,
        settings=settings,
    )
    message = (
        "Razorpay refund was already finalized."
        if data.already_finalized
        else "Razorpay refund status verified."
    )
    return success_response(data=data, message=message)


@shopkeeper_reconciliation_router.get(
    "/disputes",
    response_model=ApiResponse[RazorpayDisputeListData],
    status_code=status.HTTP_200_OK,
    summary="List store-scoped Razorpay chargebacks and disputes",
)
def list_razorpay_disputes_endpoint(
    status_filter: RazorpayDisputeStatusLiteral | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=20, ge=1, le=100),
    actor: AuthenticatedActor = Depends(require_shopkeeper),
    db: Session = Depends(get_db),
) -> Response:
    """Return paginated store-scoped Razorpay dispute/chargeback records (shopkeeper-only)."""
    data, meta = list_store_razorpay_disputes(
        db,
        actor=actor,
        status_filter=status_filter,
        page=page,
        page_size=page_size,
    )
    return success_response(
        data=data,
        meta=meta,
        message="Razorpay disputes retrieved.",
    )
