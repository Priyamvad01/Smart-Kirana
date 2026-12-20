"""Phase 65 Razorpay order creation, HMAC-SHA256 verification, webhooks, and gateway expense service."""

from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
import hashlib
import hmac
from typing import Any, Protocol
import uuid

import httpx2 as httpx
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, collect_configured_secrets, redact_sensitive_text
from app.core.exceptions import (
    AppException,
    BadRequestException,
    BusinessRuleException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.billing import GatewayExpense, Invoice, Payment
from app.models.order import Order
from app.models.store_auth import Store
from app.schemas.razorpay_payments import (
    RazorpayOrderCreatedData,
    RazorpayOrderCreateRequest,
    RazorpayPaymentVerifiedData,
    RazorpayPaymentVerifyRequest,
    RazorpayWebhookSummaryData,
)
from app.services.customer_payments import (
    ZERO_MONEY,
    _build_customer_payment_interface_data,
    _resolve_active_customer_and_store,
    _to_customer_payment_record,
    compute_invoice_financials,
    normalize_idempotency_key,
)
from app.services.fcm_outbox import trigger_outbox_dispatch_async
from app.services.notifications import create_payment_recorded_notification
from app.services.rbac import ActorIdentity, apply_store_scope
from app.services.udhaar import record_payment_credit_entry

razorpay_logger = get_logger("razorpay_payments")

_SUPPORTED_WEBHOOK_EVENTS = frozenset({"payment.captured", "order.paid", "payment.failed"})


def decimal_inr_to_paise(amount: Decimal) -> int:
    """Convert a positive INR Decimal (at most 2 decimal places) to exact integer paise."""
    if isinstance(amount, bool) or not isinstance(amount, Decimal):
        raise BusinessRuleException(
            "Monetary amount must be a Decimal value.",
            error_code="INVALID_PAYMENT_AMOUNT",
        )
    if not amount.is_finite():
        raise BusinessRuleException(
            "Monetary amount must be finite.",
            error_code="INVALID_PAYMENT_AMOUNT",
        )
    normalized = amount.normalize()
    if amount <= ZERO_MONEY:
        raise BusinessRuleException(
            "Payment amount must be greater than zero.",
            error_code="INVALID_PAYMENT_AMOUNT",
        )
    exponent = normalized.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -2:
        raise BusinessRuleException(
            "Payment amount cannot have more than 2 decimal places.",
            error_code="INVALID_PAYMENT_AMOUNT",
        )
    try:
        paise_decimal = (amount.quantize(ZERO_MONEY) * Decimal("100")).to_integral_exact()
    except (InvalidOperation, ValueError) as exc:
        raise BusinessRuleException(
            "Payment amount could not be converted cleanly to paise.",
            error_code="INVALID_PAYMENT_AMOUNT",
        ) from exc
    return int(paise_decimal)


def paise_to_decimal_inr(paise: int) -> Decimal:
    """Convert a non-negative integer paise value to quantized INR Decimal."""
    if isinstance(paise, bool) or not isinstance(paise, int) or paise < 0:
        raise BusinessRuleException(
            "Paise value must be a non-negative integer.",
            error_code="INVALID_PAYMENT_AMOUNT",
        )
    return (Decimal(paise) / Decimal("100")).quantize(ZERO_MONEY)


def verify_razorpay_payment_signature(
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    signature: str,
    key_secret: str,
) -> bool:
    """Verify Razorpay checkout HMAC-SHA256 signature using constant-time comparison."""
    cleaned_secret = key_secret.strip()
    cleaned_signature = signature.strip().lower()
    if not cleaned_secret or not cleaned_signature or not razorpay_order_id or not razorpay_payment_id:
        return False
    message = f"{razorpay_order_id}|{razorpay_payment_id}".encode("utf-8")
    expected = hmac.new(
        cleaned_secret.encode("utf-8"),
        message,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, cleaned_signature)


def verify_razorpay_webhook_signature(
    *,
    raw_body: bytes,
    signature_header: str | None,
    webhook_secret: str,
) -> bool:
    """Verify Razorpay X-Razorpay-Signature HMAC-SHA256 over raw request bytes."""
    cleaned_secret = webhook_secret.strip()
    if not cleaned_secret or not signature_header:
        return False
    cleaned_signature = signature_header.strip().lower()
    if not cleaned_signature:
        return False
    expected = hmac.new(
        cleaned_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, cleaned_signature)


@dataclass(frozen=True)
class RazorpayOrderResult:
    """Minimal safe gateway order result returned by live or mock Razorpay client."""

    razorpay_order_id: str
    razorpay_key_id: str
    amount_paise: int
    currency: str
    receipt: str
    gateway_mode: str


class RazorpayGatewayProtocol(Protocol):
    """Abstract Razorpay order-creation gateway enabling deterministic mock testing."""

    def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> RazorpayOrderResult: ...


class MockRazorpayGatewayClient:
    """Deterministic local/testing Razorpay order client. Forbidden in production."""

    def __init__(self, *, key_id: str) -> None:
        self._key_id = key_id

    def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> RazorpayOrderResult:
        _ = notes
        return RazorpayOrderResult(
            razorpay_order_id=f"order_mock_{uuid.uuid4().hex[:14]}",
            razorpay_key_id=self._key_id,
            amount_paise=amount_paise,
            currency=currency,
            receipt=receipt,
            gateway_mode="mock",
        )


class RazorpayHttpGatewayClient:
    """Synchronous Razorpay REST Orders client using httpx2 with secret redaction."""

    def __init__(
        self,
        *,
        base_url: str,
        key_id: str,
        key_secret: str,
        timeout_seconds: float,
        secrets_to_redact: tuple[str, ...],
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._key_id = key_id
        self._key_secret = key_secret
        self._timeout_seconds = timeout_seconds
        self._secrets_to_redact = secrets_to_redact
        self._transport = transport

    def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> RazorpayOrderResult:
        url = f"{self._base_url}/v1/orders"
        request_body = {
            "amount": amount_paise,
            "currency": currency,
            "receipt": receipt,
            "payment_capture": 1,
            "notes": notes,
        }
        try:
            with httpx.Client(
                timeout=self._timeout_seconds,
                auth=(self._key_id, self._key_secret),
                transport=self._transport,
            ) as client:
                response = client.post(url, json=request_body)
        except httpx.TimeoutException as exc:
            safe_err = redact_sensitive_text(str(exc), self._secrets_to_redact)
            razorpay_logger.warning("Razorpay order creation timed out: %s", safe_err)
            raise AppException(
                "Payment gateway timed out. Please try again.",
                status_code=504,
                error_code="RAZORPAY_GATEWAY_TIMEOUT",
            ) from exc
        except httpx.HTTPError as exc:
            safe_err = redact_sensitive_text(str(exc), self._secrets_to_redact)
            razorpay_logger.warning("Razorpay order creation transport error: %s", safe_err)
            raise AppException(
                "Payment gateway is temporarily unavailable.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            ) from exc

        if response.status_code < 200 or response.status_code >= 300:
            safe_body = redact_sensitive_text(response.text[:300], self._secrets_to_redact)
            razorpay_logger.warning(
                "Razorpay order creation rejected status=%s detail=%s",
                response.status_code,
                safe_body,
            )
            raise AppException(
                "Payment gateway could not create payment order.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise AppException(
                "Payment gateway returned an invalid response.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            ) from exc

        order_id = str(data.get("id") or "").strip()
        returned_amount = data.get("amount")
        returned_currency = str(data.get("currency") or "").strip().upper()
        if (
            not order_id
            or isinstance(returned_amount, bool)
            or not isinstance(returned_amount, int)
            or returned_amount != amount_paise
            or returned_currency != currency
        ):
            razorpay_logger.warning(
                "Razorpay order creation response mismatch order_id_present=%s currency=%s",
                bool(order_id),
                returned_currency,
            )
            raise AppException(
                "Payment gateway returned inconsistent order metadata.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            )

        return RazorpayOrderResult(
            razorpay_order_id=order_id,
            razorpay_key_id=self._key_id,
            amount_paise=returned_amount,
            currency=returned_currency,
            receipt=str(data.get("receipt") or receipt),
            gateway_mode="live",
        )


def resolve_razorpay_gateway(settings: Settings) -> RazorpayGatewayProtocol:
    """Resolve live or mock Razorpay gateway safely according to environment settings."""
    if not settings.RAZORPAY_ENABLED:
        raise AppException(
            "Online Razorpay payments are not enabled for this environment.",
            status_code=503,
            error_code="RAZORPAY_NOT_ENABLED",
        )

    key_id = (settings.RAZORPAY_KEY_ID or "").strip()
    key_secret = (
        settings.RAZORPAY_KEY_SECRET.get_secret_value().strip()
        if settings.RAZORPAY_KEY_SECRET is not None
        else ""
    )
    if not key_id or not key_secret:
        raise AppException(
            "Razorpay gateway credentials are not configured.",
            status_code=503,
            error_code="RAZORPAY_NOT_CONFIGURED",
        )

    if settings.RAZORPAY_MOCK_MODE:
        if settings.ENVIRONMENT == "production":
            raise AppException(
                "Mock Razorpay gateway mode is strictly forbidden in production.",
                status_code=503,
                error_code="RAZORPAY_MOCK_FORBIDDEN",
            )
        return MockRazorpayGatewayClient(key_id=key_id)

    base_url = settings.RAZORPAY_API_BASE_URL.strip()
    if not base_url.lower().startswith("https://"):
        raise AppException(
            "RAZORPAY_API_BASE_URL must use HTTPS for live Razorpay requests.",
            status_code=503,
            error_code="RAZORPAY_INSECURE_ENDPOINT",
        )

    return RazorpayHttpGatewayClient(
        base_url=base_url,
        key_id=key_id,
        key_secret=key_secret,
        timeout_seconds=settings.RAZORPAY_API_TIMEOUT_SECONDS,
        secrets_to_redact=collect_configured_secrets(settings),
    )


def _require_razorpay_key_secret(settings: Settings) -> str:
    if not settings.RAZORPAY_ENABLED:
        raise AppException(
            "Online Razorpay payments are not enabled for this environment.",
            status_code=503,
            error_code="RAZORPAY_NOT_ENABLED",
        )
    secret = (
        settings.RAZORPAY_KEY_SECRET.get_secret_value().strip()
        if settings.RAZORPAY_KEY_SECRET is not None
        else ""
    )
    if not secret:
        raise AppException(
            "Razorpay verification secret is not configured.",
            status_code=503,
            error_code="RAZORPAY_NOT_CONFIGURED",
        )
    return secret


def _build_order_created_response(
    db: Session,
    *,
    store: Store,
    invoice: Invoice,
    payment: Payment,
    settings: Settings,
    key_id: str,
    gateway_mode: str,
) -> RazorpayOrderCreatedData:
    amount_inr = payment.amount.quantize(ZERO_MONEY)
    amount_paise = decimal_inr_to_paise(amount_inr)
    receipt = f"sk_{invoice.invoice_number}"[:40]
    interface_data = _build_customer_payment_interface_data(
        db, store=store, invoice=invoice, settings=settings
    )
    resolved_mode = "mock" if gateway_mode == "mock" else "live"
    return RazorpayOrderCreatedData(
        payment=_to_customer_payment_record(payment),
        razorpay_order_id=str(payment.razorpay_order_id or ""),
        razorpay_key_id=key_id,
        amount_paise=amount_paise,
        amount_inr=amount_inr,
        currency="INR",
        gateway_mode=resolved_mode,  # type: ignore[arg-type]
        receipt=receipt,
        payment_interface=interface_data,
    )


def create_customer_razorpay_order(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    payload: RazorpayOrderCreateRequest,
    settings: Settings,
    idempotency_key: str | None = None,
    gateway: RazorpayGatewayProtocol | None = None,
) -> tuple[RazorpayOrderCreatedData, bool]:
    """Create a PENDING Razorpay order outside DB write locks, then persist safely under lock."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    store_id = store.id
    actor_user_id = actor.user_id
    cleaned_key = normalize_idempotency_key(idempotency_key)
    gw_client = gateway or resolve_razorpay_gateway(settings)
    key_id = (settings.RAZORPAY_KEY_ID or "").strip()
    if not key_id:
        raise AppException(
            "Razorpay gateway credentials are not configured.",
            status_code=503,
            error_code="RAZORPAY_NOT_CONFIGURED",
        )
    default_mode = "mock" if settings.RAZORPAY_MOCK_MODE else "live"

    # --- Phase 1: Read-only pre-check (no FOR UPDATE held across network I/O) ---
    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store_id).where(
            Invoice.id == invoice_id,
            Invoice.customer_id == customer_id,
            Invoice.is_walkin_cash_generic.is_(False),
        )
    )
    if invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    if invoice.order_id is not None:
        is_cancelled = db.scalar(
            apply_store_scope(select(Order.is_cancelled), Order, store_id=store_id).where(
                Order.id == invoice.order_id
            )
        )
        if is_cancelled:
            raise ConflictException(
                "Cancelled orders cannot accept payments.",
                error_code="ORDER_CANCELLED",
            )

    if cleaned_key is not None:
        existing_idem = db.scalar(
            apply_store_scope(select(Payment), Payment, store_id=store_id).where(
                Payment.idempotency_key == cleaned_key
            )
        )
        if existing_idem is not None:
            if (
                existing_idem.invoice_id != invoice.id
                or existing_idem.customer_id != customer_id
                or existing_idem.payment_mode != "RAZORPAY"
                or existing_idem.amount.quantize(ZERO_MONEY) != payload.amount
            ):
                raise ConflictException(
                    "Idempotency-Key was already used with a different payment payload.",
                    error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
                )
            return (
                _build_order_created_response(
                    db,
                    store=store,
                    invoice=invoice,
                    payment=existing_idem,
                    settings=settings,
                    key_id=key_id,
                    gateway_mode=default_mode,
                ),
                True,
            )

    financials = compute_invoice_financials(db, store_id=store_id, invoice=invoice)
    if financials.outstanding_amount <= ZERO_MONEY:
        raise ConflictException(
            "This invoice has already been fully paid.",
            error_code="INVOICE_ALREADY_SETTLED",
        )
    if payload.amount > financials.outstanding_amount:
        raise BusinessRuleException(
            "Payment amount exceeds the current outstanding balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )

    amount_paise = decimal_inr_to_paise(payload.amount)
    receipt = f"sk_{invoice.invoice_number}"[:40]
    invoice_number = invoice.invoice_number
    # Close the read transaction before calling the external HTTP gateway.
    db.rollback()

    # --- Phase 2: External gateway network call (strictly outside DB locks) ---
    gw_result = gw_client.create_order(
        amount_paise=amount_paise,
        currency="INR",
        receipt=receipt,
        notes={
            "store_id": str(store_id),
            "invoice_id": str(invoice_id),
            "invoice_number": invoice_number,
        },
    )

    # --- Phase 3: Locked persistence transaction ---
    store_locked = db.scalar(select(Store).where(Store.id == store_id))
    locked_invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store_id)
        .where(
            Invoice.id == invoice_id,
            Invoice.customer_id == customer_id,
            Invoice.is_walkin_cash_generic.is_(False),
        )
        .with_for_update()
    )
    if store_locked is None or locked_invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    if locked_invoice.order_id is not None:
        is_cancelled = db.scalar(
            apply_store_scope(select(Order.is_cancelled), Order, store_id=store_id).where(
                Order.id == locked_invoice.order_id
            )
        )
        if is_cancelled:
            raise ConflictException(
                "Cancelled orders cannot accept payments.",
                error_code="ORDER_CANCELLED",
            )

    if cleaned_key is not None:
        existing_idem = db.scalar(
            apply_store_scope(select(Payment), Payment, store_id=store_id).where(
                Payment.idempotency_key == cleaned_key
            )
        )
        if existing_idem is not None:
            if (
                existing_idem.invoice_id != locked_invoice.id
                or existing_idem.customer_id != customer_id
                or existing_idem.payment_mode != "RAZORPAY"
                or existing_idem.amount.quantize(ZERO_MONEY) != payload.amount
            ):
                raise ConflictException(
                    "Idempotency-Key was already used with a different payment payload.",
                    error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
                )
            return (
                _build_order_created_response(
                    db,
                    store=store_locked,
                    invoice=locked_invoice,
                    payment=existing_idem,
                    settings=settings,
                    key_id=gw_result.razorpay_key_id,
                    gateway_mode=gw_result.gateway_mode,
                ),
                True,
            )

    locked_financials = compute_invoice_financials(db, store_id=store_id, invoice=locked_invoice)
    if locked_financials.outstanding_amount <= ZERO_MONEY:
        raise ConflictException(
            "This invoice has already been fully paid.",
            error_code="INVOICE_ALREADY_SETTLED",
        )
    if payload.amount > locked_financials.outstanding_amount:
        raise BusinessRuleException(
            "Payment amount exceeds the current outstanding balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )

    payment = Payment(
        store_id=store_id,
        invoice_id=locked_invoice.id,
        customer_id=customer_id,
        payment_mode="RAZORPAY",
        amount=payload.amount.quantize(ZERO_MONEY),
        verification_status="PENDING",
        upi_reference=None,
        razorpay_order_id=gw_result.razorpay_order_id,
        razorpay_payment_id=None,
        razorpay_signature_verified=False,
        idempotency_key=cleaned_key,
        recorded_by_user_id=actor_user_id,
        verified_by_user_id=None,
        verified_at=None,
    )
    db.add(payment)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        razorpay_logger.warning("Razorpay payment creation integrity conflict: %s", type(exc).__name__)
        raise ConflictException(
            "Could not create Razorpay payment record due to a conflicting state.",
            error_code="PAYMENT_CONFLICT",
        ) from exc

    db.refresh(payment)
    razorpay_logger.info(
        "Created PENDING Razorpay payment store_id=%s invoice_id=%s payment_id=%s mode=%s",
        store_id,
        locked_invoice.id,
        payment.id,
        gw_result.gateway_mode,
    )
    return (
        _build_order_created_response(
            db,
            store=store_locked,
            invoice=locked_invoice,
            payment=payment,
            settings=settings,
            key_id=gw_result.razorpay_key_id,
            gateway_mode=gw_result.gateway_mode,
        ),
        False,
    )


def verify_customer_razorpay_payment(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: RazorpayPaymentVerifyRequest,
    settings: Settings,
) -> RazorpayPaymentVerifiedData:
    """Verify Razorpay checkout HMAC-SHA256 signature and atomically settle payment & Udhaar."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    store_id = store.id
    key_secret = _require_razorpay_key_secret(settings)

    if not verify_razorpay_payment_signature(
        razorpay_order_id=payload.razorpay_order_id,
        razorpay_payment_id=payload.razorpay_payment_id,
        signature=payload.razorpay_signature,
        key_secret=key_secret,
    ):
        razorpay_logger.warning(
            "Rejected invalid Razorpay signature store_id=%s razorpay_order_id=%s",
            store_id,
            payload.razorpay_order_id,
        )
        raise ForbiddenException(
            "Invalid Razorpay payment signature.",
            error_code="INVALID_RAZORPAY_SIGNATURE",
        )

    payment = db.scalar(
        apply_store_scope(select(Payment), Payment, store_id=store_id)
        .where(
            Payment.customer_id == customer_id,
            Payment.payment_mode == "RAZORPAY",
            Payment.razorpay_order_id == payload.razorpay_order_id,
        )
        .with_for_update()
    )
    if payment is None:
        raise NotFoundException(
            "Razorpay payment order was not found.",
            error_code="PAYMENT_NOT_FOUND",
        )

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store_id)
        .where(
            Invoice.id == payment.invoice_id,
            Invoice.customer_id == customer_id,
            Invoice.is_walkin_cash_generic.is_(False),
        )
        .with_for_update()
    )
    if invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    if payment.verification_status == "VERIFIED":
        if payment.razorpay_payment_id == payload.razorpay_payment_id:
            interface_data = _build_customer_payment_interface_data(
                db, store=store, invoice=invoice, settings=settings
            )
            return RazorpayPaymentVerifiedData(
                payment=_to_customer_payment_record(payment),
                already_verified=True,
                payment_interface=interface_data,
            )
        raise ConflictException(
            "This Razorpay order has already been verified with a different payment ID.",
            error_code="RAZORPAY_PAYMENT_ID_MISMATCH",
        )

    if payment.verification_status in ("REJECTED", "FAILED"):
        raise ConflictException(
            "This Razorpay payment has already been finalized.",
            error_code="PAYMENT_ALREADY_FINALIZED",
        )

    existing_gateway_payment = db.scalar(
        select(Payment.id).where(
            Payment.razorpay_payment_id == payload.razorpay_payment_id,
            Payment.id != payment.id,
        )
    )
    if existing_gateway_payment is not None:
        raise ConflictException(
            "This Razorpay payment ID has already been linked to another payment.",
            error_code="DUPLICATE_RAZORPAY_PAYMENT_ID",
        )

    financials = compute_invoice_financials(db, store_id=store_id, invoice=invoice)
    if payment.amount.quantize(ZERO_MONEY) > financials.outstanding_amount:
        raise BusinessRuleException(
            "Payment amount exceeds the current outstanding balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )

    payment.verification_status = "VERIFIED"
    payment.razorpay_payment_id = payload.razorpay_payment_id
    payment.razorpay_signature_verified = True
    payment.verified_by_user_id = actor.user_id
    payment.verified_at = datetime.now(UTC)
    db.flush()

    record_payment_credit_entry(
        db,
        store_id=store_id,
        invoice=invoice,
        payment=payment,
        verified_by_user_id=actor.user_id,
    )
    create_payment_recorded_notification(
        db,
        store_id=store_id,
        invoice=invoice,
        payment=payment,
    )

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictException(
            "Could not verify Razorpay payment due to a conflicting state.",
            error_code="PAYMENT_CONFLICT",
        ) from exc

    db.refresh(payment)
    trigger_outbox_dispatch_async()
    razorpay_logger.info(
        "Verified Razorpay payment store_id=%s invoice_id=%s payment_id=%s",
        store_id,
        invoice.id,
        payment.id,
    )

    interface_data = _build_customer_payment_interface_data(
        db, store=store, invoice=invoice, settings=settings
    )
    return RazorpayPaymentVerifiedData(
        payment=_to_customer_payment_record(payment),
        already_verified=False,
        payment_interface=interface_data,
    )


def _record_gateway_expense_if_provided(
    db: Session,
    *,
    payment: Payment,
    payment_entity: dict[str, Any] | None,
) -> bool:
    """Persist shopkeeper-borne Razorpay fee/tax separately without altering customer credit."""
    if not isinstance(payment_entity, dict):
        return False
    raw_fee = payment_entity.get("fee")
    if raw_fee is None:
        return False
    if isinstance(raw_fee, bool) or not isinstance(raw_fee, int) or raw_fee < 0:
        return False
    raw_tax = payment_entity.get("tax", 0)
    if raw_tax is None:
        raw_tax = 0
    if isinstance(raw_tax, bool) or not isinstance(raw_tax, int) or raw_tax < 0:
        return False

    existing = db.scalar(
        select(GatewayExpense.id).where(GatewayExpense.payment_id == payment.id)
    )
    if existing is not None:
        return False

    fee_inr = paise_to_decimal_inr(raw_fee)
    tax_inr = paise_to_decimal_inr(raw_tax)
    total_charge_inr = (fee_inr + tax_inr).quantize(ZERO_MONEY)
    settlement_ref = payment_entity.get("acquirer_data")
    settlement_reference: str | None = None
    if isinstance(settlement_ref, dict):
        rrn = settlement_ref.get("rrn") or settlement_ref.get("bank_transaction_id")
        if isinstance(rrn, str) and rrn.strip():
            settlement_reference = rrn.strip()[:100]

    expense = GatewayExpense(
        store_id=payment.store_id,
        payment_id=payment.id,
        provider="RAZORPAY",
        gross_payment_amount=payment.amount.quantize(ZERO_MONEY),
        gateway_fee_amount=fee_inr,
        tax_amount=tax_inr,
        total_charge_amount=total_charge_inr,
        settlement_reference=settlement_reference,
    )
    db.add(expense)
    return True


def _extract_webhook_entities(
    payload: dict[str, Any],
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    nested = payload.get("payload")
    if not isinstance(nested, dict):
        return None, None
    payment_wrap = nested.get("payment")
    order_wrap = nested.get("order")
    payment_entity = payment_wrap.get("entity") if isinstance(payment_wrap, dict) else None
    order_entity = order_wrap.get("entity") if isinstance(order_wrap, dict) else None
    return (
        payment_entity if isinstance(payment_entity, dict) else None,
        order_entity if isinstance(order_entity, dict) else None,
    )


def process_razorpay_webhook_event(
    db: Session,
    *,
    payload: dict[str, Any],
) -> RazorpayWebhookSummaryData:
    """Idempotently process a signature-verified Razorpay webhook event without regressions."""
    event_type = str(payload.get("event") or "").strip()
    if event_type not in _SUPPORTED_WEBHOOK_EVENTS:
        return RazorpayWebhookSummaryData(
            event_type=event_type or "unknown",
            status="ignored",
        )

    payment_entity, order_entity = _extract_webhook_entities(payload)
    razorpay_order_id = ""
    if payment_entity and payment_entity.get("order_id"):
        razorpay_order_id = str(payment_entity["order_id"]).strip()
    elif order_entity and order_entity.get("id"):
        razorpay_order_id = str(order_entity["id"]).strip()

    if not razorpay_order_id:
        return RazorpayWebhookSummaryData(
            event_type=event_type,
            status="ignored",
        )

    payment = db.scalar(
        select(Payment)
        .where(
            Payment.payment_mode == "RAZORPAY",
            Payment.razorpay_order_id == razorpay_order_id,
        )
        .with_for_update()
    )
    if payment is None:
        return RazorpayWebhookSummaryData(
            event_type=event_type,
            status="ignored",
        )

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=payment.store_id)
        .where(Invoice.id == payment.invoice_id)
        .with_for_update()
    )
    if invoice is None:
        return RazorpayWebhookSummaryData(
            event_type=event_type,
            status="ignored",
        )

    razorpay_payment_id: str | None = None
    if payment_entity and payment_entity.get("id"):
        razorpay_payment_id = str(payment_entity["id"]).strip() or None

    raw_currency = (
        (payment_entity.get("currency") if payment_entity else None)
        or (order_entity.get("currency") if order_entity else None)
    )
    if raw_currency is not None and str(raw_currency).strip().upper() != "INR":
        raise ConflictException(
            "Webhook payment currency does not match INR.",
            error_code="WEBHOOK_CURRENCY_MISMATCH",
        )

    raw_amount = None
    if payment_entity and "amount" in payment_entity:
        raw_amount = payment_entity.get("amount")
    elif order_entity and "amount_paid" in order_entity and event_type == "order.paid":
        raw_amount = order_entity.get("amount_paid")
    elif order_entity and "amount" in order_entity:
        raw_amount = order_entity.get("amount")

    expected_paise = decimal_inr_to_paise(payment.amount.quantize(ZERO_MONEY))
    if raw_amount is None or isinstance(raw_amount, bool) or not isinstance(raw_amount, int):
        raise BadRequestException(
            "Webhook payload is missing a valid integer paise amount.",
            error_code="INVALID_WEBHOOK_AMOUNT",
        )
    if raw_amount != expected_paise:
        razorpay_logger.warning(
            "Rejected Razorpay webhook amount mismatch payment_id=%s expected_paise=%s got_paise=%s",
            payment.id,
            expected_paise,
            raw_amount,
        )
        raise ConflictException(
            "Webhook amount does not match the stored payment amount.",
            error_code="WEBHOOK_AMOUNT_MISMATCH",
        )

    if event_type in ("payment.captured", "order.paid"):
        if payment.verification_status == "VERIFIED":
            if (
                razorpay_payment_id is not None
                and payment.razorpay_payment_id is not None
                and payment.razorpay_payment_id != razorpay_payment_id
            ):
                raise ConflictException(
                    "Webhook payment ID conflicts with already verified payment.",
                    error_code="RAZORPAY_PAYMENT_ID_MISMATCH",
                )
            expense_recorded = _record_gateway_expense_if_provided(
                db, payment=payment, payment_entity=payment_entity
            )
            if expense_recorded:
                db.commit()
            return RazorpayWebhookSummaryData(
                event_type=event_type,
                status="duplicate_or_stale",
                payment_id=payment.id,
                verification_status=payment.verification_status,
                gateway_expense_recorded=expense_recorded,
            )

        if payment.verification_status == "REJECTED":
            return RazorpayWebhookSummaryData(
                event_type=event_type,
                status="duplicate_or_stale",
                payment_id=payment.id,
                verification_status=payment.verification_status,
                gateway_expense_recorded=False,
            )

        if razorpay_payment_id is not None:
            conflict_id = db.scalar(
                select(Payment.id).where(
                    Payment.razorpay_payment_id == razorpay_payment_id,
                    Payment.id != payment.id,
                )
            )
            if conflict_id is not None:
                raise ConflictException(
                    "This Razorpay payment ID has already been linked to another payment.",
                    error_code="DUPLICATE_RAZORPAY_PAYMENT_ID",
                )

        financials = compute_invoice_financials(db, store_id=payment.store_id, invoice=invoice)
        if payment.amount.quantize(ZERO_MONEY) > financials.outstanding_amount:
            razorpay_logger.warning(
                "Webhook capture exceeds outstanding balance payment_id=%s invoice_id=%s",
                payment.id,
                invoice.id,
            )
            raise ConflictException(
                "Captured webhook amount exceeds current invoice outstanding balance.",
                error_code="PAYMENT_EXCEEDS_OUTSTANDING",
            )

        payment.verification_status = "VERIFIED"
        if razorpay_payment_id is not None:
            payment.razorpay_payment_id = razorpay_payment_id
        payment.razorpay_signature_verified = True
        payment.verified_at = payment.verified_at or datetime.now(UTC)
        db.flush()

        record_payment_credit_entry(
            db,
            store_id=payment.store_id,
            invoice=invoice,
            payment=payment,
            verified_by_user_id=payment.verified_by_user_id,
        )
        create_payment_recorded_notification(
            db,
            store_id=payment.store_id,
            invoice=invoice,
            payment=payment,
        )
        expense_recorded = _record_gateway_expense_if_provided(
            db, payment=payment, payment_entity=payment_entity
        )

        try:
            db.commit()
        except IntegrityError as exc:
            db.rollback()
            raise ConflictException(
                "Webhook update conflicted with existing payment state.",
                error_code="PAYMENT_CONFLICT",
            ) from exc

        trigger_outbox_dispatch_async()
        return RazorpayWebhookSummaryData(
            event_type=event_type,
            status="processed",
            payment_id=payment.id,
            verification_status=payment.verification_status,
            gateway_expense_recorded=expense_recorded,
        )

    # payment.failed: strictly monotonic — never regress VERIFIED/REJECTED/FAILED.
    if payment.verification_status != "PENDING":
        return RazorpayWebhookSummaryData(
            event_type=event_type,
            status="duplicate_or_stale",
            payment_id=payment.id,
            verification_status=payment.verification_status,
            gateway_expense_recorded=False,
        )

    payment.verification_status = "FAILED"
    if razorpay_payment_id is not None and payment.razorpay_payment_id is None:
        conflict_id = db.scalar(
            select(Payment.id).where(
                Payment.razorpay_payment_id == razorpay_payment_id,
                Payment.id != payment.id,
            )
        )
        if conflict_id is None:
            payment.razorpay_payment_id = razorpay_payment_id
    db.commit()
    return RazorpayWebhookSummaryData(
        event_type=event_type,
        status="processed",
        payment_id=payment.id,
        verification_status=payment.verification_status,
        gateway_expense_recorded=False,
    )
