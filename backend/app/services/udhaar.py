"""Append-only Customer-Wise Udhaar Ledger posting & query services (Phase 54)."""

from datetime import datetime
from decimal import Decimal
import uuid

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.exceptions import NotFoundException
from app.core.logging import get_logger
from app.models.billing import (
    Invoice,
    InvoiceAdjustment,
    Payment,
    RazorpayDispute,
    RazorpayRefund,
    UdhaarLedgerEntry,
)
from app.models.catalog import Customer
from app.models.order import Order
from app.schemas.common import PaginationMeta
from app.schemas.customer_payments import (
    CustomerInvoiceAdjustmentSummaryData,
    CustomerInvoicePaymentRecordData,
)
from app.schemas.payment_history import UdhaarCustomerStatusFilterLiteral
from app.schemas.udhaar import (
    CustomerUdhaarEntriesListData,
    CustomerUdhaarInvoicesListData,
    CustomerUdhaarSummaryData,
    ShopkeeperCustomerUdhaarEntriesListData,
    ShopkeeperCustomerUdhaarInvoicesListData,
    ShopkeeperCustomerUdhaarSummaryItemData,
    ShopkeeperUdhaarDashboardData,
    UdhaarCustomerInvoiceDetailData,
    UdhaarLedgerEntryData,
)
from app.services.customer_payments import (
    ZERO_MONEY,
    _resolve_active_customer_and_store,
    compute_batch_invoice_financials,
    compute_invoice_financials,
)
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)

udhaar_logger = get_logger("udhaar")


def _is_registered_udhaar_eligible(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
) -> bool:
    """Generic Walk-in Cash Customer and walk-in invoices are strictly excluded from Udhaar."""
    if invoice.is_walkin_cash_generic:
        return False
    is_cust_generic = db.scalar(
        apply_store_scope(
            select(Customer.is_walkin_cash_generic), Customer, store_id=store_id
        ).where(Customer.id == invoice.customer_id)
    )
    return not bool(is_cust_generic)


def record_invoice_debit_entry(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
    created_by_user_id: uuid.UUID | None,
) -> UdhaarLedgerEntry | None:
    """Idempotently post INVOICE_DEBIT inside caller transaction for registered positive invoices."""
    debit_amount = invoice.original_total.quantize(ZERO_MONEY)
    if debit_amount <= ZERO_MONEY or not _is_registered_udhaar_eligible(
        db, store_id=store_id, invoice=invoice
    ):
        return None

    existing = db.scalar(
        apply_store_scope(select(UdhaarLedgerEntry), UdhaarLedgerEntry, store_id=store_id).where(
            UdhaarLedgerEntry.reference_type == "INVOICE",
            UdhaarLedgerEntry.reference_id == invoice.id,
            UdhaarLedgerEntry.entry_type == "INVOICE_DEBIT",
        )
    )
    if existing is not None:
        return existing

    entry = UdhaarLedgerEntry(
        store_id=store_id,
        customer_id=invoice.customer_id,
        invoice_id=invoice.id,
        entry_type="INVOICE_DEBIT",
        reference_type="INVOICE",
        reference_id=invoice.id,
        debit_amount=debit_amount,
        credit_amount=ZERO_MONEY,
        created_by_user_id=created_by_user_id,
    )
    db.add(entry)
    return entry


def record_payment_credit_entry(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
    payment: Payment,
    verified_by_user_id: uuid.UUID | None,
) -> UdhaarLedgerEntry | None:
    """Idempotently post PAYMENT_CREDIT ONLY when payment is VERIFIED on a registered invoice."""
    if payment.verification_status != "VERIFIED":
        return None
    credit_amount = payment.amount.quantize(ZERO_MONEY)
    if credit_amount <= ZERO_MONEY or not _is_registered_udhaar_eligible(
        db, store_id=store_id, invoice=invoice
    ):
        return None

    existing = db.scalar(
        apply_store_scope(select(UdhaarLedgerEntry), UdhaarLedgerEntry, store_id=store_id).where(
            UdhaarLedgerEntry.reference_type == "PAYMENT",
            UdhaarLedgerEntry.reference_id == payment.id,
            UdhaarLedgerEntry.entry_type == "PAYMENT_CREDIT",
        )
    )
    if existing is not None:
        return existing

    entry = UdhaarLedgerEntry(
        store_id=store_id,
        customer_id=invoice.customer_id,
        invoice_id=invoice.id,
        entry_type="PAYMENT_CREDIT",
        reference_type="PAYMENT",
        reference_id=payment.id,
        debit_amount=ZERO_MONEY,
        credit_amount=credit_amount,
        created_by_user_id=verified_by_user_id,
    )
    db.add(entry)
    return entry


def record_adjustment_ledger_entry(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
    adjustment: InvoiceAdjustment,
    created_by_user_id: uuid.UUID | None,
) -> UdhaarLedgerEntry | None:
    """Idempotently post ADJUSTMENT_CREDIT or ADJUSTMENT_DEBIT for registered invoices."""
    adj_amount = adjustment.amount.quantize(ZERO_MONEY)
    if (
        adj_amount <= ZERO_MONEY
        or adjustment.is_walkin_cash_generic
        or not _is_registered_udhaar_eligible(db, store_id=store_id, invoice=invoice)
    ):
        return None

    entry_type = (
        "ADJUSTMENT_CREDIT"
        if adjustment.adjustment_type == "CREDIT"
        else "ADJUSTMENT_DEBIT"
    )
    existing = db.scalar(
        apply_store_scope(select(UdhaarLedgerEntry), UdhaarLedgerEntry, store_id=store_id).where(
            UdhaarLedgerEntry.reference_type == "ADJUSTMENT",
            UdhaarLedgerEntry.reference_id == adjustment.id,
            UdhaarLedgerEntry.entry_type == entry_type,
        )
    )
    if existing is not None:
        return existing

    entry = UdhaarLedgerEntry(
        store_id=store_id,
        customer_id=invoice.customer_id,
        invoice_id=invoice.id,
        entry_type=entry_type,
        reference_type="ADJUSTMENT",
        reference_id=adjustment.id,
        debit_amount=adj_amount if entry_type == "ADJUSTMENT_DEBIT" else ZERO_MONEY,
        credit_amount=adj_amount if entry_type == "ADJUSTMENT_CREDIT" else ZERO_MONEY,
        created_by_user_id=created_by_user_id,
    )
    db.add(entry)
    return entry


def record_refund_debit_entry(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
    refund: RazorpayRefund,
    created_by_user_id: uuid.UUID | None,
) -> UdhaarLedgerEntry | None:
    """Idempotently post REFUND_DEBIT ONLY when a Razorpay refund is PROCESSED."""
    if refund.status != "PROCESSED":
        return None
    debit_amount = refund.amount_inr.quantize(ZERO_MONEY)
    if debit_amount <= ZERO_MONEY or not _is_registered_udhaar_eligible(
        db, store_id=store_id, invoice=invoice
    ):
        return None

    existing = db.scalar(
        apply_store_scope(select(UdhaarLedgerEntry), UdhaarLedgerEntry, store_id=store_id).where(
            UdhaarLedgerEntry.reference_type == "REFUND",
            UdhaarLedgerEntry.reference_id == refund.id,
            UdhaarLedgerEntry.entry_type == "REFUND_DEBIT",
        )
    )
    if existing is not None:
        return existing

    entry = UdhaarLedgerEntry(
        store_id=store_id,
        customer_id=invoice.customer_id,
        invoice_id=invoice.id,
        entry_type="REFUND_DEBIT",
        reference_type="REFUND",
        reference_id=refund.id,
        debit_amount=debit_amount,
        credit_amount=ZERO_MONEY,
        created_by_user_id=created_by_user_id,
    )
    db.add(entry)
    return entry


def record_chargeback_debit_entry(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoice: Invoice,
    dispute: RazorpayDispute,
    created_by_user_id: uuid.UUID | None,
) -> UdhaarLedgerEntry | None:
    """Idempotently post CHARGEBACK_DEBIT ONLY when a Razorpay dispute is confirmed lost."""
    if dispute.status != "lost":
        return None
    debit_amount = dispute.amount_inr.quantize(ZERO_MONEY)
    if debit_amount <= ZERO_MONEY or not _is_registered_udhaar_eligible(
        db, store_id=store_id, invoice=invoice
    ):
        return None

    existing = db.scalar(
        apply_store_scope(select(UdhaarLedgerEntry), UdhaarLedgerEntry, store_id=store_id).where(
            UdhaarLedgerEntry.reference_type == "DISPUTE",
            UdhaarLedgerEntry.reference_id == dispute.id,
            UdhaarLedgerEntry.entry_type == "CHARGEBACK_DEBIT",
        )
    )
    if existing is not None:
        return existing

    entry = UdhaarLedgerEntry(
        store_id=store_id,
        customer_id=invoice.customer_id,
        invoice_id=invoice.id,
        entry_type="CHARGEBACK_DEBIT",
        reference_type="DISPUTE",
        reference_id=dispute.id,
        debit_amount=debit_amount,
        credit_amount=ZERO_MONEY,
        created_by_user_id=created_by_user_id,
    )
    db.add(entry)
    return entry


def _compute_customer_udhaar_metrics(
    db: Session,
    *,
    store_id: uuid.UUID,
    customer: Customer,
) -> ShopkeeperCustomerUdhaarSummaryItemData:
    """Compute authoritative invoice-reconciled Udhaar summary for one registered customer."""
    customer_invoices = list(
        db.scalars(
            apply_store_scope(select(Invoice), Invoice, store_id=store_id).where(
                Invoice.customer_id == customer.id,
                Invoice.is_walkin_cash_generic.is_(False),
            )
        )
    )

    total_outstanding = ZERO_MONEY
    total_excess_credit = ZERO_MONEY
    total_verified_payments = ZERO_MONEY
    pending_payment_amount = ZERO_MONEY
    outstanding_invoice_count = 0

    snapshots = compute_batch_invoice_financials(
        db, store_id=store_id, invoices=customer_invoices
    )
    for inv in customer_invoices:
        fin = snapshots[inv.id]
        total_outstanding += fin.outstanding_amount
        if fin.outstanding_amount > ZERO_MONEY:
            outstanding_invoice_count += 1
        total_excess_credit += fin.excess_paid_amount
        total_verified_payments += fin.paid_amount
        pending_payment_amount += fin.pending_payment_amount

    total_outstanding = total_outstanding.quantize(ZERO_MONEY)
    total_excess_credit = total_excess_credit.quantize(ZERO_MONEY)
    total_verified_payments = total_verified_payments.quantize(ZERO_MONEY)
    pending_payment_amount = pending_payment_amount.quantize(ZERO_MONEY)

    ledger_agg = db.execute(
        apply_store_scope(
            select(
                func.coalesce(func.sum(UdhaarLedgerEntry.debit_amount), ZERO_MONEY),
                func.coalesce(func.sum(UdhaarLedgerEntry.credit_amount), ZERO_MONEY),
                func.max(UdhaarLedgerEntry.created_at),
            ),
            UdhaarLedgerEntry,
            store_id=store_id,
        ).where(UdhaarLedgerEntry.customer_id == customer.id)
    ).one()

    total_debits = Decimal(ledger_agg[0]).quantize(ZERO_MONEY)
    total_credits = Decimal(ledger_agg[1]).quantize(ZERO_MONEY)
    latest_ledger_at: datetime | None = ledger_agg[2]

    latest_inv_at = db.scalar(
        apply_store_scope(select(func.max(Invoice.created_at)), Invoice, store_id=store_id).where(
            Invoice.customer_id == customer.id, Invoice.is_walkin_cash_generic.is_(False)
        )
    )
    latest_pay_at = db.scalar(
        apply_store_scope(select(func.max(Payment.created_at)), Payment, store_id=store_id).where(
            Payment.customer_id == customer.id
        )
    )
    activity_candidates = [
        ts for ts in (latest_ledger_at, latest_inv_at, latest_pay_at) if ts is not None
    ]
    latest_activity_at = max(activity_candidates) if activity_candidates else None

    expected_net = (total_outstanding - total_excess_credit).quantize(ZERO_MONEY)
    ledger_net = (total_debits - total_credits).quantize(ZERO_MONEY)

    return ShopkeeperCustomerUdhaarSummaryItemData(
        customer_id=customer.id,
        customer_name=customer.full_name,
        mobile_number=customer.mobile_number or "",
        total_outstanding_udhaar=total_outstanding,
        outstanding_invoice_count=outstanding_invoice_count,
        total_invoice_count=len(customer_invoices),
        total_excess_credit=total_excess_credit,
        total_debit_entries=total_debits,
        total_credit_entries=total_credits,
        total_verified_payments=total_verified_payments,
        pending_payment_amount=pending_payment_amount,
        latest_activity_at=latest_activity_at,
        ledger_reconciled=(expected_net == ledger_net),
    )


def _compute_batch_customer_udhaar_metrics(
    db: Session,
    *,
    store_id: uuid.UUID,
    customers: list[Customer],
) -> list[ShopkeeperCustomerUdhaarSummaryItemData]:
    """Batch-compute authoritative Udhaar summaries in constant O(1) SQL queries (zero N+1)."""
    if not customers:
        return []

    customer_ids = [c.id for c in customers]
    invoices = list(
        db.scalars(
            apply_store_scope(select(Invoice), Invoice, store_id=store_id).where(
                Invoice.customer_id.in_(customer_ids),
                Invoice.is_walkin_cash_generic.is_(False),
            )
        )
    )
    snapshots = compute_batch_invoice_financials(db, store_id=store_id, invoices=invoices)

    invoices_by_customer: dict[uuid.UUID, list[Invoice]] = {cid: [] for cid in customer_ids}
    latest_inv_by_customer: dict[uuid.UUID, datetime | None] = {cid: None for cid in customer_ids}
    for inv in invoices:
        invoices_by_customer[inv.customer_id].append(inv)
        prev = latest_inv_by_customer[inv.customer_id]
        if prev is None or inv.created_at > prev:
            latest_inv_by_customer[inv.customer_id] = inv.created_at

    ledger_by_customer: dict[uuid.UUID, tuple[Decimal, Decimal, datetime | None]] = {}
    for cid, deb_sum, cred_sum, max_ts in db.execute(
        apply_store_scope(
            select(
                UdhaarLedgerEntry.customer_id,
                func.coalesce(func.sum(UdhaarLedgerEntry.debit_amount), ZERO_MONEY),
                func.coalesce(func.sum(UdhaarLedgerEntry.credit_amount), ZERO_MONEY),
                func.max(UdhaarLedgerEntry.created_at),
            ),
            UdhaarLedgerEntry,
            store_id=store_id,
        )
        .where(UdhaarLedgerEntry.customer_id.in_(customer_ids))
        .group_by(UdhaarLedgerEntry.customer_id)
    ).all():
        ledger_by_customer[cid] = (
            Decimal(deb_sum).quantize(ZERO_MONEY),
            Decimal(cred_sum).quantize(ZERO_MONEY),
            max_ts,
        )

    latest_pay_by_customer: dict[uuid.UUID, datetime | None] = {
        cid: max_ts
        for cid, max_ts in db.execute(
            apply_store_scope(
                select(Payment.customer_id, func.max(Payment.created_at)),
                Payment,
                store_id=store_id,
            )
            .where(Payment.customer_id.in_(customer_ids))
            .group_by(Payment.customer_id)
        ).all()
    }

    summaries: list[ShopkeeperCustomerUdhaarSummaryItemData] = []
    for customer in customers:
        cust_invoices = invoices_by_customer[customer.id]
        total_outstanding = ZERO_MONEY
        total_excess_credit = ZERO_MONEY
        total_verified_payments = ZERO_MONEY
        pending_payment_amount = ZERO_MONEY
        outstanding_invoice_count = 0

        for inv in cust_invoices:
            fin = snapshots[inv.id]
            total_outstanding += fin.outstanding_amount
            if fin.outstanding_amount > ZERO_MONEY:
                outstanding_invoice_count += 1
            total_excess_credit += fin.excess_paid_amount
            total_verified_payments += fin.paid_amount
            pending_payment_amount += fin.pending_payment_amount

        total_outstanding = total_outstanding.quantize(ZERO_MONEY)
        total_excess_credit = total_excess_credit.quantize(ZERO_MONEY)
        total_verified_payments = total_verified_payments.quantize(ZERO_MONEY)
        pending_payment_amount = pending_payment_amount.quantize(ZERO_MONEY)

        total_debits, total_credits, latest_ledger_at = ledger_by_customer.get(
            customer.id, (ZERO_MONEY, ZERO_MONEY, None)
        )
        activity_candidates = [
            ts
            for ts in (
                latest_ledger_at,
                latest_inv_by_customer[customer.id],
                latest_pay_by_customer.get(customer.id),
            )
            if ts is not None
        ]
        latest_activity_at = max(activity_candidates) if activity_candidates else None

        expected_net = (total_outstanding - total_excess_credit).quantize(ZERO_MONEY)
        ledger_net = (total_debits - total_credits).quantize(ZERO_MONEY)

        summaries.append(
            ShopkeeperCustomerUdhaarSummaryItemData(
                customer_id=customer.id,
                customer_name=customer.full_name,
                mobile_number=customer.mobile_number or "",
                total_outstanding_udhaar=total_outstanding,
                outstanding_invoice_count=outstanding_invoice_count,
                total_invoice_count=len(cust_invoices),
                total_excess_credit=total_excess_credit,
                total_debit_entries=total_debits,
                total_credit_entries=total_credits,
                total_verified_payments=total_verified_payments,
                pending_payment_amount=pending_payment_amount,
                latest_activity_at=latest_activity_at,
                ledger_reconciled=(expected_net == ledger_net),
            )
        )
    return summaries


def _list_ledger_entries_for_customer(
    db: Session,
    *,
    store_id: uuid.UUID,
    customer_id: uuid.UUID,
    page: int,
    page_size: int,
) -> tuple[list[UdhaarLedgerEntryData], PaginationMeta]:
    total_items = int(
        db.scalar(
            apply_store_scope(
                select(func.count()).select_from(UdhaarLedgerEntry),
                UdhaarLedgerEntry,
                store_id=store_id,
            ).where(UdhaarLedgerEntry.customer_id == customer_id)
        )
        or 0
    )

    offset = (page - 1) * page_size
    rows = list(
        db.scalars(
            apply_store_scope(select(UdhaarLedgerEntry), UdhaarLedgerEntry, store_id=store_id)
            .where(UdhaarLedgerEntry.customer_id == customer_id)
            .order_by(UdhaarLedgerEntry.created_at.desc(), UdhaarLedgerEntry.id.desc())
            .offset(offset)
            .limit(page_size)
        )
    )

    invoice_ids = {r.invoice_id for r in rows}
    payment_ids = {r.reference_id for r in rows if r.reference_type == "PAYMENT"}
    adjustment_ids = {r.reference_id for r in rows if r.reference_type == "ADJUSTMENT"}

    inv_numbers: dict[uuid.UUID, str] = {}
    if invoice_ids:
        inv_numbers = {
            row_id: inv_num
            for row_id, inv_num in db.execute(
                apply_store_scope(
                    select(Invoice.id, Invoice.invoice_number), Invoice, store_id=store_id
                ).where(Invoice.id.in_(invoice_ids))
            ).all()
        }

    payments_map: dict[uuid.UUID, Payment] = {}
    if payment_ids:
        payments_map = {
            p.id: p
            for p in db.scalars(
                apply_store_scope(select(Payment), Payment, store_id=store_id).where(
                    Payment.id.in_(payment_ids)
                )
            )
        }

    adjustments_map: dict[uuid.UUID, InvoiceAdjustment] = {}
    if adjustment_ids:
        adjustments_map = {
            adj.id: adj
            for adj in db.scalars(
                apply_store_scope(
                    select(InvoiceAdjustment), InvoiceAdjustment, store_id=store_id
                ).where(InvoiceAdjustment.id.in_(adjustment_ids))
            )
        }

    entries: list[UdhaarLedgerEntryData] = []
    for row in rows:
        inv_num = inv_numbers.get(row.invoice_id, "")
        ref_label: str | None = None
        pay_mode: str | None = None
        adj_reason: str | None = None
        if row.reference_type == "INVOICE":
            ref_label = inv_num or None
        elif row.reference_type == "PAYMENT":
            pay_row = payments_map.get(row.reference_id)
            if pay_row is not None:
                pay_mode = pay_row.payment_mode
                ref_label = pay_row.upi_reference
        elif row.reference_type == "ADJUSTMENT":
            adj_row = adjustments_map.get(row.reference_id)
            if adj_row is not None:
                ref_label = adj_row.adjustment_number
                adj_reason = adj_row.reason

        entries.append(
            UdhaarLedgerEntryData(
                ledger_entry_id=row.id,
                store_id=row.store_id,
                customer_id=row.customer_id,
                invoice_id=row.invoice_id,
                invoice_number=inv_num,
                entry_type=row.entry_type,  # type: ignore[arg-type]
                reference_type=row.reference_type,  # type: ignore[arg-type]
                reference_id=row.reference_id,
                reference_label=ref_label,
                payment_mode=pay_mode,  # type: ignore[arg-type]
                adjustment_reason=adj_reason,
                debit_amount=row.debit_amount.quantize(ZERO_MONEY),
                credit_amount=row.credit_amount.quantize(ZERO_MONEY),
                created_by_user_id=row.created_by_user_id,
                created_at=row.created_at,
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
    return entries, meta


def _list_udhaar_invoices_for_customer(
    db: Session,
    *,
    store_id: uuid.UUID,
    customer_id: uuid.UUID,
    page: int,
    page_size: int,
) -> tuple[list[UdhaarCustomerInvoiceDetailData], PaginationMeta]:
    base_filter = (
        Invoice.store_id == store_id,
        Invoice.customer_id == customer_id,
        Invoice.is_walkin_cash_generic.is_(False),
    )
    total_items = int(
        db.scalar(select(func.count()).select_from(Invoice).where(*base_filter)) or 0
    )

    offset = (page - 1) * page_size
    invoices = list(
        db.scalars(
            apply_store_scope(select(Invoice), Invoice, store_id=store_id)
            .where(*base_filter)
            .order_by(Invoice.created_at.desc(), Invoice.id.desc())
            .offset(offset)
            .limit(page_size)
        )
    )

    order_ids = [inv.order_id for inv in invoices if inv.order_id is not None]
    order_number_by_id: dict[uuid.UUID, str] = {}
    if order_ids:
        order_number_by_id = {
            oid: onum
            for oid, onum in db.execute(
                apply_store_scope(select(Order.id, Order.order_number), Order, store_id=store_id)
                .where(Order.id.in_(order_ids))
            ).all()
        }

    result_items: list[UdhaarCustomerInvoiceDetailData] = []
    for inv in invoices:
        fin = compute_invoice_financials(db, store_id=store_id, invoice=inv)
        adj_rows = list(
            db.scalars(
                apply_store_scope(
                    select(InvoiceAdjustment), InvoiceAdjustment, store_id=store_id
                )
                .where(InvoiceAdjustment.invoice_id == inv.id)
                .order_by(InvoiceAdjustment.created_at.desc(), InvoiceAdjustment.id.desc())
            )
        )
        pay_rows = list(
            db.scalars(
                apply_store_scope(select(Payment), Payment, store_id=store_id)
                .where(Payment.invoice_id == inv.id)
                .order_by(Payment.created_at.desc(), Payment.id.desc())
            )
        )

        result_items.append(
            UdhaarCustomerInvoiceDetailData(
                invoice_id=inv.id,
                invoice_number=inv.invoice_number,
                invoice_source=inv.invoice_source,  # type: ignore[arg-type]
                store_id=inv.store_id,
                customer_id=inv.customer_id,
                order_id=inv.order_id,
                order_number=(
                    order_number_by_id.get(inv.order_id) if inv.order_id else None
                ),
                currency="INR",
                original_total=fin.original_total,
                debit_adjustment_total=fin.debit_adjustment_total,
                credit_adjustment_total=fin.credit_adjustment_total,
                net_payable_total=fin.net_payable_total,
                paid_amount=fin.paid_amount,
                pending_payment_amount=fin.pending_payment_amount,
                outstanding_amount=fin.outstanding_amount,
                excess_paid_amount=fin.excess_paid_amount,
                has_excess_payment=fin.has_excess_payment,
                payment_status=fin.payment_status,
                is_immutable=True,
                adjustments=[
                    CustomerInvoiceAdjustmentSummaryData(
                        adjustment_id=a.id,
                        adjustment_number=a.adjustment_number,
                        adjustment_type=a.adjustment_type,  # type: ignore[arg-type]
                        amount=a.amount.quantize(ZERO_MONEY),
                        reason=a.reason,
                        created_at=a.created_at,
                    )
                    for a in adj_rows
                ],
                payments=[
                    CustomerInvoicePaymentRecordData(
                        payment_id=p.id,
                        invoice_id=p.invoice_id,
                        payment_mode=p.payment_mode,  # type: ignore[arg-type]
                        amount=p.amount.quantize(ZERO_MONEY),
                        verification_status=p.verification_status,  # type: ignore[arg-type]
                        reference=p.upi_reference,
                        verified_at=p.verified_at,
                        created_at=p.created_at,
                    )
                    for p in pay_rows
                ],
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
    return result_items, meta


def get_customer_udhaar_summary(
    db: Session, *, actor: ActorIdentity
) -> CustomerUdhaarSummaryData:
    """Return authenticated registered customer's own Udhaar summary strictly within store_id."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=store.id).where(
            Customer.id == customer_id,
            Customer.is_walkin_cash_generic.is_(False),
        )
    )
    if customer is None:
        raise NotFoundException(
            "Customer account was not found.",
            error_code="CUSTOMER_NOT_FOUND",
        )
    item = _compute_customer_udhaar_metrics(db, store_id=store.id, customer=customer)
    udhaar_logger.info(
        "Loaded customer Udhaar summary store=%s customer=%s outstanding=%s",
        store.id,
        customer.id,
        str(item.total_outstanding_udhaar),
    )
    return CustomerUdhaarSummaryData(
        store_id=store.id,
        customer_id=customer.id,
        customer_name=item.customer_name,
        mobile_number=item.mobile_number,
        currency="INR",
        total_outstanding_udhaar=item.total_outstanding_udhaar,
        outstanding_invoice_count=item.outstanding_invoice_count,
        total_invoice_count=item.total_invoice_count,
        total_excess_credit=item.total_excess_credit,
        total_debit_entries=item.total_debit_entries,
        total_credit_entries=item.total_credit_entries,
        total_verified_payments=item.total_verified_payments,
        pending_payment_amount=item.pending_payment_amount,
        latest_activity_at=item.latest_activity_at,
        ledger_reconciled=item.ledger_reconciled,
    )


def list_customer_udhaar_entries(
    db: Session, *, actor: ActorIdentity, page: int, page_size: int
) -> tuple[CustomerUdhaarEntriesListData, PaginationMeta]:
    """Return authenticated customer's chronological append-only Udhaar ledger statement."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    entries, meta = _list_ledger_entries_for_customer(
        db,
        store_id=store.id,
        customer_id=customer_id,
        page=page,
        page_size=page_size,
    )
    return (
        CustomerUdhaarEntriesListData(
            store_id=store.id,
            customer_id=customer_id,
            entries=entries,
        ),
        meta,
    )


def list_customer_udhaar_invoices(
    db: Session, *, actor: ActorIdentity, page: int, page_size: int
) -> tuple[CustomerUdhaarInvoicesListData, PaginationMeta]:
    """Return invoice-wise Udhaar balances belonging exclusively to the authenticated customer."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    invoices, meta = _list_udhaar_invoices_for_customer(
        db,
        store_id=store.id,
        customer_id=customer_id,
        page=page,
        page_size=page_size,
    )
    return (
        CustomerUdhaarInvoicesListData(
            store_id=store.id,
            customer_id=customer_id,
            invoices=invoices,
        ),
        meta,
    )


def _resolve_shopkeeper_registered_customer(
    db: Session, *, store_id: uuid.UUID, customer_id: uuid.UUID
) -> Customer:
    customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=store_id).where(
            Customer.id == customer_id,
            Customer.is_walkin_cash_generic.is_(False),
        )
    )
    if customer is None:
        raise NotFoundException(
            "Customer was not found in this store.",
            error_code="CUSTOMER_NOT_FOUND",
        )
    return customer


def list_shopkeeper_udhaar_customers(
    db: Session,
    *,
    actor: ActorIdentity,
    search: str | None,
    only_outstanding: bool,
    status_filter: UdhaarCustomerStatusFilterLiteral = "ALL",
    page: int,
    page_size: int,
) -> tuple[ShopkeeperUdhaarDashboardData, PaginationMeta]:
    """Return store-scoped customer-wise Udhaar dashboard sorted by highest due then activity."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)

    all_registered = list(
        db.scalars(
            apply_store_scope(select(Customer), Customer, store_id=store.id)
            .where(Customer.is_walkin_cash_generic.is_(False))
            .order_by(Customer.full_name.asc(), Customer.id.asc())
        )
    )

    all_summaries = _compute_batch_customer_udhaar_metrics(
        db, store_id=store.id, customers=all_registered
    )

    total_store_outstanding = sum(
        (s.total_outstanding_udhaar for s in all_summaries), ZERO_MONEY
    ).quantize(ZERO_MONEY)
    total_excess_credit = sum(
        (s.total_excess_credit for s in all_summaries), ZERO_MONEY
    ).quantize(ZERO_MONEY)
    customers_with_due = sum(
        1 for s in all_summaries if s.total_outstanding_udhaar > ZERO_MONEY
    )

    filtered = all_summaries
    cleaned_search = (search or "").strip().lower()
    if cleaned_search:
        filtered = [
            s
            for s in filtered
            if cleaned_search in s.customer_name.lower()
            or cleaned_search in s.mobile_number.lower()
        ]
    if status_filter == "OUTSTANDING" or (only_outstanding and status_filter == "ALL"):
        filtered = [s for s in filtered if s.total_outstanding_udhaar > ZERO_MONEY]
    elif status_filter == "FULLY_PAID":
        filtered = [
            s
            for s in filtered
            if s.total_invoice_count > 0
            and s.total_outstanding_udhaar == ZERO_MONEY
            and s.pending_payment_amount == ZERO_MONEY
        ]
    elif status_filter == "PENDING_UPI":
        filtered = [s for s in filtered if s.pending_payment_amount > ZERO_MONEY]

    filtered.sort(
        key=lambda s: (
            -s.total_outstanding_udhaar,
            -(s.latest_activity_at.timestamp() if s.latest_activity_at else 0.0),
            s.customer_name.lower(),
        )
    )

    total_items = len(filtered)
    offset = (page - 1) * page_size
    page_items = filtered[offset : offset + page_size]
    total_pages = (total_items + page_size - 1) // page_size if total_items > 0 else 0
    meta = PaginationMeta(
        page=page,
        page_size=page_size,
        total_items=total_items,
        total_pages=total_pages,
        has_next=page < total_pages,
        has_previous=page > 1 and total_items > 0,
    )
    udhaar_logger.info(
        "Loaded shopkeeper Udhaar dashboard store=%s customers=%d total_due=%s",
        store.id,
        len(all_summaries),
        str(total_store_outstanding),
    )
    return (
        ShopkeeperUdhaarDashboardData(
            store_id=store.id,
            currency="INR",
            total_store_udhaar_outstanding=total_store_outstanding,
            customers_with_outstanding_count=customers_with_due,
            total_registered_customers_count=len(all_summaries),
            total_excess_credit=total_excess_credit,
            customers=page_items,
        ),
        meta,
    )


def get_shopkeeper_customer_udhaar_summary(
    db: Session, *, actor: ActorIdentity, customer_id: uuid.UUID
) -> ShopkeeperCustomerUdhaarSummaryItemData:
    """Return authoritative Udhaar summary for one store-owned registered customer."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    customer = _resolve_shopkeeper_registered_customer(
        db, store_id=store.id, customer_id=customer_id
    )
    return _compute_customer_udhaar_metrics(db, store_id=store.id, customer=customer)


def list_shopkeeper_customer_udhaar_entries(
    db: Session,
    *,
    actor: ActorIdentity,
    customer_id: uuid.UUID,
    page: int,
    page_size: int,
) -> tuple[ShopkeeperCustomerUdhaarEntriesListData, PaginationMeta]:
    """Return chronological Udhaar ledger statement for one store-owned registered customer."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    customer = _resolve_shopkeeper_registered_customer(
        db, store_id=store.id, customer_id=customer_id
    )
    entries, meta = _list_ledger_entries_for_customer(
        db,
        store_id=store.id,
        customer_id=customer.id,
        page=page,
        page_size=page_size,
    )
    return (
        ShopkeeperCustomerUdhaarEntriesListData(
            store_id=store.id,
            customer_id=customer.id,
            customer_name=customer.full_name,
            mobile_number=customer.mobile_number or "",
            entries=entries,
        ),
        meta,
    )


def list_shopkeeper_customer_udhaar_invoices(
    db: Session,
    *,
    actor: ActorIdentity,
    customer_id: uuid.UUID,
    page: int,
    page_size: int,
) -> tuple[ShopkeeperCustomerUdhaarInvoicesListData, PaginationMeta]:
    """Return invoice-wise Udhaar breakdown for one store-owned registered customer."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    customer = _resolve_shopkeeper_registered_customer(
        db, store_id=store.id, customer_id=customer_id
    )
    invoices, meta = _list_udhaar_invoices_for_customer(
        db,
        store_id=store.id,
        customer_id=customer.id,
        page=page,
        page_size=page_size,
    )
    return (
        ShopkeeperCustomerUdhaarInvoicesListData(
            store_id=store.id,
            customer_id=customer.id,
            customer_name=customer.full_name,
            mobile_number=customer.mobile_number or "",
            invoices=invoices,
        ),
        meta,
    )
