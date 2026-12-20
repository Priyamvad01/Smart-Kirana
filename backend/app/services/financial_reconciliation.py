"""Read-only financial reconciliation audit service (Phase 65).

Reports inconsistencies without ever mutating historical invoices, payments,
adjustments, Udhaar ledger entries, or gateway expenses.
"""

from collections import defaultdict
from decimal import Decimal
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.billing import (
    GatewayExpense,
    Invoice,
    InvoiceAdjustment,
    Payment,
    RazorpayDispute,
    RazorpayRefund,
    UdhaarLedgerEntry,
)
from app.models.catalog import Customer
from app.schemas.razorpay_payments import (
    FinancialReconciliationIssueData,
    FinancialReconciliationReportData,
)
from app.services.customer_payments import ZERO_MONEY, compute_batch_invoice_financials
from app.services.rbac import (
    ActorIdentity,
    apply_store_scope,
    get_store_scoped_shopkeeper_context,
)


def run_store_financial_reconciliation(
    db: Session,
    *,
    actor: ActorIdentity,
) -> FinancialReconciliationReportData:
    """Audit all store-scoped financial records in batch queries (strictly read-only)."""
    store, _shopkeeper = get_store_scoped_shopkeeper_context(db, actor=actor)
    store_id = store.id

    invoices = list(
        db.scalars(
            apply_store_scope(select(Invoice), Invoice, store_id=store_id).order_by(
                Invoice.created_at.asc(), Invoice.id.asc()
            )
        )
    )
    payments = list(
        db.scalars(
            apply_store_scope(select(Payment), Payment, store_id=store_id).order_by(
                Payment.created_at.asc(), Payment.id.asc()
            )
        )
    )
    adjustments = list(
        db.scalars(
            apply_store_scope(
                select(InvoiceAdjustment), InvoiceAdjustment, store_id=store_id
            ).order_by(InvoiceAdjustment.created_at.asc(), InvoiceAdjustment.id.asc())
        )
    )
    ledger_entries = list(
        db.scalars(
            apply_store_scope(
                select(UdhaarLedgerEntry), UdhaarLedgerEntry, store_id=store_id
            ).order_by(UdhaarLedgerEntry.created_at.asc(), UdhaarLedgerEntry.id.asc())
        )
    )
    gateway_expenses = list(
        db.scalars(
            apply_store_scope(select(GatewayExpense), GatewayExpense, store_id=store_id)
        )
    )
    refunds = list(
        db.scalars(
            apply_store_scope(select(RazorpayRefund), RazorpayRefund, store_id=store_id).order_by(
                RazorpayRefund.created_at.asc(), RazorpayRefund.id.asc()
            )
        )
    )
    disputes = list(
        db.scalars(
            apply_store_scope(select(RazorpayDispute), RazorpayDispute, store_id=store_id).order_by(
                RazorpayDispute.created_at.asc(), RazorpayDispute.id.asc()
            )
        )
    )

    customers_generic: dict[uuid.UUID, bool] = {
        cust_id: bool(is_generic)
        for cust_id, is_generic in db.execute(
            apply_store_scope(
                select(Customer.id, Customer.is_walkin_cash_generic),
                Customer,
                store_id=store_id,
            )
        ).all()
    }

    invoices_by_id = {inv.id: inv for inv in invoices}
    payments_by_id = {p.id: p for p in payments}
    snapshots = compute_batch_invoice_financials(db, store_id=store_id, invoices=invoices)

    issues: list[FinancialReconciliationIssueData] = []

    ledger_by_ref: dict[tuple[str, uuid.UUID, str], UdhaarLedgerEntry] = {}
    ledger_by_invoice: dict[uuid.UUID, list[UdhaarLedgerEntry]] = defaultdict(list)
    for entry in ledger_entries:
        ledger_by_ref[(entry.reference_type, entry.reference_id, entry.entry_type)] = entry
        ledger_by_invoice[entry.invoice_id].append(entry)

    def _is_udhaar_eligible(inv: Invoice) -> bool:
        if inv.is_walkin_cash_generic:
            return False
        return not customers_generic.get(inv.customer_id, False)

    # 1. Invoice checks: net payable & INVOICE_DEBIT presence + ledger balance match
    raw_debit_adj_by_inv: dict[uuid.UUID, Decimal] = defaultdict(lambda: ZERO_MONEY)
    raw_credit_adj_by_inv: dict[uuid.UUID, Decimal] = defaultdict(lambda: ZERO_MONEY)
    for adj in adjustments:
        if adj.adjustment_type == "DEBIT":
            raw_debit_adj_by_inv[adj.invoice_id] += adj.amount.quantize(ZERO_MONEY)
        elif adj.adjustment_type == "CREDIT":
            raw_credit_adj_by_inv[adj.invoice_id] += adj.amount.quantize(ZERO_MONEY)

    for inv in invoices:
        raw_net = (
            inv.original_total.quantize(ZERO_MONEY)
            + raw_debit_adj_by_inv[inv.id]
            - raw_credit_adj_by_inv[inv.id]
        ).quantize(ZERO_MONEY)
        if raw_net < ZERO_MONEY:
            issues.append(
                FinancialReconciliationIssueData(
                    category="NEGATIVE_NET_PAYABLE",
                    severity="HIGH",
                    invoice_id=inv.id,
                    detail=f"Invoice {inv.invoice_number} has raw net payable {raw_net}.",
                )
            )

        if _is_udhaar_eligible(inv) and inv.original_total.quantize(ZERO_MONEY) > ZERO_MONEY:
            debit_entry = ledger_by_ref.get(("INVOICE", inv.id, "INVOICE_DEBIT"))
            if debit_entry is None:
                issues.append(
                    FinancialReconciliationIssueData(
                        category="MISSING_INVOICE_DEBIT",
                        severity="CRITICAL",
                        invoice_id=inv.id,
                        detail=f"Invoice {inv.invoice_number} is missing its INVOICE_DEBIT ledger entry.",
                    )
                )

            inv_entries = ledger_by_invoice.get(inv.id, [])
            ledger_net = sum(
                (
                    (e.debit_amount.quantize(ZERO_MONEY) - e.credit_amount.quantize(ZERO_MONEY))
                    for e in inv_entries
                ),
                ZERO_MONEY,
            ).quantize(ZERO_MONEY)
            snap = snapshots[inv.id]
            expected_net = (snap.net_payable_total - snap.paid_amount).quantize(ZERO_MONEY)
            if ledger_net != expected_net:
                issues.append(
                    FinancialReconciliationIssueData(
                        category="LEDGER_BALANCE_MISMATCH",
                        severity="CRITICAL",
                        invoice_id=inv.id,
                        detail=(
                            f"Invoice {inv.invoice_number} ledger balance {ledger_net} "
                            f"does not match computed balance {expected_net}."
                        ),
                    )
                )

    # 2. Payment checks: ownership, duplicate active UPI refs, PAYMENT_CREDIT presence
    active_upi_refs: dict[str, list[Payment]] = defaultdict(list)
    for pay in payments:
        inv = invoices_by_id.get(pay.invoice_id)
        if inv is None or inv.customer_id != pay.customer_id or inv.store_id != pay.store_id:
            issues.append(
                FinancialReconciliationIssueData(
                    category="OWNERSHIP_MISMATCH",
                    severity="CRITICAL",
                    invoice_id=pay.invoice_id,
                    payment_id=pay.id,
                    detail="Payment customer/store ownership does not match parent invoice.",
                )
            )
            continue

        if pay.payment_mode != "RAZORPAY" and (
            pay.verification_status == "EXPIRED" or pay.reservation_expires_at is not None
        ):
            issues.append(
                FinancialReconciliationIssueData(
                    category="INVALID_RESERVATION_STATE",
                    severity="HIGH",
                    invoice_id=inv.id,
                    payment_id=pay.id,
                    detail="Non-Razorpay payment unexpectedly carries Razorpay reservation expiry state.",
                )
            )

        if (
            pay.payment_mode == "UPI"
            and pay.upi_reference
            and pay.verification_status in ("PENDING", "VERIFIED")
        ):
            active_upi_refs[pay.upi_reference.strip().lower()].append(pay)

        payment_credit = ledger_by_ref.get(("PAYMENT", pay.id, "PAYMENT_CREDIT"))
        if pay.verification_status == "VERIFIED" and _is_udhaar_eligible(inv):
            if payment_credit is None:
                issues.append(
                    FinancialReconciliationIssueData(
                        category="MISSING_PAYMENT_CREDIT",
                        severity="CRITICAL",
                        invoice_id=inv.id,
                        payment_id=pay.id,
                        detail="Verified payment is missing its PAYMENT_CREDIT ledger entry.",
                    )
                )
        elif pay.verification_status != "VERIFIED" and payment_credit is not None:
            issues.append(
                FinancialReconciliationIssueData(
                    category="UNEXPECTED_NON_VERIFIED_CREDIT",
                    severity="CRITICAL",
                    invoice_id=inv.id,
                    payment_id=pay.id,
                    detail=f"Payment in status {pay.verification_status} unexpectedly has a PAYMENT_CREDIT entry.",
                )
            )

    for ref_key, matching in active_upi_refs.items():
        if len(matching) > 1:
            for pay in matching:
                issues.append(
                    FinancialReconciliationIssueData(
                        category="DUPLICATE_PAYMENT_REFERENCE",
                        severity="CRITICAL",
                        invoice_id=pay.invoice_id,
                        payment_id=pay.id,
                        detail=f"Duplicate active UPI reference detected ({ref_key[:12]}...).",
                    )
                )

    # 3. Adjustment checks: ownership and ledger entry presence
    for adj in adjustments:
        inv = invoices_by_id.get(adj.invoice_id)
        if inv is None or inv.store_id != adj.store_id:
            issues.append(
                FinancialReconciliationIssueData(
                    category="OWNERSHIP_MISMATCH",
                    severity="CRITICAL",
                    invoice_id=adj.invoice_id,
                    adjustment_id=adj.id,
                    detail="Adjustment store ownership does not match parent invoice.",
                )
            )
            continue

        if not adj.is_walkin_cash_generic and _is_udhaar_eligible(inv):
            expected_type = (
                "ADJUSTMENT_CREDIT" if adj.adjustment_type == "CREDIT" else "ADJUSTMENT_DEBIT"
            )
            if ledger_by_ref.get(("ADJUSTMENT", adj.id, expected_type)) is None:
                issues.append(
                    FinancialReconciliationIssueData(
                        category="MISSING_ADJUSTMENT_ENTRY",
                        severity="CRITICAL",
                        invoice_id=inv.id,
                        adjustment_id=adj.id,
                        detail=f"Adjustment {adj.adjustment_number} is missing {expected_type} ledger entry.",
                    )
                )

    # 4. Gateway expense checks: gross matches payment amount & total equals fee + tax
    for expense in gateway_expenses:
        pay = payments_by_id.get(expense.payment_id)
        if pay is None or pay.store_id != expense.store_id:
            issues.append(
                FinancialReconciliationIssueData(
                    category="GATEWAY_EXPENSE_MISMATCH",
                    severity="HIGH",
                    payment_id=expense.payment_id,
                    detail="Gateway expense does not match a store-owned payment record.",
                )
            )
            continue
        expected_total = (
            expense.gateway_fee_amount.quantize(ZERO_MONEY)
            + expense.tax_amount.quantize(ZERO_MONEY)
        ).quantize(ZERO_MONEY)
        if (
            expense.gross_payment_amount.quantize(ZERO_MONEY) != pay.amount.quantize(ZERO_MONEY)
            or expense.total_charge_amount.quantize(ZERO_MONEY) != expected_total
        ):
            issues.append(
                FinancialReconciliationIssueData(
                    category="GATEWAY_EXPENSE_MISMATCH",
                    severity="HIGH",
                    invoice_id=pay.invoice_id,
                    payment_id=pay.id,
                    detail="Gateway expense amounts do not reconcile with payment gross or fee+tax sum.",
                )
            )

    # 5. Refund checks: total active/processed <= payment amount & REFUND_DEBIT presence
    refund_sum_by_payment: dict[uuid.UUID, Decimal] = defaultdict(lambda: ZERO_MONEY)
    for ref in refunds:
        pay = payments_by_id.get(ref.payment_id)
        inv = invoices_by_id.get(ref.invoice_id)
        if pay is None or inv is None or ref.store_id != pay.store_id or ref.customer_id != pay.customer_id:
            issues.append(
                FinancialReconciliationIssueData(
                    category="OWNERSHIP_MISMATCH",
                    severity="CRITICAL",
                    invoice_id=ref.invoice_id,
                    payment_id=ref.payment_id,
                    detail="Refund ownership does not match parent payment/invoice.",
                )
            )
            continue
        if ref.status in ("PENDING", "UNKNOWN", "PROCESSED"):
            refund_sum_by_payment[ref.payment_id] += ref.amount_inr.quantize(ZERO_MONEY)
        refund_debit = ledger_by_ref.get(("REFUND", ref.id, "REFUND_DEBIT"))
        if ref.status == "PROCESSED" and _is_udhaar_eligible(inv):
            if refund_debit is None:
                issues.append(
                    FinancialReconciliationIssueData(
                        category="MISSING_REFUND_DEBIT",
                        severity="CRITICAL",
                        invoice_id=inv.id,
                        payment_id=pay.id,
                        detail="Processed refund is missing its REFUND_DEBIT ledger entry.",
                    )
                )
        elif ref.status != "PROCESSED" and refund_debit is not None:
            issues.append(
                FinancialReconciliationIssueData(
                    category="UNEXPECTED_NON_PROCESSED_REFUND_DEBIT",
                    severity="CRITICAL",
                    invoice_id=inv.id,
                    payment_id=pay.id,
                    detail=f"Refund in status {ref.status} unexpectedly has a REFUND_DEBIT entry.",
                )
            )

    for pay_id, total_ref in refund_sum_by_payment.items():
        pay = payments_by_id.get(pay_id)
        if pay is not None and total_ref.quantize(ZERO_MONEY) > pay.amount.quantize(ZERO_MONEY):
            issues.append(
                FinancialReconciliationIssueData(
                    category="REFUND_EXCEEDS_PAYMENT",
                    severity="CRITICAL",
                    invoice_id=pay.invoice_id,
                    payment_id=pay.id,
                    detail=f"Refunds total {total_ref} exceeds captured payment amount {pay.amount}.",
                )
            )

    # 6. Dispute/chargeback checks: CHARGEBACK_DEBIT only when status == 'lost'
    for disp in disputes:
        pay = payments_by_id.get(disp.payment_id)
        inv = invoices_by_id.get(disp.invoice_id)
        if pay is None or inv is None or disp.store_id != pay.store_id or disp.customer_id != pay.customer_id:
            issues.append(
                FinancialReconciliationIssueData(
                    category="OWNERSHIP_MISMATCH",
                    severity="CRITICAL",
                    invoice_id=disp.invoice_id,
                    payment_id=disp.payment_id,
                    detail="Dispute ownership does not match parent payment/invoice.",
                )
            )
            continue
        cb_debit = ledger_by_ref.get(("DISPUTE", disp.id, "CHARGEBACK_DEBIT"))
        if disp.status == "lost" and _is_udhaar_eligible(inv):
            if cb_debit is None:
                issues.append(
                    FinancialReconciliationIssueData(
                        category="MISSING_CHARGEBACK_DEBIT",
                        severity="CRITICAL",
                        invoice_id=inv.id,
                        payment_id=pay.id,
                        detail="Lost dispute is missing its CHARGEBACK_DEBIT ledger entry.",
                    )
                )
        elif disp.status != "lost" and cb_debit is not None:
            issues.append(
                FinancialReconciliationIssueData(
                    category="UNEXPECTED_NON_LOST_CHARGEBACK_DEBIT",
                    severity="CRITICAL",
                    invoice_id=inv.id,
                    payment_id=pay.id,
                    detail=f"Dispute in status {disp.status} unexpectedly has a CHARGEBACK_DEBIT entry.",
                )
            )

    return FinancialReconciliationReportData(
        store_id=store_id,
        is_reconciled=len(issues) == 0,
        checked_invoices=len(invoices),
        checked_payments=len(payments),
        checked_adjustments=len(adjustments),
        checked_ledger_entries=len(ledger_entries),
        checked_gateway_expenses=len(gateway_expenses),
        checked_refunds=len(refunds),
        checked_disputes=len(disputes),
        issue_count=len(issues),
        issues=issues,
    )
