"""Phase 76 Razorpay full/partial refund, verification, and chargeback/dispute services."""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
import uuid

from sqlalchemy import func, select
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
from app.models.billing import Invoice, Payment, RazorpayDispute, RazorpayRefund
from app.schemas.common import PaginationMeta
from app.schemas.razorpay_payments import (
    RazorpayDisputeListData,
    RazorpayDisputeRecordData,
    RazorpayPaymentRefundsListData,
    RazorpayRefundCreateRequest,
    RazorpayRefundRecordData,
    RazorpayRefundVerifyData,
    RazorpayWebhookSummaryData,
)
from app.services.customer_payments import ZERO_MONEY, normalize_idempotency_key
from app.services.razorpay_service import (
    RazorpayGatewayProtocol,
    RazorpayRefundResult,
    decimal_inr_to_paise,
    paise_to_decimal_inr,
    resolve_razorpay_gateway,
)
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)
from app.services.udhaar import (
    record_chargeback_debit_entry,
    record_refund_debit_entry,
)

refund_logger = get_logger("razorpay_refunds")

_ACTIVE_REFUND_RESERVATION_STATUSES = ("PENDING", "UNKNOWN", "PROCESSED")
_KNOWN_DISPUTE_STATUSES = frozenset({"open", "under_review", "won", "lost", "closed"})
_TERMINAL_DISPUTE_STATUSES = frozenset({"won", "lost", "closed"})


def _sanitize_error(message: str, settings: Settings) -> str:
    return redact_sensitive_text(message, collect_configured_secrets(settings))[:500]


def _epoch_to_utc(value: Any) -> datetime | None:
    if isinstance(value, int) and not isinstance(value, bool) and value > 0:
        try:
            return datetime.fromtimestamp(value, tz=UTC)
        except (OSError, OverflowError, ValueError):
            return None
    return None


def _to_refund_record(row: RazorpayRefund) -> RazorpayRefundRecordData:
    return RazorpayRefundRecordData(
        refund_id=row.id,
        store_id=row.store_id,
        invoice_id=row.invoice_id,
        payment_id=row.payment_id,
        customer_id=row.customer_id,
        razorpay_payment_id=row.razorpay_payment_id,
        razorpay_refund_id=row.razorpay_refund_id,
        amount_paise=int(row.amount_paise),
        amount_inr=row.amount_inr.quantize(ZERO_MONEY),
        currency="INR",
        status=row.status,  # type: ignore[arg-type]
        speed="normal",
        reason=row.reason,
        initiated_by_user_id=row.initiated_by_user_id,
        gateway_created_at=row.gateway_created_at,
        last_verified_at=row.last_verified_at,
        processed_at=row.processed_at,
        last_error_code=row.last_error_code,
        last_error_message=row.last_error_message,
        created_at=row.created_at,
    )


def _to_dispute_record(row: RazorpayDispute) -> RazorpayDisputeRecordData:
    return RazorpayDisputeRecordData(
        dispute_id=row.id,
        store_id=row.store_id,
        invoice_id=row.invoice_id,
        payment_id=row.payment_id,
        customer_id=row.customer_id,
        razorpay_dispute_id=row.razorpay_dispute_id,
        razorpay_payment_id=row.razorpay_payment_id,
        amount_paise=int(row.amount_paise),
        amount_inr=row.amount_inr.quantize(ZERO_MONEY),
        currency="INR",
        reason_code=row.reason_code,
        phase=row.phase,
        status=row.status,  # type: ignore[arg-type]
        raw_gateway_status=row.raw_gateway_status,
        respond_by=row.respond_by,
        resolved_at=row.resolved_at,
        last_event_at=row.last_event_at,
        ledger_entry_id=row.ledger_entry_id,
        created_at=row.created_at,
    )


def _compute_refund_totals_paise(
    db: Session,
    *,
    store_id: uuid.UUID,
    payment: Payment,
) -> tuple[int, int, int, int]:
    """Return (captured_paise, processed_paise, reserved_pending_paise, refundable_paise)."""
    captured_paise = decimal_inr_to_paise(payment.amount.quantize(ZERO_MONEY))
    rows = db.execute(
        apply_store_scope(
            select(RazorpayRefund.status, RazorpayRefund.amount_paise),
            RazorpayRefund,
            store_id=store_id,
        ).where(RazorpayRefund.payment_id == payment.id)
    ).all()
    processed_paise = 0
    reserved_pending_paise = 0
    for st, amt in rows:
        amt_int = int(amt)
        if st == "PROCESSED":
            processed_paise += amt_int
        elif st in ("PENDING", "UNKNOWN"):
            reserved_pending_paise += amt_int
    refundable_paise = max(0, captured_paise - processed_paise - reserved_pending_paise)
    return captured_paise, processed_paise, reserved_pending_paise, refundable_paise


def _validate_gateway_refund(
    *,
    gw_refund: RazorpayRefundResult,
    expected_refund_id: str | None,
    expected_payment_id: str,
    expected_amount_paise: int,
    expected_currency: str = "INR",
) -> None:
    if expected_refund_id is not None and gw_refund.razorpay_refund_id != expected_refund_id:
        raise ConflictException(
            "Verified gateway refund ID does not match the stored refund ID.",
            error_code="RAZORPAY_REFUND_ID_MISMATCH",
        )
    if gw_refund.razorpay_payment_id != expected_payment_id:
        raise ConflictException(
            "Verified gateway refund does not belong to the expected payment.",
            error_code="RAZORPAY_PAYMENT_ID_MISMATCH",
        )
    if (
        isinstance(gw_refund.amount_paise, bool)
        or not isinstance(gw_refund.amount_paise, int)
        or gw_refund.amount_paise != expected_amount_paise
    ):
        raise ConflictException(
            "Verified gateway refund amount does not match the expected refund amount.",
            error_code="RAZORPAY_REFUND_AMOUNT_MISMATCH",
        )
    if gw_refund.currency.strip().upper() != expected_currency:
        raise ConflictException(
            "Verified gateway refund currency does not match INR.",
            error_code="RAZORPAY_CURRENCY_MISMATCH",
        )


def list_shopkeeper_payment_refunds(
    db: Session,
    *,
    actor: ActorIdentity,
    payment_id: uuid.UUID,
) -> RazorpayPaymentRefundsListData:
    """Return refundable balance and refund history for one store-owned Razorpay payment."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    payment = db.scalar(
        apply_store_scope(select(Payment), Payment, store_id=store.id).where(
            Payment.id == payment_id
        )
    )
    if payment is None:
        raise NotFoundException("Payment was not found.", error_code="PAYMENT_NOT_FOUND")
    if payment.payment_mode != "RAZORPAY" or not payment.razorpay_payment_id:
        raise BusinessRuleException(
            "Refunds are only supported for captured Razorpay payments.",
            error_code="INVALID_PAYMENT_MODE",
        )

    captured_paise, processed_paise, reserved_paise, refundable_paise = _compute_refund_totals_paise(
        db, store_id=store.id, payment=payment
    )
    refunds = list(
        db.scalars(
            apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=store.id)
            .where(RazorpayRefund.payment_id == payment.id)
            .order_by(RazorpayRefund.created_at.desc(), RazorpayRefund.id.desc())
        )
    )
    return RazorpayPaymentRefundsListData(
        payment_id=payment.id,
        invoice_id=payment.invoice_id,
        razorpay_payment_id=payment.razorpay_payment_id,
        captured_amount_inr=paise_to_decimal_inr(captured_paise),
        refunded_amount_inr=paise_to_decimal_inr(processed_paise),
        reserved_pending_refund_inr=paise_to_decimal_inr(reserved_paise),
        refundable_amount_inr=paise_to_decimal_inr(refundable_paise),
        refunds=[_to_refund_record(r) for r in refunds],
    )


def create_shopkeeper_razorpay_refund(
    db: Session,
    *,
    actor: ActorIdentity,
    payment_id: uuid.UUID,
    payload: RazorpayRefundCreateRequest,
    settings: Settings,
    idempotency_key: str | None = None,
    gateway: RazorpayGatewayProtocol | None = None,
) -> tuple[RazorpayRefundRecordData, bool]:
    """Reserve refundable amount atomically, invoke Razorpay refund API outside locks, and finalize."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    store_id = store.id
    actor_user_id = actor.user_id
    cleaned_key = normalize_idempotency_key(idempotency_key)
    requested_paise = decimal_inr_to_paise(payload.amount.quantize(ZERO_MONEY))
    gw_client = gateway or resolve_razorpay_gateway(settings)

    # --- Phase 1: Locked reservation (no HTTP call inside lock) ---
    payment = db.scalar(
        apply_store_scope(select(Payment), Payment, store_id=store_id)
        .where(Payment.id == payment_id)
        .with_for_update()
    )
    if payment is None:
        raise NotFoundException("Payment was not found.", error_code="PAYMENT_NOT_FOUND")
    if payment.payment_mode != "RAZORPAY":
        raise BusinessRuleException(
            "Only Razorpay payments can be refunded through Razorpay.",
            error_code="INVALID_PAYMENT_MODE",
        )
    if payment.verification_status != "VERIFIED" or not payment.razorpay_payment_id:
        raise ConflictException(
            "Only verified captured Razorpay payments can be refunded.",
            error_code="PAYMENT_NOT_VERIFIED",
        )

    if cleaned_key is not None:
        existing_idem = db.scalar(
            apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=store_id).where(
                RazorpayRefund.idempotency_key == cleaned_key
            )
        )
        if existing_idem is not None:
            if (
                existing_idem.payment_id != payment.id
                or int(existing_idem.amount_paise) != requested_paise
                or existing_idem.reason != payload.reason
            ):
                raise ConflictException(
                    "Idempotency-Key was already used with a different refund payload.",
                    error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
                )
            return _to_refund_record(existing_idem), True

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store_id)
        .where(Invoice.id == payment.invoice_id)
        .with_for_update()
    )
    if invoice is None:
        raise NotFoundException("Invoice was not found.", error_code="INVOICE_NOT_FOUND")

    _cap, _proc, _res, refundable_paise = _compute_refund_totals_paise(
        db, store_id=store_id, payment=payment
    )
    if requested_paise > refundable_paise:
        raise ConflictException(
            "Requested refund amount exceeds the remaining refundable payment balance.",
            error_code="REFUND_EXCEEDS_REFUNDABLE_AMOUNT",
        )

    rzp_payment_id = payment.razorpay_payment_id
    local_invoice_id = invoice.id
    local_customer_id = payment.customer_id
    local_payment_id = payment.id

    refund_row = RazorpayRefund(
        store_id=store_id,
        invoice_id=local_invoice_id,
        payment_id=local_payment_id,
        customer_id=local_customer_id,
        razorpay_payment_id=rzp_payment_id,
        razorpay_refund_id=None,
        amount_paise=requested_paise,
        amount_inr=paise_to_decimal_inr(requested_paise),
        currency="INR",
        status="PENDING",
        speed="normal",
        reason=payload.reason,
        idempotency_key=cleaned_key,
        initiated_by_user_id=actor_user_id,
    )
    db.add(refund_row)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if cleaned_key is not None:
            race_row = db.scalar(
                apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=store_id).where(
                    RazorpayRefund.idempotency_key == cleaned_key
                )
            )
            if (
                race_row is not None
                and race_row.payment_id == local_payment_id
                and int(race_row.amount_paise) == requested_paise
                and race_row.reason == payload.reason
            ):
                return _to_refund_record(race_row), True
        raise ConflictException(
            "Could not reserve refund due to a conflicting state.",
            error_code="REFUND_CONFLICT",
        ) from exc

    local_refund_id = refund_row.id

    # --- Phase 2: External Razorpay Refund API call (strictly outside DB locks) ---
    try:
        gw_refund = gw_client.create_refund(
            razorpay_payment_id=rzp_payment_id,
            amount_paise=requested_paise,
            currency="INR",
            speed="normal",
            notes={
                "store_id": str(store_id),
                "payment_id": str(local_payment_id),
                "local_refund_id": str(local_refund_id),
            },
            idempotency_key=cleaned_key or str(local_refund_id),
        )
    except AppException as exc:
        # Preserve reservation on timeout/uncertain gateway errors; release only on explicit 4xx reject.
        is_definitive_reject = exc.error_code == "RAZORPAY_REFUND_REJECTED"
        locked_err = db.scalar(
            apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=store_id)
            .where(RazorpayRefund.id == local_refund_id)
            .with_for_update()
        )
        if locked_err is not None and locked_err.status == "PENDING":
            locked_err.status = "FAILED" if is_definitive_reject else "UNKNOWN"
            locked_err.last_error_code = exc.error_code
            locked_err.last_error_message = _sanitize_error(exc.message, settings)
            db.commit()
        raise

    # --- Phase 3: Validate response & finalize under lock ---
    _validate_gateway_refund(
        gw_refund=gw_refund,
        expected_refund_id=None,
        expected_payment_id=rzp_payment_id,
        expected_amount_paise=requested_paise,
        expected_currency="INR",
    )

    locked_refund = db.scalar(
        apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=store_id)
        .where(RazorpayRefund.id == local_refund_id)
        .with_for_update()
    )
    locked_invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store_id)
        .where(Invoice.id == local_invoice_id)
        .with_for_update()
    )
    if locked_refund is None or locked_invoice is None:
        raise NotFoundException("Refund record was not found.", error_code="REFUND_NOT_FOUND")

    now = datetime.now(UTC)
    if locked_refund.razorpay_refund_id is None:
        locked_refund.razorpay_refund_id = gw_refund.razorpay_refund_id
    locked_refund.gateway_created_at = locked_refund.gateway_created_at or gw_refund.gateway_created_at
    locked_refund.last_verified_at = now
    locked_refund.last_error_code = None
    locked_refund.last_error_message = None

    gw_status = gw_refund.status.strip().lower()
    if locked_refund.status != "PROCESSED":
        if gw_status == "processed":
            locked_refund.status = "PROCESSED"
            locked_refund.processed_at = locked_refund.processed_at or now
            db.flush()
            record_refund_debit_entry(
                db,
                store_id=store_id,
                invoice=locked_invoice,
                refund=locked_refund,
                created_by_user_id=actor_user_id,
            )
        elif gw_status == "failed":
            locked_refund.status = "FAILED"
        elif gw_status in ("pending", "created"):
            locked_refund.status = "PENDING"
        else:
            locked_refund.status = "UNKNOWN"
            refund_logger.warning(
                "Unexpected Razorpay refund status store=%s refund_id=%s status=%s",
                store_id,
                locked_refund.id,
                gw_status,
            )

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictException(
            "Refund update conflicted with an existing record.",
            error_code="REFUND_CONFLICT",
        ) from exc

    db.refresh(locked_refund)
    return _to_refund_record(locked_refund), False


def verify_shopkeeper_razorpay_refund(
    db: Session,
    *,
    actor: ActorIdentity,
    refund_id: uuid.UUID,
    settings: Settings,
    gateway: RazorpayGatewayProtocol | None = None,
) -> RazorpayRefundVerifyData:
    """Independently verify refund status via Razorpay GET /v1/refunds/{id} outside DB locks."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    store_id = store.id
    actor_user_id = actor.user_id

    # --- Phase 1: Read-only pre-check ---
    refund_pre = db.scalar(
        apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=store_id).where(
            RazorpayRefund.id == refund_id
        )
    )
    if refund_pre is None:
        raise NotFoundException("Refund record was not found.", error_code="REFUND_NOT_FOUND")
    if refund_pre.status in ("PROCESSED", "FAILED"):
        return RazorpayRefundVerifyData(
            refund=_to_refund_record(refund_pre),
            already_finalized=True,
        )
    if not refund_pre.razorpay_refund_id:
        raise ConflictException(
            "Refund does not yet have a Razorpay refund ID; reconcile manually in Razorpay Dashboard.",
            error_code="REFUND_ID_MISSING_FOR_VERIFICATION",
        )

    rzp_refund_id = refund_pre.razorpay_refund_id
    rzp_payment_id = refund_pre.razorpay_payment_id
    expected_amount_paise = int(refund_pre.amount_paise)
    local_invoice_id = refund_pre.invoice_id
    gw_client = gateway or resolve_razorpay_gateway(settings)
    db.rollback()

    # --- Phase 2: External GET /v1/refunds/{id} outside DB locks ---
    gw_refund = gw_client.fetch_refund(
        razorpay_refund_id=rzp_refund_id,
        expected_payment_id=rzp_payment_id,
        expected_amount_paise=expected_amount_paise,
        expected_currency="INR",
    )
    _validate_gateway_refund(
        gw_refund=gw_refund,
        expected_refund_id=rzp_refund_id,
        expected_payment_id=rzp_payment_id,
        expected_amount_paise=expected_amount_paise,
        expected_currency="INR",
    )

    # --- Phase 3: Locked revalidation & atomic settlement ---
    locked_refund = db.scalar(
        apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=store_id)
        .where(RazorpayRefund.id == refund_id)
        .with_for_update()
    )
    locked_invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store_id)
        .where(Invoice.id == local_invoice_id)
        .with_for_update()
    )
    if locked_refund is None or locked_invoice is None:
        raise NotFoundException("Refund record was not found.", error_code="REFUND_NOT_FOUND")
    if locked_refund.status in ("PROCESSED", "FAILED"):
        return RazorpayRefundVerifyData(
            refund=_to_refund_record(locked_refund),
            already_finalized=True,
        )

    now = datetime.now(UTC)
    locked_refund.last_verified_at = now
    locked_refund.gateway_created_at = locked_refund.gateway_created_at or gw_refund.gateway_created_at
    gw_status = gw_refund.status.strip().lower()
    if gw_status == "processed":
        locked_refund.status = "PROCESSED"
        locked_refund.processed_at = locked_refund.processed_at or now
        locked_refund.last_error_code = None
        locked_refund.last_error_message = None
        db.flush()
        record_refund_debit_entry(
            db,
            store_id=store_id,
            invoice=locked_invoice,
            refund=locked_refund,
            created_by_user_id=actor_user_id,
        )
    elif gw_status == "failed":
        locked_refund.status = "FAILED"
    elif gw_status in ("pending", "created"):
        locked_refund.status = "PENDING"
    else:
        refund_logger.warning(
            "Unexpected refund status during verify store=%s refund_id=%s status=%s",
            store_id,
            locked_refund.id,
            gw_status,
        )

    db.commit()
    db.refresh(locked_refund)
    return RazorpayRefundVerifyData(
        refund=_to_refund_record(locked_refund),
        already_finalized=False,
    )


def handle_refund_webhook_event(
    db: Session,
    *,
    event_type: str,
    payload: dict[str, Any],
    webhook_event_id: uuid.UUID,
) -> tuple[RazorpayWebhookSummaryData, uuid.UUID | None, uuid.UUID | None]:
    """Idempotently process refund.* webhook inside the caller's Phase 74 transaction."""
    nested = payload.get("payload")
    refund_wrap = nested.get("refund") if isinstance(nested, dict) else None
    refund_entity = refund_wrap.get("entity") if isinstance(refund_wrap, dict) else None
    if not isinstance(refund_entity, dict):
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
            ),
            None,
            None,
        )

    rzp_refund_id = str(refund_entity.get("id") or "").strip()
    rzp_payment_id = str(refund_entity.get("payment_id") or "").strip()
    raw_amount = refund_entity.get("amount")
    raw_currency = str(refund_entity.get("currency") or "INR").strip().upper()
    if not rzp_refund_id or not rzp_payment_id:
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
            ),
            None,
            None,
        )
    if raw_currency != "INR":
        raise ConflictException(
            "Refund webhook currency does not match INR.",
            error_code="WEBHOOK_CURRENCY_MISMATCH",
        )
    if raw_amount is None or isinstance(raw_amount, bool) or not isinstance(raw_amount, int) or raw_amount <= 0:
        raise BadRequestException(
            "Refund webhook is missing a valid positive integer paise amount.",
            error_code="INVALID_WEBHOOK_AMOUNT",
        )

    payment = db.scalar(
        select(Payment)
        .where(
            Payment.payment_mode == "RAZORPAY",
            Payment.razorpay_payment_id == rzp_payment_id,
        )
        .with_for_update()
    )
    if payment is None:
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
            ),
            None,
            None,
        )

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=payment.store_id)
        .where(Invoice.id == payment.invoice_id)
        .with_for_update()
    )
    if invoice is None:
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                payment_id=payment.id,
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
            ),
            payment.store_id,
            payment.id,
        )

    refund = db.scalar(
        apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=payment.store_id)
        .where(RazorpayRefund.razorpay_refund_id == rzp_refund_id)
        .with_for_update()
    )
    if refund is None:
        # Dashboard-initiated refund on a known verified payment: record safely if within refundable balance.
        if payment.verification_status != "VERIFIED":
            raise ConflictException(
                "Cannot attach refund webhook to an unverified payment.",
                error_code="PAYMENT_NOT_VERIFIED",
            )
        _cap, _proc, _res, refundable_paise = _compute_refund_totals_paise(
            db, store_id=payment.store_id, payment=payment
        )
        if raw_amount > refundable_paise:
            raise ConflictException(
                "Refund webhook amount exceeds remaining refundable payment balance.",
                error_code="REFUND_EXCEEDS_REFUNDABLE_AMOUNT",
            )
        refund = RazorpayRefund(
            store_id=payment.store_id,
            invoice_id=invoice.id,
            payment_id=payment.id,
            customer_id=payment.customer_id,
            razorpay_payment_id=rzp_payment_id,
            razorpay_refund_id=rzp_refund_id,
            amount_paise=raw_amount,
            amount_inr=paise_to_decimal_inr(raw_amount),
            currency="INR",
            status="PENDING",
            speed="normal",
            reason="Gateway-initiated refund",
            initiated_by_user_id=payment.verified_by_user_id or payment.recorded_by_user_id,
            gateway_created_at=_epoch_to_utc(refund_entity.get("created_at")),
        )
        db.add(refund)
        db.flush()
    else:
        if int(refund.amount_paise) != raw_amount or refund.razorpay_payment_id != rzp_payment_id:
            raise ConflictException(
                "Refund webhook payload does not match stored refund record.",
                error_code="WEBHOOK_AMOUNT_MISMATCH",
            )

    now = datetime.now(UTC)
    refund.last_verified_at = now
    if refund.status == "PROCESSED":
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="duplicate_or_stale",
                payment_id=payment.id,
                verification_status=refund.status,
                webhook_event_id=webhook_event_id,
                processing_status="PROCESSED",
            ),
            payment.store_id,
            payment.id,
        )

    if event_type == "refund.processed":
        refund.status = "PROCESSED"
        refund.processed_at = refund.processed_at or now
        db.flush()
        record_refund_debit_entry(
            db,
            store_id=payment.store_id,
            invoice=invoice,
            refund=refund,
            created_by_user_id=refund.initiated_by_user_id,
        )
        outcome = "processed"
    elif event_type == "refund.failed":
        refund.status = "FAILED"
        outcome = "processed"
    else:
        # refund.created / refund.speed_changed: keep PENDING/UNKNOWN
        outcome = "processed" if refund.status in ("PENDING", "UNKNOWN") else "duplicate_or_stale"

    return (
        RazorpayWebhookSummaryData(
            event_type=event_type,
            status=outcome,  # type: ignore[arg-type]
            payment_id=payment.id,
            verification_status=refund.status,
            webhook_event_id=webhook_event_id,
            processing_status="PROCESSED",
        ),
        payment.store_id,
        payment.id,
    )


def handle_dispute_webhook_event(
    db: Session,
    *,
    event_type: str,
    payload: dict[str, Any],
    webhook_event_id: uuid.UUID,
) -> tuple[RazorpayWebhookSummaryData, uuid.UUID | None, uuid.UUID | None]:
    """Idempotently track Razorpay payment.dispute.* webhooks; reverse Udhaar ONLY on lost."""
    nested = payload.get("payload")
    dispute_wrap = nested.get("dispute") if isinstance(nested, dict) else None
    dispute_entity = dispute_wrap.get("entity") if isinstance(dispute_wrap, dict) else None
    if not isinstance(dispute_entity, dict):
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
            ),
            None,
            None,
        )

    rzp_dispute_id = str(dispute_entity.get("id") or "").strip()
    rzp_payment_id = str(dispute_entity.get("payment_id") or "").strip()
    raw_amount = dispute_entity.get("amount")
    raw_currency = str(dispute_entity.get("currency") or "INR").strip().upper()
    if not rzp_dispute_id or not rzp_payment_id:
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
            ),
            None,
            None,
        )
    if raw_currency != "INR":
        raise ConflictException(
            "Dispute webhook currency does not match INR.",
            error_code="WEBHOOK_CURRENCY_MISMATCH",
        )
    if raw_amount is None or isinstance(raw_amount, bool) or not isinstance(raw_amount, int) or raw_amount <= 0:
        raise BadRequestException(
            "Dispute webhook is missing a valid positive integer paise amount.",
            error_code="INVALID_WEBHOOK_AMOUNT",
        )

    payment = db.scalar(
        select(Payment)
        .where(
            Payment.payment_mode == "RAZORPAY",
            Payment.razorpay_payment_id == rzp_payment_id,
        )
        .with_for_update()
    )
    if payment is None:
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
            ),
            None,
            None,
        )

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=payment.store_id)
        .where(Invoice.id == payment.invoice_id)
        .with_for_update()
    )
    if invoice is None:
        return (
            RazorpayWebhookSummaryData(
                event_type=event_type,
                status="ignored",
                payment_id=payment.id,
                webhook_event_id=webhook_event_id,
                processing_status="IGNORED",
            ),
            payment.store_id,
            payment.id,
        )

    raw_status = str(dispute_entity.get("status") or "").strip().lower()
    if not raw_status:
        event_status_map = {
            "payment.dispute.created": "open",
            "payment.dispute.under_review": "under_review",
            "payment.dispute.won": "won",
            "payment.dispute.lost": "lost",
            "payment.dispute.closed": "closed",
        }
        raw_status = event_status_map.get(event_type, "unknown")

    normalized_status = raw_status if raw_status in _KNOWN_DISPUTE_STATUSES else "unknown"
    now = datetime.now(UTC)

    dispute = db.scalar(
        apply_store_scope(select(RazorpayDispute), RazorpayDispute, store_id=payment.store_id)
        .where(RazorpayDispute.razorpay_dispute_id == rzp_dispute_id)
        .with_for_update()
    )
    if dispute is None:
        dispute = RazorpayDispute(
            store_id=payment.store_id,
            invoice_id=invoice.id,
            payment_id=payment.id,
            customer_id=payment.customer_id,
            razorpay_dispute_id=rzp_dispute_id,
            razorpay_payment_id=rzp_payment_id,
            amount_paise=raw_amount,
            amount_inr=paise_to_decimal_inr(raw_amount),
            currency="INR",
            reason_code=str(dispute_entity.get("reason_code") or "").strip()[:100] or None,
            phase=str(dispute_entity.get("phase") or "").strip()[:40] or None,
            status=normalized_status,
            raw_gateway_status=raw_status[:60] if normalized_status == "unknown" else None,
            respond_by=_epoch_to_utc(dispute_entity.get("respond_by")),
            last_event_at=now,
        )
        db.add(dispute)
        db.flush()
        outcome = "processed"
    else:
        if int(dispute.amount_paise) != raw_amount or dispute.razorpay_payment_id != rzp_payment_id:
            raise ConflictException(
                "Dispute webhook payload does not match stored dispute record.",
                error_code="WEBHOOK_AMOUNT_MISMATCH",
            )
        # Never regress terminal dispute outcomes back to open/under_review/unknown.
        if dispute.status in _TERMINAL_DISPUTE_STATUSES and normalized_status != dispute.status:
            return (
                RazorpayWebhookSummaryData(
                    event_type=event_type,
                    status="duplicate_or_stale",
                    payment_id=payment.id,
                    verification_status=dispute.status,
                    webhook_event_id=webhook_event_id,
                    processing_status="PROCESSED",
                ),
                payment.store_id,
                payment.id,
            )
        dispute.status = normalized_status
        dispute.raw_gateway_status = raw_status[:60] if normalized_status == "unknown" else None
        dispute.last_event_at = now
        if dispute_entity.get("respond_by") is not None:
            dispute.respond_by = _epoch_to_utc(dispute_entity.get("respond_by"))
        outcome = "processed"

    if normalized_status in _TERMINAL_DISPUTE_STATUSES:
        dispute.resolved_at = dispute.resolved_at or now

    # ARCH-09: Post CHARGEBACK_DEBIT strictly and idempotently ONLY on confirmed dispute loss.
    if dispute.status == "lost":
        ledger_entry = record_chargeback_debit_entry(
            db,
            store_id=payment.store_id,
            invoice=invoice,
            dispute=dispute,
            created_by_user_id=payment.verified_by_user_id or payment.recorded_by_user_id,
        )
        if ledger_entry is not None and dispute.ledger_entry_id is None:
            db.flush()
            dispute.ledger_entry_id = ledger_entry.id

    return (
        RazorpayWebhookSummaryData(
            event_type=event_type,
            status=outcome,  # type: ignore[arg-type]
            payment_id=payment.id,
            verification_status=dispute.status,
            webhook_event_id=webhook_event_id,
            processing_status="PROCESSED",
        ),
        payment.store_id,
        payment.id,
    )


def list_store_razorpay_disputes(
    db: Session,
    *,
    actor: ActorIdentity,
    status_filter: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> tuple[RazorpayDisputeListData, PaginationMeta]:
    """Return paginated store-scoped Razorpay chargebacks/disputes (shopkeeper-only)."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    clauses = [RazorpayDispute.store_id == store.id]
    if status_filter:
        clauses.append(RazorpayDispute.status == status_filter)

    total_items = int(
        db.scalar(select(func.count()).select_from(RazorpayDispute).where(*clauses)) or 0
    )
    offset = (page - 1) * page_size
    rows = list(
        db.scalars(
            select(RazorpayDispute)
            .where(*clauses)
            .order_by(RazorpayDispute.created_at.desc(), RazorpayDispute.id.desc())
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
    return (
        RazorpayDisputeListData(
            store_id=store.id,
            disputes=[_to_dispute_record(r) for r in rows],
        ),
        meta,
    )
