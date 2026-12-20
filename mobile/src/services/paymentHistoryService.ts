import { createApiClient, type ApiClient } from "@/services/apiClient";
import type {
  CustomerInvoicePaymentStatus,
  CustomerPaymentMethodCode,
  PaymentVerificationStatus,
} from "@/services/customerInvoicesService";
import { ApiClientError } from "@/services/errors";
import {
  isNonEmptyString,
  isPlainRecord,
  normalizePaginationMeta,
} from "@/services/shopkeeperApiHelpers";
import { createNullTokenProvider } from "@/services/tokenProvider";
import type {
  UdhaarAuthFailureReason,
  UdhaarRequestOptions,
  UdhaarUnavailableKind,
} from "@/services/udhaarService";
import type { PaginationMeta } from "@/types";
import { normalizeMonetaryDecimalString, parseMonetaryStringToPaise } from "@/utils";

export const CUSTOMER_PAYMENT_HISTORY_PATH = "/customer/payments/history";
export const CUSTOMER_OUTSTANDING_SUMMARY_PATH = "/customer/outstanding-summary";
export const SHOPKEEPER_PAYMENT_HISTORY_PATH = "/shopkeeper/payments/history";
export const SHOPKEEPER_OUTSTANDING_SUMMARY_PATH = "/shopkeeper/outstanding-summary";
export const SHOPKEEPER_OUTSTANDING_INVOICES_PATH = "/shopkeeper/outstanding-invoices";
export const DEFAULT_PAYMENT_HISTORY_PAGE_SIZE = 20;

export function buildCustomerInvoicePaymentHistoryPath(invoiceId: string): string {
  return `/customer/invoices/${encodeURIComponent(invoiceId)}/payments/history`;
}

export function buildShopkeeperInvoicePaymentHistoryPath(invoiceId: string): string {
  return `/shopkeeper/invoices/${encodeURIComponent(invoiceId)}/payments/history`;
}

export function buildShopkeeperCustomerPaymentHistoryPath(customerId: string): string {
  return `/shopkeeper/customers/${encodeURIComponent(customerId)}/payments/history`;
}

export interface PaymentHistoryFilterSummary {
  readonly currency: "INR";
  readonly total_matching_count: number;
  readonly verified_cash_total: string;
  readonly verified_upi_total: string;
  readonly verified_razorpay_total: string;
  readonly verified_total: string;
  readonly pending_upi_total: string;
  readonly rejected_or_failed_total: string;
}

export interface CustomerPaymentHistoryItem {
  readonly payment_id: string;
  readonly invoice_id: string;
  readonly invoice_number: string;
  readonly order_id: string | null;
  readonly order_number: string | null;
  readonly store_id: string;
  readonly store_name_en: string;
  readonly store_name_hi: string | null;
  readonly currency: "INR";
  readonly payment_mode: CustomerPaymentMethodCode;
  readonly amount: string;
  readonly verification_status: PaymentVerificationStatus;
  readonly reference_masked: string | null;
  readonly invoice_original_total: string;
  readonly invoice_net_payable: string;
  readonly invoice_current_outstanding: string;
  readonly outstanding_after_payment: string | null;
  readonly verified_at: string | null;
  readonly created_at: string;
}

export interface CustomerOutstandingSummary {
  readonly store_id: string;
  readonly customer_id: string;
  readonly customer_name: string;
  readonly mobile_number: string;
  readonly currency: "INR";
  readonly total_outstanding_udhaar: string;
  readonly outstanding_invoice_count: number;
  readonly settled_invoice_count: number;
  readonly pending_upi_invoice_count: number;
  readonly total_invoice_count: number;
  readonly total_verified_payments: string;
  readonly total_verified_cash_payments: string;
  readonly total_verified_upi_payments: string;
  readonly total_pending_upi_claims: string;
  readonly total_rejected_or_failed_claims: string;
  readonly total_debit_adjustments: string;
  readonly total_credit_adjustments: string;
  readonly total_excess_credit: string;
  readonly latest_payment_at: string | null;
  readonly latest_activity_at: string | null;
  readonly ledger_reconciled: boolean;
}

export interface ShopkeeperPaymentHistoryItem {
  readonly payment_id: string;
  readonly invoice_id: string;
  readonly invoice_number: string;
  readonly invoice_source: "APP_ORDER" | "WALKIN_POS";
  readonly order_id: string | null;
  readonly order_number: string | null;
  readonly store_id: string;
  readonly customer_id: string;
  readonly customer_name: string;
  readonly customer_mobile: string | null;
  readonly is_walkin_cash_generic: boolean;
  readonly currency: "INR";
  readonly payment_mode: CustomerPaymentMethodCode;
  readonly amount: string;
  readonly verification_status: PaymentVerificationStatus;
  readonly reference_masked: string | null;
  readonly recorded_by_user_id: string;
  readonly recorded_by_name: string | null;
  readonly verified_by_user_id: string | null;
  readonly verified_by_name: string | null;
  readonly invoice_original_total: string;
  readonly invoice_net_payable: string;
  readonly invoice_current_outstanding: string;
  readonly outstanding_after_payment: string | null;
  readonly verified_at: string | null;
  readonly created_at: string;
}

export interface ShopkeeperOutstandingSummary {
  readonly store_id: string;
  readonly currency: "INR";
  readonly total_outstanding_udhaar: string;
  readonly customers_with_outstanding_count: number;
  readonly fully_paid_customers_count: number;
  readonly customers_with_pending_upi_count: number;
  readonly total_registered_customers_count: number;
  readonly outstanding_invoice_count: number;
  readonly total_verified_cash_payments: string;
  readonly registered_verified_cash_payments: string;
  readonly walkin_verified_cash_payments: string;
  readonly total_verified_upi_payments: string;
  readonly total_pending_upi_claims: string;
  readonly total_rejected_or_failed_claims: string;
  readonly total_excess_credit: string;
  readonly date_range_from: string | null;
  readonly date_range_to: string | null;
  readonly date_range_verified_collections: string;
  readonly date_range_verified_cash_collections: string;
  readonly date_range_verified_upi_collections: string;
  readonly latest_payment_at: string | null;
}

export interface ShopkeeperOutstandingInvoiceItem {
  readonly invoice_id: string;
  readonly invoice_number: string;
  readonly invoice_source: "APP_ORDER" | "WALKIN_POS";
  readonly store_id: string;
  readonly customer_id: string;
  readonly customer_name: string;
  readonly customer_mobile: string | null;
  readonly order_id: string | null;
  readonly order_number: string | null;
  readonly currency: "INR";
  readonly original_total: string;
  readonly debit_adjustment_total: string;
  readonly credit_adjustment_total: string;
  readonly net_payable_total: string;
  readonly paid_amount: string;
  readonly pending_payment_amount: string;
  readonly outstanding_amount: string;
  readonly excess_paid_amount: string;
  readonly has_excess_payment: boolean;
  readonly payment_status: CustomerInvoicePaymentStatus;
  readonly created_at: string;
}

export interface PaymentHistoryFilterParams {
  readonly dateFrom?: string;
  readonly dateTo?: string;
  readonly paymentMode?: CustomerPaymentMethodCode;
  readonly verificationStatus?: PaymentVerificationStatus;
  readonly invoiceNumber?: string;
  readonly search?: string;
  readonly minAmount?: string;
  readonly maxAmount?: string;
}

export type PaymentHistoryFilterValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error:
        | "invalid_date"
        | "invalid_date_range"
        | "invalid_amount"
        | "invalid_amount_range";
    };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(ymd: string): boolean {
  if (!ISO_DATE_RE.test(ymd)) {
    return false;
  }
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  const d = Number(ymd.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function validatePaymentHistoryFilters(
  filters: PaymentHistoryFilterParams,
): PaymentHistoryFilterValidationResult {
  const df = filters.dateFrom?.trim() ?? "";
  const dt = filters.dateTo?.trim() ?? "";
  if (df && !isValidCalendarDate(df)) {
    return { ok: false, error: "invalid_date" };
  }
  if (dt && !isValidCalendarDate(dt)) {
    return { ok: false, error: "invalid_date" };
  }
  if (df && dt && df > dt) {
    return { ok: false, error: "invalid_date_range" };
  }

  const minRaw = filters.minAmount?.trim() ?? "";
  const maxRaw = filters.maxAmount?.trim() ?? "";
  const minPaise = minRaw ? parseMonetaryStringToPaise(minRaw) : null;
  const maxPaise = maxRaw ? parseMonetaryStringToPaise(maxRaw) : null;
  if (minRaw && minPaise === null) {
    return { ok: false, error: "invalid_amount" };
  }
  if (maxRaw && maxPaise === null) {
    return { ok: false, error: "invalid_amount" };
  }
  if (minPaise !== null && maxPaise !== null && minPaise > maxPaise) {
    return { ok: false, error: "invalid_amount_range" };
  }
  return { ok: true };
}

export type CustomerPaymentHistoryLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly customerId: string;
      readonly invoiceId: string | null;
      readonly summary: PaymentHistoryFilterSummary;
      readonly payments: ReadonlyArray<CustomerPaymentHistoryItem>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: UdhaarAuthFailureReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "not_found";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: UdhaarUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type CustomerOutstandingSummaryLoadResult =
  | {
      readonly status: "ready";
      readonly summary: CustomerOutstandingSummary;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: UdhaarAuthFailureReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: UdhaarUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type ShopkeeperPaymentHistoryLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly customerId: string | null;
      readonly invoiceId: string | null;
      readonly summary: PaymentHistoryFilterSummary;
      readonly payments: ReadonlyArray<ShopkeeperPaymentHistoryItem>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: UdhaarAuthFailureReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "not_found";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: UdhaarUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type ShopkeeperOutstandingSummaryLoadResult =
  | {
      readonly status: "ready";
      readonly summary: ShopkeeperOutstandingSummary;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: UdhaarAuthFailureReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: UdhaarUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type ShopkeeperOutstandingInvoicesLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly invoices: ReadonlyArray<ShopkeeperOutstandingInvoiceItem>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: UdhaarAuthFailureReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: UdhaarUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

const VALID_MODES = new Set<CustomerPaymentMethodCode>(["CASH", "UPI", "RAZORPAY"]);
const VALID_VERIF_STATUSES = new Set<PaymentVerificationStatus>([
  "PENDING",
  "VERIFIED",
  "FAILED",
  "REJECTED",
]);
const VALID_PAY_STATUSES = new Set<CustomerInvoicePaymentStatus>([
  "UNPAID",
  "PARTIALLY_PAID",
  "PAID",
  "PENDING_VERIFICATION",
  "EXCESS_PAID",
]);

function parseMoney(value: unknown): string | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      return null;
    }
    return normalizeMonetaryDecimalString(String(value));
  }
  if (typeof value === "string") {
    return normalizeMonetaryDecimalString(value);
  }
  return null;
}

function parseOptionalMoney(value: unknown): string | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = parseMoney(value);
  return parsed === null ? undefined : parsed;
}

function parseNonNegInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function optionalText(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function sanitizePaymentHistoryFilterSummary(
  raw: unknown,
): PaymentHistoryFilterSummary | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const count = parseNonNegInt(raw.total_matching_count);
  const cash = parseMoney(raw.verified_cash_total);
  const upi = parseMoney(raw.verified_upi_total);
  const rzp = parseMoney(raw.verified_razorpay_total);
  const verified = parseMoney(raw.verified_total);
  const pending = parseMoney(raw.pending_upi_total);
  const rejected = parseMoney(raw.rejected_or_failed_total);
  if (
    count === null ||
    cash === null ||
    upi === null ||
    rzp === null ||
    verified === null ||
    pending === null ||
    rejected === null
  ) {
    return null;
  }
  return {
    currency: "INR",
    total_matching_count: count,
    verified_cash_total: cash,
    verified_upi_total: upi,
    verified_razorpay_total: rzp,
    verified_total: verified,
    pending_upi_total: pending,
    rejected_or_failed_total: rejected,
  };
}

export function sanitizeCustomerPaymentHistoryItem(
  raw: unknown,
): CustomerPaymentHistoryItem | null {
  if (!isPlainRecord(raw)) return null;
  const paymentId = isNonEmptyString(raw.payment_id) ? raw.payment_id.trim() : null;
  const invoiceId = isNonEmptyString(raw.invoice_id) ? raw.invoice_id.trim() : null;
  const invoiceNumber = isNonEmptyString(raw.invoice_number)
    ? raw.invoice_number.trim()
    : null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const storeNameEn = isNonEmptyString(raw.store_name_en) ? raw.store_name_en.trim() : null;
  const mode =
    typeof raw.payment_mode === "string" &&
    VALID_MODES.has(raw.payment_mode as CustomerPaymentMethodCode)
      ? (raw.payment_mode as CustomerPaymentMethodCode)
      : null;
  const amount = parseMoney(raw.amount);
  const vstatus =
    typeof raw.verification_status === "string" &&
    VALID_VERIF_STATUSES.has(raw.verification_status as PaymentVerificationStatus)
      ? (raw.verification_status as PaymentVerificationStatus)
      : null;
  const origTotal = parseMoney(raw.invoice_original_total);
  const netPayable = parseMoney(raw.invoice_net_payable);
  const currOutstanding = parseMoney(raw.invoice_current_outstanding);
  const afterPay = parseOptionalMoney(raw.outstanding_after_payment);
  const createdAt = isNonEmptyString(raw.created_at) ? raw.created_at.trim() : null;

  if (
    !paymentId ||
    !invoiceId ||
    !invoiceNumber ||
    !storeId ||
    !storeNameEn ||
    !mode ||
    amount === null ||
    !vstatus ||
    origTotal === null ||
    netPayable === null ||
    currOutstanding === null ||
    afterPay === undefined ||
    !createdAt
  ) {
    return null;
  }

  return {
    payment_id: paymentId,
    invoice_id: invoiceId,
    invoice_number: invoiceNumber,
    order_id: optionalText(raw.order_id),
    order_number: optionalText(raw.order_number),
    store_id: storeId,
    store_name_en: storeNameEn,
    store_name_hi: optionalText(raw.store_name_hi),
    currency: "INR",
    payment_mode: mode,
    amount,
    verification_status: vstatus,
    reference_masked: optionalText(raw.reference_masked),
    invoice_original_total: origTotal,
    invoice_net_payable: netPayable,
    invoice_current_outstanding: currOutstanding,
    outstanding_after_payment: vstatus === "VERIFIED" ? afterPay : null,
    verified_at: optionalText(raw.verified_at),
    created_at: createdAt,
  };
}

export function sanitizeShopkeeperPaymentHistoryItem(
  raw: unknown,
): ShopkeeperPaymentHistoryItem | null {
  if (!isPlainRecord(raw)) return null;
  const paymentId = isNonEmptyString(raw.payment_id) ? raw.payment_id.trim() : null;
  const invoiceId = isNonEmptyString(raw.invoice_id) ? raw.invoice_id.trim() : null;
  const invoiceNumber = isNonEmptyString(raw.invoice_number)
    ? raw.invoice_number.trim()
    : null;
  const invoiceSource =
    raw.invoice_source === "APP_ORDER" || raw.invoice_source === "WALKIN_POS"
      ? raw.invoice_source
      : null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const customerId = isNonEmptyString(raw.customer_id) ? raw.customer_id.trim() : null;
  const customerName = isNonEmptyString(raw.customer_name) ? raw.customer_name.trim() : null;
  const recordedByUserId = isNonEmptyString(raw.recorded_by_user_id)
    ? raw.recorded_by_user_id.trim()
    : null;
  const mode =
    typeof raw.payment_mode === "string" &&
    VALID_MODES.has(raw.payment_mode as CustomerPaymentMethodCode)
      ? (raw.payment_mode as CustomerPaymentMethodCode)
      : null;
  const amount = parseMoney(raw.amount);
  const vstatus =
    typeof raw.verification_status === "string" &&
    VALID_VERIF_STATUSES.has(raw.verification_status as PaymentVerificationStatus)
      ? (raw.verification_status as PaymentVerificationStatus)
      : null;
  const origTotal = parseMoney(raw.invoice_original_total);
  const netPayable = parseMoney(raw.invoice_net_payable);
  const currOutstanding = parseMoney(raw.invoice_current_outstanding);
  const afterPay = parseOptionalMoney(raw.outstanding_after_payment);
  const createdAt = isNonEmptyString(raw.created_at) ? raw.created_at.trim() : null;

  if (
    !paymentId ||
    !invoiceId ||
    !invoiceNumber ||
    !invoiceSource ||
    !storeId ||
    !customerId ||
    !customerName ||
    !recordedByUserId ||
    !mode ||
    amount === null ||
    !vstatus ||
    origTotal === null ||
    netPayable === null ||
    currOutstanding === null ||
    afterPay === undefined ||
    !createdAt
  ) {
    return null;
  }

  const isGeneric = Boolean(raw.is_walkin_cash_generic);
  return {
    payment_id: paymentId,
    invoice_id: invoiceId,
    invoice_number: invoiceNumber,
    invoice_source: invoiceSource,
    order_id: optionalText(raw.order_id),
    order_number: optionalText(raw.order_number),
    store_id: storeId,
    customer_id: customerId,
    customer_name: isGeneric ? "Walk-in Cash Customer" : customerName,
    customer_mobile: isGeneric ? null : optionalText(raw.customer_mobile),
    is_walkin_cash_generic: isGeneric,
    currency: "INR",
    payment_mode: mode,
    amount,
    verification_status: vstatus,
    reference_masked: optionalText(raw.reference_masked),
    recorded_by_user_id: recordedByUserId,
    recorded_by_name: optionalText(raw.recorded_by_name),
    verified_by_user_id: optionalText(raw.verified_by_user_id),
    verified_by_name: optionalText(raw.verified_by_name),
    invoice_original_total: origTotal,
    invoice_net_payable: netPayable,
    invoice_current_outstanding: currOutstanding,
    outstanding_after_payment: vstatus === "VERIFIED" ? afterPay : null,
    verified_at: optionalText(raw.verified_at),
    created_at: createdAt,
  };
}

export function sanitizeCustomerOutstandingSummary(
  raw: unknown,
): CustomerOutstandingSummary | null {
  if (!isPlainRecord(raw)) return null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const customerId = isNonEmptyString(raw.customer_id) ? raw.customer_id.trim() : null;
  const customerName = isNonEmptyString(raw.customer_name) ? raw.customer_name.trim() : null;
  const mobile = typeof raw.mobile_number === "string" ? raw.mobile_number.trim() : null;
  const totalDue = parseMoney(raw.total_outstanding_udhaar);
  const outCount = parseNonNegInt(raw.outstanding_invoice_count);
  const settledCount = parseNonNegInt(raw.settled_invoice_count);
  const pendingInvCount = parseNonNegInt(raw.pending_upi_invoice_count);
  const totalInvCount = parseNonNegInt(raw.total_invoice_count);
  const verifiedTotal = parseMoney(raw.total_verified_payments);
  const verifiedCash = parseMoney(raw.total_verified_cash_payments);
  const verifiedUpi = parseMoney(raw.total_verified_upi_payments);
  const pendingUpi = parseMoney(raw.total_pending_upi_claims);
  const rejectedClaims = parseMoney(raw.total_rejected_or_failed_claims);
  const debitAdj = parseMoney(raw.total_debit_adjustments);
  const creditAdj = parseMoney(raw.total_credit_adjustments);
  const excess = parseMoney(raw.total_excess_credit);
  const reconciled = typeof raw.ledger_reconciled === "boolean" ? raw.ledger_reconciled : null;

  if (
    !storeId ||
    !customerId ||
    !customerName ||
    mobile === null ||
    totalDue === null ||
    outCount === null ||
    settledCount === null ||
    pendingInvCount === null ||
    totalInvCount === null ||
    verifiedTotal === null ||
    verifiedCash === null ||
    verifiedUpi === null ||
    pendingUpi === null ||
    rejectedClaims === null ||
    debitAdj === null ||
    creditAdj === null ||
    excess === null ||
    reconciled === null
  ) {
    return null;
  }

  return {
    store_id: storeId,
    customer_id: customerId,
    customer_name: customerName,
    mobile_number: mobile,
    currency: "INR",
    total_outstanding_udhaar: totalDue,
    outstanding_invoice_count: outCount,
    settled_invoice_count: settledCount,
    pending_upi_invoice_count: pendingInvCount,
    total_invoice_count: totalInvCount,
    total_verified_payments: verifiedTotal,
    total_verified_cash_payments: verifiedCash,
    total_verified_upi_payments: verifiedUpi,
    total_pending_upi_claims: pendingUpi,
    total_rejected_or_failed_claims: rejectedClaims,
    total_debit_adjustments: debitAdj,
    total_credit_adjustments: creditAdj,
    total_excess_credit: excess,
    latest_payment_at: optionalText(raw.latest_payment_at),
    latest_activity_at: optionalText(raw.latest_activity_at),
    ledger_reconciled: reconciled,
  };
}

export function sanitizeShopkeeperOutstandingSummary(
  raw: unknown,
): ShopkeeperOutstandingSummary | null {
  if (!isPlainRecord(raw)) return null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const totalDue = parseMoney(raw.total_outstanding_udhaar);
  const custDueCount = parseNonNegInt(raw.customers_with_outstanding_count);
  const custPaidCount = parseNonNegInt(raw.fully_paid_customers_count);
  const custPendCount = parseNonNegInt(raw.customers_with_pending_upi_count);
  const custTotalCount = parseNonNegInt(raw.total_registered_customers_count);
  const outInvCount = parseNonNegInt(raw.outstanding_invoice_count);
  const cashTotal = parseMoney(raw.total_verified_cash_payments);
  const regCash = parseMoney(raw.registered_verified_cash_payments);
  const walkinCash = parseMoney(raw.walkin_verified_cash_payments);
  const upiTotal = parseMoney(raw.total_verified_upi_payments);
  const pendingUpi = parseMoney(raw.total_pending_upi_claims);
  const rejectedClaims = parseMoney(raw.total_rejected_or_failed_claims);
  const excess = parseMoney(raw.total_excess_credit);
  const rangeTotal = parseMoney(raw.date_range_verified_collections);
  const rangeCash = parseMoney(raw.date_range_verified_cash_collections);
  const rangeUpi = parseMoney(raw.date_range_verified_upi_collections);

  if (
    !storeId ||
    totalDue === null ||
    custDueCount === null ||
    custPaidCount === null ||
    custPendCount === null ||
    custTotalCount === null ||
    outInvCount === null ||
    cashTotal === null ||
    regCash === null ||
    walkinCash === null ||
    upiTotal === null ||
    pendingUpi === null ||
    rejectedClaims === null ||
    excess === null ||
    rangeTotal === null ||
    rangeCash === null ||
    rangeUpi === null
  ) {
    return null;
  }

  return {
    store_id: storeId,
    currency: "INR",
    total_outstanding_udhaar: totalDue,
    customers_with_outstanding_count: custDueCount,
    fully_paid_customers_count: custPaidCount,
    customers_with_pending_upi_count: custPendCount,
    total_registered_customers_count: custTotalCount,
    outstanding_invoice_count: outInvCount,
    total_verified_cash_payments: cashTotal,
    registered_verified_cash_payments: regCash,
    walkin_verified_cash_payments: walkinCash,
    total_verified_upi_payments: upiTotal,
    total_pending_upi_claims: pendingUpi,
    total_rejected_or_failed_claims: rejectedClaims,
    total_excess_credit: excess,
    date_range_from: optionalText(raw.date_range_from),
    date_range_to: optionalText(raw.date_range_to),
    date_range_verified_collections: rangeTotal,
    date_range_verified_cash_collections: rangeCash,
    date_range_verified_upi_collections: rangeUpi,
    latest_payment_at: optionalText(raw.latest_payment_at),
  };
}

export function sanitizeShopkeeperOutstandingInvoiceItem(
  raw: unknown,
): ShopkeeperOutstandingInvoiceItem | null {
  if (!isPlainRecord(raw)) return null;
  const invoiceId = isNonEmptyString(raw.invoice_id) ? raw.invoice_id.trim() : null;
  const invoiceNumber = isNonEmptyString(raw.invoice_number)
    ? raw.invoice_number.trim()
    : null;
  const invoiceSource =
    raw.invoice_source === "APP_ORDER" || raw.invoice_source === "WALKIN_POS"
      ? raw.invoice_source
      : null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const customerId = isNonEmptyString(raw.customer_id) ? raw.customer_id.trim() : null;
  const customerName = isNonEmptyString(raw.customer_name) ? raw.customer_name.trim() : null;
  const origTotal = parseMoney(raw.original_total);
  const debAdj = parseMoney(raw.debit_adjustment_total);
  const credAdj = parseMoney(raw.credit_adjustment_total);
  const netPayable = parseMoney(raw.net_payable_total);
  const paid = parseMoney(raw.paid_amount);
  const pending = parseMoney(raw.pending_payment_amount);
  const outstanding = parseMoney(raw.outstanding_amount);
  const excess = parseMoney(raw.excess_paid_amount);
  const status =
    typeof raw.payment_status === "string" &&
    VALID_PAY_STATUSES.has(raw.payment_status as CustomerInvoicePaymentStatus)
      ? (raw.payment_status as CustomerInvoicePaymentStatus)
      : null;
  const createdAt = isNonEmptyString(raw.created_at) ? raw.created_at.trim() : null;

  if (
    !invoiceId ||
    !invoiceNumber ||
    !invoiceSource ||
    !storeId ||
    !customerId ||
    !customerName ||
    origTotal === null ||
    debAdj === null ||
    credAdj === null ||
    netPayable === null ||
    paid === null ||
    pending === null ||
    outstanding === null ||
    excess === null ||
    !status ||
    !createdAt
  ) {
    return null;
  }

  return {
    invoice_id: invoiceId,
    invoice_number: invoiceNumber,
    invoice_source: invoiceSource,
    store_id: storeId,
    customer_id: customerId,
    customer_name: customerName,
    customer_mobile: optionalText(raw.customer_mobile),
    order_id: optionalText(raw.order_id),
    order_number: optionalText(raw.order_number),
    currency: "INR",
    original_total: origTotal,
    debit_adjustment_total: debAdj,
    credit_adjustment_total: credAdj,
    net_payable_total: netPayable,
    paid_amount: paid,
    pending_payment_amount: pending,
    outstanding_amount: outstanding,
    excess_paid_amount: excess,
    has_excess_payment: Boolean(raw.has_excess_payment),
    payment_status: status,
    created_at: createdAt,
  };
}

async function resolveAuthenticatedClient(
  options: UdhaarRequestOptions,
  missingMessage: string,
): Promise<
  | { readonly ok: true; readonly client: ApiClient }
  | {
      readonly ok: false;
      readonly failure: {
        readonly status: "unauthenticated";
        readonly reason: "missing_token";
        readonly message: string;
        readonly requestId: null;
      };
    }
> {
  if (options.client) {
    return { ok: true, client: options.client };
  }
  const provider = options.tokenProvider ?? createNullTokenProvider();
  const token = await Promise.resolve(provider.getAccessToken());
  if (!token || token.trim().length === 0) {
    return {
      ok: false,
      failure: {
        status: "unauthenticated",
        reason: "missing_token",
        message: missingMessage,
        requestId: null,
      },
    };
  }
  return { ok: true, client: createApiClient({ tokenProvider: provider }) };
}

type PaymentHistoryFailure =
  | {
      readonly status: "unauthenticated";
      readonly reason: UdhaarAuthFailureReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: UdhaarUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

function mapFailure(err: unknown, fallback: string): PaymentHistoryFailure {
  if (err instanceof ApiClientError) {
    if (err.statusCode === 401) {
      return {
        status: "unauthenticated",
        reason: "unauthorized",
        message: err.message,
        requestId: err.requestId,
      };
    }
    if (err.statusCode === 403) {
      return {
        status: "unauthenticated",
        reason: "forbidden",
        message: err.message,
        requestId: err.requestId,
      };
    }
    return {
      status: "unavailable",
      errorKind:
        err.kind === "NETWORK_ERROR" || err.kind === "TIMEOUT_ERROR" ? "network" : "server",
      message: err.message,
      requestId: err.requestId,
    };
  }
  return {
    status: "unavailable",
    errorKind: "network",
    message: err instanceof Error && err.message ? err.message : fallback,
    requestId: null,
  };
}

function buildFilterQuery(
  filters: PaymentHistoryFilterParams & { readonly page?: number; readonly pageSize?: number },
): Record<string, string | number | undefined> {
  const df = filters.dateFrom?.trim();
  const dt = filters.dateTo?.trim();
  const inv = filters.invoiceNumber?.trim();
  const search = filters.search?.trim();
  const minAmt = filters.minAmount?.trim();
  const maxAmt = filters.maxAmount?.trim();
  return {
    page: filters.page ?? 1,
    page_size: filters.pageSize ?? DEFAULT_PAYMENT_HISTORY_PAGE_SIZE,
    ...(df ? { date_from: df } : {}),
    ...(dt ? { date_to: dt } : {}),
    ...(filters.paymentMode ? { payment_mode: filters.paymentMode } : {}),
    ...(filters.verificationStatus
      ? { verification_status: filters.verificationStatus }
      : {}),
    ...(inv ? { invoice_number: inv } : {}),
    ...(search ? { search } : {}),
    ...(minAmt ? { min_amount: minAmt } : {}),
    ...(maxAmt ? { max_amount: maxAmt } : {}),
  };
}

export interface LoadCustomerPaymentHistoryOptions
  extends UdhaarRequestOptions,
    PaymentHistoryFilterParams {
  readonly invoiceId?: string;
  readonly page?: number;
  readonly pageSize?: number;
}

export async function loadCustomerPaymentHistory(
  options: LoadCustomerPaymentHistoryOptions = {},
): Promise<CustomerPaymentHistoryLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Customer authentication token is required to view payment history.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_PAYMENT_HISTORY_PAGE_SIZE;
  const path = options.invoiceId
    ? buildCustomerInvoicePaymentHistoryPath(options.invoiceId)
    : CUSTOMER_PAYMENT_HISTORY_PATH;

  try {
    const res = await clientRes.client.requestEnvelope<unknown>(path, {
      method: "GET",
      authenticated: true,
      query: buildFilterQuery({ ...options, page, pageSize }),
      signal: options.signal,
    });
    if (!isPlainRecord(res.data) || !Array.isArray(res.data.payments)) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed customer payment history payload.",
        requestId: res.requestId,
      };
    }
    const storeId = isNonEmptyString(res.data.store_id) ? res.data.store_id.trim() : null;
    const customerId = isNonEmptyString(res.data.customer_id)
      ? res.data.customer_id.trim()
      : null;
    const summary = sanitizePaymentHistoryFilterSummary(res.data.summary);
    const payments: CustomerPaymentHistoryItem[] = [];
    for (const rawItem of res.data.payments) {
      const parsed = sanitizeCustomerPaymentHistoryItem(rawItem);
      if (!parsed) {
        return {
          status: "unavailable",
          errorKind: "malformed",
          message: "Received malformed payment history record.",
          requestId: res.requestId,
        };
      }
      payments.push(parsed);
    }
    const meta = normalizePaginationMeta(res.meta, page, pageSize, payments.length);
    if (!storeId || !customerId || !summary || !meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Payment history response is missing required summary or pagination metadata.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && storeId !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Payment history store context mismatch.",
        requestId: res.requestId,
      };
    }
    if (options.expectedCustomerId && customerId !== options.expectedCustomerId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Payment history customer context mismatch.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      storeId,
      customerId,
      invoiceId: optionalText(res.data.invoice_id),
      summary,
      payments,
      meta,
      requestId: res.requestId,
    };
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 404) {
      return { status: "not_found", message: err.message, requestId: err.requestId };
    }
    return mapFailure(err, "Unable to load customer payment history.");
  }
}

export async function loadCustomerOutstandingSummary(
  options: UdhaarRequestOptions = {},
): Promise<CustomerOutstandingSummaryLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Customer authentication token is required to view outstanding balance summary.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      CUSTOMER_OUTSTANDING_SUMMARY_PATH,
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );
    const summary = sanitizeCustomerOutstandingSummary(res.data);
    if (!summary) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed customer outstanding summary payload.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && summary.store_id !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Outstanding summary store context mismatch.",
        requestId: res.requestId,
      };
    }
    if (options.expectedCustomerId && summary.customer_id !== options.expectedCustomerId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Outstanding summary customer context mismatch.",
        requestId: res.requestId,
      };
    }
    return { status: "ready", summary, requestId: res.requestId };
  } catch (err) {
    return mapFailure(err, "Unable to load customer outstanding summary.");
  }
}

export interface LoadShopkeeperPaymentHistoryOptions
  extends UdhaarRequestOptions,
    PaymentHistoryFilterParams {
  readonly invoiceId?: string;
  readonly customerId?: string;
  readonly page?: number;
  readonly pageSize?: number;
}

export async function loadShopkeeperPaymentHistory(
  options: LoadShopkeeperPaymentHistoryOptions = {},
): Promise<ShopkeeperPaymentHistoryLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required to view store payment history.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_PAYMENT_HISTORY_PAGE_SIZE;
  const path = options.invoiceId
    ? buildShopkeeperInvoicePaymentHistoryPath(options.invoiceId)
    : options.customerId
      ? buildShopkeeperCustomerPaymentHistoryPath(options.customerId)
      : SHOPKEEPER_PAYMENT_HISTORY_PATH;

  try {
    const res = await clientRes.client.requestEnvelope<unknown>(path, {
      method: "GET",
      authenticated: true,
      query: buildFilterQuery({ ...options, page, pageSize }),
      signal: options.signal,
    });
    if (!isPlainRecord(res.data) || !Array.isArray(res.data.payments)) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed store payment history payload.",
        requestId: res.requestId,
      };
    }
    const storeId = isNonEmptyString(res.data.store_id) ? res.data.store_id.trim() : null;
    const summary = sanitizePaymentHistoryFilterSummary(res.data.summary);
    const payments: ShopkeeperPaymentHistoryItem[] = [];
    for (const rawItem of res.data.payments) {
      const parsed = sanitizeShopkeeperPaymentHistoryItem(rawItem);
      if (!parsed) {
        return {
          status: "unavailable",
          errorKind: "malformed",
          message: "Received malformed store payment record.",
          requestId: res.requestId,
        };
      }
      payments.push(parsed);
    }
    const meta = normalizePaginationMeta(res.meta, page, pageSize, payments.length);
    if (!storeId || !summary || !meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Store payment history response is missing summary or pagination metadata.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && storeId !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Store payment history store context mismatch.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      storeId,
      customerId: optionalText(res.data.customer_id),
      invoiceId: optionalText(res.data.invoice_id),
      summary,
      payments,
      meta,
      requestId: res.requestId,
    };
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 404) {
      return { status: "not_found", message: err.message, requestId: err.requestId };
    }
    return mapFailure(err, "Unable to load store payment history.");
  }
}

export async function loadShopkeeperOutstandingSummary(
  options: UdhaarRequestOptions & {
    readonly dateFrom?: string;
    readonly dateTo?: string;
  } = {},
): Promise<ShopkeeperOutstandingSummaryLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required to view store outstanding summary.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const df = options.dateFrom?.trim();
  const dt = options.dateTo?.trim();
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      SHOPKEEPER_OUTSTANDING_SUMMARY_PATH,
      {
        method: "GET",
        authenticated: true,
        query: {
          ...(df ? { date_from: df } : {}),
          ...(dt ? { date_to: dt } : {}),
        },
        signal: options.signal,
      },
    );
    const summary = sanitizeShopkeeperOutstandingSummary(res.data);
    if (!summary) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed store outstanding summary payload.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && summary.store_id !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Store outstanding summary store context mismatch.",
        requestId: res.requestId,
      };
    }
    return { status: "ready", summary, requestId: res.requestId };
  } catch (err) {
    return mapFailure(err, "Unable to load store outstanding summary.");
  }
}

export async function loadShopkeeperOutstandingInvoices(
  options: UdhaarRequestOptions & {
    readonly onlyOutstanding?: boolean;
    readonly onlyPendingUpi?: boolean;
    readonly search?: string;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
): Promise<ShopkeeperOutstandingInvoicesLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_PAYMENT_HISTORY_PAGE_SIZE;
  const search = options.search?.trim();
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      SHOPKEEPER_OUTSTANDING_INVOICES_PATH,
      {
        method: "GET",
        authenticated: true,
        query: {
          page,
          page_size: pageSize,
          only_outstanding: options.onlyOutstanding ?? true,
          only_pending_upi: Boolean(options.onlyPendingUpi),
          ...(search ? { search } : {}),
        },
        signal: options.signal,
      },
    );
    if (!isPlainRecord(res.data) || !Array.isArray(res.data.invoices)) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed store outstanding invoices payload.",
        requestId: res.requestId,
      };
    }
    const storeId = isNonEmptyString(res.data.store_id) ? res.data.store_id.trim() : null;
    const invoices: ShopkeeperOutstandingInvoiceItem[] = [];
    for (const rawInv of res.data.invoices) {
      const parsed = sanitizeShopkeeperOutstandingInvoiceItem(rawInv);
      if (!parsed) {
        return {
          status: "unavailable",
          errorKind: "malformed",
          message: "Received malformed store outstanding invoice item.",
          requestId: res.requestId,
        };
      }
      invoices.push(parsed);
    }
    const meta = normalizePaginationMeta(res.meta, page, pageSize, invoices.length);
    if (!storeId || !meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Store outstanding invoices missing store or pagination metadata.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && storeId !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Store outstanding invoices store context mismatch.",
        requestId: res.requestId,
      };
    }
    return { status: "ready", storeId, invoices, meta, requestId: res.requestId };
  } catch (err) {
    return mapFailure(err, "Unable to load store outstanding invoices.");
  }
}

export function mergePaginatedCustomerPaymentHistory(
  existing: ReadonlyArray<CustomerPaymentHistoryItem>,
  incoming: ReadonlyArray<CustomerPaymentHistoryItem>,
): ReadonlyArray<CustomerPaymentHistoryItem> {
  const seen = new Set(existing.map((p) => p.payment_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.payment_id)) {
      seen.add(item.payment_id);
      merged.push(item);
    }
  }
  return merged;
}

export function mergePaginatedShopkeeperPaymentHistory(
  existing: ReadonlyArray<ShopkeeperPaymentHistoryItem>,
  incoming: ReadonlyArray<ShopkeeperPaymentHistoryItem>,
): ReadonlyArray<ShopkeeperPaymentHistoryItem> {
  const seen = new Set(existing.map((p) => p.payment_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.payment_id)) {
      seen.add(item.payment_id);
      merged.push(item);
    }
  }
  return merged;
}

export function mergePaginatedShopkeeperOutstandingInvoices(
  existing: ReadonlyArray<ShopkeeperOutstandingInvoiceItem>,
  incoming: ReadonlyArray<ShopkeeperOutstandingInvoiceItem>,
): ReadonlyArray<ShopkeeperOutstandingInvoiceItem> {
  const seen = new Set(existing.map((i) => i.invoice_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.invoice_id)) {
      seen.add(item.invoice_id);
      merged.push(item);
    }
  }
  return merged;
}
