"""Payment History & Outstanding Balance services for Customer & Shopkeeper (Phase 55)."""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time
from decimal import Decimal, InvalidOperation
import uuid

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, aliased

from app.core.exceptions import BusinessRuleException, NotFoundException
from app.core.logging import get_logger
from app.models.billing import Invoice, InvoiceAdjustment, Payment, UdhaarLedgerEntry
from app.models.catalog import Customer
from app.models.order import Order
from app.models.store_auth import Store, User
from app.schemas.common import PaginationMeta
from app.schemas.customer_payments import (
    CustomerPaymentMethodCode,
    PaymentVerificationStatusLiteral,
)
from app.schemas.payment_history import (
    CustomerOutstandingSummaryData,
    CustomerPaymentHistoryItemData,
    CustomerPaymentHistoryListData,
    PaymentHistoryFilterSummaryData,
    ShopkeeperOutstandingInvoiceItemData,
    ShopkeeperOutstandingInvoiceListData,
    ShopkeeperOutstandingSummaryData,
    ShopkeeperPaymentHistoryItemData,
    ShopkeeperPaymentHistoryListData,
)
from app.services.customer_payments import (
    ZERO_MONEY,
    InvoiceFinancialSnapshot,
    _resolve_active_customer_and_store,
    compute_batch_invoice_financials,
)
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)

payment_history_logger = get_logger("payment_history")

_MAX_MONEY_DECIMAL = Decimal("9999999999.99")


@dataclass(frozen=True)
class NormalizedPaymentFilters:
    """Validated query parameters shared cleanly across customer & shopkeeper history APIs."""

    date_from: datetime | None
    date_to: datetime | None
    payment_mode: CustomerPaymentMethodCode | None
    verification_status: PaymentVerificationStatusLiteral | None
    invoice_number: str | None
    search: str | None
    min_amount: Decimal | None
    max_amount: Decimal | None


def _parse_date_boundary(raw: str | None, *, end_of_day: bool) -> datetime | None:
    if raw is None:
        return None
    stripped = raw.strip()
    if not stripped:
        return None
    if len(stripped) == 10 and stripped[4] == "-" and stripped[7] == "-":
        try:
            d = date.fromisoformat(stripped)
        except ValueError as exc:
            raise BusinessRuleException(
                "Invalid date filter format. Expected YYYY-MM-DD or ISO-8601 timestamp.",
                error_code="INVALID_DATE_FILTER",
            ) from exc
        boundary_time = time(23, 59, 59, 999999) if end_of_day else time(0, 0, 0, 0)
        return datetime.combine(d, boundary_time, tzinfo=UTC)

    normalized_iso = stripped[:-1] + "+00:00" if stripped.endswith("Z") else stripped
    try:
        dt = datetime.fromisoformat(normalized_iso)
    except ValueError as exc:
        raise BusinessRuleException(
            "Invalid date filter format. Expected YYYY-MM-DD or ISO-8601 timestamp.",
            error_code="INVALID_DATE_FILTER",
        ) from exc
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _normalize_money_filter(raw: Decimal | str | None, *, label: str) -> Decimal | None:
    if raw is None:
        return None
    if isinstance(raw, str):
        stripped = raw.strip()
        if not stripped:
            return None
        try:
            parsed = Decimal(stripped)
        except (InvalidOperation, ValueError) as exc:
            raise BusinessRuleException(
                f"{label} must be a valid decimal amount.",
                error_code="INVALID_AMOUNT_FILTER",
            ) from exc
    else:
        parsed = raw

    if not parsed.is_finite():
        raise BusinessRuleException(
            f"{label} must be a finite decimal amount.",
            error_code="INVALID_AMOUNT_FILTER",
        )
    if parsed < ZERO_MONEY or parsed > _MAX_MONEY_DECIMAL:
        raise BusinessRuleException(
            f"{label} must be between 0.00 and 9999999999.99.",
            error_code="INVALID_AMOUNT_FILTER",
        )
    exponent = parsed.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -2:
        raise BusinessRuleException(
            f"{label} cannot exceed 2 decimal places.",
            error_code="INVALID_AMOUNT_FILTER",
        )
    return parsed.quantize(ZERO_MONEY)


def normalize_payment_history_filters(
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    payment_mode: CustomerPaymentMethodCode | None = None,
    verification_status: PaymentVerificationStatusLiteral | None = None,
    invoice_number: str | None = None,
    search: str | None = None,
    min_amount: Decimal | str | None = None,
    max_amount: Decimal | str | None = None,
) -> NormalizedPaymentFilters:
    """Validate and normalize date range, monetary bounds, mode, status, and search filters."""
    dt_from = _parse_date_boundary(date_from, end_of_day=False)
    dt_to = _parse_date_boundary(date_to, end_of_day=True)
    if dt_from is not None and dt_to is not None and dt_from > dt_to:
        raise BusinessRuleException(
            "date_from cannot be after date_to.",
            error_code="INVALID_DATE_RANGE",
        )

    clean_min = _normalize_money_filter(min_amount, label="min_amount")
    clean_max = _normalize_money_filter(max_amount, label="max_amount")
    if clean_min is not None and clean_max is not None and clean_min > clean_max:
        raise BusinessRuleException(
            "min_amount cannot be greater than max_amount.",
            error_code="INVALID_AMOUNT_RANGE",
        )

    clean_inv = invoice_number.strip() if invoice_number and invoice_number.strip() else None
    clean_search = search.strip() if search and search.strip() else None
    return NormalizedPaymentFilters(
        date_from=dt_from,
        date_to=dt_to,
        payment_mode=payment_mode,
        verification_status=verification_status,
        invoice_number=clean_inv,
        search=clean_search,
        min_amount=clean_min,
        max_amount=clean_max,
    )


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def mask_payment_reference(payment_mode: str, reference: str | None) -> str | None:
    """Mask UPI/gateway transaction references so full sensitive IDs are not over-exposed in feeds."""
    if reference is None:
        return None
    trimmed = reference.strip()
    if not trimmed:
        return None
    if payment_mode in {"UPI", "RAZORPAY"}:
        if len(trimmed) <= 4:
            return "****"
        return f"****{trimmed[-4:]}"
    return trimmed


def _compute_invoice_after_payment_map(
    db: Session,
    *,
    store_id: uuid.UUID,
    invoices: list[Invoice],
) -> tuple[dict[uuid.UUID, InvoiceFinancialSnapshot], dict[uuid.UUID, Decimal]]:
    """Compute live invoice snapshots and chronological post-payment outstanding balances for VERIFIED payments."""
    if not invoices:
        return {}, {}

    snapshots = compute_batch_invoice_financials(db, store_id=store_id, invoices=invoices)
    invoice_ids = [inv.id for inv in invoices]
    inv_map = {inv.id: inv for inv in invoices}

    adjs_by_inv: dict[uuid.UUID, list[InvoiceAdjustment]] = {i: [] for i in invoice_ids}
    for adj in db.scalars(
        apply_store_scope(select(InvoiceAdjustment), InvoiceAdjustment, store_id=store_id)
        .where(InvoiceAdjustment.invoice_id.in_(invoice_ids))
        .order_by(InvoiceAdjustment.created_at.asc(), InvoiceAdjustment.id.asc())
    ):
        adjs_by_inv[adj.invoice_id].append(adj)

    verified_pays_by_inv: dict[uuid.UUID, list[Payment]] = {i: [] for i in invoice_ids}
    for p in db.scalars(
        apply_store_scope(select(Payment), Payment, store_id=store_id)
        .where(
            Payment.invoice_id.in_(invoice_ids),
            Payment.verification_status == "VERIFIED",
        )
        .order_by(
            func.coalesce(Payment.verified_at, Payment.created_at).asc(),
            Payment.created_at.asc(),
            Payment.id.asc(),
        )
    ):
        verified_pays_by_inv[p.invoice_id].append(p)

    after_balance_by_payment: dict[uuid.UUID, Decimal] = {}
    for inv_id, inv in inv_map.items():
        base_net = inv.original_total.quantize(ZERO_MONEY)
        adj_list = adjs_by_inv.get(inv_id, [])
        cumulative_paid = ZERO_MONEY

        for vp in verified_pays_by_inv.get(inv_id, []):
            eff_ts = vp.verified_at or vp.created_at
            net_at_point = base_net
            for adj in adj_list:
                if (adj.created_at, adj.id) <= (eff_ts, vp.id):
                    amt = adj.amount.quantize(ZERO_MONEY)
                    if adj.adjustment_type == "DEBIT":
                        net_at_point += amt
                    elif adj.adjustment_type == "CREDIT":
                        net_at_point -= amt
            net_at_point = max(ZERO_MONEY, net_at_point.quantize(ZERO_MONEY))
            cumulative_paid = (cumulative_paid + vp.amount.quantize(ZERO_MONEY)).quantize(
                ZERO_MONEY
            )
            after_balance_by_payment[vp.id] = max(
                ZERO_MONEY, (net_at_point - cumulative_paid).quantize(ZERO_MONEY)
            )

    return snapshots, after_balance_by_payment


def _build_payment_filter_clauses(
    *,
    filters: NormalizedPaymentFilters,
    include_customer_search: bool,
) -> list:
    clauses: list = []
    if filters.date_from is not None:
        clauses.append(Payment.created_at >= filters.date_from)
    if filters.date_to is not None:
        clauses.append(Payment.created_at <= filters.date_to)
    if filters.payment_mode is not None:
        clauses.append(Payment.payment_mode == filters.payment_mode)
    if filters.verification_status is not None:
        clauses.append(Payment.verification_status == filters.verification_status)
    if filters.min_amount is not None:
        clauses.append(Payment.amount >= filters.min_amount)
    if filters.max_amount is not None:
        clauses.append(Payment.amount <= filters.max_amount)
    if filters.invoice_number is not None:
        pattern = f"%{_escape_like(filters.invoice_number)}%"
        clauses.append(Invoice.invoice_number.ilike(pattern, escape="\\"))
    if include_customer_search and filters.search is not None:
        spattern = f"%{_escape_like(filters.search)}%"
        clauses.append(
            or_(
                Customer.full_name.ilike(spattern, escape="\\"),
                Customer.mobile_number.ilike(spattern, escape="\\"),
                Invoice.invoice_number.ilike(spattern, escape="\\"),
            )
        )
    return clauses


def _aggregate_filtered_payment_summary(
    db: Session,
    *,
    base_conditions: list,
) -> PaymentHistoryFilterSummaryData:
    agg_stmt = (
        select(
            func.count(Payment.id),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Payment.verification_status == "VERIFIED")
                            & (Payment.payment_mode == "CASH"),
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Payment.verification_status == "VERIFIED")
                            & (Payment.payment_mode == "UPI"),
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Payment.verification_status == "VERIFIED")
                            & (Payment.payment_mode == "RAZORPAY"),
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (Payment.verification_status == "PENDING", Payment.amount),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            Payment.verification_status.in_(("REJECTED", "FAILED")),
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
        )
        .select_from(Payment)
        .join(Invoice, (Invoice.id == Payment.invoice_id) & (Invoice.store_id == Payment.store_id))
        .join(Customer, (Customer.id == Payment.customer_id) & (Customer.store_id == Payment.store_id))
        .where(*base_conditions)
    )
    row = db.execute(agg_stmt).one()
    cash_verified = Decimal(row[1]).quantize(ZERO_MONEY)
    upi_verified = Decimal(row[2]).quantize(ZERO_MONEY)
    rzp_verified = Decimal(row[3]).quantize(ZERO_MONEY)
    verified_total = (cash_verified + upi_verified + rzp_verified).quantize(ZERO_MONEY)
    return PaymentHistoryFilterSummaryData(
        currency="INR",
        total_matching_count=int(row[0] or 0),
        verified_cash_total=cash_verified,
        verified_upi_total=upi_verified,
        verified_razorpay_total=rzp_verified,
        verified_total=verified_total,
        pending_upi_total=Decimal(row[4]).quantize(ZERO_MONEY),
        rejected_or_failed_total=Decimal(row[5]).quantize(ZERO_MONEY),
    )


def _paginate_meta(*, page: int, page_size: int, total_items: int) -> PaginationMeta:
    total_pages = (total_items + page_size - 1) // page_size if total_items > 0 else 0
    return PaginationMeta(
        page=page,
        page_size=page_size,
        total_items=total_items,
        total_pages=total_pages,
        has_next=page < total_pages,
        has_previous=page > 1 and total_items > 0,
    )


def _query_customer_payment_history_impl(
    db: Session,
    *,
    store: Store,
    customer_id: uuid.UUID,
    invoice_id: uuid.UUID | None,
    filters: NormalizedPaymentFilters,
    page: int,
    page_size: int,
) -> tuple[CustomerPaymentHistoryListData, PaginationMeta]:
    base_conditions = [
        Payment.store_id == store.id,
        Payment.customer_id == customer_id,
        Invoice.store_id == store.id,
        Invoice.customer_id == customer_id,
        Invoice.is_walkin_cash_generic.is_(False),
        Customer.store_id == store.id,
        Customer.is_walkin_cash_generic.is_(False),
    ]
    if invoice_id is not None:
        base_conditions.append(Payment.invoice_id == invoice_id)
    base_conditions.extend(
        _build_payment_filter_clauses(filters=filters, include_customer_search=False)
    )

    summary = _aggregate_filtered_payment_summary(db, base_conditions=base_conditions)
    offset = (page - 1) * page_size

    rows = db.execute(
        select(Payment, Invoice, Order.order_number)
        .select_from(Payment)
        .join(Invoice, (Invoice.id == Payment.invoice_id) & (Invoice.store_id == Payment.store_id))
        .join(Customer, (Customer.id == Payment.customer_id) & (Customer.store_id == Payment.store_id))
        .outerjoin(Order, (Order.id == Invoice.order_id) & (Order.store_id == store.id))
        .where(*base_conditions)
        .order_by(Payment.created_at.desc(), Payment.id.desc())
        .offset(offset)
        .limit(page_size)
    ).all()

    unique_invoices: dict[uuid.UUID, Invoice] = {inv.id: inv for _, inv, _ in rows}
    snapshots, after_map = _compute_invoice_after_payment_map(
        db, store_id=store.id, invoices=list(unique_invoices.values())
    )

    items: list[CustomerPaymentHistoryItemData] = []
    for pay, inv, order_num in rows:
        snap = snapshots[inv.id]
        after_amt = (
            after_map.get(pay.id) if pay.verification_status == "VERIFIED" else None
        )
        items.append(
            CustomerPaymentHistoryItemData(
                payment_id=pay.id,
                invoice_id=inv.id,
                invoice_number=inv.invoice_number,
                order_id=inv.order_id,
                order_number=order_num,
                store_id=store.id,
                store_name_en=store.name_en,
                store_name_hi=store.name_hi,
                currency="INR",
                payment_mode=pay.payment_mode,  # type: ignore[arg-type]
                amount=pay.amount.quantize(ZERO_MONEY),
                verification_status=pay.verification_status,  # type: ignore[arg-type]
                reference_masked=mask_payment_reference(pay.payment_mode, pay.upi_reference),
                invoice_original_total=snap.original_total,
                invoice_net_payable=snap.net_payable_total,
                invoice_current_outstanding=snap.outstanding_amount,
                outstanding_after_payment=after_amt,
                verified_at=pay.verified_at,
                created_at=pay.created_at,
            )
        )

    meta = _paginate_meta(
        page=page, page_size=page_size, total_items=summary.total_matching_count
    )
    return (
        CustomerPaymentHistoryListData(
            store_id=store.id,
            customer_id=customer_id,
            invoice_id=invoice_id,
            summary=summary,
            payments=items,
        ),
        meta,
    )


def get_customer_payment_history(
    db: Session,
    *,
    actor: ActorIdentity,
    filters: NormalizedPaymentFilters,
    page: int,
    page_size: int,
) -> tuple[CustomerPaymentHistoryListData, PaginationMeta]:
    """Return paginated customer-owned payment history within actor.store_id."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    return _query_customer_payment_history_impl(
        db,
        store=store,
        customer_id=customer_id,
        invoice_id=None,
        filters=filters,
        page=page,
        page_size=page_size,
    )


def get_customer_invoice_payment_history(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    filters: NormalizedPaymentFilters,
    page: int,
    page_size: int,
) -> tuple[CustomerPaymentHistoryListData, PaginationMeta]:
    """Return paginated payment history for one customer-owned non-walkin invoice."""
    store, customer_id = _resolve_active_customer_and_store(db, actor=actor)
    inv = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
            Invoice.id == invoice_id,
            Invoice.customer_id == customer_id,
            Invoice.is_walkin_cash_generic.is_(False),
        )
    )
    if inv is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )
    return _query_customer_payment_history_impl(
        db,
        store=store,
        customer_id=customer_id,
        invoice_id=invoice_id,
        filters=filters,
        page=page,
        page_size=page_size,
    )


def get_customer_outstanding_summary(
    db: Session, *, actor: ActorIdentity
) -> CustomerOutstandingSummaryData:
    """Return authoritative customer outstanding balance summary reconciled against ledger entries."""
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

    customer_invoices = list(
        db.scalars(
            apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
                Invoice.customer_id == customer.id,
                Invoice.is_walkin_cash_generic.is_(False),
            )
        )
    )
    snapshots = compute_batch_invoice_financials(
        db, store_id=store.id, invoices=customer_invoices
    )

    total_outstanding = ZERO_MONEY
    total_excess = ZERO_MONEY
    total_debit_adj = ZERO_MONEY
    total_credit_adj = ZERO_MONEY
    total_verified = ZERO_MONEY
    total_pending = ZERO_MONEY
    outstanding_count = 0
    settled_count = 0
    pending_upi_inv_count = 0

    for inv in customer_invoices:
        snap = snapshots[inv.id]
        total_outstanding += snap.outstanding_amount
        total_excess += snap.excess_paid_amount
        total_debit_adj += snap.debit_adjustment_total
        total_credit_adj += snap.credit_adjustment_total
        total_verified += snap.paid_amount
        total_pending += snap.pending_payment_amount
        if snap.outstanding_amount > ZERO_MONEY:
            outstanding_count += 1
        elif not snap.has_excess_payment:
            settled_count += 1
        if snap.pending_payment_amount > ZERO_MONEY:
            pending_upi_inv_count += 1

    pay_agg = db.execute(
        apply_store_scope(
            select(
                func.coalesce(
                    func.sum(
                        case(
                            (
                                (Payment.verification_status == "VERIFIED")
                                & (Payment.payment_mode == "CASH"),
                                Payment.amount,
                            ),
                            else_=ZERO_MONEY,
                        )
                    ),
                    ZERO_MONEY,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                (Payment.verification_status == "VERIFIED")
                                & (Payment.payment_mode == "UPI"),
                                Payment.amount,
                            ),
                            else_=ZERO_MONEY,
                        )
                    ),
                    ZERO_MONEY,
                ),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                Payment.verification_status.in_(("REJECTED", "FAILED")),
                                Payment.amount,
                            ),
                            else_=ZERO_MONEY,
                        )
                    ),
                    ZERO_MONEY,
                ),
                func.max(
                    case(
                        (
                            Payment.verification_status == "VERIFIED",
                            func.coalesce(Payment.verified_at, Payment.created_at),
                        ),
                        else_=None,
                    )
                ),
                func.max(Payment.created_at),
            ),
            Payment,
            store_id=store.id,
        )
        .join(Invoice, (Invoice.id == Payment.invoice_id) & (Invoice.store_id == Payment.store_id))
        .where(
            Payment.customer_id == customer.id,
            Invoice.is_walkin_cash_generic.is_(False),
        )
    ).one()

    ledger_agg = db.execute(
        apply_store_scope(
            select(
                func.coalesce(func.sum(UdhaarLedgerEntry.debit_amount), ZERO_MONEY),
                func.coalesce(func.sum(UdhaarLedgerEntry.credit_amount), ZERO_MONEY),
                func.max(UdhaarLedgerEntry.created_at),
            ),
            UdhaarLedgerEntry,
            store_id=store.id,
        ).where(UdhaarLedgerEntry.customer_id == customer.id)
    ).one()

    latest_inv_at = max((inv.created_at for inv in customer_invoices), default=None)
    latest_verified_payment_at: datetime | None = pay_agg[3]
    latest_any_payment_at: datetime | None = pay_agg[4]
    latest_ledger_at: datetime | None = ledger_agg[2]

    activity_candidates = [
        ts
        for ts in (latest_inv_at, latest_any_payment_at, latest_ledger_at)
        if ts is not None
    ]
    latest_activity_at = max(activity_candidates) if activity_candidates else None

    total_outstanding = total_outstanding.quantize(ZERO_MONEY)
    total_excess = total_excess.quantize(ZERO_MONEY)
    expected_net = (total_outstanding - total_excess).quantize(ZERO_MONEY)
    ledger_net = (Decimal(ledger_agg[0]) - Decimal(ledger_agg[1])).quantize(ZERO_MONEY)

    return CustomerOutstandingSummaryData(
        store_id=store.id,
        customer_id=customer.id,
        customer_name=customer.full_name,
        mobile_number=customer.mobile_number or "",
        currency="INR",
        total_outstanding_udhaar=total_outstanding,
        outstanding_invoice_count=outstanding_count,
        settled_invoice_count=settled_count,
        pending_upi_invoice_count=pending_upi_inv_count,
        total_invoice_count=len(customer_invoices),
        total_verified_payments=total_verified.quantize(ZERO_MONEY),
        total_verified_cash_payments=Decimal(pay_agg[0]).quantize(ZERO_MONEY),
        total_verified_upi_payments=Decimal(pay_agg[1]).quantize(ZERO_MONEY),
        total_pending_upi_claims=total_pending.quantize(ZERO_MONEY),
        total_rejected_or_failed_claims=Decimal(pay_agg[2]).quantize(ZERO_MONEY),
        total_debit_adjustments=total_debit_adj.quantize(ZERO_MONEY),
        total_credit_adjustments=total_credit_adj.quantize(ZERO_MONEY),
        total_excess_credit=total_excess,
        latest_payment_at=latest_verified_payment_at,
        latest_activity_at=latest_activity_at,
        ledger_reconciled=(expected_net == ledger_net),
    )


def _query_shopkeeper_payment_history_impl(
    db: Session,
    *,
    store_id: uuid.UUID,
    customer_id: uuid.UUID | None,
    invoice_id: uuid.UUID | None,
    filters: NormalizedPaymentFilters,
    page: int,
    page_size: int,
) -> tuple[ShopkeeperPaymentHistoryListData, PaginationMeta]:
    base_conditions = [
        Payment.store_id == store_id,
        Invoice.store_id == store_id,
        Customer.store_id == store_id,
    ]
    if customer_id is not None:
        base_conditions.extend(
            [
                Payment.customer_id == customer_id,
                Customer.is_walkin_cash_generic.is_(False),
                Invoice.is_walkin_cash_generic.is_(False),
            ]
        )
    if invoice_id is not None:
        base_conditions.append(Payment.invoice_id == invoice_id)

    base_conditions.extend(
        _build_payment_filter_clauses(filters=filters, include_customer_search=True)
    )

    summary = _aggregate_filtered_payment_summary(db, base_conditions=base_conditions)
    offset = (page - 1) * page_size

    recorder_user = aliased(User)
    verifier_user = aliased(User)

    rows = db.execute(
        select(
            Payment,
            Invoice,
            Customer,
            Order.order_number,
            recorder_user.full_name,
            verifier_user.full_name,
        )
        .select_from(Payment)
        .join(Invoice, (Invoice.id == Payment.invoice_id) & (Invoice.store_id == Payment.store_id))
        .join(Customer, (Customer.id == Payment.customer_id) & (Customer.store_id == Payment.store_id))
        .outerjoin(Order, (Order.id == Invoice.order_id) & (Order.store_id == store_id))
        .outerjoin(recorder_user, recorder_user.id == Payment.recorded_by_user_id)
        .outerjoin(verifier_user, verifier_user.id == Payment.verified_by_user_id)
        .where(*base_conditions)
        .order_by(Payment.created_at.desc(), Payment.id.desc())
        .offset(offset)
        .limit(page_size)
    ).all()

    unique_invoices: dict[uuid.UUID, Invoice] = {inv.id: inv for _, inv, *_ in rows}
    snapshots, after_map = _compute_invoice_after_payment_map(
        db, store_id=store_id, invoices=list(unique_invoices.values())
    )

    items: list[ShopkeeperPaymentHistoryItemData] = []
    for pay, inv, cust, order_num, rec_name, ver_name in rows:
        snap = snapshots[inv.id]
        is_generic = bool(inv.is_walkin_cash_generic or cust.is_walkin_cash_generic)
        after_amt = (
            after_map.get(pay.id) if pay.verification_status == "VERIFIED" else None
        )
        items.append(
            ShopkeeperPaymentHistoryItemData(
                payment_id=pay.id,
                invoice_id=inv.id,
                invoice_number=inv.invoice_number,
                invoice_source=inv.invoice_source,  # type: ignore[arg-type]
                order_id=inv.order_id,
                order_number=order_num,
                store_id=store_id,
                customer_id=cust.id,
                customer_name="Walk-in Cash Customer" if is_generic else cust.full_name,
                customer_mobile=None if is_generic else cust.mobile_number,
                is_walkin_cash_generic=is_generic,
                currency="INR",
                payment_mode=pay.payment_mode,  # type: ignore[arg-type]
                amount=pay.amount.quantize(ZERO_MONEY),
                verification_status=pay.verification_status,  # type: ignore[arg-type]
                reference_masked=mask_payment_reference(pay.payment_mode, pay.upi_reference),
                recorded_by_user_id=pay.recorded_by_user_id,
                recorded_by_name=rec_name,
                verified_by_user_id=pay.verified_by_user_id,
                verified_by_name=ver_name,
                invoice_original_total=snap.original_total,
                invoice_net_payable=snap.net_payable_total,
                invoice_current_outstanding=snap.outstanding_amount,
                outstanding_after_payment=after_amt,
                verified_at=pay.verified_at,
                created_at=pay.created_at,
            )
        )

    meta = _paginate_meta(
        page=page, page_size=page_size, total_items=summary.total_matching_count
    )
    return (
        ShopkeeperPaymentHistoryListData(
            store_id=store_id,
            customer_id=customer_id,
            invoice_id=invoice_id,
            summary=summary,
            payments=items,
        ),
        meta,
    )


def get_shopkeeper_payment_history(
    db: Session,
    *,
    actor: ActorIdentity,
    filters: NormalizedPaymentFilters,
    page: int,
    page_size: int,
) -> tuple[ShopkeeperPaymentHistoryListData, PaginationMeta]:
    """Return store-wide paginated payment history strictly scoped to actor.store_id."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    return _query_shopkeeper_payment_history_impl(
        db,
        store_id=store.id,
        customer_id=None,
        invoice_id=None,
        filters=filters,
        page=page,
        page_size=page_size,
    )


def get_shopkeeper_invoice_payment_history(
    db: Session,
    *,
    actor: ActorIdentity,
    invoice_id: uuid.UUID,
    filters: NormalizedPaymentFilters,
    page: int,
    page_size: int,
) -> tuple[ShopkeeperPaymentHistoryListData, PaginationMeta]:
    """Return paginated payment history for one store-owned invoice."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    inv = db.scalar(
        apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
            Invoice.id == invoice_id
        )
    )
    if inv is None:
        raise NotFoundException(
            "Invoice was not found.",
            error_code="INVOICE_NOT_FOUND",
        )
    return _query_shopkeeper_payment_history_impl(
        db,
        store_id=store.id,
        customer_id=None,
        invoice_id=invoice_id,
        filters=filters,
        page=page,
        page_size=page_size,
    )


def get_shopkeeper_customer_payment_history(
    db: Session,
    *,
    actor: ActorIdentity,
    customer_id: uuid.UUID,
    filters: NormalizedPaymentFilters,
    page: int,
    page_size: int,
) -> tuple[ShopkeeperPaymentHistoryListData, PaginationMeta]:
    """Return paginated payment history for one registered non-walkin customer in actor.store_id."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    customer = db.scalar(
        apply_store_scope(select(Customer), Customer, store_id=store.id).where(
            Customer.id == customer_id,
            Customer.is_walkin_cash_generic.is_(False),
        )
    )
    if customer is None:
        raise NotFoundException(
            "Customer was not found in this store.",
            error_code="CUSTOMER_NOT_FOUND",
        )
    return _query_shopkeeper_payment_history_impl(
        db,
        store_id=store.id,
        customer_id=customer.id,
        invoice_id=None,
        filters=filters,
        page=page,
        page_size=page_size,
    )


def get_shopkeeper_outstanding_summary(
    db: Session,
    *,
    actor: ActorIdentity,
    date_from: str | None = None,
    date_to: str | None = None,
) -> ShopkeeperOutstandingSummaryData:
    """Compute store-level outstanding balance & verified collections summary without N+1 queries."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    filters = normalize_payment_history_filters(date_from=date_from, date_to=date_to)

    registered_customers = list(
        db.scalars(
            apply_store_scope(select(Customer), Customer, store_id=store.id).where(
                Customer.is_walkin_cash_generic.is_(False)
            )
        )
    )
    registered_invoices = list(
        db.scalars(
            apply_store_scope(select(Invoice), Invoice, store_id=store.id).where(
                Invoice.is_walkin_cash_generic.is_(False)
            )
        )
    )
    snapshots = compute_batch_invoice_financials(
        db, store_id=store.id, invoices=registered_invoices
    )

    due_by_customer: dict[uuid.UUID, Decimal] = {}
    pending_by_customer: dict[uuid.UUID, Decimal] = {}
    inv_count_by_customer: dict[uuid.UUID, int] = {}

    total_outstanding = ZERO_MONEY
    total_excess = ZERO_MONEY
    outstanding_invoice_count = 0

    for inv in registered_invoices:
        snap = snapshots[inv.id]
        total_outstanding += snap.outstanding_amount
        total_excess += snap.excess_paid_amount
        if snap.outstanding_amount > ZERO_MONEY:
            outstanding_invoice_count += 1
        due_by_customer[inv.customer_id] = (
            due_by_customer.get(inv.customer_id, ZERO_MONEY) + snap.outstanding_amount
        ).quantize(ZERO_MONEY)
        pending_by_customer[inv.customer_id] = (
            pending_by_customer.get(inv.customer_id, ZERO_MONEY)
            + snap.pending_payment_amount
        ).quantize(ZERO_MONEY)
        inv_count_by_customer[inv.customer_id] = (
            inv_count_by_customer.get(inv.customer_id, 0) + 1
        )

    customers_with_due = 0
    fully_paid_customers = 0
    customers_with_pending_upi = 0
    for c in registered_customers:
        cdue = due_by_customer.get(c.id, ZERO_MONEY)
        cpend = pending_by_customer.get(c.id, ZERO_MONEY)
        cinvs = inv_count_by_customer.get(c.id, 0)
        if cdue > ZERO_MONEY:
            customers_with_due += 1
        elif cinvs > 0 and cpend == ZERO_MONEY:
            fully_paid_customers += 1
        if cpend > ZERO_MONEY:
            customers_with_pending_upi += 1

    # Lifetime payment breakdowns across the store (separating generic walk-in Cash)
    is_walkin_expr = Invoice.is_walkin_cash_generic.is_(True) | Customer.is_walkin_cash_generic.is_(True)
    pay_agg = db.execute(
        select(
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Payment.verification_status == "VERIFIED")
                            & (Payment.payment_mode == "CASH"),
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Payment.verification_status == "VERIFIED")
                            & (Payment.payment_mode == "CASH")
                            & (~is_walkin_expr),
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Payment.verification_status == "VERIFIED")
                            & (Payment.payment_mode == "CASH")
                            & is_walkin_expr,
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Payment.verification_status == "VERIFIED")
                            & (Payment.payment_mode == "UPI"),
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (Payment.verification_status == "PENDING", Payment.amount),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            Payment.verification_status.in_(("REJECTED", "FAILED")),
                            Payment.amount,
                        ),
                        else_=ZERO_MONEY,
                    )
                ),
                ZERO_MONEY,
            ),
            func.max(
                case(
                    (
                        Payment.verification_status == "VERIFIED",
                        func.coalesce(Payment.verified_at, Payment.created_at),
                    ),
                    else_=None,
                )
            ),
        )
        .select_from(Payment)
        .join(Invoice, (Invoice.id == Payment.invoice_id) & (Invoice.store_id == Payment.store_id))
        .join(Customer, (Customer.id == Payment.customer_id) & (Customer.store_id == Payment.store_id))
        .where(Payment.store_id == store.id)
    ).one()

    range_conditions = [Payment.store_id == store.id, Payment.verification_status == "VERIFIED"]
    if filters.date_from is not None:
        range_conditions.append(
            func.coalesce(Payment.verified_at, Payment.created_at) >= filters.date_from
        )
    if filters.date_to is not None:
        range_conditions.append(
            func.coalesce(Payment.verified_at, Payment.created_at) <= filters.date_to
        )
    range_agg = db.execute(
        select(
            func.coalesce(func.sum(Payment.amount), ZERO_MONEY),
            func.coalesce(
                func.sum(
                    case((Payment.payment_mode == "CASH", Payment.amount), else_=ZERO_MONEY)
                ),
                ZERO_MONEY,
            ),
            func.coalesce(
                func.sum(
                    case((Payment.payment_mode == "UPI", Payment.amount), else_=ZERO_MONEY)
                ),
                ZERO_MONEY,
            ),
        )
        .select_from(Payment)
        .where(*range_conditions)
    ).one()

    return ShopkeeperOutstandingSummaryData(
        store_id=store.id,
        currency="INR",
        total_outstanding_udhaar=total_outstanding.quantize(ZERO_MONEY),
        customers_with_outstanding_count=customers_with_due,
        fully_paid_customers_count=fully_paid_customers,
        customers_with_pending_upi_count=customers_with_pending_upi,
        total_registered_customers_count=len(registered_customers),
        outstanding_invoice_count=outstanding_invoice_count,
        total_verified_cash_payments=Decimal(pay_agg[0]).quantize(ZERO_MONEY),
        registered_verified_cash_payments=Decimal(pay_agg[1]).quantize(ZERO_MONEY),
        walkin_verified_cash_payments=Decimal(pay_agg[2]).quantize(ZERO_MONEY),
        total_verified_upi_payments=Decimal(pay_agg[3]).quantize(ZERO_MONEY),
        total_pending_upi_claims=Decimal(pay_agg[4]).quantize(ZERO_MONEY),
        total_rejected_or_failed_claims=Decimal(pay_agg[5]).quantize(ZERO_MONEY),
        total_excess_credit=total_excess.quantize(ZERO_MONEY),
        date_range_from=filters.date_from,
        date_range_to=filters.date_to,
        date_range_verified_collections=Decimal(range_agg[0]).quantize(ZERO_MONEY),
        date_range_verified_cash_collections=Decimal(range_agg[1]).quantize(ZERO_MONEY),
        date_range_verified_upi_collections=Decimal(range_agg[2]).quantize(ZERO_MONEY),
        latest_payment_at=pay_agg[6],
    )


def list_shopkeeper_outstanding_invoices(
    db: Session,
    *,
    actor: ActorIdentity,
    only_outstanding: bool,
    only_pending_upi: bool,
    search: str | None,
    page: int,
    page_size: int,
) -> tuple[ShopkeeperOutstandingInvoiceListData, PaginationMeta]:
    """Return store-scoped registered invoice-wise outstanding view excluding walk-in cash customers."""
    store, _ = get_store_scoped_shopkeeper_context(db, actor=actor)
    rows = db.execute(
        select(Invoice, Customer, Order.order_number)
        .select_from(Invoice)
        .join(
            Customer,
            (Customer.id == Invoice.customer_id) & (Customer.store_id == Invoice.store_id),
        )
        .outerjoin(Order, (Order.id == Invoice.order_id) & (Order.store_id == store.id))
        .where(
            Invoice.store_id == store.id,
            Invoice.is_walkin_cash_generic.is_(False),
            Customer.is_walkin_cash_generic.is_(False),
        )
        .order_by(Invoice.created_at.desc(), Invoice.id.desc())
    ).all()

    invoices = [inv for inv, _, _ in rows]
    snapshots = compute_batch_invoice_financials(db, store_id=store.id, invoices=invoices)

    cleaned_search = (search or "").strip().lower()
    filtered_items: list[ShopkeeperOutstandingInvoiceItemData] = []
    for inv, cust, order_num in rows:
        snap = snapshots[inv.id]
        if only_outstanding and snap.outstanding_amount <= ZERO_MONEY:
            continue
        if only_pending_upi and snap.pending_payment_amount <= ZERO_MONEY:
            continue
        if cleaned_search:
            haystack = (
                f"{inv.invoice_number} {cust.full_name} {cust.mobile_number or ''}".lower()
            )
            if cleaned_search not in haystack:
                continue
        filtered_items.append(
            ShopkeeperOutstandingInvoiceItemData(
                invoice_id=inv.id,
                invoice_number=inv.invoice_number,
                invoice_source=inv.invoice_source,  # type: ignore[arg-type]
                store_id=store.id,
                customer_id=cust.id,
                customer_name=cust.full_name,
                customer_mobile=cust.mobile_number,
                order_id=inv.order_id,
                order_number=order_num,
                currency="INR",
                original_total=snap.original_total,
                debit_adjustment_total=snap.debit_adjustment_total,
                credit_adjustment_total=snap.credit_adjustment_total,
                net_payable_total=snap.net_payable_total,
                paid_amount=snap.paid_amount,
                pending_payment_amount=snap.pending_payment_amount,
                outstanding_amount=snap.outstanding_amount,
                excess_paid_amount=snap.excess_paid_amount,
                has_excess_payment=snap.has_excess_payment,
                payment_status=snap.payment_status,
                created_at=inv.created_at,
            )
        )

    total_items = len(filtered_items)
    offset = (page - 1) * page_size
    page_items = filtered_items[offset : offset + page_size]
    meta = _paginate_meta(page=page, page_size=page_size, total_items=total_items)
    return (
        ShopkeeperOutstandingInvoiceListData(store_id=store.id, invoices=page_items),
        meta,
    )
