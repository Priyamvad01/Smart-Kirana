import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import {
  isNonEmptyString,
  isPlainRecord,
  normalizePaginationMeta,
} from "@/services/shopkeeperApiHelpers";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { PaginationMeta } from "@/types";
import { normalizeMonetaryDecimalString } from "@/utils";

export const CUSTOMER_INVOICES_ENDPOINT_PATH = "/customer/invoices";
export const DEFAULT_CUSTOMER_INVOICES_PAGE_SIZE = 20;

export type CustomerInvoicePaymentStatus =
  | "UNPAID"
  | "PARTIALLY_PAID"
  | "PAID"
  | "PENDING_VERIFICATION"
  | "EXCESS_PAID";
export type CustomerPaymentMethodCode = "CASH" | "UPI" | "RAZORPAY";
export type PaymentVerificationStatus = "PENDING" | "VERIFIED" | "FAILED" | "REJECTED";
export type CustomerPaymentExecutionMode =
  | "OFFLINE_SHOPKEEPER_VERIFIED"
  | "DIRECT_STORE_UPI"
  | "ONLINE_GATEWAY";
export type CustomerUnavailablePaymentReason =
  | "STORE_UPI_NOT_CONFIGURED"
  | "GATEWAY_NOT_CONFIGURED"
  | "INVOICE_ALREADY_SETTLED";

export interface CustomerInvoicePaymentRecord {
  readonly payment_id: string;
  readonly invoice_id: string;
  readonly payment_mode: CustomerPaymentMethodCode;
  readonly amount: string;
  readonly verification_status: PaymentVerificationStatus;
  readonly reference: string | null;
  readonly verified_at: string | null;
  readonly created_at: string;
}

export interface CustomerInvoiceStoreSummary {
  readonly store_id: string;
  readonly name_en: string;
  readonly name_hi: string | null;
  readonly phone_number: string | null;
  readonly address_line: string | null;
  readonly opening_hours: string | null;
}

export interface CustomerInvoiceItemSummary {
  readonly invoice_item_id: string;
  readonly item_type: "CATALOG" | "CUSTOM_REQUEST" | "WALKIN_ADHOC";
  readonly description_en: string;
  readonly description_hi: string | null;
  readonly fulfilled_qty: string;
  readonly unit_label: string;
  readonly line_amount: string;
}

export interface CustomerPaymentMethodOption {
  readonly method_code: CustomerPaymentMethodCode;
  readonly execution_mode: CustomerPaymentExecutionMode;
  readonly is_available: boolean;
  readonly requires_shopkeeper_verification: boolean;
  readonly is_online_execution_ready: boolean;
  readonly upi_id: string | null;
  readonly upi_display_name: string | null;
}

export interface CustomerUnavailablePaymentMethod {
  readonly method_code: CustomerPaymentMethodCode;
  readonly reason_code: CustomerUnavailablePaymentReason;
}

export interface CustomerInvoiceAdjustmentSummary {
  readonly adjustment_id: string;
  readonly adjustment_number: string;
  readonly adjustment_type: "CREDIT" | "DEBIT";
  readonly amount: string;
  readonly reason: string;
  readonly created_at: string;
}

export interface CustomerInvoiceSummary {
  readonly invoice_id: string;
  readonly invoice_number: string;
  readonly invoice_source: "APP_ORDER" | "WALKIN_POS";
  readonly store_id: string;
  readonly order_id: string | null;
  readonly order_number: string | null;
  readonly currency: "INR";
  readonly original_total: string;
  readonly debit_adjustment_total?: string | null;
  readonly credit_adjustment_total?: string | null;
  readonly net_payable_total: string;
  readonly paid_amount: string | null;
  readonly pending_payment_amount?: string | null;
  readonly outstanding_amount: string | null;
  readonly excess_paid_amount?: string | null;
  readonly has_excess_payment?: boolean;
  readonly payment_summary_reliable: boolean;
  readonly payment_status: CustomerInvoicePaymentStatus;
  readonly item_count: number;
  readonly created_at: string;
}

export interface CustomerInvoicePaymentInterface {
  readonly invoice_id: string;
  readonly invoice_number: string;
  readonly invoice_source: "APP_ORDER" | "WALKIN_POS";
  readonly store_id: string;
  readonly store: CustomerInvoiceStoreSummary;
  readonly order_id: string | null;
  readonly order_number: string | null;
  readonly currency: "INR";
  readonly original_total: string;
  readonly debit_adjustment_total?: string | null;
  readonly credit_adjustment_total?: string | null;
  readonly net_payable_total: string;
  readonly paid_amount: string | null;
  readonly pending_payment_amount: string | null;
  readonly outstanding_amount: string | null;
  readonly excess_paid_amount?: string | null;
  readonly has_excess_payment?: boolean;
  readonly payment_summary_reliable: boolean;
  readonly payment_status: CustomerInvoicePaymentStatus;
  readonly allows_full_payment: boolean;
  readonly allows_partial_payment: boolean;
  readonly is_immutable: boolean;
  readonly item_count: number;
  readonly items: ReadonlyArray<CustomerInvoiceItemSummary>;
  readonly adjustments?: ReadonlyArray<CustomerInvoiceAdjustmentSummary>;
  readonly payments?: ReadonlyArray<CustomerInvoicePaymentRecord>;
  readonly available_payment_methods: ReadonlyArray<CustomerPaymentMethodOption>;
  readonly unavailable_payment_methods: ReadonlyArray<CustomerUnavailablePaymentMethod>;
  readonly created_at: string;
}

export interface SubmitCustomerUpiPaymentOptions {
  readonly invoiceId: string;
  readonly amount: string;
  readonly upiReference?: string | null;
  readonly idempotencyKey?: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type CustomerUpiPaymentSubmitResult =
  | {
      readonly status: "submitted";
      readonly payment: CustomerInvoicePaymentRecord;
      readonly paymentInterface: CustomerInvoicePaymentInterface;
      readonly isReplay: boolean;
      readonly requestId: string | null;
    }
  | {
      readonly status: "rejected";
      readonly reason: "validation" | "conflict" | "not_found";
      readonly errorCode: string | null;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: CustomerInvoicesUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: CustomerInvoicesUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type CustomerInvoicesUnavailableKind =
  | "network"
  | "timeout"
  | "server"
  | "invalid_response"
  | "config";

export type CustomerInvoicesUnauthenticatedReason =
  | "missing_token"
  | "unauthorized"
  | "forbidden";

export type CustomerInvoicesLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly customerId: string;
      readonly invoices: ReadonlyArray<CustomerInvoiceSummary>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "empty";
      readonly storeId: string;
      readonly customerId: string;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: CustomerInvoicesUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: CustomerInvoicesUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type CustomerPaymentInterfaceLoadResult =
  | {
      readonly status: "ready";
      readonly paymentInterface: CustomerInvoicePaymentInterface;
      readonly requestId: string | null;
    }
  | {
      readonly status: "not_found";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: CustomerInvoicesUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: CustomerInvoicesUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export interface LoadCustomerInvoicesOptions {
  readonly page?: number;
  readonly pageSize?: number;
  readonly expectedStoreId?: string;
  readonly expectedCustomerId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface LoadCustomerPaymentInterfaceOptions {
  readonly invoiceId: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export function buildCustomerInvoicePaymentInterfacePath(invoiceId: string): string {
  return `${CUSTOMER_INVOICES_ENDPOINT_PATH}/${encodeURIComponent(invoiceId.trim())}/payment-interface`;
}

export function buildCustomerUpiPaymentIntentPath(invoiceId: string): string {
  return `${CUSTOMER_INVOICES_ENDPOINT_PATH}/${encodeURIComponent(invoiceId.trim())}/payments/upi-intent`;
}

/**
 * Construct an Android UPI Intent URL strictly from an existing store UPI handle (no QR/txn fabrication).
 */
export function buildDirectStoreUpiUri(options: {
  readonly upiId: string;
  readonly payeeName: string;
  readonly amountDecimal: string;
  readonly invoiceNumber: string;
}): string {
  const params = new URLSearchParams({
    pa: options.upiId.trim(),
    pn: options.payeeName.trim() || "Smart Kirana",
    am: options.amountDecimal.trim(),
    cu: "INR",
    tn: `Smart Kirana ${options.invoiceNumber.trim()}`,
  });
  return `upi://pay?${params.toString()}`;
}

function classifyCustomerApiError(
  error: unknown,
  fallbackMessage: string,
):
  | {
      readonly status: "unauthenticated";
      readonly reason: CustomerInvoicesUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: CustomerInvoicesUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    } {
  if (error instanceof ApiClientError) {
    if (error.errorCode === "MISSING_TOKEN" || error.isUnauthorized) {
      return {
        status: "unauthenticated",
        reason: error.errorCode === "MISSING_TOKEN" ? "missing_token" : "unauthorized",
        message: error.message,
        requestId: error.requestId,
      };
    }
    if (error.isForbidden) {
      return {
        status: "unauthenticated",
        reason: "forbidden",
        message: error.message,
        requestId: error.requestId,
      };
    }
    if (error.isTimeout) {
      return {
        status: "unavailable",
        errorKind: "timeout",
        message: error.message,
        requestId: error.requestId,
      };
    }
    if (error.isNetworkError) {
      return {
        status: "unavailable",
        errorKind: "network",
        message: error.message,
        requestId: error.requestId,
      };
    }
    return {
      status: "unavailable",
      errorKind: error.kind === "INVALID_RESPONSE_ERROR" ? "invalid_response" : "server",
      message: error.message,
      requestId: error.requestId,
    };
  }
  return {
    status: "unavailable",
    errorKind: "network",
    message: error instanceof Error ? error.message : fallbackMessage,
    requestId: null,
  };
}

function formatPositiveQty(rawQty: unknown): string | null {
  if (typeof rawQty === "number") {
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      return null;
    }
    return rawQty.toString();
  }
  if (typeof rawQty !== "string") {
    return null;
  }
  const trimmed = rawQty.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return trimmed.includes(".")
    ? trimmed.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "")
    : trimmed;
}

function isValidPaymentStatus(value: unknown): value is CustomerInvoicePaymentStatus {
  return (
    value === "UNPAID" ||
    value === "PARTIALLY_PAID" ||
    value === "PAID" ||
    value === "PENDING_VERIFICATION" ||
    value === "EXCESS_PAID"
  );
}

function sanitizeCustomerAdjustment(
  raw: unknown,
): CustomerInvoiceAdjustmentSummary | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.adjustment_id) ||
    !isNonEmptyString(raw.adjustment_number) ||
    (raw.adjustment_type !== "CREDIT" && raw.adjustment_type !== "DEBIT") ||
    !isNonEmptyString(raw.reason) ||
    !isNonEmptyString(raw.created_at)
  ) {
    return null;
  }
  const amount = normalizeMonetaryDecimalString(raw.amount);
  if (amount === null) {
    return null;
  }
  return {
    adjustment_id: raw.adjustment_id.trim(),
    adjustment_number: raw.adjustment_number.trim(),
    adjustment_type: raw.adjustment_type,
    amount,
    reason: raw.reason.trim(),
    created_at: raw.created_at.trim(),
  };
}

function sanitizeStoreSummary(raw: unknown): CustomerInvoiceStoreSummary | null {
  if (!isPlainRecord(raw) || !isNonEmptyString(raw.store_id) || !isNonEmptyString(raw.name_en)) {
    return null;
  }
  return {
    store_id: raw.store_id.trim(),
    name_en: raw.name_en.trim(),
    name_hi: isNonEmptyString(raw.name_hi) ? raw.name_hi.trim() : null,
    phone_number: isNonEmptyString(raw.phone_number) ? raw.phone_number.trim() : null,
    address_line: isNonEmptyString(raw.address_line) ? raw.address_line.trim() : null,
    opening_hours: isNonEmptyString(raw.opening_hours) ? raw.opening_hours.trim() : null,
  };
}

function sanitizePaymentMethod(raw: unknown): CustomerPaymentMethodOption | null {
  if (
    !isPlainRecord(raw) ||
    (raw.method_code !== "CASH" &&
      raw.method_code !== "UPI" &&
      raw.method_code !== "RAZORPAY") ||
    (raw.execution_mode !== "OFFLINE_SHOPKEEPER_VERIFIED" &&
      raw.execution_mode !== "DIRECT_STORE_UPI" &&
      raw.execution_mode !== "ONLINE_GATEWAY") ||
    typeof raw.is_available !== "boolean" ||
    typeof raw.requires_shopkeeper_verification !== "boolean" ||
    typeof raw.is_online_execution_ready !== "boolean"
  ) {
    return null;
  }
  if (!raw.is_available) {
    return null;
  }
  return {
    method_code: raw.method_code,
    execution_mode: raw.execution_mode,
    is_available: true,
    requires_shopkeeper_verification: raw.requires_shopkeeper_verification,
    is_online_execution_ready: raw.is_online_execution_ready,
    upi_id: isNonEmptyString(raw.upi_id) ? raw.upi_id.trim() : null,
    upi_display_name: isNonEmptyString(raw.upi_display_name)
      ? raw.upi_display_name.trim()
      : null,
  };
}

function sanitizeUnavailablePaymentMethod(
  raw: unknown,
): CustomerUnavailablePaymentMethod | null {
  if (
    !isPlainRecord(raw) ||
    (raw.method_code !== "CASH" &&
      raw.method_code !== "UPI" &&
      raw.method_code !== "RAZORPAY") ||
    (raw.reason_code !== "STORE_UPI_NOT_CONFIGURED" &&
      raw.reason_code !== "GATEWAY_NOT_CONFIGURED" &&
      raw.reason_code !== "INVOICE_ALREADY_SETTLED")
  ) {
    return null;
  }
  return {
    method_code: raw.method_code,
    reason_code: raw.reason_code,
  };
}

export function sanitizeCustomerInvoiceSummary(
  raw: unknown,
): CustomerInvoiceSummary | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.invoice_id) ||
    !isNonEmptyString(raw.invoice_number) ||
    (raw.invoice_source !== "APP_ORDER" && raw.invoice_source !== "WALKIN_POS") ||
    !isNonEmptyString(raw.store_id) ||
    raw.currency !== "INR" ||
    !isValidPaymentStatus(raw.payment_status) ||
    typeof raw.item_count !== "number" ||
    !Number.isInteger(raw.item_count) ||
    raw.item_count < 0 ||
    !isNonEmptyString(raw.created_at)
  ) {
    return null;
  }

  const originalTotal = normalizeMonetaryDecimalString(raw.original_total);
  const netPayable = normalizeMonetaryDecimalString(
    raw.net_payable_total ?? raw.original_total,
  );
  if (originalTotal === null || netPayable === null) {
    return null;
  }

  const debitAdjustmentTotal =
    raw.debit_adjustment_total === null || raw.debit_adjustment_total === undefined
      ? "0.00"
      : normalizeMonetaryDecimalString(raw.debit_adjustment_total);
  const creditAdjustmentTotal =
    raw.credit_adjustment_total === null || raw.credit_adjustment_total === undefined
      ? "0.00"
      : normalizeMonetaryDecimalString(raw.credit_adjustment_total);
  const paidAmount =
    raw.paid_amount === null || raw.paid_amount === undefined
      ? null
      : normalizeMonetaryDecimalString(raw.paid_amount);
  const pendingAmount =
    raw.pending_payment_amount === null || raw.pending_payment_amount === undefined
      ? "0.00"
      : normalizeMonetaryDecimalString(raw.pending_payment_amount);
  const outstandingAmount =
    raw.outstanding_amount === null || raw.outstanding_amount === undefined
      ? null
      : normalizeMonetaryDecimalString(raw.outstanding_amount);
  const excessPaidAmount =
    raw.excess_paid_amount === null || raw.excess_paid_amount === undefined
      ? "0.00"
      : normalizeMonetaryDecimalString(raw.excess_paid_amount);

  const summaryReliable =
    typeof raw.payment_summary_reliable === "boolean" &&
    raw.payment_summary_reliable &&
    debitAdjustmentTotal !== null &&
    creditAdjustmentTotal !== null &&
    paidAmount !== null &&
    pendingAmount !== null &&
    outstandingAmount !== null &&
    excessPaidAmount !== null;

  return {
    invoice_id: raw.invoice_id.trim(),
    invoice_number: raw.invoice_number.trim(),
    invoice_source: raw.invoice_source,
    store_id: raw.store_id.trim(),
    order_id: isNonEmptyString(raw.order_id) ? raw.order_id.trim() : null,
    order_number: isNonEmptyString(raw.order_number) ? raw.order_number.trim() : null,
    currency: "INR",
    original_total: originalTotal,
    debit_adjustment_total: debitAdjustmentTotal ?? "0.00",
    credit_adjustment_total: creditAdjustmentTotal ?? "0.00",
    net_payable_total: netPayable,
    paid_amount: summaryReliable ? paidAmount : null,
    pending_payment_amount: summaryReliable ? pendingAmount : null,
    outstanding_amount: summaryReliable ? outstandingAmount : null,
    excess_paid_amount: summaryReliable ? excessPaidAmount : null,
    has_excess_payment: Boolean(
      summaryReliable &&
        (raw.has_excess_payment === true ||
          (excessPaidAmount !== null && excessPaidAmount !== "0.00")),
    ),
    payment_summary_reliable: summaryReliable,
    payment_status: raw.payment_status,
    item_count: raw.item_count,
    created_at: raw.created_at.trim(),
  };
}

export function sanitizeCustomerInvoicePaymentInterface(
  raw: unknown,
): CustomerInvoicePaymentInterface | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.invoice_id) ||
    !isNonEmptyString(raw.invoice_number) ||
    (raw.invoice_source !== "APP_ORDER" && raw.invoice_source !== "WALKIN_POS") ||
    !isNonEmptyString(raw.store_id) ||
    raw.currency !== "INR" ||
    !isValidPaymentStatus(raw.payment_status) ||
    typeof raw.allows_full_payment !== "boolean" ||
    typeof raw.allows_partial_payment !== "boolean" ||
    typeof raw.is_immutable !== "boolean" ||
    !isNonEmptyString(raw.created_at) ||
    !Array.isArray(raw.items) ||
    !Array.isArray(raw.available_payment_methods) ||
    !Array.isArray(raw.unavailable_payment_methods)
  ) {
    return null;
  }

  const store = sanitizeStoreSummary(raw.store);
  const originalTotal = normalizeMonetaryDecimalString(raw.original_total);
  const netPayable = normalizeMonetaryDecimalString(
    raw.net_payable_total ?? raw.original_total,
  );
  if (!store || originalTotal === null || netPayable === null) {
    return null;
  }

  const debitAdjustmentTotal =
    raw.debit_adjustment_total === null || raw.debit_adjustment_total === undefined
      ? "0.00"
      : normalizeMonetaryDecimalString(raw.debit_adjustment_total);
  const creditAdjustmentTotal =
    raw.credit_adjustment_total === null || raw.credit_adjustment_total === undefined
      ? "0.00"
      : normalizeMonetaryDecimalString(raw.credit_adjustment_total);
  const paidAmount =
    raw.paid_amount === null || raw.paid_amount === undefined
      ? null
      : normalizeMonetaryDecimalString(raw.paid_amount);
  const pendingAmount =
    raw.pending_payment_amount === null || raw.pending_payment_amount === undefined
      ? null
      : normalizeMonetaryDecimalString(raw.pending_payment_amount);
  const outstandingAmount =
    raw.outstanding_amount === null || raw.outstanding_amount === undefined
      ? null
      : normalizeMonetaryDecimalString(raw.outstanding_amount);
  const excessPaidAmount =
    raw.excess_paid_amount === null || raw.excess_paid_amount === undefined
      ? "0.00"
      : normalizeMonetaryDecimalString(raw.excess_paid_amount);

  const paymentSummaryReliable =
    typeof raw.payment_summary_reliable === "boolean" &&
    raw.payment_summary_reliable &&
    debitAdjustmentTotal !== null &&
    creditAdjustmentTotal !== null &&
    paidAmount !== null &&
    outstandingAmount !== null &&
    excessPaidAmount !== null;

  const items: CustomerInvoiceItemSummary[] = [];
  for (const rawItem of raw.items) {
    if (
      !isPlainRecord(rawItem) ||
      !isNonEmptyString(rawItem.invoice_item_id) ||
      (rawItem.item_type !== "CATALOG" &&
        rawItem.item_type !== "CUSTOM_REQUEST" &&
        rawItem.item_type !== "WALKIN_ADHOC") ||
      !isNonEmptyString(rawItem.description_en) ||
      !isNonEmptyString(rawItem.unit_label)
    ) {
      return null;
    }
    const qty = formatPositiveQty(rawItem.fulfilled_qty);
    const amount = normalizeMonetaryDecimalString(rawItem.line_amount);
    if (qty === null || amount === null) {
      return null;
    }
    items.push({
      invoice_item_id: rawItem.invoice_item_id.trim(),
      item_type: rawItem.item_type,
      description_en: rawItem.description_en.trim(),
      description_hi: isNonEmptyString(rawItem.description_hi)
        ? rawItem.description_hi.trim()
        : null,
      fulfilled_qty: qty,
      unit_label: rawItem.unit_label.trim(),
      line_amount: amount,
    });
  }

  const availableMethods: CustomerPaymentMethodOption[] = [];
  for (const rawMethod of raw.available_payment_methods) {
    const parsedMethod = sanitizePaymentMethod(rawMethod);
    if (parsedMethod) {
      availableMethods.push(parsedMethod);
    }
  }

  const unavailableMethods: CustomerUnavailablePaymentMethod[] = [];
  for (const rawUnavailable of raw.unavailable_payment_methods) {
    const parsedUnavailable = sanitizeUnavailablePaymentMethod(rawUnavailable);
    if (parsedUnavailable) {
      unavailableMethods.push(parsedUnavailable);
    }
  }

  const adjustments: CustomerInvoiceAdjustmentSummary[] = [];
  if (Array.isArray(raw.adjustments)) {
    for (const rawAdj of raw.adjustments) {
      const parsedAdj = sanitizeCustomerAdjustment(rawAdj);
      if (parsedAdj) {
        adjustments.push(parsedAdj);
      }
    }
  }

  const payments: CustomerInvoicePaymentRecord[] = [];
  if (Array.isArray(raw.payments)) {
    for (const rawPay of raw.payments) {
      const parsedPay = sanitizeCustomerPaymentRecord(rawPay);
      if (parsedPay) {
        payments.push(parsedPay);
      }
    }
  }

  return {
    invoice_id: raw.invoice_id.trim(),
    invoice_number: raw.invoice_number.trim(),
    invoice_source: raw.invoice_source,
    store_id: raw.store_id.trim(),
    store,
    order_id: isNonEmptyString(raw.order_id) ? raw.order_id.trim() : null,
    order_number: isNonEmptyString(raw.order_number) ? raw.order_number.trim() : null,
    currency: "INR",
    original_total: originalTotal,
    debit_adjustment_total: debitAdjustmentTotal ?? "0.00",
    credit_adjustment_total: creditAdjustmentTotal ?? "0.00",
    net_payable_total: netPayable,
    paid_amount: paymentSummaryReliable ? paidAmount : null,
    pending_payment_amount: paymentSummaryReliable ? pendingAmount : null,
    outstanding_amount: paymentSummaryReliable ? outstandingAmount : null,
    excess_paid_amount: paymentSummaryReliable ? excessPaidAmount : null,
    has_excess_payment: Boolean(
      paymentSummaryReliable &&
        (raw.has_excess_payment === true ||
          (excessPaidAmount !== null && excessPaidAmount !== "0.00")),
    ),
    payment_summary_reliable: paymentSummaryReliable,
    payment_status: raw.payment_status,
    allows_full_payment: paymentSummaryReliable && raw.allows_full_payment,
    allows_partial_payment: paymentSummaryReliable && raw.allows_partial_payment,
    is_immutable: raw.is_immutable,
    item_count: items.length,
    items,
    adjustments,
    payments,
    available_payment_methods: availableMethods,
    unavailable_payment_methods: unavailableMethods,
    created_at: raw.created_at.trim(),
  };
}

export function sanitizeCustomerPaymentRecord(
  raw: unknown,
): CustomerInvoicePaymentRecord | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.payment_id) ||
    !isNonEmptyString(raw.invoice_id) ||
    (raw.payment_mode !== "CASH" &&
      raw.payment_mode !== "UPI" &&
      raw.payment_mode !== "RAZORPAY") ||
    (raw.verification_status !== "PENDING" &&
      raw.verification_status !== "VERIFIED" &&
      raw.verification_status !== "FAILED" &&
      raw.verification_status !== "REJECTED") ||
    !isNonEmptyString(raw.created_at)
  ) {
    return null;
  }
  const amount = normalizeMonetaryDecimalString(raw.amount);
  if (amount === null) {
    return null;
  }
  return {
    payment_id: raw.payment_id.trim(),
    invoice_id: raw.invoice_id.trim(),
    payment_mode: raw.payment_mode,
    amount,
    verification_status: raw.verification_status,
    reference: isNonEmptyString(raw.reference) ? raw.reference.trim() : null,
    verified_at: isNonEmptyString(raw.verified_at) ? raw.verified_at.trim() : null,
    created_at: raw.created_at.trim(),
  };
}

export function mergePaginatedCustomerInvoices(
  existing: ReadonlyArray<CustomerInvoiceSummary>,
  incoming: ReadonlyArray<CustomerInvoiceSummary>,
): ReadonlyArray<CustomerInvoiceSummary> {
  const seen = new Set(existing.map((inv) => inv.invoice_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.invoice_id)) {
      seen.add(item.invoice_id);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Load paginated issued invoices strictly belonging to the authenticated customer.
 */
export async function loadCustomerInvoices(
  options: LoadCustomerInvoicesOptions = {},
): Promise<CustomerInvoicesLoadResult> {
  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_CUSTOMER_INVOICES_PAGE_SIZE;

  let targetClient = options.client;
  if (!targetClient) {
    const provider = options.tokenProvider ?? createNullTokenProvider();
    const token = await Promise.resolve(provider.getAccessToken());
    if (!token || token.trim().length === 0) {
      return {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in with your customer mobile number and PIN to view your bills.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(
      `${CUSTOMER_INVOICES_ENDPOINT_PATH}?page=${page}&page_size=${pageSize}`,
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );

    const payload = response.data;
    if (
      !isPlainRecord(payload) ||
      !isNonEmptyString(payload.store_id) ||
      !isNonEmptyString(payload.customer_id) ||
      !Array.isArray(payload.invoices)
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Customer invoices payload did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const storeId = payload.store_id.trim();
    const customerId = payload.customer_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    const expectedCustomerId = options.expectedCustomerId?.trim() || null;
    if (
      (expectedStoreId && expectedStoreId !== storeId) ||
      (expectedCustomerId && expectedCustomerId !== customerId)
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store or customer isolation check failed on invoices payload.",
        requestId: response.requestId,
      };
    }

    const invoices: CustomerInvoiceSummary[] = [];
    for (const rawInv of payload.invoices) {
      const parsed = sanitizeCustomerInvoiceSummary(rawInv);
      if (parsed && parsed.store_id === storeId) {
        invoices.push(parsed);
      }
    }

    const meta = normalizePaginationMeta(response.meta, page, pageSize, invoices.length);
    if (invoices.length === 0) {
      return {
        status: "empty",
        storeId,
        customerId,
        meta,
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      storeId,
      customerId,
      invoices,
      meta,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyCustomerApiError(error, "Unable to load your bills and invoices.");
  }
}

/**
 * Load authoritative invoice details, outstanding balance, and available payment methods.
 */
export async function loadCustomerInvoicePaymentInterface(
  options: LoadCustomerPaymentInterfaceOptions,
): Promise<CustomerPaymentInterfaceLoadResult> {
  if (!isNonEmptyString(options.invoiceId)) {
    return {
      status: "not_found",
      message: "Invoice was not found.",
      requestId: null,
    };
  }

  let targetClient = options.client;
  if (!targetClient) {
    const provider = options.tokenProvider ?? createNullTokenProvider();
    const token = await Promise.resolve(provider.getAccessToken());
    if (!token || token.trim().length === 0) {
      return {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in with your customer mobile number and PIN to continue.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(
      buildCustomerInvoicePaymentInterfacePath(options.invoiceId),
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );

    const parsed = sanitizeCustomerInvoicePaymentInterface(response.data);
    if (!parsed) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Payment interface response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== parsed.store_id) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on payment interface response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      paymentInterface: parsed,
      requestId: response.requestId,
    };
  } catch (error) {
    if (error instanceof ApiClientError && error.statusCode === 404) {
      return {
        status: "not_found",
        message: error.message,
        requestId: error.requestId,
      };
    }
    return classifyCustomerApiError(
      error,
      "Unable to load invoice payment information.",
    );
  }
}

/**
 * Submit a PENDING Direct Store UPI claim via POST /api/v1/customer/invoices/{id}/payments/upi-intent.
 * Never treats submission as confirmed payment; balance updates only upon shopkeeper verification.
 */
export async function submitCustomerDirectUpiPayment(
  options: SubmitCustomerUpiPaymentOptions,
): Promise<CustomerUpiPaymentSubmitResult> {
  if (!isNonEmptyString(options.invoiceId)) {
    return {
      status: "rejected",
      reason: "not_found",
      errorCode: "INVOICE_NOT_FOUND",
      message: "Invoice was not found.",
      requestId: null,
    };
  }

  let targetClient = options.client;
  if (!targetClient) {
    const provider = options.tokenProvider ?? createNullTokenProvider();
    const token = await Promise.resolve(provider.getAccessToken());
    if (!token || token.trim().length === 0) {
      return {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in with your customer mobile number and PIN to submit UPI details.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  const headers: Record<string, string> = {};
  if (isNonEmptyString(options.idempotencyKey)) {
    headers["Idempotency-Key"] = options.idempotencyKey.trim();
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(
      buildCustomerUpiPaymentIntentPath(options.invoiceId),
      {
        method: "POST",
        authenticated: true,
        headers,
        body: {
          amount: options.amount,
          upi_reference: options.upiReference ?? null,
        },
        signal: options.signal,
      },
    );

    const rawData = response.data;
    if (!isPlainRecord(rawData)) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Direct UPI submission response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const parsedPayment = sanitizeCustomerPaymentRecord(rawData.payment);
    const parsedInterface = sanitizeCustomerInvoicePaymentInterface(
      rawData.payment_interface,
    );
    if (!parsedPayment || !parsedInterface) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Direct UPI submission response payload was invalid.",
        requestId: response.requestId,
      };
    }

    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== parsedInterface.store_id) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on Direct UPI response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "submitted",
      payment: parsedPayment,
      paymentInterface: parsedInterface,
      isReplay: response.statusCode === 200,
      requestId: response.requestId,
    };
  } catch (error) {
    if (error instanceof ApiClientError) {
      if (error.statusCode === 404) {
        return {
          status: "rejected",
          reason: "not_found",
          errorCode: error.errorCode,
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.statusCode === 409) {
        return {
          status: "rejected",
          reason: "conflict",
          errorCode: error.errorCode,
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.statusCode === 422 || error.statusCode === 400) {
        return {
          status: "rejected",
          reason: "validation",
          errorCode: error.errorCode,
          message: error.message,
          requestId: error.requestId,
        };
      }
    }
    return classifyCustomerApiError(error, "Unable to submit Direct UPI payment claim.");
  }
}
