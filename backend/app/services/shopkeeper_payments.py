"""Service layer for Phase 51 Shopkeeper Cash Payment Recording & Direct UPI Verification."""

from datetime import UTC, datetime
from decimal import Decimal
import uuid

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.exceptions import (
    AppException,
    BusinessRuleException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
)
from app.core.logging import get_logger
from app.models.billing import (
    Invoice,
    InvoiceAdjustment,
    InvoiceAdjustmentAuditLog,
    Payment,
)
from app.models.order import Order
from app.schemas.shopkeeper_payments import (
    ShopkeeperCashPaymentCreatedData,
    ShopkeeperCashPaymentCreateRequest,
    ShopkeeperInvoiceAdjustmentCreatedData,
    ShopkeeperInvoiceAdjustmentCreateRequest,
    ShopkeeperInvoiceAdjustmentData,
    ShopkeeperInvoicePaymentsSummaryData,
    ShopkeeperPaymentRecordData,
    ShopkeeperVerifyUpiPaymentData,
    ShopkeeperVerifyUpiPaymentRequest,
)
from app.services.customer_payments import (
    ZERO_MONEY,
    compute_invoice_financials,
    ensure_upi_reference_unique_in_store,
    normalize_idempotency_key,
)
from app.services.fcm_outbox import trigger_outbox_dispatch_async
from app.services.notifications import create_payment_recorded_notification
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)
from app.services.udhaar import (
    record_adjustment_ledger_entry,
    record_payment_credit_entry,
)

shopkeeper_payments_logger = get_logger("shopkeeper_payments")


def _to_shopkeeper_payment_record(payment: Payment) -> ShopkeeperPaymentRecordData:
    return ShopkeeperPaymentRecordData(
        payment_id=payment.id,
        invoice_id=payment.invoice_id,
        customer_id=payment.customer_id,
        store_id=payment.store_id,
        payment_mode=payment.payment_mode,  # type: ignore[arg-type]
        amount=payment.amount.quantize(ZERO_MONEY),
        verification_status=payment.verification_status,  # type: ignore[arg-type]
        reference=payment.upi_reference,
        recorded_by_user_id=payment.recorded_by_user_id,
        verified_by_user_id=payment.verified_by_user_id,
        verified_at=payment.verified_at,
        created_at=payment.created_at,
    )


def _to_shopkeeper_adjustment_data(
    adj: InvoiceAdjustment,
) -> ShopkeeperInvoiceAdjustmentData:
    return ShopkeeperInvoiceAdjustmentData(
        adjustment_id=adj.id,
        invoice_id=adj.invoice_id,
        store_id=adj.store_id,
        adjustment_number=adj.adjustment_number,
        adjustment_type=adj.adjustment_type,  # type: ignore[arg-type]
        amount=adj.amount.quantize(ZERO_MONEY),
        reason=adj.reason,
        is_walkin_cash_generic=adj.is_walkin_cash_generic,
        created_by_user_id=adj.created_by_user_id,
        created_at=adj.created_at,
    )


def _build_shopkeeper_invoice_payments_summary(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
) -> ShopkeeperInvoicePaymentsSummaryData:
    order_number: str | None = None
    if invoice.order_id is not None:
        order_number = db.scalar(
            apply_store_scope(select(Order.order_number), Order, store_id=store_id).where(
                Order.id == invoice.order_id
            )
        )

    adjustment_rows = list(
        db.scalars(
            apply_store_scope(
                select(InvoiceAdjustment), InvoiceAdjustment, store_id=store_id
            )
            .where(InvoiceAdjustment.invoice_id == invoice.id)
            .order_by(InvoiceAdjustment.created_at.desc(), InvoiceAdjustment.id.desc())
        )
    )

    payment_rows = list(
        db.scalars(
            apply_store_scope(select(Payment), Payment, store_id=store_id)
            .where(Payment.invoice_id == invoice.id)
            .order_by(Payment.created_at.desc(), Payment.id.desc())
        )
    )

    financials = compute_invoice_financials(db, store_id=store_id, invoice=invoice)

    return ShopkeeperInvoicePaymentsSummaryData(
        invoice_id=invoice.id,
        invoice_number=invoice.invoice_number,
        invoice_source=invoice.invoice_source,  # type: ignore[arg-type]
        store_id=invoice.store_id,
        order_id=invoice.order_id,
        order_number=order_number,
        currency="INR",
        is_walkin_cash_generic=invoice.is_walkin_cash_generic,
        original_total=financials.original_total,
        debit_adjustment_total=financials.debit_adjustment_total,
        credit_adjustment_total=financials.credit_adjustment_total,
        net_payable_total=financials.net_payable_total,
        paid_amount=financials.paid_amount,
        pending_payment_amount=financials.pending_payment_amount,
        outstanding_amount=financials.outstanding_amount,
        excess_paid_amount=financials.excess_paid_amount,
        has_excess_payment=financials.has_excess_payment,
        payment_status=financials.payment_status,
        is_immutable=True,
        adjustments=[_to_shopkeeper_adjustment_data(adj) for adj in adjustment_rows],
        payments=[_to_shopkeeper_payment_record(p) for p in payment_rows],
    )


def _ensure_invoice_not_cancelled(
    db: Session, *, store_id: uuid.UUID, invoice: Invoice
) -> None:
    if invoice.order_id is None:
        return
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


def get_shopkeeper_invoice_payments(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
) -> ShopkeeperInvoicePaymentsSummaryData:
    """Return authoritative store-scoped invoice balance and chronological payment history."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
            Invoice.id == invoice_id
        )
    )
    if invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    return _build_shopkeeper_invoice_payments_summary(
        db, store_id=store.id, invoice=invoice
    )


def record_shopkeeper_cash_payment(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    payload: ShopkeeperCashPaymentCreateRequest,
    idempotency_key: str | None = None,
) -> tuple[ShopkeeperCashPaymentCreatedData, bool]:
    """Atomically record a shopkeeper-verified Cash payment (full or partial) against one invoice.

    - Acquires SELECT ... FOR UPDATE on the target Invoice row to prevent concurrent overpayments.
    - Enforces idempotency via UNIQUE (store_id, idempotency_key).
    - Leaves immutable original Invoice & InvoiceItems untouched.
    """
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    cleaned_key = normalize_idempotency_key(idempotency_key)

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id)
        .where(Invoice.id == invoice_id)
        .with_for_update()
    )
    if invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    _ensure_invoice_not_cancelled(db, store_id=store.id, invoice=invoice)

    if cleaned_key is not None:
        existing_idem = db.scalar(
            apply_store_scope(select(Payment), Payment, store_id=store.id).where(
                Payment.idempotency_key == cleaned_key
            )
        )
        if existing_idem is not None:
            if (
                existing_idem.invoice_id != invoice.id
                or existing_idem.payment_mode != "CASH"
                or existing_idem.amount.quantize(ZERO_MONEY) != payload.amount
                or (existing_idem.upi_reference or None) != payload.notes
            ):
                raise ConflictException(
                    "Idempotency-Key was already used with a different cash payment payload.",
                    error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
                )
            summary = _build_shopkeeper_invoice_payments_summary(
                db, store_id=store.id, invoice=invoice
            )
            return (
                ShopkeeperCashPaymentCreatedData(
                    recorded_payment=_to_shopkeeper_payment_record(existing_idem),
                    summary=summary,
                ),
                True,
            )

    financials = compute_invoice_financials(db, store_id=store.id, invoice=invoice)
    if financials.outstanding_amount <= ZERO_MONEY:
        raise ConflictException(
            "This invoice is already fully settled.",
            error_code="INVOICE_ALREADY_SETTLED",
        )
    if payload.amount > financials.outstanding_amount:
        raise BusinessRuleException(
            "Cash payment amount cannot exceed the current outstanding invoice balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )
    if invoice.is_walkin_cash_generic and payload.amount != financials.outstanding_amount:
        raise BusinessRuleException(
            "Anonymous walk-in invoices require 100% immediate full Cash payment.",
            error_code="WALKIN_FULL_CASH_REQUIRED",
        )

    verified_now = datetime.now(UTC)
    payment = Payment(
        store_id=store.id,
        invoice_id=invoice.id,
        customer_id=invoice.customer_id,
        payment_mode="CASH",
        amount=payload.amount,
        verification_status="VERIFIED",
        upi_reference=payload.notes,
        razorpay_order_id=None,
        razorpay_payment_id=None,
        razorpay_signature_verified=False,
        idempotency_key=cleaned_key,
        recorded_by_user_id=actor.user_id,
        verified_by_user_id=actor.user_id,
        verified_at=verified_now,
    )

    try:
        db.add(payment)
        db.flush()
        record_payment_credit_entry(
            db,
            store_id=store.id,
            invoice=invoice,
            payment=payment,
            verified_by_user_id=actor.user_id,
        )
        create_payment_recorded_notification(
            db,
            store_id=store.id,
            invoice=invoice,
            payment=payment,
        )
        db.commit()
        trigger_outbox_dispatch_async()
    except AppException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        if cleaned_key is not None:
            race_row = db.scalar(
                apply_store_scope(select(Payment), Payment, store_id=store.id).where(
                    Payment.idempotency_key == cleaned_key
                )
            )
            if (
                race_row is not None
                and race_row.invoice_id == invoice.id
                and race_row.payment_mode == "CASH"
                and race_row.amount.quantize(ZERO_MONEY) == payload.amount
                and (race_row.upi_reference or None) == payload.notes
            ):
                summary = _build_shopkeeper_invoice_payments_summary(
                    db, store_id=store.id, invoice=invoice
                )
                return (
                    ShopkeeperCashPaymentCreatedData(
                        recorded_payment=_to_shopkeeper_payment_record(race_row),
                        summary=summary,
                    ),
                    True,
                )
            raise ConflictException(
                "Idempotency-Key conflict while recording cash payment.",
                error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
            ) from exc
        shopkeeper_payments_logger.exception(
            "Database integrity failure during cash recording store=%s invoice_id=%s",
            store.id,
            invoice.id,
        )
        raise
    except SQLAlchemyError:
        db.rollback()
        shopkeeper_payments_logger.exception(
            "Database failure during cash recording store=%s invoice_id=%s",
            store.id,
            invoice.id,
        )
        raise

    db.refresh(payment)
    shopkeeper_payments_logger.info(
        "Recorded VERIFIED cash payment store=%s invoice_id=%s payment_id=%s amount=%s user=%s",
        store.id,
        invoice.id,
        payment.id,
        str(payment.amount),
        actor.user_id,
    )
    summary = _build_shopkeeper_invoice_payments_summary(
        db, store_id=store.id, invoice=invoice
    )
    return (
        ShopkeeperCashPaymentCreatedData(
            recorded_payment=_to_shopkeeper_payment_record(payment),
            summary=summary,
        ),
        False,
    )


def verify_shopkeeper_upi_payment(
    db: Session,
    *,
    actor: ActorIdentity,
    payment_id: uuid.UUID,
    payload: ShopkeeperVerifyUpiPaymentRequest,
    idempotency_key: str | None = None,
) -> ShopkeeperVerifyUpiPaymentData:
    """Verify or reject a PENDING Direct UPI payment after independent shopkeeper bank/app check."""
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    normalize_idempotency_key(idempotency_key)

    payment = db.scalar(
        apply_store_scope(select(Payment), Payment, store_id=store.id)
        .where(Payment.id == payment_id)
        .with_for_update()
    )
    if payment is None:
        raise NotFoundException(
            "Payment was not found.",
            error_code="PAYMENT_NOT_FOUND",
        )

    if payment.payment_mode != "UPI":
        raise BusinessRuleException(
            "Only UPI payments can be verified through this endpoint.",
            error_code="INVALID_PAYMENT_MODE",
        )

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id)
        .where(Invoice.id == payment.invoice_id)
        .with_for_update()
    )
    if invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    _ensure_invoice_not_cancelled(db, store_id=store.id, invoice=invoice)

    # Idempotency & conflict guards for already-finalized payments.
    if payment.verification_status == "VERIFIED":
        if payload.decision == "REJECTED":
            raise ConflictException(
                "An already verified UPI payment cannot be rejected.",
                error_code="PAYMENT_ALREADY_VERIFIED",
            )
        if (
            payload.upi_reference is not None
            and payment.upi_reference is not None
            and payload.upi_reference.lower() != payment.upi_reference.lower()
        ):
            raise ConflictException(
                "Payment is already verified with a different UPI reference.",
                error_code="PAYMENT_ALREADY_VERIFIED",
            )
        summary = _build_shopkeeper_invoice_payments_summary(
            db, store_id=store.id, invoice=invoice
        )
        return ShopkeeperVerifyUpiPaymentData(
            payment=_to_shopkeeper_payment_record(payment),
            summary=summary,
        )

    if payment.verification_status in ("REJECTED", "FAILED"):
        if payload.decision == "VERIFIED":
            raise ConflictException(
                "A rejected or failed UPI payment cannot be marked verified.",
                error_code="PAYMENT_ALREADY_FINALIZED",
            )
        summary = _build_shopkeeper_invoice_payments_summary(
            db, store_id=store.id, invoice=invoice
        )
        return ShopkeeperVerifyUpiPaymentData(
            payment=_to_shopkeeper_payment_record(payment),
            summary=summary,
        )

    # Transition from PENDING -> VERIFIED or PENDING -> REJECTED.
    if payload.decision == "VERIFIED":
        if (
            payment.upi_reference is not None
            and payload.upi_reference is not None
            and payment.upi_reference.lower() != payload.upi_reference.lower()
        ):
            raise BusinessRuleException(
                "Entered UPI reference does not match the customer-submitted UPI reference.",
                error_code="UPI_REFERENCE_MISMATCH",
            )

        effective_ref = payload.upi_reference or payment.upi_reference
        if effective_ref is None:
            raise BusinessRuleException(
                "A valid UPI transaction reference is required to verify payment receipt.",
                error_code="UPI_REFERENCE_REQUIRED",
            )

        ensure_upi_reference_unique_in_store(
            db,
            store_id=store.id,
            upi_reference=effective_ref,
            exclude_payment_id=payment.id,
        )

        financials = compute_invoice_financials(db, store_id=store.id, invoice=invoice)
        if financials.outstanding_amount <= ZERO_MONEY:
            raise ConflictException(
                "This invoice is already fully settled.",
                error_code="INVOICE_ALREADY_SETTLED",
            )
        if payment.amount.quantize(ZERO_MONEY) > financials.outstanding_amount:
            raise BusinessRuleException(
                "UPI payment amount exceeds the remaining outstanding invoice balance.",
                error_code="PAYMENT_EXCEEDS_OUTSTANDING",
            )

        payment.verification_status = "VERIFIED"
        payment.upi_reference = effective_ref
        payment.verified_by_user_id = actor.user_id
        payment.verified_at = datetime.now(UTC)
    else:
        payment.verification_status = "REJECTED"
        payment.verified_by_user_id = actor.user_id
        payment.verified_at = datetime.now(UTC)

    try:
        if payload.decision == "VERIFIED":
            db.flush()
            record_payment_credit_entry(
                db,
                store_id=store.id,
                invoice=invoice,
                payment=payment,
                verified_by_user_id=actor.user_id,
            )
            create_payment_recorded_notification(
                db,
                store_id=store.id,
                invoice=invoice,
                payment=payment,
            )
        db.commit()
        if payload.decision == "VERIFIED":
            trigger_outbox_dispatch_async()
    except SQLAlchemyError:
        db.rollback()
        shopkeeper_payments_logger.exception(
            "Database failure verifying UPI payment store=%s payment_id=%s",
            store.id,
            payment.id,
        )
        raise

    db.refresh(payment)
    shopkeeper_payments_logger.info(
        "Updated UPI payment status store=%s invoice_id=%s payment_id=%s status=%s verified_by=%s",
        store.id,
        invoice.id,
        payment.id,
        payment.verification_status,
        actor.user_id,
    )
    summary = _build_shopkeeper_invoice_payments_summary(
        db, store_id=store.id, invoice=invoice
    )
    return ShopkeeperVerifyUpiPaymentData(
        payment=_to_shopkeeper_payment_record(payment),
        summary=summary,
    )


def create_shopkeeper_invoice_adjustment(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    payload: ShopkeeperInvoiceAdjustmentCreateRequest,
    idempotency_key: str | None = None,
) -> tuple[ShopkeeperInvoiceAdjustmentCreatedData, bool]:
    """Issue a Credit/Debit Adjustment Note atomically and recalculate remaining invoice balance.

    - Locks the target Invoice row (FOR UPDATE) to prevent concurrent adjustment/payment races.
    - Never modifies Invoice, InvoiceItem, or Payment rows, and posts ADJUSTMENT_CREDIT/ADJUSTMENT_DEBIT Udhaar ledger entries for eligible registered customers.
    - Records an immutable InvoiceAdjustmentAuditLog with previous/new net payable snapshots.
    """
    if actor.role != "SHOPKEEPER":
        raise ForbiddenException(
            "Shopkeeper role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )

    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    cleaned_key = normalize_idempotency_key(idempotency_key)

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id)
        .where(Invoice.id == invoice_id)
        .with_for_update()
    )
    if invoice is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )

    _ensure_invoice_not_cancelled(db, store_id=store.id, invoice=invoice)

    if cleaned_key is not None:
        existing_audit = db.scalar(
            apply_store_scope(
                select(InvoiceAdjustmentAuditLog),
                InvoiceAdjustmentAuditLog,
                store_id=store.id,
            ).where(
                InvoiceAdjustmentAuditLog.metadata_json["idempotency_key"].astext
                == cleaned_key
            )
        )
        if existing_audit is not None:
            existing_adj = db.scalar(
                apply_store_scope(
                    select(InvoiceAdjustment), InvoiceAdjustment, store_id=store.id
                ).where(InvoiceAdjustment.id == existing_audit.adjustment_id)
            )
            if (
                existing_adj is None
                or existing_adj.invoice_id != invoice.id
                or existing_adj.adjustment_type != payload.adjustment_type
                or existing_adj.amount.quantize(ZERO_MONEY) != payload.amount
                or existing_adj.reason != payload.reason
            ):
                raise ConflictException(
                    "Idempotency-Key was already used with a different adjustment payload.",
                    error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
                )
            summary = _build_shopkeeper_invoice_payments_summary(
                db, store_id=store.id, invoice=invoice
            )
            return (
                ShopkeeperInvoiceAdjustmentCreatedData(
                    adjustment=_to_shopkeeper_adjustment_data(existing_adj),
                    summary=summary,
                ),
                True,
            )

    current = compute_invoice_financials(db, store_id=store.id, invoice=invoice)
    previous_net_payable = current.net_payable_total
    if payload.adjustment_type == "CREDIT":
        new_net_payable = (previous_net_payable - payload.amount).quantize(ZERO_MONEY)
        if new_net_payable < ZERO_MONEY:
            raise BusinessRuleException(
                "Credit adjustment amount cannot reduce net payable amount below 0.00.",
                error_code="CREDIT_EXCEEDS_NET_PAYABLE",
            )
    else:
        new_net_payable = (previous_net_payable + payload.amount).quantize(ZERO_MONEY)

    try:
        seq_val = db.execute(text("SELECT nextval('seq_adjustment_number')")).scalar_one()
        adjustment_number = f"ADJ-{int(seq_val):06d}"

        adjustment = InvoiceAdjustment(
            store_id=store.id,
            invoice_id=invoice.id,
            adjustment_number=adjustment_number,
            adjustment_type=payload.adjustment_type,
            amount=payload.amount,
            reason=payload.reason,
            is_walkin_cash_generic=invoice.is_walkin_cash_generic,
            created_by_user_id=actor.user_id,
        )
        db.add(adjustment)
        db.flush()

        audit_metadata: dict[str, str | bool] = {
            "adjustment_type": payload.adjustment_type,
            "is_walkin_cash_generic": invoice.is_walkin_cash_generic,
        }
        if cleaned_key is not None:
            audit_metadata["idempotency_key"] = cleaned_key

        audit_log = InvoiceAdjustmentAuditLog(
            store_id=store.id,
            invoice_id=invoice.id,
            adjustment_id=adjustment.id,
            action="ADJUSTMENT_CREATED",
            actor_user_id=actor.user_id,
            previous_net_payable=previous_net_payable,
            new_net_payable=new_net_payable,
            adjustment_amount=payload.amount,
            reason_snapshot=payload.reason,
            metadata_json=audit_metadata,
        )
        db.add(audit_log)
        record_adjustment_ledger_entry(
            db,
            store_id=store.id,
            invoice=invoice,
            adjustment=adjustment,
            created_by_user_id=actor.user_id,
        )
        db.commit()
    except AppException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        shopkeeper_payments_logger.exception(
            "Database integrity failure during invoice adjustment store=%s invoice_id=%s",
            store.id,
            invoice.id,
        )
        raise ConflictException(
            "Conflicting invoice adjustment request; please retry safely.",
            error_code="ADJUSTMENT_CONFLICT",
        ) from exc
    except SQLAlchemyError:
        db.rollback()
        shopkeeper_payments_logger.exception(
            "Database failure during invoice adjustment store=%s invoice_id=%s",
            store.id,
            invoice.id,
        )
        raise

    db.refresh(adjustment)
    shopkeeper_payments_logger.info(
        "Created %s adjustment %s amount=%s prev_net=%s new_net=%s store=%s invoice=%s",
        adjustment.adjustment_type,
        adjustment.adjustment_number,
        str(adjustment.amount),
        str(previous_net_payable),
        str(new_net_payable),
        store.id,
        invoice.id,
    )
    summary = _build_shopkeeper_invoice_payments_summary(
        db, store_id=store.id, invoice=invoice
    )
    return (
        ShopkeeperInvoiceAdjustmentCreatedData(
            adjustment=_to_shopkeeper_adjustment_data(adjustment),
            summary=summary,
        ),
        False,
    )
