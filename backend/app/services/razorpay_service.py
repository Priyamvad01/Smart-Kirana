"""Phase 65 Razorpay order creation, HMAC-SHA256 verification, webhooks, and gateway expense service."""

import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
import hashlib
import hmac
import re
from typing import Any, Protocol
import uuid

import httpx2 as httpx
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import (
    Settings,
    collect_configured_secrets,
    get_settings,
    redact_sensitive_text,
)
from app.core.exceptions import (
    AppException,
    BadRequestException,
    BusinessRuleException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.billing import GatewayExpense, Invoice, Payment, RazorpayWebhookEvent
from app.models.order import Order
from app.models.store_auth import Store
from app.schemas.common import PaginationMeta
from app.schemas.razorpay_payments import (
    RazorpayOrderCreatedData,
    RazorpayOrderCreateRequest,
    RazorpayPaymentVerifiedData,
    RazorpayPaymentVerifyRequest,
    RazorpayWebhookEventAuditItemData,
    RazorpayWebhookEventListData,
    RazorpayWebhookSummaryData,
)
from app.services.customer_payments import (
    ZERO_MONEY,
    _build_customer_payment_interface_data,
    _resolve_active_customer_and_store,
    _to_customer_payment_record,
    compute_invoice_financials,
    compute_razorpay_reservation_snapshot,
    expire_overdue_razorpay_reservations,
    normalize_idempotency_key,
)
from app.services.fcm_outbox import trigger_outbox_dispatch_async
from app.services.notifications import create_payment_recorded_notification
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)
from app.services.udhaar import record_payment_credit_entry

razorpay_logger = get_logger("razorpay_payments")

_PAYMENT_WEBHOOK_EVENTS = frozenset({"payment.captured", "order.paid", "payment.failed"})
_REFUND_WEBHOOK_EVENTS = frozenset(
    {"refund.created", "refund.processed", "refund.failed", "refund.speed_changed"}
)
_DISPUTE_WEBHOOK_EVENTS = frozenset(
    {
        "payment.dispute.created",
        "payment.dispute.under_review",
        "payment.dispute.won",
        "payment.dispute.lost",
        "payment.dispute.closed",
    }
)
_SUPPORTED_WEBHOOK_EVENTS = (
    _PAYMENT_WEBHOOK_EVENTS | _REFUND_WEBHOOK_EVENTS | _DISPUTE_WEBHOOK_EVENTS
)
_RAZORPAY_ID_PATH_RE = re.compile(r"^[A-Za-z0-9_.-]{6,100}$")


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


@dataclass(frozen=True)
class RazorpayPaymentFetchResult:
    """Authoritative payment status snapshot retrieved directly from Razorpay's API."""

    razorpay_payment_id: str
    razorpay_order_id: str | None
    amount_paise: int
    currency: str
    status: str
    fee_paise: int | None = None
    tax_paise: int | None = None
    acquirer_data: dict[str, Any] | None = None
    gateway_mode: str = "live"


@dataclass(frozen=True)
class RazorpayRefundResult:
    """Authoritative refund snapshot returned by Razorpay refund create/fetch APIs."""

    razorpay_refund_id: str
    razorpay_payment_id: str
    amount_paise: int
    currency: str
    status: str
    speed: str = "normal"
    gateway_created_at: datetime | None = None
    gateway_mode: str = "live"


class RazorpayGatewayProtocol(Protocol):
    """Abstract Razorpay gateway enabling deterministic mock testing."""

    def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> RazorpayOrderResult: ...

    def fetch_payment(
        self,
        *,
        razorpay_payment_id: str,
        expected_order_id: str | None = None,
        expected_amount_paise: int | None = None,
        expected_currency: str = "INR",
    ) -> RazorpayPaymentFetchResult: ...

    def create_refund(
        self,
        *,
        razorpay_payment_id: str,
        amount_paise: int,
        currency: str = "INR",
        speed: str = "normal",
        notes: dict[str, str] | None = None,
        idempotency_key: str | None = None,
    ) -> RazorpayRefundResult: ...

    def fetch_refund(
        self,
        *,
        razorpay_refund_id: str,
        expected_payment_id: str | None = None,
        expected_amount_paise: int | None = None,
        expected_currency: str = "INR",
    ) -> RazorpayRefundResult: ...


class MockRazorpayGatewayClient:
    """Deterministic local/testing Razorpay client. Forbidden in production."""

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

    def fetch_payment(
        self,
        *,
        razorpay_payment_id: str,
        expected_order_id: str | None = None,
        expected_amount_paise: int | None = None,
        expected_currency: str = "INR",
    ) -> RazorpayPaymentFetchResult:
        return RazorpayPaymentFetchResult(
            razorpay_payment_id=razorpay_payment_id,
            razorpay_order_id=expected_order_id,
            amount_paise=expected_amount_paise if expected_amount_paise is not None else 0,
            currency=expected_currency.strip().upper(),
            status="captured",
            fee_paise=None,
            tax_paise=None,
            acquirer_data=None,
            gateway_mode="mock",
        )

    def create_refund(
        self,
        *,
        razorpay_payment_id: str,
        amount_paise: int,
        currency: str = "INR",
        speed: str = "normal",
        notes: dict[str, str] | None = None,
        idempotency_key: str | None = None,
    ) -> RazorpayRefundResult:
        _ = (notes, idempotency_key)
        return RazorpayRefundResult(
            razorpay_refund_id=f"rfnd_mock_{uuid.uuid4().hex[:14]}",
            razorpay_payment_id=razorpay_payment_id,
            amount_paise=amount_paise,
            currency=currency.strip().upper(),
            status="processed",
            speed=speed,
            gateway_created_at=datetime.now(UTC),
            gateway_mode="mock",
        )

    def fetch_refund(
        self,
        *,
        razorpay_refund_id: str,
        expected_payment_id: str | None = None,
        expected_amount_paise: int | None = None,
        expected_currency: str = "INR",
    ) -> RazorpayRefundResult:
        return RazorpayRefundResult(
            razorpay_refund_id=razorpay_refund_id,
            razorpay_payment_id=expected_payment_id or "",
            amount_paise=expected_amount_paise if expected_amount_paise is not None else 0,
            currency=expected_currency.strip().upper(),
            status="processed",
            speed="normal",
            gateway_created_at=datetime.now(UTC),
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

    def fetch_payment(
        self,
        *,
        razorpay_payment_id: str,
        expected_order_id: str | None = None,
        expected_amount_paise: int | None = None,
        expected_currency: str = "INR",
    ) -> RazorpayPaymentFetchResult:
        """Independently retrieve payment status and metadata via GET /v1/payments/{id}."""
        _ = (expected_order_id, expected_amount_paise, expected_currency)
        cleaned_payment_id = razorpay_payment_id.strip()
        if not _RAZORPAY_ID_PATH_RE.fullmatch(cleaned_payment_id):
            raise BadRequestException(
                "Invalid Razorpay payment identifier format.",
                error_code="INVALID_RAZORPAY_PAYMENT_ID",
            )

        url = f"{self._base_url}/v1/payments/{cleaned_payment_id}"
        try:
            with httpx.Client(
                timeout=self._timeout_seconds,
                auth=(self._key_id, self._key_secret),
                transport=self._transport,
            ) as client:
                response = client.get(url)
        except httpx.TimeoutException as exc:
            safe_err = redact_sensitive_text(str(exc), self._secrets_to_redact)
            razorpay_logger.warning("Razorpay payment fetch timed out: %s", safe_err)
            raise AppException(
                "Payment gateway verification timed out. Please try again.",
                status_code=504,
                error_code="RAZORPAY_GATEWAY_TIMEOUT",
            ) from exc
        except httpx.HTTPError as exc:
            safe_err = redact_sensitive_text(str(exc), self._secrets_to_redact)
            razorpay_logger.warning("Razorpay payment fetch transport error: %s", safe_err)
            raise AppException(
                "Payment gateway is temporarily unavailable for verification.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            ) from exc

        if response.status_code == 404:
            razorpay_logger.warning(
                "Razorpay payment lookup returned 404 payment_id=%s",
                cleaned_payment_id,
            )
            raise AppException(
                "Payment record was not found at the payment gateway.",
                status_code=404,
                error_code="RAZORPAY_GATEWAY_PAYMENT_NOT_FOUND",
            )

        if response.status_code < 200 or response.status_code >= 300:
            safe_body = redact_sensitive_text(response.text[:300], self._secrets_to_redact)
            razorpay_logger.warning(
                "Razorpay payment fetch rejected status=%s detail=%s",
                response.status_code,
                safe_body,
            )
            raise AppException(
                "Payment gateway could not verify payment status.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise AppException(
                "Payment gateway returned an invalid verification response.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            ) from exc

        if not isinstance(data, dict):
            raise AppException(
                "Payment gateway returned an invalid verification response.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            )

        returned_id = str(data.get("id") or "").strip()
        raw_order_id = data.get("order_id")
        returned_order_id = (
            str(raw_order_id).strip() if isinstance(raw_order_id, str) and raw_order_id.strip() else None
        )
        returned_amount = data.get("amount")
        returned_currency = str(data.get("currency") or "").strip().upper()
        returned_status = str(data.get("status") or "").strip().lower()

        if (
            not returned_id
            or isinstance(returned_amount, bool)
            or not isinstance(returned_amount, int)
            or returned_amount < 0
            or not returned_currency
            or not returned_status
        ):
            razorpay_logger.warning(
                "Razorpay payment fetch returned incomplete metadata id_present=%s status_present=%s",
                bool(returned_id),
                bool(returned_status),
            )
            raise AppException(
                "Payment gateway returned inconsistent payment metadata.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            )

        raw_fee = data.get("fee")
        fee_paise = (
            raw_fee
            if isinstance(raw_fee, int) and not isinstance(raw_fee, bool) and raw_fee >= 0
            else None
        )
        raw_tax = data.get("tax")
        tax_paise = (
            raw_tax
            if isinstance(raw_tax, int) and not isinstance(raw_tax, bool) and raw_tax >= 0
            else None
        )
        raw_acquirer = data.get("acquirer_data")
        acquirer_data = raw_acquirer if isinstance(raw_acquirer, dict) else None

        return RazorpayPaymentFetchResult(
            razorpay_payment_id=returned_id,
            razorpay_order_id=returned_order_id,
            amount_paise=returned_amount,
            currency=returned_currency,
            status=returned_status,
            fee_paise=fee_paise,
            tax_paise=tax_paise,
            acquirer_data=acquirer_data,
            gateway_mode="live",
        )

    def _parse_refund_response(self, data: Any, *, fallback_speed: str) -> RazorpayRefundResult:
        if not isinstance(data, dict):
            raise AppException(
                "Payment gateway returned an invalid refund response.",
                status_code=502,
                error_code="RAZORPAY_REFUND_UNCERTAIN",
            )
        refund_id = str(data.get("id") or "").strip()
        payment_id = str(data.get("payment_id") or "").strip()
        raw_amount = data.get("amount")
        currency = str(data.get("currency") or "").strip().upper()
        refund_status = str(data.get("status") or "").strip().lower()
        speed = str(data.get("speed_processed") or data.get("speed_requested") or fallback_speed).strip().lower()
        raw_created = data.get("created_at")
        created_dt: datetime | None = None
        if isinstance(raw_created, int) and not isinstance(raw_created, bool) and raw_created > 0:
            try:
                created_dt = datetime.fromtimestamp(raw_created, tz=UTC)
            except (OSError, OverflowError, ValueError):
                created_dt = None

        if (
            not refund_id
            or not payment_id
            or isinstance(raw_amount, bool)
            or not isinstance(raw_amount, int)
            or raw_amount <= 0
            or not currency
            or not refund_status
        ):
            raise AppException(
                "Payment gateway returned inconsistent refund metadata.",
                status_code=502,
                error_code="RAZORPAY_REFUND_UNCERTAIN",
            )
        return RazorpayRefundResult(
            razorpay_refund_id=refund_id,
            razorpay_payment_id=payment_id,
            amount_paise=raw_amount,
            currency=currency,
            status=refund_status,
            speed=speed if speed == "normal" else "normal",
            gateway_created_at=created_dt,
            gateway_mode="live",
        )

    def create_refund(
        self,
        *,
        razorpay_payment_id: str,
        amount_paise: int,
        currency: str = "INR",
        speed: str = "normal",
        notes: dict[str, str] | None = None,
        idempotency_key: str | None = None,
    ) -> RazorpayRefundResult:
        """Initiate a normal-speed refund via POST /v1/payments/{id}/refund."""
        _ = currency
        cleaned_payment_id = razorpay_payment_id.strip()
        if not _RAZORPAY_ID_PATH_RE.fullmatch(cleaned_payment_id):
            raise BadRequestException(
                "Invalid Razorpay payment identifier format.",
                error_code="INVALID_RAZORPAY_PAYMENT_ID",
            )
        url = f"{self._base_url}/v1/payments/{cleaned_payment_id}/refund"
        body: dict[str, Any] = {
            "amount": amount_paise,
            "speed": speed,
        }
        if notes:
            body["notes"] = notes
        headers: dict[str, str] = {}
        if idempotency_key:
            headers["X-Razorpay-Idempotency"] = idempotency_key[:100]
        try:
            with httpx.Client(
                timeout=self._timeout_seconds,
                auth=(self._key_id, self._key_secret),
                transport=self._transport,
            ) as client:
                response = client.post(url, json=body, headers=headers or None)
        except httpx.TimeoutException as exc:
            safe_err = redact_sensitive_text(str(exc), self._secrets_to_redact)
            razorpay_logger.warning("Razorpay refund creation timed out: %s", safe_err)
            raise AppException(
                "Refund request timed out at payment gateway; reservation preserved pending verification.",
                status_code=504,
                error_code="RAZORPAY_REFUND_TIMEOUT",
            ) from exc
        except httpx.HTTPError as exc:
            safe_err = redact_sensitive_text(str(exc), self._secrets_to_redact)
            razorpay_logger.warning("Razorpay refund creation transport error: %s", safe_err)
            raise AppException(
                "Payment gateway error during refund; reservation preserved pending verification.",
                status_code=502,
                error_code="RAZORPAY_REFUND_UNCERTAIN",
            ) from exc

        if 400 <= response.status_code < 500 and response.status_code != 429:
            safe_body = redact_sensitive_text(response.text[:300], self._secrets_to_redact)
            razorpay_logger.warning(
                "Razorpay refund creation rejected status=%s detail=%s",
                response.status_code,
                safe_body,
            )
            raise AppException(
                "Payment gateway rejected the refund request.",
                status_code=422,
                error_code="RAZORPAY_REFUND_REJECTED",
            )
        if response.status_code < 200 or response.status_code >= 300:
            safe_body = redact_sensitive_text(response.text[:300], self._secrets_to_redact)
            razorpay_logger.warning(
                "Razorpay refund creation uncertain status=%s detail=%s",
                response.status_code,
                safe_body,
            )
            raise AppException(
                "Refund outcome is uncertain; reservation preserved pending gateway reconciliation.",
                status_code=502,
                error_code="RAZORPAY_REFUND_UNCERTAIN",
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise AppException(
                "Payment gateway returned an invalid refund response.",
                status_code=502,
                error_code="RAZORPAY_REFUND_UNCERTAIN",
            ) from exc
        return self._parse_refund_response(data, fallback_speed=speed)

    def fetch_refund(
        self,
        *,
        razorpay_refund_id: str,
        expected_payment_id: str | None = None,
        expected_amount_paise: int | None = None,
        expected_currency: str = "INR",
    ) -> RazorpayRefundResult:
        """Independently retrieve refund status via GET /v1/refunds/{refund_id}."""
        _ = (expected_payment_id, expected_amount_paise, expected_currency)
        cleaned_refund_id = razorpay_refund_id.strip()
        if not _RAZORPAY_ID_PATH_RE.fullmatch(cleaned_refund_id):
            raise BadRequestException(
                "Invalid Razorpay refund identifier format.",
                error_code="INVALID_RAZORPAY_REFUND_ID",
            )
        url = f"{self._base_url}/v1/refunds/{cleaned_refund_id}"
        try:
            with httpx.Client(
                timeout=self._timeout_seconds,
                auth=(self._key_id, self._key_secret),
                transport=self._transport,
            ) as client:
                response = client.get(url)
        except httpx.TimeoutException as exc:
            safe_err = redact_sensitive_text(str(exc), self._secrets_to_redact)
            razorpay_logger.warning("Razorpay refund fetch timed out: %s", safe_err)
            raise AppException(
                "Refund status verification timed out. Please try again.",
                status_code=504,
                error_code="RAZORPAY_GATEWAY_TIMEOUT",
            ) from exc
        except httpx.HTTPError as exc:
            safe_err = redact_sensitive_text(str(exc), self._secrets_to_redact)
            razorpay_logger.warning("Razorpay refund fetch transport error: %s", safe_err)
            raise AppException(
                "Payment gateway is temporarily unavailable for refund verification.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            ) from exc

        if response.status_code == 404:
            raise AppException(
                "Refund record was not found at the payment gateway.",
                status_code=404,
                error_code="RAZORPAY_REFUND_NOT_FOUND",
            )
        if response.status_code < 200 or response.status_code >= 300:
            safe_body = redact_sensitive_text(response.text[:300], self._secrets_to_redact)
            razorpay_logger.warning(
                "Razorpay refund fetch rejected status=%s detail=%s",
                response.status_code,
                safe_body,
            )
            raise AppException(
                "Payment gateway could not verify refund status.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            )
        try:
            data = response.json()
        except ValueError as exc:
            raise AppException(
                "Payment gateway returned an invalid refund verification response.",
                status_code=502,
                error_code="RAZORPAY_GATEWAY_ERROR",
            ) from exc
        return self._parse_refund_response(data, fallback_speed="normal")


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
        reservation_expires_at=payment.reservation_expires_at,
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

    precheck_now = datetime.now(UTC)
    reservation_snapshot = compute_razorpay_reservation_snapshot(
        db,
        store_id=store_id,
        invoice=invoice,
        now=precheck_now,
    )
    if reservation_snapshot.financials.outstanding_amount <= ZERO_MONEY:
        raise ConflictException(
            "This invoice has already been fully paid.",
            error_code="INVOICE_ALREADY_SETTLED",
        )
    if payload.amount > reservation_snapshot.financials.outstanding_amount:
        raise BusinessRuleException(
            "Payment amount exceeds the current outstanding balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )
    if payload.amount > reservation_snapshot.available_for_razorpay_amount:
        raise ConflictException(
            "Requested amount exceeds the balance available for online Razorpay payment "
            "because active pending Razorpay orders already reserve part or all of the balance.",
            error_code="INSUFFICIENT_AVAILABLE_BALANCE",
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

    locked_now = datetime.now(UTC)
    expired_rows = expire_overdue_razorpay_reservations(
        db,
        store_id=store_id,
        invoice_id=locked_invoice.id,
        now=locked_now,
    )
    if expired_rows:
        db.flush()

    locked_reservation = compute_razorpay_reservation_snapshot(
        db,
        store_id=store_id,
        invoice=locked_invoice,
        now=locked_now,
    )
    if locked_reservation.financials.outstanding_amount <= ZERO_MONEY:
        db.rollback()
        raise ConflictException(
            "This invoice has already been fully paid.",
            error_code="INVOICE_ALREADY_SETTLED",
        )
    if payload.amount > locked_reservation.financials.outstanding_amount:
        db.rollback()
        raise BusinessRuleException(
            "Payment amount exceeds the current outstanding balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )
    if payload.amount > locked_reservation.available_for_razorpay_amount:
        db.rollback()
        razorpay_logger.warning(
            "Rejected Razorpay order persistence due to insufficient available balance "
            "store_id=%s invoice_id=%s requested=%s available=%s reserved=%s unused_order_id=%s",
            store_id,
            locked_invoice.id,
            str(payload.amount),
            str(locked_reservation.available_for_razorpay_amount),
            str(locked_reservation.active_razorpay_reserved_amount),
            gw_result.razorpay_order_id,
        )
        raise ConflictException(
            "Requested amount exceeds the balance available for online Razorpay payment "
            "because active pending Razorpay orders already reserve part or all of the balance.",
            error_code="INSUFFICIENT_AVAILABLE_BALANCE",
        )

    reservation_expires_at = locked_now + timedelta(
        minutes=settings.RAZORPAY_ORDER_RESERVATION_MINUTES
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
        reservation_expires_at=reservation_expires_at,
    )
    db.add(payment)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if cleaned_key is not None:
            race_row = db.scalar(
                apply_store_scope(select(Payment), Payment, store_id=store_id).where(
                    Payment.idempotency_key == cleaned_key
                )
            )
            if (
                race_row is not None
                and race_row.invoice_id == locked_invoice.id
                and race_row.customer_id == customer_id
                and race_row.payment_mode == "RAZORPAY"
                and race_row.amount.quantize(ZERO_MONEY) == payload.amount
            ):
                return (
                    _build_order_created_response(
                        db,
                        store=store_locked,
                        invoice=locked_invoice,
                        payment=race_row,
                        settings=settings,
                        key_id=gw_result.razorpay_key_id,
                        gateway_mode=gw_result.gateway_mode,
                    ),
                    True,
                )
            raise ConflictException(
                "Idempotency-Key was already used with a different payment payload.",
                error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
            ) from exc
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


def _validate_server_side_razorpay_payment(
    *,
    gateway_payment: RazorpayPaymentFetchResult,
    expected_payment_id: str,
    expected_order_id: str,
    expected_amount_paise: int,
    expected_currency: str,
    store_id: uuid.UUID,
    invoice_id: uuid.UUID,
    payment_id: uuid.UUID,
) -> None:
    """Strictly validate independently fetched Razorpay payment fields using exact integer paise."""
    if gateway_payment.razorpay_payment_id != expected_payment_id:
        razorpay_logger.warning(
            "Razorpay server verification payment ID mismatch store_id=%s invoice_id=%s payment_id=%s",
            store_id,
            invoice_id,
            payment_id,
        )
        raise ConflictException(
            "Verified gateway payment ID does not match the submitted payment ID.",
            error_code="RAZORPAY_PAYMENT_ID_MISMATCH",
        )

    if (
        not gateway_payment.razorpay_order_id
        or gateway_payment.razorpay_order_id != expected_order_id
    ):
        razorpay_logger.warning(
            "Razorpay server verification order ID mismatch store_id=%s invoice_id=%s payment_id=%s",
            store_id,
            invoice_id,
            payment_id,
        )
        raise ConflictException(
            "Verified gateway payment does not belong to the expected Razorpay order.",
            error_code="RAZORPAY_ORDER_ID_MISMATCH",
        )

    if (
        isinstance(gateway_payment.amount_paise, bool)
        or not isinstance(gateway_payment.amount_paise, int)
        or gateway_payment.amount_paise != expected_amount_paise
    ):
        razorpay_logger.warning(
            "Razorpay server verification amount mismatch store_id=%s invoice_id=%s "
            "payment_id=%s expected_paise=%s got_paise=%s",
            store_id,
            invoice_id,
            payment_id,
            expected_amount_paise,
            gateway_payment.amount_paise,
        )
        raise ConflictException(
            "Verified gateway payment amount does not match the stored payment amount.",
            error_code="RAZORPAY_AMOUNT_MISMATCH",
        )

    if gateway_payment.currency.strip().upper() != expected_currency:
        razorpay_logger.warning(
            "Razorpay server verification currency mismatch store_id=%s invoice_id=%s "
            "payment_id=%s expected=%s got=%s",
            store_id,
            invoice_id,
            payment_id,
            expected_currency,
            gateway_payment.currency,
        )
        raise ConflictException(
            "Verified gateway payment currency does not match INR.",
            error_code="RAZORPAY_CURRENCY_MISMATCH",
        )

    if gateway_payment.status.strip().lower() != "captured":
        razorpay_logger.warning(
            "Razorpay server verification rejected non-captured status store_id=%s "
            "invoice_id=%s payment_id=%s status=%s",
            store_id,
            invoice_id,
            payment_id,
            gateway_payment.status,
        )
        raise ConflictException(
            "Payment has not been captured by the payment gateway yet.",
            error_code="PAYMENT_NOT_CAPTURED",
        )


def verify_customer_razorpay_payment(
    db: Session,
    *,
    actor: ActorIdentity,
    payload: RazorpayPaymentVerifyRequest,
    settings: Settings,
    gateway: RazorpayGatewayProtocol | None = None,
) -> RazorpayPaymentVerifiedData:
    """Verify checkout HMAC-SHA256 signature AND independent Razorpay API status before settling."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    store_id = store.id
    actor_user_id = actor.user_id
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

    # --- Phase 1: Read-only pre-check (no FOR UPDATE held across network I/O) ---
    payment_pre = db.scalar(
        apply_store_scope(select(Payment), Payment, store_id=store_id).where(
            Payment.customer_id == customer_id,
            Payment.payment_mode == "RAZORPAY",
            Payment.razorpay_order_id == payload.razorpay_order_id,
        )
    )
    if payment_pre is None:
        raise NotFoundException(
            "Razorpay payment order was not found.",
            error_code="PAYMENT_NOT_FOUND",
        )

    invoice_pre = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store_id).where(
            Invoice.id == payment_pre.invoice_id,
            Invoice.customer_id == customer_id,
            Invoice.is_walkin_cash_generic.is_(False),
        )
    )
    if invoice_pre is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    if payment_pre.verification_status == "VERIFIED":
        if payment_pre.razorpay_payment_id == payload.razorpay_payment_id:
            interface_data = _build_customer_payment_interface_data(
                db, store=store, invoice=invoice_pre, settings=settings
            )
            return RazorpayPaymentVerifiedData(
                payment=_to_customer_payment_record(payment_pre),
                already_verified=True,
                payment_interface=interface_data,
            )
        raise ConflictException(
            "This Razorpay order has already been verified with a different payment ID.",
            error_code="RAZORPAY_PAYMENT_ID_MISMATCH",
        )

    if payment_pre.verification_status in ("REJECTED", "FAILED"):
        raise ConflictException(
            "This Razorpay payment has already been finalized.",
            error_code="PAYMENT_ALREADY_FINALIZED",
        )

    existing_gateway_payment_pre = db.scalar(
        select(Payment.id).where(
            Payment.razorpay_payment_id == payload.razorpay_payment_id,
            Payment.id != payment_pre.id,
        )
    )
    if existing_gateway_payment_pre is not None:
        raise ConflictException(
            "This Razorpay payment ID has already been linked to another payment.",
            error_code="DUPLICATE_RAZORPAY_PAYMENT_ID",
        )

    local_payment_id = payment_pre.id
    local_invoice_id = invoice_pre.id
    expected_order_id = str(payment_pre.razorpay_order_id or "")
    expected_amount_paise = decimal_inr_to_paise(payment_pre.amount.quantize(ZERO_MONEY))
    expected_currency = "INR"
    gw_client = gateway or resolve_razorpay_gateway(settings)
    # Close read transaction strictly before calling the external Razorpay API.
    db.rollback()

    # --- Phase 2: Independent server-to-server Razorpay API verification (no DB locks) ---
    gateway_payment = gw_client.fetch_payment(
        razorpay_payment_id=payload.razorpay_payment_id,
        expected_order_id=expected_order_id,
        expected_amount_paise=expected_amount_paise,
        expected_currency=expected_currency,
    )
    _validate_server_side_razorpay_payment(
        gateway_payment=gateway_payment,
        expected_payment_id=payload.razorpay_payment_id,
        expected_order_id=expected_order_id,
        expected_amount_paise=expected_amount_paise,
        expected_currency=expected_currency,
        store_id=store_id,
        invoice_id=local_invoice_id,
        payment_id=local_payment_id,
    )

    # --- Phase 3: Locked transactional revalidation & atomic settlement ---
    store_locked = db.scalar(
        select(Store).where(Store.id == store_id, Store.is_active.is_(True))
    )
    if store_locked is None:
        raise ForbiddenException(
            "Store account is inactive or unavailable.",
            error_code="STORE_INACTIVE",
        )

    payment = db.scalar(
        apply_store_scope(select(Payment), Payment, store_id=store_id)
        .where(
            Payment.id == local_payment_id,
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
                db, store=store_locked, invoice=invoice, settings=settings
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

    was_expired = payment.verification_status == "EXPIRED"
    if payment.verification_status in ("REJECTED", "FAILED"):
        raise ConflictException(
            "This Razorpay payment has already been finalized.",
            error_code="PAYMENT_ALREADY_FINALIZED",
        )

    # Re-validate exact amount against locked row (defense-in-depth).
    locked_amount_paise = decimal_inr_to_paise(payment.amount.quantize(ZERO_MONEY))
    if locked_amount_paise != expected_amount_paise:
        raise ConflictException(
            "Verified gateway payment amount does not match the stored payment amount.",
            error_code="RAZORPAY_AMOUNT_MISMATCH",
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
        if was_expired:
            razorpay_logger.critical(
                "Late verified Razorpay payment exceeds remaining outstanding balance; "
                "keeping EXPIRED for manual review/refund store_id=%s invoice_id=%s "
                "payment_id=%s order_id=%s rzp_payment_id=%s amount=%s outstanding=%s",
                store_id,
                invoice.id,
                payment.id,
                payment.razorpay_order_id,
                payload.razorpay_payment_id,
                str(payment.amount),
                str(financials.outstanding_amount),
            )
            raise ConflictException(
                "Late Razorpay payment was captured after reservation expiry and exceeds "
                "the remaining outstanding balance. Manual review/refund is required.",
                error_code="LATE_PAYMENT_EXCEEDS_OUTSTANDING",
            )
        raise BusinessRuleException(
            "Payment amount exceeds the current outstanding balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )

    if was_expired:
        razorpay_logger.warning(
            "Settling late verified Razorpay payment after local reservation expiry "
            "store_id=%s invoice_id=%s payment_id=%s order_id=%s amount=%s outstanding=%s",
            store_id,
            invoice.id,
            payment.id,
            payment.razorpay_order_id,
            str(payment.amount),
            str(financials.outstanding_amount),
        )

    payment.verification_status = "VERIFIED"
    payment.razorpay_payment_id = payload.razorpay_payment_id
    payment.razorpay_signature_verified = True
    payment.verified_by_user_id = actor_user_id
    payment.verified_at = datetime.now(UTC)
    db.flush()

    record_payment_credit_entry(
        db,
        store_id=store_id,
        invoice=invoice,
        payment=payment,
        verified_by_user_id=actor_user_id,
    )
    create_payment_recorded_notification(
        db,
        store_id=store_id,
        invoice=invoice,
        payment=payment,
    )
    if gateway_payment.fee_paise is not None:
        payment_entity: dict[str, Any] = {
            "fee": gateway_payment.fee_paise,
            "tax": gateway_payment.tax_paise if gateway_payment.tax_paise is not None else 0,
        }
        if gateway_payment.acquirer_data is not None:
            payment_entity["acquirer_data"] = gateway_payment.acquirer_data
        _record_gateway_expense_if_provided(
            db,
            payment=payment,
            payment_entity=payment_entity,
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
        "Verified Razorpay payment via server-side lookup store_id=%s invoice_id=%s payment_id=%s mode=%s",
        store_id,
        invoice.id,
        payment.id,
        gateway_payment.gateway_mode,
    )

    interface_data = _build_customer_payment_interface_data(
        db, store=store_locked, invoice=invoice, settings=settings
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


_MAX_WEBHOOK_HISTORY_ENTRIES = 20
_MAX_PROVIDER_EVENT_ID_LEN = 150
_MAX_ERROR_MESSAGE_LEN = 500


def _sanitize_webhook_error_message(message: str, settings: Settings) -> str:
    secrets = collect_configured_secrets(settings)
    return redact_sensitive_text(message, secrets)[:_MAX_ERROR_MESSAGE_LEN]


def _resolve_provider_event_id(
    *,
    raw_body: bytes | None,
    payload: dict[str, Any],
    header_event_id: str | None,
) -> tuple[str, str]:
    """Use X-Razorpay-Event-Id when provided; fall back to SHA-256 of exact raw payload bytes."""
    if header_event_id is not None:
        cleaned = header_event_id.strip()
        if cleaned and len(cleaned) <= _MAX_PROVIDER_EVENT_ID_LEN:
            return cleaned, "HEADER"

    if raw_body is not None:
        digest = hashlib.sha256(raw_body).hexdigest()
    else:
        canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
        digest = hashlib.sha256(canonical).hexdigest()
    return f"body_sha256:{digest}", "BODY_HASH"


def _build_minimal_payload_summary(
    *,
    payload: dict[str, Any],
    event_type: str,
    payment_entity: dict[str, Any] | None,
    order_entity: dict[str, Any] | None,
) -> dict[str, Any]:
    """Store strictly minimal non-PII, non-secret webhook summary fields for auditability."""
    summary: dict[str, Any] = {"event": event_type[:80]}
    account_id = payload.get("account_id")
    if isinstance(account_id, str) and account_id.strip():
        summary["account_id"] = account_id.strip()[:80]
    created_at = payload.get("created_at")
    if isinstance(created_at, int) and not isinstance(created_at, bool):
        summary["provider_created_at"] = created_at

    if payment_entity:
        if isinstance(payment_entity.get("id"), str):
            summary["payment_id"] = payment_entity["id"].strip()[:100]
        if isinstance(payment_entity.get("order_id"), str):
            summary["order_id"] = payment_entity["order_id"].strip()[:100]
        amt = payment_entity.get("amount")
        if isinstance(amt, int) and not isinstance(amt, bool):
            summary["amount_paise"] = amt
        cur = payment_entity.get("currency")
        if isinstance(cur, str) and cur.strip():
            summary["currency"] = cur.strip().upper()[:10]
        st = payment_entity.get("status")
        if isinstance(st, str) and st.strip():
            summary["payment_status"] = st.strip().lower()[:40]
        fee = payment_entity.get("fee")
        if isinstance(fee, int) and not isinstance(fee, bool) and fee >= 0:
            summary["fee_paise"] = fee
        tax = payment_entity.get("tax")
        if isinstance(tax, int) and not isinstance(tax, bool) and tax >= 0:
            summary["tax_paise"] = tax
        summary["has_acquirer_data"] = isinstance(payment_entity.get("acquirer_data"), dict)
    elif order_entity:
        if isinstance(order_entity.get("id"), str):
            summary["order_id"] = order_entity["id"].strip()[:100]
        amt = order_entity.get("amount_paid", order_entity.get("amount"))
        if isinstance(amt, int) and not isinstance(amt, bool):
            summary["amount_paise"] = amt
        cur = order_entity.get("currency")
        if isinstance(cur, str) and cur.strip():
            summary["currency"] = cur.strip().upper()[:10]
    return summary


def _append_event_history(
    metadata: dict[str, Any] | None,
    entry: dict[str, Any],
    *,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    updated = dict(metadata) if isinstance(metadata, dict) else {}
    history = list(updated.get("history") or [])
    history.append(entry)
    updated["history"] = history[-_MAX_WEBHOOK_HISTORY_ENTRIES:]
    if extra:
        updated.update(extra)
    return updated


def _extract_order_and_payment_ids(
    payment_entity: dict[str, Any] | None,
    order_entity: dict[str, Any] | None,
) -> tuple[str | None, str | None]:
    razorpay_order_id: str | None = None
    if payment_entity and payment_entity.get("order_id"):
        razorpay_order_id = str(payment_entity["order_id"]).strip()[:100] or None
    elif order_entity and order_entity.get("id"):
        razorpay_order_id = str(order_entity["id"]).strip()[:100] or None

    razorpay_payment_id: str | None = None
    if payment_entity and payment_entity.get("id"):
        razorpay_payment_id = str(payment_entity["id"]).strip()[:100] or None
    return razorpay_order_id, razorpay_payment_id


def _claim_webhook_event(
    db: Session,
    *,
    provider_event_id: str,
    event_id_source: str,
    event_type: str,
    razorpay_order_id: str | None,
    razorpay_payment_id: str | None,
    payload_summary: dict[str, Any],
    settings: Settings,
    now: datetime,
) -> tuple[uuid.UUID, RazorpayWebhookSummaryData | None]:
    """Atomically claim a webhook event row or return a safe duplicate acknowledgement."""
    max_retries = int(settings.RAZORPAY_WEBHOOK_MAX_RETRIES)
    timeout_seconds = int(settings.RAZORPAY_WEBHOOK_PROCESSING_TIMEOUT_SECONDS)

    initial_metadata = _append_event_history(
        {"delivery_count": 1},
        {"at": now.isoformat(), "status": "PROCESSING", "attempt": 0},
    )
    event_row = RazorpayWebhookEvent(
        provider_event_id=provider_event_id,
        event_id_source=event_id_source,
        event_type=event_type[:80] if event_type else "unknown",
        razorpay_order_id=razorpay_order_id,
        razorpay_payment_id=razorpay_payment_id,
        processing_status="PROCESSING",
        received_at=now,
        processing_started_at=now,
        retry_count=0,
        max_retries=max_retries,
        payload_summary_json=payload_summary,
        processing_metadata_json=initial_metadata,
    )
    db.add(event_row)
    try:
        db.commit()
        return event_row.id, None
    except IntegrityError:
        db.rollback()

    existing = db.scalar(
        select(RazorpayWebhookEvent)
        .where(RazorpayWebhookEvent.provider_event_id == provider_event_id)
        .with_for_update()
    )
    if existing is None:
        raise AppException(
            "Webhook event claim conflict. Please retry.",
            status_code=503,
            error_code="WEBHOOK_PROCESSING_RETRYABLE",
        )

    meta = dict(existing.processing_metadata_json or {})
    delivery_count = int(meta.get("delivery_count") or 1) + 1
    meta["delivery_count"] = delivery_count

    if existing.processing_status in ("PROCESSED", "IGNORED"):
        existing.processing_metadata_json = _append_event_history(
            meta,
            {"at": now.isoformat(), "event": "duplicate_delivery", "status": existing.processing_status},
        )
        ver_status = meta.get("verification_status")
        summary = RazorpayWebhookSummaryData(
            event_type=existing.event_type,
            status="ignored" if existing.processing_status == "IGNORED" else "duplicate_or_stale",
            payment_id=existing.payment_id,
            verification_status=str(ver_status) if isinstance(ver_status, str) else None,
            gateway_expense_recorded=False,
            webhook_event_id=existing.id,
            processing_status=existing.processing_status,
            duplicate_event=True,
        )
        db.commit()
        return existing.id, summary

    if existing.processing_status == "FAILED_PERMANENT":
        existing.processing_metadata_json = _append_event_history(
            meta,
            {"at": now.isoformat(), "event": "duplicate_permanent_failure", "status": "FAILED_PERMANENT"},
        )
        err_code = existing.last_error_code or "WEBHOOK_PERMANENT_FAILURE"
        err_msg = existing.last_error_message or "Webhook event was permanently rejected."
        db.commit()
        raise ConflictException(err_msg, error_code=err_code)

    if existing.processing_status == "PROCESSING":
        started = existing.processing_started_at
        is_stale = False
        if started is not None:
            started_utc = started if started.tzinfo is not None else started.replace(tzinfo=UTC)
            is_stale = (now - started_utc).total_seconds() >= timeout_seconds
        if not is_stale:
            existing.processing_metadata_json = _append_event_history(
                meta,
                {"at": now.isoformat(), "event": "concurrent_delivery_blocked", "status": "PROCESSING"},
            )
            db.commit()
            raise ConflictException(
                "Webhook event is currently being processed.",
                error_code="WEBHOOK_EVENT_IN_PROGRESS",
            )
        # Reclaim abandoned PROCESSING event left by a crashed worker.
        if existing.retry_count >= existing.max_retries:
            existing.processing_status = "FAILED_PERMANENT"
            existing.processed_at = now
            existing.next_retry_at = None
            existing.last_error_code = "MAX_RETRIES_EXCEEDED"
            existing.last_error_message = "Webhook event exceeded maximum retries after stale processing."
            existing.processing_metadata_json = _append_event_history(
                meta,
                {"at": now.isoformat(), "status": "FAILED_PERMANENT", "reason": "stale_max_retries"},
            )
            db.commit()
            raise ConflictException(
                "Webhook event exceeded maximum retry attempts.",
                error_code="MAX_RETRIES_EXCEEDED",
            )
        existing.retry_count += 1
        existing.processing_started_at = now
        existing.next_retry_at = None
        existing.processing_metadata_json = _append_event_history(
            meta,
            {
                "at": now.isoformat(),
                "status": "PROCESSING",
                "event": "recovered_from_stale_processing",
                "attempt": existing.retry_count,
            },
            extra={"recovered_from_stale_processing": True},
        )
        db.commit()
        return existing.id, None

    if existing.processing_status == "FAILED_RETRYABLE":
        if existing.retry_count >= existing.max_retries:
            existing.processing_status = "FAILED_PERMANENT"
            existing.processed_at = now
            existing.next_retry_at = None
            existing.last_error_code = "MAX_RETRIES_EXCEEDED"
            existing.last_error_message = "Webhook event exceeded maximum retry attempts."
            existing.processing_metadata_json = _append_event_history(
                meta,
                {"at": now.isoformat(), "status": "FAILED_PERMANENT", "reason": "max_retries"},
            )
            db.commit()
            raise ConflictException(
                "Webhook event exceeded maximum retry attempts.",
                error_code="MAX_RETRIES_EXCEEDED",
            )
        existing.processing_status = "PROCESSING"
        existing.processing_started_at = now
        existing.next_retry_at = None
        existing.retry_count += 1
        existing.processing_metadata_json = _append_event_history(
            meta,
            {"at": now.isoformat(), "status": "PROCESSING", "event": "retry_started", "attempt": existing.retry_count},
        )
        db.commit()
        return existing.id, None

    # RECEIVED -> PROCESSING
    existing.processing_status = "PROCESSING"
    existing.processing_started_at = now
    existing.next_retry_at = None
    existing.processing_metadata_json = _append_event_history(
        meta,
        {"at": now.isoformat(), "status": "PROCESSING", "event": "claimed"},
    )
    db.commit()
    return existing.id, None


def _record_webhook_event_failure(
    db: Session,
    *,
    webhook_event_id: uuid.UUID,
    error_code: str,
    error_message: str,
    retryable: bool,
    settings: Settings,
    store_id: uuid.UUID | None = None,
    payment_id: uuid.UUID | None = None,
) -> None:
    """Persist sanitized permanent or retryable failure status after rolling back business tx."""
    now = datetime.now(UTC)
    safe_msg = _sanitize_webhook_error_message(error_message, settings)
    safe_code = (error_code or "WEBHOOK_ERROR")[:80]
    try:
        ev = db.scalar(
            select(RazorpayWebhookEvent)
            .where(RazorpayWebhookEvent.id == webhook_event_id)
            .with_for_update()
        )
        if ev is None:
            return
        if store_id is not None and ev.store_id is None:
            ev.store_id = store_id
        if payment_id is not None and ev.payment_id is None:
            ev.payment_id = payment_id
        ev.last_error_code = safe_code
        ev.last_error_message = safe_msg

        if retryable and ev.retry_count < ev.max_retries:
            backoff_seconds = min(
                int(settings.RAZORPAY_WEBHOOK_RETRY_BASE_SECONDS) * (2 ** ev.retry_count),
                3600,
            )
            ev.processing_status = "FAILED_RETRYABLE"
            ev.next_retry_at = now + timedelta(seconds=backoff_seconds)
            ev.processing_metadata_json = _append_event_history(
                ev.processing_metadata_json,
                {
                    "at": now.isoformat(),
                    "status": "FAILED_RETRYABLE",
                    "error_code": safe_code,
                    "backoff_seconds": backoff_seconds,
                },
            )
        else:
            ev.processing_status = "FAILED_PERMANENT"
            ev.processed_at = now
            ev.next_retry_at = None
            ev.processing_metadata_json = _append_event_history(
                ev.processing_metadata_json,
                {
                    "at": now.isoformat(),
                    "status": "FAILED_PERMANENT",
                    "error_code": safe_code,
                },
            )
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        razorpay_logger.exception(
            "Failed to persist webhook failure state webhook_event_id=%s",
            webhook_event_id,
        )


def recover_stale_razorpay_webhook_events(
    db: Session,
    *,
    settings: Settings | None = None,
    store_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> int:
    """Recover webhook events stranded in PROCESSING longer than the configured timeout."""
    effective_settings = settings if settings is not None else get_settings()
    effective_now = now if now is not None else datetime.now(UTC)
    cutoff = effective_now - timedelta(
        seconds=int(effective_settings.RAZORPAY_WEBHOOK_PROCESSING_TIMEOUT_SECONDS)
    )
    stmt = (
        select(RazorpayWebhookEvent)
        .where(
            RazorpayWebhookEvent.processing_status == "PROCESSING",
            RazorpayWebhookEvent.processing_started_at.is_not(None),
            RazorpayWebhookEvent.processing_started_at <= cutoff,
        )
        .order_by(RazorpayWebhookEvent.processing_started_at.asc())
        .with_for_update(skip_locked=True)
    )
    if store_id is not None:
        stmt = stmt.where(RazorpayWebhookEvent.store_id == store_id)

    stale_events = list(db.scalars(stmt).all())
    if not stale_events:
        return 0

    for ev in stale_events:
        if ev.retry_count < ev.max_retries:
            ev.processing_status = "FAILED_RETRYABLE"
            ev.next_retry_at = effective_now
            ev.last_error_code = "STALE_PROCESSING_RECOVERED"
            ev.last_error_message = "Event was stranded in PROCESSING and marked ready for retry."
            ev.processing_metadata_json = _append_event_history(
                ev.processing_metadata_json,
                {"at": effective_now.isoformat(), "status": "FAILED_RETRYABLE", "reason": "stale_recovered"},
                extra={"recovered_from_stale_processing": True},
            )
        else:
            ev.processing_status = "FAILED_PERMANENT"
            ev.processed_at = effective_now
            ev.next_retry_at = None
            ev.last_error_code = "MAX_RETRIES_EXCEEDED"
            ev.last_error_message = "Event stranded in PROCESSING after exhausting retry limit."
            ev.processing_metadata_json = _append_event_history(
                ev.processing_metadata_json,
                {"at": effective_now.isoformat(), "status": "FAILED_PERMANENT", "reason": "stale_max_retries"},
            )
    db.commit()
    return len(stale_events)


def list_store_razorpay_webhook_events(
    db: Session,
    *,
    actor: ActorIdentity,
    processing_status: str | None = None,
    event_type: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[RazorpayWebhookEventListData, PaginationMeta]:
    """Return paginated sanitized webhook audit entries strictly scoped to the shopkeeper's store."""
    store, _shopkeeper = get_store_scoped_shopkeeper_context(db, actor=actor)
    clauses = [RazorpayWebhookEvent.store_id == store.id]
    if processing_status:
        clauses.append(RazorpayWebhookEvent.processing_status == processing_status)
    if event_type:
        clauses.append(RazorpayWebhookEvent.event_type == event_type.strip())

    from sqlalchemy import func as sa_func

    total_items = int(
        db.scalar(
            select(sa_func.count()).select_from(RazorpayWebhookEvent).where(*clauses)
        )
        or 0
    )
    offset = (page - 1) * page_size
    rows = list(
        db.scalars(
            select(RazorpayWebhookEvent)
            .where(*clauses)
            .order_by(RazorpayWebhookEvent.received_at.desc(), RazorpayWebhookEvent.id.desc())
            .offset(offset)
            .limit(page_size)
        )
    )
    total_pages = (total_items + page_size - 1) // page_size if total_items > 0 else 0
    meta = PaginationMeta(
        page=page,
        page_size=page_size,
        total_items=total_items,
        total_pages=total_pages,
        has_next=page < total_pages,
        has_previous=page > 1 and total_items > 0,
    )
    items = [
        RazorpayWebhookEventAuditItemData(
            webhook_event_id=row.id,
            provider_event_id=row.provider_event_id,
            event_id_source=row.event_id_source,  # type: ignore[arg-type]
            event_type=row.event_type,
            processing_status=row.processing_status,  # type: ignore[arg-type]
            outcome=row.outcome,
            payment_id=row.payment_id,
            razorpay_order_id=row.razorpay_order_id,
            razorpay_payment_id=row.razorpay_payment_id,
            received_at=row.received_at,
            processing_started_at=row.processing_started_at,
            processed_at=row.processed_at,
            next_retry_at=row.next_retry_at,
            retry_count=row.retry_count,
            max_retries=row.max_retries,
            last_error_code=row.last_error_code,
            last_error_message=row.last_error_message,
        )
        for row in rows
    ]
    return RazorpayWebhookEventListData(store_id=store.id, events=items), meta


def process_razorpay_webhook_event(
    db: Session,
    *,
    payload: dict[str, Any],
    raw_body: bytes | None = None,
    provider_event_id: str | None = None,
    settings: Settings | None = None,
) -> RazorpayWebhookSummaryData:
    """Persist, deduplicate, and idempotently process a signature-verified Razorpay webhook event."""
    effective_settings = settings if settings is not None else get_settings()
    now = datetime.now(UTC)
    event_type = str(payload.get("event") or "").strip() or "unknown"
    payment_entity, order_entity = _extract_webhook_entities(payload)
    razorpay_order_id, razorpay_payment_id = _extract_order_and_payment_ids(
        payment_entity, order_entity
    )
    resolved_event_id, event_id_source = _resolve_provider_event_id(
        raw_body=raw_body,
        payload=payload,
        header_event_id=provider_event_id,
    )
    payload_summary = _build_minimal_payload_summary(
        payload=payload,
        event_type=event_type,
        payment_entity=payment_entity,
        order_entity=order_entity,
    )

    webhook_event_id, early_summary = _claim_webhook_event(
        db,
        provider_event_id=resolved_event_id,
        event_id_source=event_id_source,
        event_type=event_type,
        razorpay_order_id=razorpay_order_id,
        razorpay_payment_id=razorpay_payment_id,
        payload_summary=payload_summary,
        settings=effective_settings,
        now=now,
    )
    if early_summary is not None:
        return early_summary

    known_store_id: uuid.UUID | None = None
    known_payment_id: uuid.UUID | None = None

    def _finalize_event(
        *,
        event_row: RazorpayWebhookEvent,
        processing_status: str,
        outcome: str,
        verification_status: str | None = None,
        gateway_expense_recorded: bool = False,
    ) -> None:
        done_at = datetime.now(UTC)
        event_row.processing_status = processing_status
        event_row.outcome = outcome
        event_row.processed_at = done_at
        event_row.next_retry_at = None
        event_row.last_error_code = None
        event_row.last_error_message = None
        extra: dict[str, Any] = {"gateway_expense_recorded": gateway_expense_recorded}
        if verification_status is not None:
            extra["verification_status"] = verification_status
        event_row.processing_metadata_json = _append_event_history(
            event_row.processing_metadata_json,
            {"at": done_at.isoformat(), "status": processing_status, "outcome": outcome},
            extra=extra,
        )

    try:
        event_row = db.scalar(
            select(RazorpayWebhookEvent)
            .where(RazorpayWebhookEvent.id == webhook_event_id)
            .with_for_update()
        )
        if event_row is None:
            raise AppException(
                "Webhook event record missing during processing.",
                status_code=503,
                error_code="WEBHOOK_PROCESSING_RETRYABLE",
            )

        if event_type in _REFUND_WEBHOOK_EVENTS:
            from app.services.razorpay_refunds import handle_refund_webhook_event

            ref_summary, ref_store_id, ref_payment_id = handle_refund_webhook_event(
                db,
                event_type=event_type,
                payload=payload,
                webhook_event_id=webhook_event_id,
            )
            known_store_id = ref_store_id
            known_payment_id = ref_payment_id
            if ref_store_id is not None:
                event_row.store_id = ref_store_id
            if ref_payment_id is not None:
                event_row.payment_id = ref_payment_id
            proc_status = "IGNORED" if ref_summary.status == "ignored" else "PROCESSED"
            _finalize_event(
                event_row=event_row,
                processing_status=proc_status,
                outcome=ref_summary.status,
                verification_status=ref_summary.verification_status,
                gateway_expense_recorded=False,
            )
            db.commit()
            return ref_summary

        if event_type in _DISPUTE_WEBHOOK_EVENTS:
            from app.services.razorpay_refunds import handle_dispute_webhook_event

            disp_summary, disp_store_id, disp_payment_id = handle_dispute_webhook_event(
                db,
                event_type=event_type,
                payload=payload,
                webhook_event_id=webhook_event_id,
            )
            known_store_id = disp_store_id
            known_payment_id = disp_payment_id
            if disp_store_id is not None:
                event_row.store_id = disp_store_id
            if disp_payment_id is not None:
                event_row.payment_id = disp_payment_id
            proc_status = "IGNORED" if disp_summary.status == "ignored" else "PROCESSED"
            _finalize_event(
                event_row=event_row,
                processing_status=proc_status,
                outcome=disp_summary.status,
                verification_status=disp_summary.verification_status,
                gateway_expense_recorded=False,
            )
            db.commit()
            return disp_summary

        if event_type not in _SUPPORTED_WEBHOOK_EVENTS or not razorpay_order_id:
            _finalize_event(
                event_row=event_row,
                processing_status="IGNORED",
                outcome="ignored",
            )
            db.commit()
            return RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
                duplicate_event=False,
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
            _finalize_event(
                event_row=event_row,
                processing_status="IGNORED",
                outcome="ignored",
            )
            db.commit()
            return RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
                duplicate_event=False,
            )

        known_store_id = payment.store_id
        known_payment_id = payment.id
        event_row.store_id = payment.store_id
        event_row.payment_id = payment.id

        invoice = db.scalar(
            apply_store_scope(select(Invoice), Invoice, store_id=payment.store_id)
            .where(Invoice.id == payment.invoice_id)
            .with_for_update()
        )
        if invoice is None:
            _finalize_event(
                event_row=event_row,
                processing_status="IGNORED",
                outcome="ignored",
            )
            db.commit()
            return RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                payment_id=payment.id,
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
                duplicate_event=False,
            )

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
                _finalize_event(
                    event_row=event_row,
                    processing_status="PROCESSED",
                    outcome="duplicate_or_stale",
                    verification_status=payment.verification_status,
                    gateway_expense_recorded=expense_recorded,
                )
                db.commit()
                return RazorpayWebhookSummaryData(
                    event_type=event_type,
                    status="duplicate_or_stale",
                    payment_id=payment.id,
                    verification_status=payment.verification_status,
                    gateway_expense_recorded=expense_recorded,
                    webhook_event_id=webhook_event_id,
                    processing_status="PROCESSED",
                    duplicate_event=False,
                )

            if payment.verification_status == "REJECTED":
                _finalize_event(
                    event_row=event_row,
                    processing_status="PROCESSED",
                    outcome="duplicate_or_stale",
                    verification_status=payment.verification_status,
                    gateway_expense_recorded=False,
                )
                db.commit()
                return RazorpayWebhookSummaryData(
                    event_type=event_type,
                    status="duplicate_or_stale",
                    payment_id=payment.id,
                    verification_status=payment.verification_status,
                    gateway_expense_recorded=False,
                    webhook_event_id=webhook_event_id,
                    processing_status="PROCESSED",
                    duplicate_event=False,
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

            was_expired = payment.verification_status == "EXPIRED"
            financials = compute_invoice_financials(db, store_id=payment.store_id, invoice=invoice)
            if payment.amount.quantize(ZERO_MONEY) > financials.outstanding_amount:
                if was_expired:
                    razorpay_logger.critical(
                        "Late Razorpay webhook capture exceeds remaining outstanding balance; "
                        "keeping EXPIRED for manual review/refund store_id=%s invoice_id=%s "
                        "payment_id=%s order_id=%s rzp_payment_id=%s amount=%s outstanding=%s",
                        payment.store_id,
                        invoice.id,
                        payment.id,
                        payment.razorpay_order_id,
                        razorpay_payment_id,
                        str(payment.amount),
                        str(financials.outstanding_amount),
                    )
                    raise ConflictException(
                        "Late captured Razorpay webhook exceeds the remaining outstanding balance. "
                        "Manual review/refund is required.",
                        error_code="LATE_PAYMENT_EXCEEDS_OUTSTANDING",
                    )
                razorpay_logger.warning(
                    "Webhook capture exceeds outstanding balance payment_id=%s invoice_id=%s",
                    payment.id,
                    invoice.id,
                )
                raise ConflictException(
                    "Captured webhook amount exceeds current invoice outstanding balance.",
                    error_code="PAYMENT_EXCEEDS_OUTSTANDING",
                )

            if was_expired:
                razorpay_logger.warning(
                    "Settling late captured Razorpay webhook after local reservation expiry "
                    "store_id=%s invoice_id=%s payment_id=%s order_id=%s amount=%s outstanding=%s",
                    payment.store_id,
                    invoice.id,
                    payment.id,
                    payment.razorpay_order_id,
                    str(payment.amount),
                    str(financials.outstanding_amount),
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
            _finalize_event(
                event_row=event_row,
                processing_status="PROCESSED",
                outcome="processed",
                verification_status=payment.verification_status,
                gateway_expense_recorded=expense_recorded,
            )
            db.commit()
            trigger_outbox_dispatch_async()
            return RazorpayWebhookSummaryData(
                event_type=event_type,
                status="processed",
                payment_id=payment.id,
                verification_status=payment.verification_status,
                gateway_expense_recorded=expense_recorded,
                webhook_event_id=webhook_event_id,
                processing_status="PROCESSED",
                duplicate_event=False,
            )

        # payment.failed: strictly monotonic — never regress VERIFIED/REJECTED/FAILED/EXPIRED.
        if payment.verification_status != "PENDING":
            _finalize_event(
                event_row=event_row,
                processing_status="PROCESSED",
                outcome="duplicate_or_stale",
                verification_status=payment.verification_status,
                gateway_expense_recorded=False,
            )
            db.commit()
            return RazorpayWebhookSummaryData(
                event_type=event_type,
                status="duplicate_or_stale",
                payment_id=payment.id,
                verification_status=payment.verification_status,
                gateway_expense_recorded=False,
                webhook_event_id=webhook_event_id,
                processing_status="PROCESSED",
                duplicate_event=False,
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
        _finalize_event(
            event_row=event_row,
            processing_status="PROCESSED",
            outcome="processed",
            verification_status=payment.verification_status,
            gateway_expense_recorded=False,
        )
        db.commit()
        return RazorpayWebhookSummaryData(
            event_type=event_type,
            status="processed",
            payment_id=payment.id,
            verification_status=payment.verification_status,
            gateway_expense_recorded=False,
            webhook_event_id=webhook_event_id,
            processing_status="PROCESSED",
            duplicate_event=False,
        )

    except (BadRequestException, ConflictException, BusinessRuleException) as exc:
        db.rollback()
        _record_webhook_event_failure(
            db,
            webhook_event_id=webhook_event_id,
            error_code=exc.error_code,
            error_message=exc.message,
            retryable=False,
            settings=effective_settings,
            store_id=known_store_id,
            payment_id=known_payment_id,
        )
        raise
    except IntegrityError as exc:
        db.rollback()
        _record_webhook_event_failure(
            db,
            webhook_event_id=webhook_event_id,
            error_code="PAYMENT_CONFLICT",
            error_message="Webhook update conflicted with existing payment state.",
            retryable=False,
            settings=effective_settings,
            store_id=known_store_id,
            payment_id=known_payment_id,
        )
        raise ConflictException(
            "Webhook update conflicted with existing payment state.",
            error_code="PAYMENT_CONFLICT",
        ) from exc
    except (SQLAlchemyError, AppException) as exc:
        db.rollback()
        err_code = getattr(exc, "error_code", "WEBHOOK_PROCESSING_RETRYABLE")
        err_msg = getattr(exc, "message", "Temporary database or processing failure.")
        _record_webhook_event_failure(
            db,
            webhook_event_id=webhook_event_id,
            error_code=err_code,
            error_message=err_msg,
            retryable=True,
            settings=effective_settings,
            store_id=known_store_id,
            payment_id=known_payment_id,
        )
        razorpay_logger.warning(
            "Retryable Razorpay webhook failure webhook_event_id=%s code=%s",
            webhook_event_id,
            err_code,
        )
        raise AppException(
            "Temporary error processing webhook event. Please retry.",
            status_code=503,
            error_code="WEBHOOK_PROCESSING_RETRYABLE",
        ) from exc
    except Exception as exc:
        db.rollback()
        _record_webhook_event_failure(
            db,
            webhook_event_id=webhook_event_id,
            error_code="WEBHOOK_PROCESSING_RETRYABLE",
            error_message=f"Unexpected transient error ({type(exc).__name__}).",
            retryable=True,
            settings=effective_settings,
            store_id=known_store_id,
            payment_id=known_payment_id,
        )
        razorpay_logger.warning(
            "Unexpected retryable Razorpay webhook error webhook_event_id=%s type=%s",
            webhook_event_id,
            type(exc).__name__,
        )
        raise AppException(
            "Temporary error processing webhook event. Please retry.",
            status_code=503,
            error_code="WEBHOOK_PROCESSING_RETRYABLE",
        ) from exc
