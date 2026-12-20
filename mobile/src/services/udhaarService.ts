import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import type {
  CustomerInvoiceAdjustmentSummary,
  CustomerInvoicePaymentRecord,
  CustomerInvoicePaymentStatus,
  CustomerPaymentMethodCode,
  PaymentVerificationStatus,
} from "@/services/customerInvoicesService";
import {
  isNonEmptyString,
  isPlainRecord,
  normalizePaginationMeta,
} from "@/services/shopkeeperApiHelpers";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { PaginationMeta } from "@/types";
import { normalizeMonetaryDecimalString } from "@/utils";

export const CUSTOMER_UDHAAR_ENDPOINT_PATH = "/customer/udhaar";
export const CUSTOMER_UDHAAR_ENTRIES_PATH = "/customer/udhaar/entries";
export const CUSTOMER_UDHAAR_INVOICES_PATH = "/customer/udhaar/invoices";
export const SHOPKEEPER_UDHAAR_ENDPOINT_PATH = "/shopkeeper/udhaar";
export const DEFAULT_UDHAAR_PAGE_SIZE = 20;

export function buildShopkeeperCustomerUdhaarPath(customerId: string): string {
  return `/shopkeeper/udhaar/customers/${encodeURIComponent(customerId)}`;
}

export function buildShopkeeperCustomerUdhaarEntriesPath(customerId: string): string {
  return `/shopkeeper/udhaar/customers/${encodeURIComponent(customerId)}/entries`;
}

export function buildShopkeeperCustomerUdhaarInvoicesPath(customerId: string): string {
  return `/shopkeeper/udhaar/customers/${encodeURIComponent(customerId)}/invoices`;
}

export type UdhaarEntryType =
  | "INVOICE_DEBIT"
  | "PAYMENT_CREDIT"
  | "ADJUSTMENT_DEBIT"
  | "ADJUSTMENT_CREDIT";

export type UdhaarReferenceType = "INVOICE" | "PAYMENT" | "ADJUSTMENT";

export interface UdhaarLedgerEntry {
  readonly ledger_entry_id: string;
  readonly store_id: string;
  readonly customer_id: string;
  readonly invoice_id: string;
  readonly invoice_number: string;
  readonly entry_type: UdhaarEntryType;
  readonly reference_type: UdhaarReferenceType;
  readonly reference_id: string;
  readonly reference_label: string | null;
  readonly payment_mode: CustomerPaymentMethodCode | null;
  readonly adjustment_reason: string | null;
  readonly debit_amount: string;
  readonly credit_amount: string;
  readonly created_by_user_id: string | null;
  readonly created_at: string;
}

export interface UdhaarCustomerInvoiceDetail {
  readonly invoice_id: string;
  readonly invoice_number: string;
  readonly invoice_source: "APP_ORDER" | "WALKIN_POS";
  readonly store_id: string;
  readonly customer_id: string;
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
  readonly is_immutable: true;
  readonly adjustments: ReadonlyArray<CustomerInvoiceAdjustmentSummary>;
  readonly payments: ReadonlyArray<CustomerInvoicePaymentRecord>;
  readonly created_at: string;
}

export interface CustomerUdhaarSummary {
  readonly store_id: string;
  readonly customer_id: string;
  readonly customer_name: string;
  readonly mobile_number: string;
  readonly currency: "INR";
  readonly total_outstanding_udhaar: string;
  readonly outstanding_invoice_count: number;
  readonly total_invoice_count: number;
  readonly total_excess_credit: string;
  readonly total_debit_entries: string;
  readonly total_credit_entries: string;
  readonly total_verified_payments: string;
  readonly pending_payment_amount: string;
  readonly latest_activity_at: string | null;
  readonly ledger_reconciled: boolean;
}

export interface ShopkeeperCustomerUdhaarSummaryItem {
  readonly customer_id: string;
  readonly customer_name: string;
  readonly mobile_number: string;
  readonly total_outstanding_udhaar: string;
  readonly outstanding_invoice_count: number;
  readonly total_invoice_count: number;
  readonly total_excess_credit: string;
  readonly total_debit_entries: string;
  readonly total_credit_entries: string;
  readonly total_verified_payments: string;
  readonly pending_payment_amount: string;
  readonly latest_activity_at: string | null;
  readonly ledger_reconciled: boolean;
}

export interface ShopkeeperUdhaarDashboard {
  readonly store_id: string;
  readonly currency: "INR";
  readonly total_store_udhaar_outstanding: string;
  readonly customers_with_outstanding_count: number;
  readonly total_registered_customers_count: number;
  readonly total_excess_credit: string;
  readonly customers: ReadonlyArray<ShopkeeperCustomerUdhaarSummaryItem>;
}

export type UdhaarAuthFailureReason = "missing_token" | "unauthorized" | "forbidden";
export type UdhaarUnavailableKind = "network" | "server" | "malformed" | "isolation_mismatch";

export type CustomerUdhaarSummaryLoadResult =
  | {
      readonly status: "ready";
      readonly summary: CustomerUdhaarSummary;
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

export type UdhaarEntriesLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly customerId: string;
      readonly customerName?: string;
      readonly mobileNumber?: string;
      readonly entries: ReadonlyArray<UdhaarLedgerEntry>;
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

export type UdhaarInvoicesLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly customerId: string;
      readonly customerName?: string;
      readonly mobileNumber?: string;
      readonly invoices: ReadonlyArray<UdhaarCustomerInvoiceDetail>;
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

export type ShopkeeperUdhaarDashboardLoadResult =
  | {
      readonly status: "ready";
      readonly dashboard: ShopkeeperUdhaarDashboard;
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

export type ShopkeeperCustomerUdhaarSummaryLoadResult =
  | {
      readonly status: "ready";
      readonly customer: ShopkeeperCustomerUdhaarSummaryItem;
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

export interface UdhaarRequestOptions {
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly expectedCustomerId?: string;
  readonly signal?: AbortSignal;
}

export interface UdhaarPaginatedRequestOptions extends UdhaarRequestOptions {
  readonly page?: number;
  readonly pageSize?: number;
}

export type UdhaarCustomerStatusFilter =
  | "ALL"
  | "OUTSTANDING"
  | "FULLY_PAID"
  | "PENDING_UPI";

export interface ShopkeeperUdhaarDashboardOptions extends UdhaarPaginatedRequestOptions {
  readonly search?: string;
  readonly onlyOutstanding?: boolean;
  readonly statusFilter?: UdhaarCustomerStatusFilter;
}

const VALID_ENTRY_TYPES = new Set<UdhaarEntryType>([
  "INVOICE_DEBIT",
  "PAYMENT_CREDIT",
  "ADJUSTMENT_DEBIT",
  "ADJUSTMENT_CREDIT",
]);

const VALID_REF_TYPES = new Set<UdhaarReferenceType>([
  "INVOICE",
  "PAYMENT",
  "ADJUSTMENT",
]);

const VALID_PAYMENT_STATUSES = new Set<CustomerInvoicePaymentStatus>([
  "UNPAID",
  "PARTIALLY_PAID",
  "PAID",
  "PENDING_VERIFICATION",
  "EXCESS_PAID",
]);

const VALID_PAYMENT_MODES = new Set<CustomerPaymentMethodCode>([
  "CASH",
  "UPI",
  "RAZORPAY",
]);

const VALID_VERIFICATION_STATUSES = new Set<PaymentVerificationStatus>([
  "PENDING",
  "VERIFIED",
  "FAILED",
  "REJECTED",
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

function parseNonNegInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function optionalText(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function sanitizeUdhaarLedgerEntry(raw: unknown): UdhaarLedgerEntry | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const ledgerEntryId = isNonEmptyString(raw.ledger_entry_id)
    ? raw.ledger_entry_id.trim()
    : null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const customerId = isNonEmptyString(raw.customer_id) ? raw.customer_id.trim() : null;
  const invoiceId = isNonEmptyString(raw.invoice_id) ? raw.invoice_id.trim() : null;
  const invoiceNumber = isNonEmptyString(raw.invoice_number)
    ? raw.invoice_number.trim()
    : null;
  const entryType =
    typeof raw.entry_type === "string" &&
    VALID_ENTRY_TYPES.has(raw.entry_type as UdhaarEntryType)
      ? (raw.entry_type as UdhaarEntryType)
      : null;
  const refType =
    typeof raw.reference_type === "string" &&
    VALID_REF_TYPES.has(raw.reference_type as UdhaarReferenceType)
      ? (raw.reference_type as UdhaarReferenceType)
      : null;
  const refId = isNonEmptyString(raw.reference_id) ? raw.reference_id.trim() : null;
  const debitAmount = parseMoney(raw.debit_amount);
  const creditAmount = parseMoney(raw.credit_amount);
  const createdAt = isNonEmptyString(raw.created_at) ? raw.created_at.trim() : null;

  if (
    !ledgerEntryId ||
    !storeId ||
    !customerId ||
    !invoiceId ||
    !invoiceNumber ||
    !entryType ||
    !refType ||
    !refId ||
    debitAmount === null ||
    creditAmount === null ||
    !createdAt
  ) {
    return null;
  }

  const rawMode = raw.payment_mode;
  const paymentMode =
    typeof rawMode === "string" && VALID_PAYMENT_MODES.has(rawMode as CustomerPaymentMethodCode)
      ? (rawMode as CustomerPaymentMethodCode)
      : null;

  return {
    ledger_entry_id: ledgerEntryId,
    store_id: storeId,
    customer_id: customerId,
    invoice_id: invoiceId,
    invoice_number: invoiceNumber,
    entry_type: entryType,
    reference_type: refType,
    reference_id: refId,
    reference_label: optionalText(raw.reference_label),
    payment_mode: paymentMode,
    adjustment_reason: optionalText(raw.adjustment_reason),
    debit_amount: debitAmount,
    credit_amount: creditAmount,
    created_by_user_id: optionalText(raw.created_by_user_id),
    created_at: createdAt,
  };
}

export function sanitizeUdhaarInvoiceDetail(raw: unknown): UdhaarCustomerInvoiceDetail | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const invoiceId = isNonEmptyString(raw.invoice_id) ? raw.invoice_id.trim() : null;
  const invoiceNumber = isNonEmptyString(raw.invoice_number)
    ? raw.invoice_number.trim()
    : null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const customerId = isNonEmptyString(raw.customer_id) ? raw.customer_id.trim() : null;
  const invoiceSource =
    raw.invoice_source === "APP_ORDER" || raw.invoice_source === "WALKIN_POS"
      ? raw.invoice_source
      : null;
  const originalTotal = parseMoney(raw.original_total);
  const debitAdjustmentTotal = parseMoney(raw.debit_adjustment_total);
  const creditAdjustmentTotal = parseMoney(raw.credit_adjustment_total);
  const netPayableTotal = parseMoney(raw.net_payable_total);
  const paidAmount = parseMoney(raw.paid_amount);
  const pendingAmount = parseMoney(raw.pending_payment_amount);
  const outstandingAmount = parseMoney(raw.outstanding_amount);
  const excessAmount = parseMoney(raw.excess_paid_amount);
  const paymentStatus =
    typeof raw.payment_status === "string" &&
    VALID_PAYMENT_STATUSES.has(raw.payment_status as CustomerInvoicePaymentStatus)
      ? (raw.payment_status as CustomerInvoicePaymentStatus)
      : null;
  const createdAt = isNonEmptyString(raw.created_at) ? raw.created_at.trim() : null;

  if (
    !invoiceId ||
    !invoiceNumber ||
    !storeId ||
    !customerId ||
    !invoiceSource ||
    originalTotal === null ||
    debitAdjustmentTotal === null ||
    creditAdjustmentTotal === null ||
    netPayableTotal === null ||
    paidAmount === null ||
    pendingAmount === null ||
    outstandingAmount === null ||
    excessAmount === null ||
    !paymentStatus ||
    !createdAt ||
    !Array.isArray(raw.adjustments) ||
    !Array.isArray(raw.payments)
  ) {
    return null;
  }

  const adjustments: CustomerInvoiceAdjustmentSummary[] = [];
  for (const rawAdj of raw.adjustments) {
    if (!isPlainRecord(rawAdj)) return null;
    const adjustmentId = isNonEmptyString(rawAdj.adjustment_id)
      ? rawAdj.adjustment_id.trim()
      : null;
    const adjustmentNumber = isNonEmptyString(rawAdj.adjustment_number)
      ? rawAdj.adjustment_number.trim()
      : null;
    const adjType =
      rawAdj.adjustment_type === "CREDIT" || rawAdj.adjustment_type === "DEBIT"
        ? rawAdj.adjustment_type
        : null;
    const amount = parseMoney(rawAdj.amount);
    const reason = isNonEmptyString(rawAdj.reason) ? rawAdj.reason.trim() : null;
    const adjCreatedAt = isNonEmptyString(rawAdj.created_at)
      ? rawAdj.created_at.trim()
      : null;
    if (!adjustmentId || !adjustmentNumber || !adjType || amount === null || !reason || !adjCreatedAt) {
      return null;
    }
    adjustments.push({
      adjustment_id: adjustmentId,
      adjustment_number: adjustmentNumber,
      adjustment_type: adjType,
      amount,
      reason,
      created_at: adjCreatedAt,
    });
  }

  const payments: CustomerInvoicePaymentRecord[] = [];
  for (const rawPay of raw.payments) {
    if (!isPlainRecord(rawPay)) return null;
    const paymentId = isNonEmptyString(rawPay.payment_id) ? rawPay.payment_id.trim() : null;
    const payInvId = isNonEmptyString(rawPay.invoice_id) ? rawPay.invoice_id.trim() : null;
    const mode =
      typeof rawPay.payment_mode === "string" &&
      VALID_PAYMENT_MODES.has(rawPay.payment_mode as CustomerPaymentMethodCode)
        ? (rawPay.payment_mode as CustomerPaymentMethodCode)
        : null;
    const amount = parseMoney(rawPay.amount);
    const vstatus =
      typeof rawPay.verification_status === "string" &&
      VALID_VERIFICATION_STATUSES.has(rawPay.verification_status as PaymentVerificationStatus)
        ? (rawPay.verification_status as PaymentVerificationStatus)
        : null;
    const payCreatedAt = isNonEmptyString(rawPay.created_at)
      ? rawPay.created_at.trim()
      : null;
    if (!paymentId || !payInvId || !mode || amount === null || !vstatus || !payCreatedAt) {
      return null;
    }
    payments.push({
      payment_id: paymentId,
      invoice_id: payInvId,
      payment_mode: mode,
      amount,
      verification_status: vstatus,
      reference: optionalText(rawPay.reference),
      verified_at: optionalText(rawPay.verified_at),
      created_at: payCreatedAt,
    });
  }

  return {
    invoice_id: invoiceId,
    invoice_number: invoiceNumber,
    invoice_source: invoiceSource,
    store_id: storeId,
    customer_id: customerId,
    order_id: optionalText(raw.order_id),
    order_number: optionalText(raw.order_number),
    currency: "INR",
    original_total: originalTotal,
    debit_adjustment_total: debitAdjustmentTotal,
    credit_adjustment_total: creditAdjustmentTotal,
    net_payable_total: netPayableTotal,
    paid_amount: paidAmount,
    pending_payment_amount: pendingAmount,
    outstanding_amount: outstandingAmount,
    excess_paid_amount: excessAmount,
    has_excess_payment: Boolean(raw.has_excess_payment),
    payment_status: paymentStatus,
    is_immutable: true,
    adjustments,
    payments,
    created_at: createdAt,
  };
}

function sanitizeCustomerSummaryMetrics(raw: Record<string, unknown>) {
  const customerId = isNonEmptyString(raw.customer_id) ? raw.customer_id.trim() : null;
  const customerName = isNonEmptyString(raw.customer_name) ? raw.customer_name.trim() : null;
  const mobileNumber = typeof raw.mobile_number === "string" ? raw.mobile_number.trim() : null;
  const outstanding = parseMoney(raw.total_outstanding_udhaar);
  const outstandingInvoiceCount = parseNonNegInt(raw.outstanding_invoice_count);
  const totalInvoiceCount = parseNonNegInt(raw.total_invoice_count);
  const excessCredit = parseMoney(raw.total_excess_credit);
  const debitEntries = parseMoney(raw.total_debit_entries);
  const creditEntries = parseMoney(raw.total_credit_entries);
  const verifiedPayments = parseMoney(raw.total_verified_payments);
  const pendingPayment = parseMoney(raw.pending_payment_amount);
  const ledgerReconciled =
    typeof raw.ledger_reconciled === "boolean" ? raw.ledger_reconciled : null;

  if (
    !customerId ||
    !customerName ||
    mobileNumber === null ||
    outstanding === null ||
    outstandingInvoiceCount === null ||
    totalInvoiceCount === null ||
    excessCredit === null ||
    debitEntries === null ||
    creditEntries === null ||
    verifiedPayments === null ||
    pendingPayment === null ||
    ledgerReconciled === null
  ) {
    return null;
  }

  return {
    customer_id: customerId,
    customer_name: customerName,
    mobile_number: mobileNumber,
    total_outstanding_udhaar: outstanding,
    outstanding_invoice_count: outstandingInvoiceCount,
    total_invoice_count: totalInvoiceCount,
    total_excess_credit: excessCredit,
    total_debit_entries: debitEntries,
    total_credit_entries: creditEntries,
    total_verified_payments: verifiedPayments,
    pending_payment_amount: pendingPayment,
    latest_activity_at: optionalText(raw.latest_activity_at),
    ledger_reconciled: ledgerReconciled,
  };
}

export function sanitizeCustomerUdhaarSummary(raw: unknown): CustomerUdhaarSummary | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const metrics = sanitizeCustomerSummaryMetrics(raw);
  if (!storeId || !metrics) {
    return null;
  }
  return {
    store_id: storeId,
    currency: "INR",
    ...metrics,
  };
}

export function sanitizeShopkeeperCustomerUdhaarItem(
  raw: unknown,
): ShopkeeperCustomerUdhaarSummaryItem | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  return sanitizeCustomerSummaryMetrics(raw);
}

export function sanitizeShopkeeperUdhaarDashboard(
  raw: unknown,
): ShopkeeperUdhaarDashboard | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const totalDue = parseMoney(raw.total_store_udhaar_outstanding);
  const dueCount = parseNonNegInt(raw.customers_with_outstanding_count);
  const totalCount = parseNonNegInt(raw.total_registered_customers_count);
  const totalExcess = parseMoney(raw.total_excess_credit);
  if (
    !storeId ||
    totalDue === null ||
    dueCount === null ||
    totalCount === null ||
    totalExcess === null ||
    !Array.isArray(raw.customers)
  ) {
    return null;
  }
  const customers: ShopkeeperCustomerUdhaarSummaryItem[] = [];
  for (const rawItem of raw.customers) {
    const item = sanitizeShopkeeperCustomerUdhaarItem(rawItem);
    if (!item) {
      return null;
    }
    customers.push(item);
  }
  return {
    store_id: storeId,
    currency: "INR",
    total_store_udhaar_outstanding: totalDue,
    customers_with_outstanding_count: dueCount,
    total_registered_customers_count: totalCount,
    total_excess_credit: totalExcess,
    customers,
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

type UdhaarFailureResult =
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

function mapFailure(err: unknown, fallbackMessage: string): UdhaarFailureResult {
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
    message: err instanceof Error && err.message ? err.message : fallbackMessage,
    requestId: null,
  };
}

export async function loadCustomerUdhaarSummary(
  options: UdhaarRequestOptions = {},
): Promise<CustomerUdhaarSummaryLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Customer authentication token is required to view your Udhaar ledger.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(CUSTOMER_UDHAAR_ENDPOINT_PATH, {
      method: "GET",
      authenticated: true,
      signal: options.signal,
    });
    const summary = sanitizeCustomerUdhaarSummary(res.data);
    if (!summary) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed Udhaar summary from the server.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && summary.store_id !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Udhaar store context does not match the signed-in store.",
        requestId: res.requestId,
      };
    }
    if (options.expectedCustomerId && summary.customer_id !== options.expectedCustomerId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Udhaar customer context does not match the signed-in customer.",
        requestId: res.requestId,
      };
    }
    return { status: "ready", summary, requestId: res.requestId };
  } catch (err) {
    return mapFailure(err, "Unable to load your Udhaar ledger summary.");
  }
}

export async function loadCustomerUdhaarEntries(
  options: UdhaarPaginatedRequestOptions = {},
): Promise<UdhaarEntriesLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Customer authentication token is required to view ledger entries.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_UDHAAR_PAGE_SIZE;
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(CUSTOMER_UDHAAR_ENTRIES_PATH, {
      method: "GET",
      authenticated: true,
      query: { page, page_size: pageSize },
      signal: options.signal,
    });
    if (!isPlainRecord(res.data) || !Array.isArray(res.data.entries)) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed Udhaar statement entries from the server.",
        requestId: res.requestId,
      };
    }
    const storeId = isNonEmptyString(res.data.store_id) ? res.data.store_id.trim() : null;
    const customerId = isNonEmptyString(res.data.customer_id)
      ? res.data.customer_id.trim()
      : null;
    const entries: UdhaarLedgerEntry[] = [];
    for (const rawEntry of res.data.entries) {
      const sanitized = sanitizeUdhaarLedgerEntry(rawEntry);
      if (!sanitized) {
        return {
          status: "unavailable",
          errorKind: "malformed",
          message: "Received malformed Udhaar entry record from the server.",
          requestId: res.requestId,
        };
      }
      entries.push(sanitized);
    }
    const meta = normalizePaginationMeta(res.meta, page, pageSize, entries.length);
    if (!storeId || !customerId || !meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Udhaar statement response is missing required store or pagination metadata.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && storeId !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Udhaar statement store context does not match.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      storeId,
      customerId,
      entries,
      meta,
      requestId: res.requestId,
    };
  } catch (err) {
    return mapFailure(err, "Unable to load Udhaar entries.");
  }
}

export async function loadCustomerUdhaarInvoices(
  options: UdhaarPaginatedRequestOptions = {},
): Promise<UdhaarInvoicesLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Customer authentication token is required to view invoice balances.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_UDHAAR_PAGE_SIZE;
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(CUSTOMER_UDHAAR_INVOICES_PATH, {
      method: "GET",
      authenticated: true,
      query: { page, page_size: pageSize },
      signal: options.signal,
    });
    if (!isPlainRecord(res.data) || !Array.isArray(res.data.invoices)) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed Udhaar invoices payload from the server.",
        requestId: res.requestId,
      };
    }
    const storeId = isNonEmptyString(res.data.store_id) ? res.data.store_id.trim() : null;
    const customerId = isNonEmptyString(res.data.customer_id)
      ? res.data.customer_id.trim()
      : null;
    const invoices: UdhaarCustomerInvoiceDetail[] = [];
    for (const rawInv of res.data.invoices) {
      const sanitized = sanitizeUdhaarInvoiceDetail(rawInv);
      if (!sanitized) {
        return {
          status: "unavailable",
          errorKind: "malformed",
          message: "Received malformed invoice Udhaar details from the server.",
          requestId: res.requestId,
        };
      }
      invoices.push(sanitized);
    }
    const meta = normalizePaginationMeta(res.meta, page, pageSize, invoices.length);
    if (!storeId || !customerId || !meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Udhaar invoices response is missing required store or pagination metadata.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && storeId !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Udhaar invoices store context does not match.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      storeId,
      customerId,
      invoices,
      meta,
      requestId: res.requestId,
    };
  } catch (err) {
    return mapFailure(err, "Unable to load Udhaar invoices.");
  }
}

export async function loadShopkeeperUdhaarDashboard(
  options: ShopkeeperUdhaarDashboardOptions = {},
): Promise<ShopkeeperUdhaarDashboardLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required to view customer Udhaar.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_UDHAAR_PAGE_SIZE;
  const cleanedSearch = options.search?.trim() ?? "";
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(SHOPKEEPER_UDHAAR_ENDPOINT_PATH, {
      method: "GET",
      authenticated: true,
      query: {
        page,
        page_size: pageSize,
        only_outstanding: Boolean(options.onlyOutstanding),
        ...(options.statusFilter ? { status_filter: options.statusFilter } : {}),
        ...(cleanedSearch.length > 0 ? { search: cleanedSearch } : {}),
      },
      signal: options.signal,
    });
    const dashboard = sanitizeShopkeeperUdhaarDashboard(res.data);
    const meta = dashboard
      ? normalizePaginationMeta(res.meta, page, pageSize, dashboard.customers.length)
      : null;
    if (!dashboard || !meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed shopkeeper Udhaar dashboard payload.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && dashboard.store_id !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Shopkeeper Udhaar store context does not match.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      dashboard,
      meta,
      requestId: res.requestId,
    };
  } catch (err) {
    return mapFailure(err, "Unable to load store Udhaar ledger.");
  }
}

export async function loadShopkeeperCustomerUdhaarSummary(
  options: UdhaarRequestOptions & { readonly customerId: string },
): Promise<ShopkeeperCustomerUdhaarSummaryLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      buildShopkeeperCustomerUdhaarPath(options.customerId),
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );
    const customer = sanitizeShopkeeperCustomerUdhaarItem(res.data);
    if (!customer) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed customer Udhaar summary payload.",
        requestId: res.requestId,
      };
    }
    if (options.expectedCustomerId && customer.customer_id !== options.expectedCustomerId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Customer ID mismatch.",
        requestId: res.requestId,
      };
    }
    return { status: "ready", customer, requestId: res.requestId };
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 404) {
      return { status: "not_found", message: err.message, requestId: err.requestId };
    }
    return mapFailure(err, "Unable to load customer Udhaar summary.");
  }
}

export async function loadShopkeeperCustomerUdhaarEntries(
  options: UdhaarPaginatedRequestOptions & { readonly customerId: string },
): Promise<UdhaarEntriesLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_UDHAAR_PAGE_SIZE;
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      buildShopkeeperCustomerUdhaarEntriesPath(options.customerId),
      {
        method: "GET",
        authenticated: true,
        query: { page, page_size: pageSize },
        signal: options.signal,
      },
    );
    if (!isPlainRecord(res.data) || !Array.isArray(res.data.entries)) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed customer Udhaar statement payload.",
        requestId: res.requestId,
      };
    }
    const storeId = isNonEmptyString(res.data.store_id) ? res.data.store_id.trim() : null;
    const customerId = isNonEmptyString(res.data.customer_id)
      ? res.data.customer_id.trim()
      : null;
    const customerName = isNonEmptyString(res.data.customer_name)
      ? res.data.customer_name.trim()
      : undefined;
    const mobileNumber =
      typeof res.data.mobile_number === "string" ? res.data.mobile_number.trim() : undefined;
    const entries: UdhaarLedgerEntry[] = [];
    for (const rawEntry of res.data.entries) {
      const sanitized = sanitizeUdhaarLedgerEntry(rawEntry);
      if (!sanitized) {
        return {
          status: "unavailable",
          errorKind: "malformed",
          message: "Received malformed Udhaar entry record.",
          requestId: res.requestId,
        };
      }
      entries.push(sanitized);
    }
    const meta = normalizePaginationMeta(res.meta, page, pageSize, entries.length);
    if (!storeId || !customerId || !meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Missing store or pagination metadata for customer Udhaar entries.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && storeId !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Store ID mismatch on customer Udhaar statement.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      storeId,
      customerId,
      customerName,
      mobileNumber,
      entries,
      meta,
      requestId: res.requestId,
    };
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 404) {
      return { status: "not_found", message: err.message, requestId: err.requestId };
    }
    return mapFailure(err, "Unable to load customer Udhaar statement.");
  }
}

export async function loadShopkeeperCustomerUdhaarInvoices(
  options: UdhaarPaginatedRequestOptions & { readonly customerId: string },
): Promise<UdhaarInvoicesLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_UDHAAR_PAGE_SIZE;
  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      buildShopkeeperCustomerUdhaarInvoicesPath(options.customerId),
      {
        method: "GET",
        authenticated: true,
        query: { page, page_size: pageSize },
        signal: options.signal,
      },
    );
    if (!isPlainRecord(res.data) || !Array.isArray(res.data.invoices)) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed customer Udhaar invoices payload.",
        requestId: res.requestId,
      };
    }
    const storeId = isNonEmptyString(res.data.store_id) ? res.data.store_id.trim() : null;
    const customerId = isNonEmptyString(res.data.customer_id)
      ? res.data.customer_id.trim()
      : null;
    const customerName = isNonEmptyString(res.data.customer_name)
      ? res.data.customer_name.trim()
      : undefined;
    const mobileNumber =
      typeof res.data.mobile_number === "string" ? res.data.mobile_number.trim() : undefined;
    const invoices: UdhaarCustomerInvoiceDetail[] = [];
    for (const rawInv of res.data.invoices) {
      const sanitized = sanitizeUdhaarInvoiceDetail(rawInv);
      if (!sanitized) {
        return {
          status: "unavailable",
          errorKind: "malformed",
          message: "Received malformed Udhaar invoice detail.",
          requestId: res.requestId,
        };
      }
      invoices.push(sanitized);
    }
    const meta = normalizePaginationMeta(res.meta, page, pageSize, invoices.length);
    if (!storeId || !customerId || !meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Missing store or pagination metadata for customer Udhaar invoices.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && storeId !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Store ID mismatch on customer Udhaar invoices.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      storeId,
      customerId,
      customerName,
      mobileNumber,
      invoices,
      meta,
      requestId: res.requestId,
    };
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 404) {
      return { status: "not_found", message: err.message, requestId: err.requestId };
    }
    return mapFailure(err, "Unable to load customer Udhaar invoices.");
  }
}

export function mergePaginatedUdhaarEntries(
  existing: ReadonlyArray<UdhaarLedgerEntry>,
  incoming: ReadonlyArray<UdhaarLedgerEntry>,
): ReadonlyArray<UdhaarLedgerEntry> {
  const seen = new Set(existing.map((item) => item.ledger_entry_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.ledger_entry_id)) {
      seen.add(item.ledger_entry_id);
      merged.push(item);
    }
  }
  return merged;
}

export function mergePaginatedUdhaarInvoices(
  existing: ReadonlyArray<UdhaarCustomerInvoiceDetail>,
  incoming: ReadonlyArray<UdhaarCustomerInvoiceDetail>,
): ReadonlyArray<UdhaarCustomerInvoiceDetail> {
  const seen = new Set(existing.map((item) => item.invoice_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.invoice_id)) {
      seen.add(item.invoice_id);
      merged.push(item);
    }
  }
  return merged;
}

export function mergePaginatedShopkeeperUdhaarCustomers(
  existing: ReadonlyArray<ShopkeeperCustomerUdhaarSummaryItem>,
  incoming: ReadonlyArray<ShopkeeperCustomerUdhaarSummaryItem>,
): ReadonlyArray<ShopkeeperCustomerUdhaarSummaryItem> {
  const seen = new Set(existing.map((item) => item.customer_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.customer_id)) {
      seen.add(item.customer_id);
      merged.push(item);
    }
  }
  return merged;
}
