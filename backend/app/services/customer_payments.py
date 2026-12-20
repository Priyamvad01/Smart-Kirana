"""Read-only & Direct UPI pending-submission services for Customer Payment Interface (Phases 50–51)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import Settings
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
    InvoiceItem,
    Payment,
    RazorpayDispute,
    RazorpayRefund,
)
from app.models.order import Order
from app.models.store_auth import Store
from app.schemas.common import PaginationMeta
from app.schemas.customer_payments import (
    CustomerInvoiceAdjustmentSummaryData,
    CustomerInvoiceItemSummaryData,
    CustomerInvoiceListData,
    CustomerInvoicePaymentInterfaceData,
    CustomerInvoicePaymentRecordData,
    CustomerInvoiceStoreSummaryData,
    CustomerInvoiceSummaryItemData,
    CustomerPaymentMethodData,
    CustomerPaymentStatusLiteral,
    CustomerUnavailablePaymentMethodData,
    CustomerUpiPaymentCreatedData,
    CustomerUpiPaymentSubmitRequest,
)
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_customer,
)

customer_payments_logger = get_logger("customer_payments")

ZERO_MONEY = Decimal("0.00")


def clean_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped if stripped else None


def normalize_idempotency_key(idempotency_key: str | None) -> str | None:
    if idempotency_key is None:
        return None
    stripped = idempotency_key.strip()
    if not stripped:
        return None
    if len(stripped) > 100:
        raise BusinessRuleException(
            "Idempotency-Key cannot exceed 100 characters.",
            error_code="INVALID_IDEMPOTENCY_KEY",
        )
    return stripped


@dataclass(frozen=True)
class InvoiceFinancialSnapshot:
    """Single authoritative Decimal balance snapshot derived from DB invoice, adjustments, and payments."""

    original_total: Decimal
    debit_adjustment_total: Decimal
    credit_adjustment_total: Decimal
    net_payable_total: Decimal
    paid_amount: Decimal
    pending_payment_amount: Decimal
    outstanding_amount: Decimal
    excess_paid_amount: Decimal
    has_excess_payment: bool
    payment_status: CustomerPaymentStatusLiteral


@dataclass(frozen=True)
class RazorpayReservationSnapshot:
    """Authoritative Razorpay pending-reservation balance snapshot for one invoice."""

    financials: InvoiceFinancialSnapshot
    active_razorpay_reserved_amount: Decimal
    available_for_razorpay_amount: Decimal
    expired_candidate_count: int


def is_razorpay_reservation_active(
    *,
    payment_mode: str,
    verification_status: str,
    reservation_expires_at: datetime | None,
    now: datetime,
) -> bool:
    """Return True iff a Razorpay PENDING payment currently reserves invoice balance.

    Legacy PENDING Razorpay rows with ``reservation_expires_at IS NULL`` are
    conservatively treated as active until verified, failed, or manually expired.
    """
    if payment_mode != "RAZORPAY" or verification_status != "PENDING":
        return False
    if reservation_expires_at is None:
        return True
    expires_utc = (
        reservation_expires_at
        if reservation_expires_at.tzinfo is not None
        else reservation_expires_at.replace(tzinfo=UTC)
    )
    now_utc = now if now.tzinfo is not None else now.replace(tzinfo=UTC)
    return expires_utc > now_utc


def compute_razorpay_reservation_snapshot(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
    now: datetime | None = None,
) -> RazorpayReservationSnapshot:
    """Compute outstanding balance minus active unexpired PENDING Razorpay reservations."""
    effective_now = now if now is not None else datetime.now(UTC)
    financials = compute_invoice_financials(db, store_id=store_id, invoice=invoice)
    pending_rzp_rows = list(
        db.execute(
            apply_store_scope(
                select(Payment.amount, Payment.reservation_expires_at),
                Payment,
                store_id=store_id,
            ).where(
                Payment.invoice_id == invoice.id,
                Payment.payment_mode == "RAZORPAY",
                Payment.verification_status == "PENDING",
            )
        ).all()
    )
    active_reserved = ZERO_MONEY
    expired_candidates = 0
    for pay_amount, expires_at in pending_rzp_rows:
        if is_razorpay_reservation_active(
            payment_mode="RAZORPAY",
            verification_status="PENDING",
            reservation_expires_at=expires_at,
            now=effective_now,
        ):
            active_reserved += Decimal(pay_amount).quantize(ZERO_MONEY)
        else:
            expired_candidates += 1

    active_reserved = active_reserved.quantize(ZERO_MONEY)
    available = max(
        ZERO_MONEY,
        (financials.outstanding_amount - active_reserved).quantize(ZERO_MONEY),
    )
    return RazorpayReservationSnapshot(
        financials=financials,
        active_razorpay_reserved_amount=active_reserved,
        available_for_razorpay_amount=available,
        expired_candidate_count=expired_candidates,
    )


def expire_overdue_razorpay_reservations(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice_id: uuid.UUID,
    now: datetime | None = None,
) -> list[Payment]:
    """Idempotently persist overdue PENDING Razorpay orders as EXPIRED under an Invoice lock.

    Caller must hold a ``SELECT ... FOR UPDATE`` lock on the parent Invoice row.
    """
    effective_now = now if now is not None else datetime.now(UTC)
    overdue_payments = list(
        db.scalars(
            apply_store_scope(select(Payment), Payment, store_id=store_id)
            .where(
                Payment.invoice_id == invoice_id,
                Payment.payment_mode == "RAZORPAY",
                Payment.verification_status == "PENDING",
                Payment.reservation_expires_at.is_not(None),
                Payment.reservation_expires_at <= effective_now,
            )
            .order_by(Payment.created_at.asc(), Payment.id.asc())
            .with_for_update()
        )
    )
    for payment in overdue_payments:
        payment.verification_status = "EXPIRED"
        customer_payments_logger.info(
            "Expired overdue Razorpay reservation store=%s invoice_id=%s payment_id=%s order_id=%s amount=%s",
            store_id,
            invoice_id,
            payment.id,
            payment.razorpay_order_id,
            str(payment.amount),
        )
    return overdue_payments


def reconcile_expired_razorpay_reservations(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> int:
    """Safely and idempotently persist EXPIRED status for overdue Razorpay reservations.

    Locks affected invoices in deterministic ascending ID order to avoid deadlocks.
    """
    effective_now = now if now is not None else datetime.now(UTC)
    candidate_stmt = apply_store_scope(
        select(Payment.invoice_id), Payment, store_id=store_id
    ).where(
        Payment.payment_mode == "RAZORPAY",
        Payment.verification_status == "PENDING",
        Payment.reservation_expires_at.is_not(None),
        Payment.reservation_expires_at <= effective_now,
    )
    if invoice_id is not None:
        candidate_stmt = candidate_stmt.where(Payment.invoice_id == invoice_id)

    invoice_ids = sorted(set(db.scalars(candidate_stmt).all()))
    if not invoice_ids:
        return 0

    total_expired = 0
    for inv_id in invoice_ids:
        locked_invoice = db.scalar(
            apply_store_scope(select(Invoice), Invoice, store_id=store_id)
            .where(Invoice.id == inv_id)
            .with_for_update()
        )
        if locked_invoice is None:
            continue
        expired_rows = expire_overdue_razorpay_reservations(
            db,
            store_id=store_id,
            invoice_id=locked_invoice.id,
            now=effective_now,
        )
        total_expired += len(expired_rows)

    if total_expired > 0:
        db.commit()
    else:
        db.rollback()
    return total_expired


def derive_invoice_financial_snapshot(
    *,
    original_total: Decimal,
    adjustment_rows: list[tuple[str, Decimal]],
    payment_rows: list[tuple[str, Decimal]],
    refund_debit_rows: list[Decimal] | tuple[Decimal, ...] = (),
    chargeback_debit_rows: list[Decimal] | tuple[Decimal, ...] = (),
) -> InvoiceFinancialSnapshot:
    """Pure single-source-of-truth Decimal financial formula for one invoice."""
    clean_original = original_total.quantize(ZERO_MONEY)
    debit_adjustment_total = ZERO_MONEY
    credit_adjustment_total = ZERO_MONEY
    for adj_type, adj_amount in adjustment_rows:
        quantized = adj_amount.quantize(ZERO_MONEY)
        if adj_type == "DEBIT":
            debit_adjustment_total += quantized
        elif adj_type == "CREDIT":
            credit_adjustment_total += quantized

    debit_adjustment_total = debit_adjustment_total.quantize(ZERO_MONEY)
    credit_adjustment_total = credit_adjustment_total.quantize(ZERO_MONEY)
    net_payable_total = max(
        ZERO_MONEY,
        (clean_original + debit_adjustment_total - credit_adjustment_total).quantize(
            ZERO_MONEY
        ),
    )

    gross_paid_amount = ZERO_MONEY
    pending_amount = ZERO_MONEY
    for status_val, pay_amount in payment_rows:
        quantized = pay_amount.quantize(ZERO_MONEY)
        if status_val == "VERIFIED":
            gross_paid_amount += quantized
        elif status_val == "PENDING":
            pending_amount += quantized

    refund_debit_total = sum(
        (Decimal(r).quantize(ZERO_MONEY) for r in refund_debit_rows),
        ZERO_MONEY,
    ).quantize(ZERO_MONEY)
    chargeback_debit_total = sum(
        (Decimal(c).quantize(ZERO_MONEY) for c in chargeback_debit_rows),
        ZERO_MONEY,
    ).quantize(ZERO_MONEY)

    # ARCH-09: Completed refunds and lost chargebacks reduce net verified paid amount
    # (re-opening Udhaar outstanding unless paired with an explicit CREDIT Adjustment Note).
    paid_amount = max(
        ZERO_MONEY,
        (gross_paid_amount - refund_debit_total - chargeback_debit_total).quantize(
            ZERO_MONEY
        ),
    )
    pending_amount = pending_amount.quantize(ZERO_MONEY)

    raw_balance = (net_payable_total - paid_amount).quantize(ZERO_MONEY)
    if raw_balance < ZERO_MONEY:
        outstanding_amount = ZERO_MONEY
        excess_paid_amount = (paid_amount - net_payable_total).quantize(ZERO_MONEY)
        has_excess_payment = True
        payment_status: CustomerPaymentStatusLiteral = "EXCESS_PAID"
    else:
        outstanding_amount = raw_balance
        excess_paid_amount = ZERO_MONEY
        has_excess_payment = False
        if outstanding_amount == ZERO_MONEY:
            payment_status = "PAID"
        elif paid_amount > ZERO_MONEY:
            payment_status = "PARTIALLY_PAID"
        elif pending_amount > ZERO_MONEY:
            payment_status = "PENDING_VERIFICATION"
        else:
            payment_status = "UNPAID"

    return InvoiceFinancialSnapshot(
        original_total=clean_original,
        debit_adjustment_total=debit_adjustment_total,
        credit_adjustment_total=credit_adjustment_total,
        net_payable_total=net_payable_total,
        paid_amount=paid_amount,
        pending_payment_amount=pending_amount,
        outstanding_amount=outstanding_amount,
        excess_paid_amount=excess_paid_amount,
        has_excess_payment=has_excess_payment,
        payment_status=payment_status,
    )


def compute_invoice_financials(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
) -> InvoiceFinancialSnapshot:
    """Derive authoritative Decimal totals, adjustments, excess credit, and payment status."""
    adjustment_rows = list(
        db.execute(
            apply_store_scope(
                select(InvoiceAdjustment.adjustment_type, InvoiceAdjustment.amount),
                InvoiceAdjustment,
                store_id=store_id,
            ).where(InvoiceAdjustment.invoice_id == invoice.id)
        ).all()
    )
    payment_rows = list(
        db.execute(
            apply_store_scope(
                select(Payment.verification_status, Payment.amount),
                Payment,
                store_id=store_id,
            ).where(Payment.invoice_id == invoice.id)
        ).all()
    )
    refund_debit_rows = [
        Decimal(a)
        for a in db.scalars(
            apply_store_scope(
                select(RazorpayRefund.amount_inr),
                RazorpayRefund,
                store_id=store_id,
            ).where(
                RazorpayRefund.invoice_id == invoice.id,
                RazorpayRefund.status == "PROCESSED",
            )
        ).all()
    ]
    chargeback_debit_rows = [
        Decimal(a)
        for a in db.scalars(
            apply_store_scope(
                select(RazorpayDispute.amount_inr),
                RazorpayDispute,
                store_id=store_id,
            ).where(
                RazorpayDispute.invoice_id == invoice.id,
                RazorpayDispute.status == "lost",
            )
        ).all()
    ]
    return derive_invoice_financial_snapshot(
        original_total=invoice.original_total,
        adjustment_rows=[(str(t), Decimal(a)) for t, a in adjustment_rows],
        payment_rows=[(str(s), Decimal(a)) for s, a in payment_rows],
        refund_debit_rows=refund_debit_rows,
        chargeback_debit_rows=chargeback_debit_rows,
    )


def compute_batch_invoice_financials(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoices: list[Invoice],
) -> dict[uuid.UUID, InvoiceFinancialSnapshot]:
    """Batch-compute authoritative snapshots for multiple invoices in 2 queries (zero N+1)."""
    if not invoices:
        return {}
    invoice_ids = [inv.id for inv in invoices]
    adj_by_invoice: dict[uuid.UUID, list[tuple[str, Decimal]]] = {
        inv_id: [] for inv_id in invoice_ids
    }
    for inv_id, adj_type, adj_amount in db.execute(
        apply_store_scope(
            select(
                InvoiceAdjustment.invoice_id,
                InvoiceAdjustment.adjustment_type,
                InvoiceAdjustment.amount,
            ),
            InvoiceAdjustment,
            store_id=store_id,
        ).where(InvoiceAdjustment.invoice_id.in_(invoice_ids))
    ).all():
        adj_by_invoice[inv_id].append((str(adj_type), Decimal(adj_amount)))

    pay_by_invoice: dict[uuid.UUID, list[tuple[str, Decimal]]] = {
        inv_id: [] for inv_id in invoice_ids
    }
    for inv_id, status_val, pay_amount in db.execute(
        apply_store_scope(
            select(
                Payment.invoice_id,
                Payment.verification_status,
                Payment.amount,
            ),
            Payment,
            store_id=store_id,
        ).where(Payment.invoice_id.in_(invoice_ids))
    ).all():
        pay_by_invoice[inv_id].append((str(status_val), Decimal(pay_amount)))

    refund_by_invoice: dict[uuid.UUID, list[Decimal]] = {
        inv_id: [] for inv_id in invoice_ids
    }
    for inv_id, ref_amount in db.execute(
        apply_store_scope(
            select(RazorpayRefund.invoice_id, RazorpayRefund.amount_inr),
            RazorpayRefund,
            store_id=store_id,
        ).where(
            RazorpayRefund.invoice_id.in_(invoice_ids),
            RazorpayRefund.status == "PROCESSED",
        )
    ).all():
        refund_by_invoice[inv_id].append(Decimal(ref_amount))

    chargeback_by_invoice: dict[uuid.UUID, list[Decimal]] = {
        inv_id: [] for inv_id in invoice_ids
    }
    for inv_id, disp_amount in db.execute(
        apply_store_scope(
            select(RazorpayDispute.invoice_id, RazorpayDispute.amount_inr),
            RazorpayDispute,
            store_id=store_id,
        ).where(
            RazorpayDispute.invoice_id.in_(invoice_ids),
            RazorpayDispute.status == "lost",
        )
    ).all():
        chargeback_by_invoice[inv_id].append(Decimal(disp_amount))

    return {
        inv.id: derive_invoice_financial_snapshot(
            original_total=inv.original_total,
            adjustment_rows=adj_by_invoice.get(inv.id, []),
            payment_rows=pay_by_invoice.get(inv.id, []),
            refund_debit_rows=refund_by_invoice.get(inv.id, []),
            chargeback_debit_rows=chargeback_by_invoice.get(inv.id, []),
        )
        for inv in invoices
    }


def ensure_upi_reference_unique_in_store(
    db: Session,
    *,
    store_id: uuid.UUID,
    upi_reference: str,
    exclude_payment_id: uuid.UUID | None = None,
) -> None:
    """Reject duplicate UPI references across active PENDING or VERIFIED UPI rows within store_id."""
    stmt = apply_store_scope(select(Payment.id), Payment, store_id=store_id).where(
        Payment.payment_mode == "UPI",
        Payment.upi_reference.is_not(None),
        func.lower(Payment.upi_reference) == upi_reference.lower(),
        Payment.verification_status.in_(("PENDING", "VERIFIED")),
    )
    if exclude_payment_id is not None:
        stmt = stmt.where(Payment.id != exclude_payment_id)
    if db.scalar(stmt) is not None:
        raise ConflictException(
            "This UPI transaction reference has already been submitted or verified.",
            error_code="DUPLICATE_UPI_REFERENCE",
        )


def _resolve_active_customer_and_store(
    db: Session,
    *,
    actor: ActorIdentity,
) -> tuple[Store, uuid.UUID]:
    """Validate active customer ownership and active store scope strictly from JWT actor."""
    if actor.role != "CUSTOMER":
        raise ForbiddenException(
            "Customer role access is required.",
            error_code="INSUFFICIENT_ROLE",
        )
    customer = get_store_scoped_customer(db, actor=actor)
    store = db.scalar(
        select(Store).where(
            Store.id == customer.store_id,
            Store.is_active.is_(True),
        )
    )
    if store is None:
        raise ForbiddenException(
            "Store account is inactive or unavailable.",
            error_code="STORE_INACTIVE",
        )
    return store, customer.id


def _build_payment_methods_context(
    *,
    store: Store,
    settings: Settings,
    outstanding_amount: Decimal,
) -> tuple[list[CustomerPaymentMethodData], list[CustomerUnavailablePaymentMethodData]]:
    """Return strictly backend-configured, zero-fabricated available & unavailable payment options."""
    available: list[CustomerPaymentMethodData] = []
    unavailable: list[CustomerUnavailablePaymentMethodData] = []

    if outstanding_amount <= ZERO_MONEY:
        unavailable.extend(
            [
                CustomerUnavailablePaymentMethodData(
                    method_code="CASH",
                    reason_code="INVOICE_ALREADY_SETTLED",
                ),
                CustomerUnavailablePaymentMethodData(
                    method_code="UPI",
                    reason_code="INVOICE_ALREADY_SETTLED",
                ),
                CustomerUnavailablePaymentMethodData(
                    method_code="RAZORPAY",
                    reason_code="INVOICE_ALREADY_SETTLED",
                ),
            ]
        )
        return available, unavailable

    available.append(
        CustomerPaymentMethodData(
            method_code="CASH",
            execution_mode="OFFLINE_SHOPKEEPER_VERIFIED",
            is_available=True,
            requires_shopkeeper_verification=True,
            is_online_execution_ready=False,
        )
    )

    store_upi_id = clean_optional_text(store.upi_id)
    if store_upi_id is not None:
        available.append(
            CustomerPaymentMethodData(
                method_code="UPI",
                execution_mode="DIRECT_STORE_UPI",
                is_available=True,
                requires_shopkeeper_verification=True,
                is_online_execution_ready=False,
                upi_id=store_upi_id,
                upi_display_name=clean_optional_text(store.upi_display_name)
                or store.name_en,
            )
        )
    else:
        unavailable.append(
            CustomerUnavailablePaymentMethodData(
                method_code="UPI",
                reason_code="STORE_UPI_NOT_CONFIGURED",
            )
        )

    is_razorpay_configured = bool(
        settings.RAZORPAY_ENABLED
        and settings.RAZORPAY_KEY_ID
        and settings.RAZORPAY_KEY_SECRET is not None
        and settings.RAZORPAY_WEBHOOK_SECRET is not None
    )
    if is_razorpay_configured:
        available.append(
            CustomerPaymentMethodData(
                method_code="RAZORPAY",
                execution_mode="ONLINE_GATEWAY",
                is_available=True,
                requires_shopkeeper_verification=False,
                is_online_execution_ready=False,
            )
        )
    else:
        unavailable.append(
            CustomerUnavailablePaymentMethodData(
                method_code="RAZORPAY",
                reason_code="GATEWAY_NOT_CONFIGURED",
            )
        )

    return available, unavailable


def _to_customer_payment_record(payment: Payment) -> CustomerInvoicePaymentRecordData:
    return CustomerInvoicePaymentRecordData(
        payment_id=payment.id,
        invoice_id=payment.invoice_id,
        payment_mode=payment.payment_mode,  # type: ignore[arg-type]
        amount=payment.amount.quantize(ZERO_MONEY),
        verification_status=payment.verification_status,  # type: ignore[arg-type]
        reference=payment.upi_reference or payment.razorpay_payment_id or payment.razorpay_order_id,
        verified_at=payment.verified_at,
        reservation_expires_at=payment.reservation_expires_at,
        created_at=payment.created_at,
    )


def _build_customer_payment_interface_data(
    db: Session,
    *,
    store: Store,
    invoice: Invoice,
    settings: Settings,
) -> CustomerInvoicePaymentInterfaceData:
    order_number: str | None = None
    if invoice.order_id is not None:
        order_number = db.scalar(
            apply_store_scope(select(Order.order_number), Order, store_id=store.id).where(
                Order.id == invoice.order_id
            )
        )

    inv_items = list(
        db.scalars(
            apply_store_scope(select(InvoiceItem), InvoiceItem, store_id=store.id)
            .where(InvoiceItem.invoice_id == invoice.id)
            .order_by(InvoiceItem.created_at.asc(), InvoiceItem.id.asc())
        )
    )

    adjustment_rows = list(
        db.scalars(
            apply_store_scope(
                select(InvoiceAdjustment), InvoiceAdjustment, store_id=store.id
            )
            .where(InvoiceAdjustment.invoice_id == invoice.id)
            .order_by(InvoiceAdjustment.created_at.desc(), InvoiceAdjustment.id.desc())
        )
    )

    payment_history = list(
        db.scalars(
            apply_store_scope(select(Payment), Payment, store_id=store.id)
            .where(Payment.invoice_id == invoice.id)
            .order_by(Payment.created_at.desc(), Payment.id.desc())
        )
    )

    reservation_snapshot = compute_razorpay_reservation_snapshot(
        db, store_id=store.id, invoice=invoice
    )
    financials = reservation_snapshot.financials

    available_methods, unavailable_methods = _build_payment_methods_context(
        store=store,
        settings=settings,
        outstanding_amount=financials.outstanding_amount,
    )

    return CustomerInvoicePaymentInterfaceData(
        invoice_id=invoice.id,
        invoice_number=invoice.invoice_number,
        invoice_source=invoice.invoice_source,  # type: ignore[arg-type]
        store_id=store.id,
        store=CustomerInvoiceStoreSummaryData(
            store_id=store.id,
            name_en=store.name_en,
            name_hi=clean_optional_text(store.name_hi),
            phone_number=clean_optional_text(store.phone_number),
            address_line=clean_optional_text(store.address_line),
            opening_hours=clean_optional_text(store.opening_hours),
        ),
        order_id=invoice.order_id,
        order_number=order_number,
        currency="INR",
        original_total=financials.original_total,
        debit_adjustment_total=financials.debit_adjustment_total,
        credit_adjustment_total=financials.credit_adjustment_total,
        net_payable_total=financials.net_payable_total,
        paid_amount=financials.paid_amount,
        pending_payment_amount=financials.pending_payment_amount,
        reserved_razorpay_amount=reservation_snapshot.active_razorpay_reserved_amount,
        available_for_razorpay_amount=reservation_snapshot.available_for_razorpay_amount,
        outstanding_amount=financials.outstanding_amount,
        excess_paid_amount=financials.excess_paid_amount,
        has_excess_payment=financials.has_excess_payment,
        payment_summary_reliable=True,
        payment_status=financials.payment_status,
        allows_full_payment=financials.outstanding_amount > ZERO_MONEY,
        allows_partial_payment=financials.outstanding_amount > ZERO_MONEY,
        is_immutable=True,
        item_count=len(inv_items),
        items=[
            CustomerInvoiceItemSummaryData(
                invoice_item_id=item.id,
                item_type=item.item_type,  # type: ignore[arg-type]
                description_en=item.description_en,
                description_hi=item.description_hi,
                fulfilled_qty=item.fulfilled_qty,
                unit_label=item.unit_label,
                line_amount=item.line_amount.quantize(ZERO_MONEY),
            )
            for item in inv_items
        ],
        adjustments=[
            CustomerInvoiceAdjustmentSummaryData(
                adjustment_id=adj.id,
                adjustment_number=adj.adjustment_number,
                adjustment_type=adj.adjustment_type,  # type: ignore[arg-type]
                amount=adj.amount.quantize(ZERO_MONEY),
                reason=adj.reason,
                created_at=adj.created_at,
            )
            for adj in adjustment_rows
        ],
        payments=[_to_customer_payment_record(p) for p in payment_history],
        available_payment_methods=available_methods,
        unavailable_payment_methods=unavailable_methods,
        created_at=invoice.created_at,
    )


def list_customer_invoices(
    db: Session,
    *,
    actor: ActorIdentity,
    page: int,
    page_size: int,
) -> tuple[CustomerInvoiceListData, PaginationMeta]:
    """List paginated customer-owned invoices newest-first with authoritative Decimal balances."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)

    base_filter = (
        Invoice.store_id == store.id,
        Invoice.customer_id == customer_id,
        Invoice.is_walkin_cash_generic.is_(False),
    )
    total_items = int(
        db.scalar(select(func.count()).select_from(Invoice).where(*base_filter)) or 0
    )

    offset = (page - 1) * page_size
    invoices = list(
        db.scalars(
            apply_store_scope(select(Invoice), Invoice, store_id=store.id)
            .where(*base_filter)
            .order_by(Invoice.created_at.desc(), Invoice.id.desc())
            .offset(offset)
            .limit(page_size)
        )
    )

    order_ids = [inv.order_id for inv in invoices if inv.order_id is not None]
    order_number_by_id: dict[uuid.UUID, str] = {}
    if order_ids:
        order_rows = db.execute(
            apply_store_scope(
                select(Order.id, Order.order_number), Order, store_id=store.id
            ).where(Order.id.in_(order_ids))
        ).all()
        order_number_by_id = {ord_id: ord_num for ord_id, ord_num in order_rows}

    invoice_ids = [inv.id for inv in invoices]
    item_count_by_invoice: dict[uuid.UUID, int] = {}
    if invoice_ids:
        count_rows = db.execute(
            apply_store_scope(
                select(InvoiceItem.invoice_id, func.count(InvoiceItem.id)),
                InvoiceItem,
                store_id=store.id,
            )
            .where(InvoiceItem.invoice_id.in_(invoice_ids))
            .group_by(InvoiceItem.invoice_id)
        ).all()
        item_count_by_invoice = {inv_id: int(cnt) for inv_id, cnt in count_rows}

    summaries: list[CustomerInvoiceSummaryItemData] = []
    for inv in invoices:
        financials = compute_invoice_financials(db, store_id=store.id, invoice=inv)
        summaries.append(
            CustomerInvoiceSummaryItemData(
                invoice_id=inv.id,
                invoice_number=inv.invoice_number,
                invoice_source=inv.invoice_source,  # type: ignore[arg-type]
                store_id=inv.store_id,
                order_id=inv.order_id,
                order_number=(
                    order_number_by_id.get(inv.order_id)
                    if inv.order_id is not None
                    else None
                ),
                currency="INR",
                original_total=financials.original_total,
                debit_adjustment_total=financials.debit_adjustment_total,
                credit_adjustment_total=financials.credit_adjustment_total,
                net_payable_total=financials.net_payable_total,
                paid_amount=financials.paid_amount,
                pending_payment_amount=financials.pending_payment_amount,
                outstanding_amount=financials.outstanding_amount,
                excess_paid_amount=financials.excess_paid_amount,
                has_excess_payment=financials.has_excess_payment,
                payment_summary_reliable=True,
                payment_status=financials.payment_status,
                item_count=item_count_by_invoice.get(inv.id, 0),
                created_at=inv.created_at,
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
    customer_payments_logger.info(
        "Listed customer invoices store=%s customer=%s page=%d count=%d",
        store.id,
        customer_id,
        page,
        len(summaries),
    )
    return (
        CustomerInvoiceListData(
            store_id=store.id,
            customer_id=customer_id,
            invoices=summaries,
        ),
        meta,
    )


def get_customer_invoice_payment_interface(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    settings: Settings,
) -> CustomerInvoicePaymentInterfaceData:
    """Load authoritative read-only invoice, balance, and payment-method context for one customer invoice."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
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

    data = _build_customer_payment_interface_data(
        db, store=store, invoice=invoice, settings=settings
    )
    customer_payments_logger.info(
        "Loaded customer payment interface store=%s customer=%s invoice_id=%s outstanding=%s methods=%d",
        store.id,
        customer_id,
        invoice.id,
        str(data.outstanding_amount),
        len(data.available_payment_methods),
    )
    return data


def submit_customer_upi_payment_intent(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    payload: CustomerUpiPaymentSubmitRequest,
    settings: Settings,
    idempotency_key: str | None = None,
) -> tuple[CustomerUpiPaymentCreatedData, bool]:
    """Create a PENDING Direct UPI payment claim strictly awaiting independent shopkeeper verification.

    - Never marks the payment VERIFIED and never reduces paid/outstanding balances.
    - Rejects unconfigured store UPI, cancelled invoices, duplicate UTR references, and overpayments.
    - Enforces PostgreSQL row locking and store-scoped idempotency keys.
    """
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    cleaned_key = normalize_idempotency_key(idempotency_key)

    if clean_optional_text(store.upi_id) is None:
        raise BusinessRuleException(
            "Direct Store UPI is not configured for this store.",
            error_code="STORE_UPI_NOT_CONFIGURED",
        )

    invoice = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id)
        .where(
            Invoice.id == invoice_id,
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

    if invoice.order_id is not None:
        is_order_cancelled = db.scalar(
            apply_store_scope(select(Order.is_cancelled), Order, store_id=store.id).where(
                Order.id == invoice.order_id
            )
        )
        if is_order_cancelled:
            raise ConflictException(
                "Cancelled orders cannot accept payments.",
                error_code="ORDER_CANCELLED",
            )

    if cleaned_key is not None:
        existing_idem = db.scalar(
            apply_store_scope(select(Payment), Payment, store_id=store.id).where(
                Payment.idempotency_key == cleaned_key
            )
        )
        if existing_idem is not None:
            if (
                existing_idem.invoice_id != invoice.id
                or existing_idem.customer_id != customer_id
                or existing_idem.payment_mode != "UPI"
                or existing_idem.amount.quantize(ZERO_MONEY) != payload.amount
                or (existing_idem.upi_reference or None) != payload.upi_reference
            ):
                raise ConflictException(
                    "Idempotency-Key was already used with a different payment payload.",
                    error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
                )
            interface_data = _build_customer_payment_interface_data(
                db, store=store, invoice=invoice, settings=settings
            )
            return (
                CustomerUpiPaymentCreatedData(
                    payment=_to_customer_payment_record(existing_idem),
                    payment_interface=interface_data,
                ),
                True,
            )

    financials = compute_invoice_financials(db, store_id=store.id, invoice=invoice)
    if financials.outstanding_amount <= ZERO_MONEY:
        raise ConflictException(
            "This invoice has already been fully paid.",
            error_code="INVOICE_ALREADY_SETTLED",
        )
    if payload.amount > financials.outstanding_amount:
        raise BusinessRuleException(
            "Payment amount cannot exceed the remaining outstanding balance.",
            error_code="PAYMENT_EXCEEDS_OUTSTANDING",
        )

    if payload.upi_reference is not None:
        ensure_upi_reference_unique_in_store(
            db, store_id=store.id, upi_reference=payload.upi_reference
        )

    payment = Payment(
        store_id=store.id,
        invoice_id=invoice.id,
        customer_id=customer_id,
        payment_mode="UPI",
        amount=payload.amount,
        verification_status="PENDING",
        upi_reference=payload.upi_reference,
        razorpay_order_id=None,
        razorpay_payment_id=None,
        razorpay_signature_verified=False,
        idempotency_key=cleaned_key,
        recorded_by_user_id=actor.user_id,
        verified_by_user_id=None,
        verified_at=None,
    )

    try:
        db.add(payment)
        db.commit()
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
                and race_row.customer_id == customer_id
                and race_row.payment_mode == "UPI"
                and race_row.amount.quantize(ZERO_MONEY) == payload.amount
                and (race_row.upi_reference or None) == payload.upi_reference
            ):
                interface_data = _build_customer_payment_interface_data(
                    db, store=store, invoice=invoice, settings=settings
                )
                return (
                    CustomerUpiPaymentCreatedData(
                        payment=_to_customer_payment_record(race_row),
                        payment_interface=interface_data,
                    ),
                    True,
                )
            raise ConflictException(
                "Idempotency-Key conflict while submitting UPI payment.",
                error_code="IDEMPOTENCY_KEY_REUSE_CONFLICT",
            ) from exc
        customer_payments_logger.exception(
            "Database integrity failure during customer UPI submission store=%s invoice_id=%s",
            store.id,
            invoice.id,
        )
        raise
    except SQLAlchemyError:
        db.rollback()
        customer_payments_logger.exception(
            "Database failure during customer UPI submission store=%s invoice_id=%s",
            store.id,
            invoice.id,
        )
        raise

    db.refresh(payment)
    customer_payments_logger.info(
        "Submitted PENDING customer UPI claim store=%s invoice_id=%s payment_id=%s amount=%s",
        store.id,
        invoice.id,
        payment.id,
        str(payment.amount),
    )
    interface_data = _build_customer_payment_interface_data(
        db, store=store, invoice=invoice, settings=settings
    )
    return (
        CustomerUpiPaymentCreatedData(
            payment=_to_customer_payment_record(payment),
            payment_interface=interface_data,
        ),
        False,
    )
