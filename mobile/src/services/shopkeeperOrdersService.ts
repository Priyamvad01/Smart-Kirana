import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import {
  classifyShopkeeperApiError,
  isNonEmptyString,
  isPlainRecord,
  normalizePaginationMeta,
  type ShopkeeperApiUnavailableKind,
} from "@/services/shopkeeperApiHelpers";
import {
  MAX_PRODUCT_PRICE,
  formatMonetaryPriceValue,
} from "@/services/shopkeeperCatalogService";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { PaginationMeta } from "@/types";

export const SHOPKEEPER_ORDERS_ENDPOINT_PATH = "/shopkeeper/orders";
export const DEFAULT_SHOPKEEPER_ORDERS_PAGE_SIZE = 20;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export interface ShopkeeperOrderSummary {
  readonly order_id: string;
  readonly order_number: string;
  readonly store_id: string;
  readonly customer_display_name: string;
  readonly item_count: number;
  readonly created_at: string;
}

export interface LoadShopkeeperOrdersOptions {
  readonly page?: number;
  readonly pageSize?: number;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type ShopkeeperOrdersUnavailableKind = ShopkeeperApiUnavailableKind;

export type ShopkeeperOrdersLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly orders: ReadonlyArray<ShopkeeperOrderSummary>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "empty";
      readonly storeId: string;
      readonly orders: ReadonlyArray<ShopkeeperOrderSummary>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: "missing_token" | "unauthorized" | "forbidden";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperOrdersUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

/**
 * Deterministic cross-platform timestamp label (safe across Android Hermes and Node tests).
 */
export function formatOrderTimestampLabel(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return "—";
  }
  const day = String(parsed.getDate()).padStart(2, "0");
  const month = SHORT_MONTHS[parsed.getMonth()] ?? "Jan";
  const year = parsed.getFullYear();
  const hours24 = parsed.getHours();
  const minutes = String(parsed.getMinutes()).padStart(2, "0");
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = String(hours24 % 12 || 12).padStart(2, "0");
  return `${day} ${month} ${year}, ${hours12}:${minutes} ${period}`;
}

/**
 * Validate and sanitize individual Shopkeeper order summary payloads while stripping extras.
 */
export function sanitizeShopkeeperOrderSummary(
  raw: unknown,
): ShopkeeperOrderSummary | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    !isNonEmptyString(raw.order_id) ||
    !isNonEmptyString(raw.order_number) ||
    !isNonEmptyString(raw.store_id) ||
    !isNonEmptyString(raw.created_at) ||
    typeof raw.item_count !== "number" ||
    !Number.isInteger(raw.item_count) ||
    raw.item_count < 0
  ) {
    return null;
  }

  const customerName = isNonEmptyString(raw.customer_display_name)
    ? raw.customer_display_name.trim()
    : "Customer";

  return {
    order_id: raw.order_id.trim(),
    order_number: raw.order_number.trim(),
    store_id: raw.store_id.trim(),
    customer_display_name: customerName,
    item_count: raw.item_count,
    created_at: raw.created_at.trim(),
  };
}

/**
 * Append paginated order batches cleanly without duplicating order IDs.
 */
export function mergePaginatedShopkeeperOrders(
  existingOrders: ReadonlyArray<ShopkeeperOrderSummary>,
  nextOrders: ReadonlyArray<ShopkeeperOrderSummary>,
): ReadonlyArray<ShopkeeperOrderSummary> {
  if (nextOrders.length === 0) {
    return existingOrders;
  }
  const seenIds = new Set(existingOrders.map((entry) => entry.order_id));
  const merged = [...existingOrders];
  for (const item of nextOrders) {
    if (!seenIds.has(item.order_id)) {
      seenIds.add(item.order_id);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Fetch store-scoped paginated orders from GET /api/v1/shopkeeper/orders using Bearer JWT.
 * Never fabricates orders or exposes cross-store records.
 */
export async function loadShopkeeperOrders(
  options: LoadShopkeeperOrdersOptions = {},
): Promise<ShopkeeperOrdersLoadResult> {
  const page = options.page && options.page >= 1 ? Math.floor(options.page) : 1;
  const pageSize =
    options.pageSize && options.pageSize >= 1
      ? Math.floor(options.pageSize)
      : DEFAULT_SHOPKEEPER_ORDERS_PAGE_SIZE;

  let targetClient = options.client;
  if (!targetClient) {
    const provider = options.tokenProvider ?? createNullTokenProvider();
    const token = await Promise.resolve(provider.getAccessToken());
    if (!token || token.trim().length === 0) {
      return {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in with your shopkeeper mobile number and PIN to view store orders.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(
      SHOPKEEPER_ORDERS_ENDPOINT_PATH,
      {
        method: "GET",
        authenticated: true,
        query: { page, page_size: pageSize },
        signal: options.signal,
      },
    );

    if (!isPlainRecord(response.data) || !isNonEmptyString(response.data.store_id)) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Shopkeeper orders response did not match expected schema.",
        requestId: response.requestId,
      };
    }
    if (!Array.isArray(response.data.orders)) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Shopkeeper orders response must include an orders list.",
        requestId: response.requestId,
      };
    }

    const responseStoreId = response.data.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== responseStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed for shopkeeper orders response.",
        requestId: response.requestId,
      };
    }

    const validOrders: ShopkeeperOrderSummary[] = [];
    for (const rawEntry of response.data.orders) {
      const parsed = sanitizeShopkeeperOrderSummary(rawEntry);
      if (parsed && parsed.store_id === responseStoreId) {
        validOrders.push(parsed);
      }
    }

    const meta = normalizePaginationMeta(
      response.meta,
      page,
      pageSize,
      validOrders.length,
    );

    if (validOrders.length === 0 && meta.total_items === 0) {
      return {
        status: "empty",
        storeId: responseStoreId,
        orders: [],
        meta,
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      storeId: responseStoreId,
      orders: validOrders,
      meta,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyShopkeeperApiError(error, "Unable to load store orders.");
  }
}

export interface ShopkeeperOrderCustomerDetail {
  readonly customer_id: string | null;
  readonly display_name: string;
  readonly mobile_number: string | null;
  readonly is_walkin_cash_generic: boolean;
  readonly is_customer_available: boolean;
}

export interface ShopkeeperOrderItemDetail {
  readonly order_item_id: string;
  readonly item_type: "CATALOG" | "CUSTOM_REQUEST";
  readonly product_id: string | null;
  readonly item_name_en: string;
  readonly item_name_hi: string | null;
  readonly requested_qty: string;
  readonly requested_unit: string;
  readonly is_quantity_specified: boolean;
  readonly is_available: boolean;
  readonly fulfilled_qty: string | null;
  readonly fulfilled_unit: string | null;
  readonly manual_line_amount: string | null;
  readonly notes: string | null;
}

export interface ShopkeeperOrderDetail {
  readonly order_id: string;
  readonly order_number: string;
  readonly store_id: string;
  readonly created_at: string;
  readonly is_cancelled: boolean;
  readonly has_invoice: boolean;
  readonly item_count: number;
  readonly customer: ShopkeeperOrderCustomerDetail;
  readonly items: ReadonlyArray<ShopkeeperOrderItemDetail>;
}

export interface OrderItemReviewUpdatePayload {
  readonly order_item_id: string;
  readonly is_available: boolean;
  readonly fulfilled_qty: string | null;
  readonly fulfilled_unit: string | null;
}

export interface SaveShopkeeperOrderReviewOptions {
  readonly orderId: string;
  readonly items: ReadonlyArray<OrderItemReviewUpdatePayload>;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface OrderItemManualPriceUpdatePayload {
  readonly order_item_id: string;
  readonly manual_line_amount: string | null;
}

export interface SaveShopkeeperOrderManualPricesOptions {
  readonly orderId: string;
  readonly items: ReadonlyArray<OrderItemManualPriceUpdatePayload>;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type ManualLineAmountValidationErrorKey =
  | "shopkeeperOrderDetails.manualPrice.errors.required"
  | "shopkeeperOrderDetails.manualPrice.errors.negative"
  | "shopkeeperOrderDetails.manualPrice.errors.invalid"
  | "shopkeeperOrderDetails.manualPrice.errors.tooManyDecimals"
  | "shopkeeperOrderDetails.manualPrice.errors.tooLarge";

export type ManualLineAmountValidationResult =
  | { readonly valid: true; readonly value: string }
  | { readonly valid: false; readonly errorKey: ManualLineAmountValidationErrorKey };

export interface ManualPriceProgressCounts {
  readonly eligibleCount: number;
  readonly pricedCount: number;
  readonly pendingCount: number;
}

export type ShopkeeperOrderPricingStatus =
  | "COMPLETE"
  | "INCOMPLETE_PRICES"
  | "PENDING_QUANTITY_REVIEW"
  | "NO_BILLABLE_ITEMS"
  | "CANCELLED";

export interface ShopkeeperBillableItemLine {
  readonly order_item_id: string;
  readonly item_type: "CATALOG" | "CUSTOM_REQUEST";
  readonly item_name_en: string;
  readonly item_name_hi: string | null;
  readonly fulfilled_qty: string;
  readonly fulfilled_unit: string;
  readonly manual_line_amount: string;
}

export interface ShopkeeperPendingPriceItem {
  readonly order_item_id: string;
  readonly item_type: "CATALOG" | "CUSTOM_REQUEST";
  readonly item_name_en: string;
  readonly item_name_hi: string | null;
  readonly fulfilled_qty: string;
  readonly fulfilled_unit: string;
}

export interface ShopkeeperUnfulfilledItem {
  readonly order_item_id: string;
  readonly item_type: "CATALOG" | "CUSTOM_REQUEST";
  readonly item_name_en: string;
  readonly item_name_hi: string | null;
  readonly requested_qty: string;
  readonly requested_unit: string;
  readonly is_quantity_specified: boolean;
}

export interface ShopkeeperOrderBillSummary {
  readonly order_id: string;
  readonly order_number: string;
  readonly store_id: string;
  readonly currency: "INR";
  readonly is_cancelled: boolean;
  readonly has_invoice: boolean;
  readonly total_item_count: number;
  readonly eligible_item_count: number;
  readonly priced_item_count: number;
  readonly pending_price_item_count: number;
  readonly unfulfilled_item_count: number;
  readonly unavailable_item_count: number;
  readonly is_pricing_complete: boolean;
  readonly is_ready_for_billing: boolean;
  readonly pricing_status: ShopkeeperOrderPricingStatus;
  readonly subtotal: string | null;
  readonly billable_items: ReadonlyArray<ShopkeeperBillableItemLine>;
  readonly missing_price_items: ReadonlyArray<ShopkeeperPendingPriceItem>;
  readonly unfulfilled_items: ReadonlyArray<ShopkeeperUnfulfilledItem>;
}

export interface LoadShopkeeperOrderBillSummaryOptions {
  readonly orderId: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type ShopkeeperOrderBillSummaryLoadResult =
  | {
      readonly status: "ready";
      readonly summary: ShopkeeperOrderBillSummary;
      readonly requestId: string | null;
    }
  | {
      readonly status: "not_found";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: "missing_token" | "unauthorized" | "forbidden";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperOrdersUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export interface ShopkeeperInvoiceItem {
  readonly invoice_item_id: string;
  readonly order_item_id: string | null;
  readonly item_type: "CATALOG" | "CUSTOM_REQUEST" | "WALKIN_ADHOC";
  readonly product_id: string | null;
  readonly description_en: string;
  readonly description_hi: string | null;
  readonly fulfilled_qty: string;
  readonly unit_label: string;
  readonly line_amount: string;
}

export interface ShopkeeperInvoice {
  readonly invoice_id: string;
  readonly invoice_number: string;
  readonly invoice_source: "APP_ORDER" | "WALKIN_POS";
  readonly store_id: string;
  readonly order_id: string | null;
  readonly order_number: string | null;
  readonly customer: ShopkeeperOrderCustomerDetail;
  readonly currency: "INR";
  readonly is_walkin_cash_generic: boolean;
  readonly original_total: string;
  readonly is_immutable: boolean;
  readonly item_count: number;
  readonly items: ReadonlyArray<ShopkeeperInvoiceItem>;
  readonly created_at: string;
}

export interface ShopkeeperOrderInvoiceOptions {
  readonly orderId: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type ShopkeeperOrderInvoiceLoadResult =
  | {
      readonly status: "ready";
      readonly invoice: ShopkeeperInvoice;
      readonly requestId: string | null;
    }
  | {
      readonly status: "not_found";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: "missing_token" | "unauthorized" | "forbidden";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperOrdersUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type ShopkeeperOrderInvoiceGenerateResult =
  | {
      readonly status: "generated";
      readonly invoice: ShopkeeperInvoice;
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
      readonly reason: "missing_token" | "unauthorized" | "forbidden";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperOrdersUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type ShopkeeperOrderDetailSaveResult =
  | {
      readonly status: "saved";
      readonly order: ShopkeeperOrderDetail;
      readonly requestId: string | null;
    }
  | {
      readonly status: "rejected";
      readonly reason: "validation" | "conflict" | "not_found";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: "missing_token" | "unauthorized" | "forbidden";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperOrdersUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export type OrderItemReviewValidationErrorKey =
  | "shopkeeperOrderDetails.review.errors.qtyRequired"
  | "shopkeeperOrderDetails.review.errors.qtyInvalid"
  | "shopkeeperOrderDetails.review.errors.unitRequired"
  | "shopkeeperOrderDetails.review.errors.unitTooLong"
  | "shopkeeperOrderDetails.review.errors.unitUnspecified";

export type OrderItemReviewValidationResult =
  | {
      readonly valid: true;
      readonly value: {
        readonly is_available: boolean;
        readonly fulfilled_qty: string | null;
        readonly fulfilled_unit: string | null;
      };
    }
  | {
      readonly valid: false;
      readonly errorKey: OrderItemReviewValidationErrorKey;
    };

export interface LoadShopkeeperOrderDetailsOptions {
  readonly orderId: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type ShopkeeperOrderDetailLoadResult =
  | {
      readonly status: "ready";
      readonly order: ShopkeeperOrderDetail;
      readonly requestId: string | null;
    }
  | {
      readonly status: "not_found";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: "missing_token" | "unauthorized" | "forbidden";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperOrdersUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export function buildShopkeeperOrderDetailsPath(orderId: string): string {
  return `${SHOPKEEPER_ORDERS_ENDPOINT_PATH}/${encodeURIComponent(orderId.trim())}`;
}

export function buildShopkeeperOrderReviewPath(orderId: string): string {
  return `${buildShopkeeperOrderDetailsPath(orderId)}/review`;
}

export function buildShopkeeperOrderManualPricesPath(orderId: string): string {
  return `${buildShopkeeperOrderDetailsPath(orderId)}/manual-prices`;
}

export function buildShopkeeperOrderBillSummaryPath(orderId: string): string {
  return `${buildShopkeeperOrderDetailsPath(orderId)}/bill-summary`;
}

export function buildShopkeeperOrderInvoicePath(orderId: string): string {
  return `${buildShopkeeperOrderDetailsPath(orderId)}/invoice`;
}

export function formatInrCurrency(rawAmount: string | number | null | undefined): string | null {
  const formatted = formatMonetaryPriceValue(rawAmount);
  return formatted !== null ? `₹${formatted}` : null;
}

export function isOrderItemEligibleForManualPrice(
  item: ShopkeeperOrderItemDetail,
): boolean {
  if (!item.is_available || item.fulfilled_qty === null || item.fulfilled_unit === null) {
    return false;
  }
  const numericQty = Number(item.fulfilled_qty);
  return (
    Number.isFinite(numericQty) &&
    numericQty > 0 &&
    item.fulfilled_unit.trim().length > 0
  );
}

export function countManualPriceProgress(
  items: ReadonlyArray<ShopkeeperOrderItemDetail>,
): ManualPriceProgressCounts {
  let eligibleCount = 0;
  let pricedCount = 0;
  for (const item of items) {
    if (isOrderItemEligibleForManualPrice(item)) {
      eligibleCount += 1;
      if (item.manual_line_amount !== null) {
        pricedCount += 1;
      }
    }
  }
  return {
    eligibleCount,
    pricedCount,
    pendingCount: Math.max(0, eligibleCount - pricedCount),
  };
}

export function validateManualLineAmountInput(
  rawText: string,
): ManualLineAmountValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.manualPrice.errors.required",
    };
  }
  if (trimmed.startsWith("-")) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.manualPrice.errors.negative",
    };
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.manualPrice.errors.invalid",
    };
  }
  const parts = trimmed.split(".");
  if (parts[1] && parts[1].length > 2) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.manualPrice.errors.tooManyDecimals",
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.manualPrice.errors.invalid",
    };
  }
  if (parsed > MAX_PRODUCT_PRICE) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.manualPrice.errors.tooLarge",
    };
  }
  const formatted = formatMonetaryPriceValue(trimmed);
  if (!formatted) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.manualPrice.errors.invalid",
    };
  }
  return { valid: true, value: formatted };
}

export function validateOrderItemReviewInput(options: {
  readonly isAvailable: boolean;
  readonly fulfilledQtyText: string;
  readonly fulfilledUnitText: string;
}): OrderItemReviewValidationResult {
  if (!options.isAvailable) {
    return {
      valid: true,
      value: {
        is_available: false,
        fulfilled_qty: null,
        fulfilled_unit: null,
      },
    };
  }

  const trimmedQty = options.fulfilledQtyText.trim();
  if (!trimmedQty) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.review.errors.qtyRequired",
    };
  }
  if (!/^\d+(\.\d{1,3})?$/.test(trimmedQty)) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.review.errors.qtyInvalid",
    };
  }
  const numeric = Number(trimmedQty);
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 9999999.999) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.review.errors.qtyInvalid",
    };
  }

  const trimmedUnit = options.fulfilledUnitText.trim();
  if (!trimmedUnit) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.review.errors.unitRequired",
    };
  }
  if (trimmedUnit.length > 30) {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.review.errors.unitTooLong",
    };
  }
  if (trimmedUnit.toLowerCase() === "unspecified") {
    return {
      valid: false,
      errorKey: "shopkeeperOrderDetails.review.errors.unitUnspecified",
    };
  }

  const normalizedQty = trimmedQty.includes(".")
    ? trimmedQty.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "")
    : trimmedQty.replace(/^0+(?=\d)/, "") || "0";

  return {
    valid: true,
    value: {
      is_available: true,
      fulfilled_qty: normalizedQty,
      fulfilled_unit: trimmedUnit,
    },
  };
}

export function formatRequestedQuantityValue(rawQty: unknown): string | null {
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
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return trimmed.includes(".")
    ? trimmed.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "")
    : trimmed;
}

export function sanitizeShopkeeperOrderItemDetail(
  raw: unknown,
): ShopkeeperOrderItemDetail | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    !isNonEmptyString(raw.order_item_id) ||
    !isNonEmptyString(raw.item_name_en) ||
    !isNonEmptyString(raw.requested_unit) ||
    typeof raw.is_quantity_specified !== "boolean"
  ) {
    return null;
  }
  if (raw.item_type !== "CATALOG" && raw.item_type !== "CUSTOM_REQUEST") {
    return null;
  }
  if (raw.item_type === "CATALOG" && !isNonEmptyString(raw.product_id)) {
    return null;
  }
  if (raw.item_type === "CUSTOM_REQUEST" && raw.product_id !== null && raw.product_id !== undefined) {
    return null;
  }
  const formattedQty = formatRequestedQuantityValue(raw.requested_qty);
  if (formattedQty === null) {
    return null;
  }

  return {
    order_item_id: raw.order_item_id.trim(),
    item_type: raw.item_type,
    product_id: raw.item_type === "CATALOG" && isNonEmptyString(raw.product_id) ? raw.product_id.trim() : null,
    item_name_en: raw.item_name_en.trim(),
    item_name_hi: isNonEmptyString(raw.item_name_hi) ? raw.item_name_hi.trim() : null,
    requested_qty: formattedQty,
    requested_unit: raw.requested_unit.trim(),
    is_quantity_specified: raw.is_quantity_specified,
    is_available: typeof raw.is_available === "boolean" ? raw.is_available : true,
    fulfilled_qty: formatRequestedQuantityValue(raw.fulfilled_qty) ?? null,
    fulfilled_unit: isNonEmptyString(raw.fulfilled_unit)
      ? raw.fulfilled_unit.trim()
      : null,
    manual_line_amount:
      raw.is_available === false
        ? null
        : formatMonetaryPriceValue(raw.manual_line_amount),
    notes: isNonEmptyString(raw.notes) ? raw.notes.trim() : null,
  };
}

export function sanitizeShopkeeperOrderDetail(raw: unknown): ShopkeeperOrderDetail | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    !isNonEmptyString(raw.order_id) ||
    !isNonEmptyString(raw.order_number) ||
    !isNonEmptyString(raw.store_id) ||
    !isNonEmptyString(raw.created_at) ||
    typeof raw.item_count !== "number" ||
    !Number.isInteger(raw.item_count) ||
    raw.item_count < 0 ||
    !isPlainRecord(raw.customer) ||
    !Array.isArray(raw.items)
  ) {
    return null;
  }

  const rawCustomer = raw.customer;
  if (
    typeof rawCustomer.is_walkin_cash_generic !== "boolean" ||
    typeof rawCustomer.is_customer_available !== "boolean"
  ) {
    return null;
  }

  const customer: ShopkeeperOrderCustomerDetail = {
    customer_id: isNonEmptyString(rawCustomer.customer_id)
      ? rawCustomer.customer_id.trim()
      : null,
    display_name: isNonEmptyString(rawCustomer.display_name)
      ? rawCustomer.display_name.trim()
      : "Customer",
    mobile_number: isNonEmptyString(rawCustomer.mobile_number)
      ? rawCustomer.mobile_number.trim()
      : null,
    is_walkin_cash_generic: rawCustomer.is_walkin_cash_generic,
    is_customer_available: rawCustomer.is_customer_available,
  };

  const sanitizedItems: ShopkeeperOrderItemDetail[] = [];
  for (const rawItem of raw.items) {
    const parsedItem = sanitizeShopkeeperOrderItemDetail(rawItem);
    if (parsedItem) {
      sanitizedItems.push(parsedItem);
    }
  }

  return {
    order_id: raw.order_id.trim(),
    order_number: raw.order_number.trim(),
    store_id: raw.store_id.trim(),
    created_at: raw.created_at.trim(),
    is_cancelled: typeof raw.is_cancelled === "boolean" ? raw.is_cancelled : false,
    has_invoice: typeof raw.has_invoice === "boolean" ? raw.has_invoice : false,
    item_count: sanitizedItems.length,
    customer,
    items: sanitizedItems,
  };
}

const VALID_PRICING_STATUSES: ReadonlySet<ShopkeeperOrderPricingStatus> = new Set([
  "COMPLETE",
  "INCOMPLETE_PRICES",
  "PENDING_QUANTITY_REVIEW",
  "NO_BILLABLE_ITEMS",
  "CANCELLED",
]);

function sanitizeBillableLineItem(raw: unknown): ShopkeeperBillableItemLine | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.order_item_id) ||
    (raw.item_type !== "CATALOG" && raw.item_type !== "CUSTOM_REQUEST") ||
    !isNonEmptyString(raw.item_name_en) ||
    !isNonEmptyString(raw.fulfilled_unit)
  ) {
    return null;
  }
  const fulfilledQty = formatRequestedQuantityValue(raw.fulfilled_qty);
  const manualAmount = formatMonetaryPriceValue(raw.manual_line_amount);
  if (fulfilledQty === null || manualAmount === null) {
    return null;
  }
  return {
    order_item_id: raw.order_item_id.trim(),
    item_type: raw.item_type,
    item_name_en: raw.item_name_en.trim(),
    item_name_hi: isNonEmptyString(raw.item_name_hi) ? raw.item_name_hi.trim() : null,
    fulfilled_qty: fulfilledQty,
    fulfilled_unit: raw.fulfilled_unit.trim(),
    manual_line_amount: manualAmount,
  };
}

function sanitizePendingPriceItem(raw: unknown): ShopkeeperPendingPriceItem | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.order_item_id) ||
    (raw.item_type !== "CATALOG" && raw.item_type !== "CUSTOM_REQUEST") ||
    !isNonEmptyString(raw.item_name_en) ||
    !isNonEmptyString(raw.fulfilled_unit)
  ) {
    return null;
  }
  const fulfilledQty = formatRequestedQuantityValue(raw.fulfilled_qty);
  if (fulfilledQty === null) {
    return null;
  }
  return {
    order_item_id: raw.order_item_id.trim(),
    item_type: raw.item_type,
    item_name_en: raw.item_name_en.trim(),
    item_name_hi: isNonEmptyString(raw.item_name_hi) ? raw.item_name_hi.trim() : null,
    fulfilled_qty: fulfilledQty,
    fulfilled_unit: raw.fulfilled_unit.trim(),
  };
}

function sanitizeUnfulfilledItem(raw: unknown): ShopkeeperUnfulfilledItem | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.order_item_id) ||
    (raw.item_type !== "CATALOG" && raw.item_type !== "CUSTOM_REQUEST") ||
    !isNonEmptyString(raw.item_name_en) ||
    !isNonEmptyString(raw.requested_unit) ||
    typeof raw.is_quantity_specified !== "boolean"
  ) {
    return null;
  }
  const requestedQty = formatRequestedQuantityValue(raw.requested_qty);
  if (requestedQty === null) {
    return null;
  }
  return {
    order_item_id: raw.order_item_id.trim(),
    item_type: raw.item_type,
    item_name_en: raw.item_name_en.trim(),
    item_name_hi: isNonEmptyString(raw.item_name_hi) ? raw.item_name_hi.trim() : null,
    requested_qty: requestedQty,
    requested_unit: raw.requested_unit.trim(),
    is_quantity_specified: raw.is_quantity_specified,
  };
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function sanitizeShopkeeperCustomerDetail(
  rawCustomer: unknown,
): ShopkeeperOrderCustomerDetail | null {
  if (
    !isPlainRecord(rawCustomer) ||
    typeof rawCustomer.is_walkin_cash_generic !== "boolean" ||
    typeof rawCustomer.is_customer_available !== "boolean"
  ) {
    return null;
  }
  return {
    customer_id: isNonEmptyString(rawCustomer.customer_id)
      ? rawCustomer.customer_id.trim()
      : null,
    display_name: isNonEmptyString(rawCustomer.display_name)
      ? rawCustomer.display_name.trim()
      : "Customer",
    mobile_number: isNonEmptyString(rawCustomer.mobile_number)
      ? rawCustomer.mobile_number.trim()
      : null,
    is_walkin_cash_generic: rawCustomer.is_walkin_cash_generic,
    is_customer_available: rawCustomer.is_customer_available,
  };
}

export function sanitizeShopkeeperInvoice(raw: unknown): ShopkeeperInvoice | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.invoice_id) ||
    !isNonEmptyString(raw.invoice_number) ||
    (raw.invoice_source !== "APP_ORDER" && raw.invoice_source !== "WALKIN_POS") ||
    !isNonEmptyString(raw.store_id) ||
    raw.currency !== "INR" ||
    typeof raw.is_walkin_cash_generic !== "boolean" ||
    typeof raw.is_immutable !== "boolean" ||
    !isNonEmptyString(raw.created_at) ||
    !Array.isArray(raw.items)
  ) {
    return null;
  }

  const customer = sanitizeShopkeeperCustomerDetail(raw.customer);
  const originalTotal = formatMonetaryPriceValue(raw.original_total);
  if (!customer || originalTotal === null) {
    return null;
  }

  const sanitizedItems: ShopkeeperInvoiceItem[] = [];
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
    const fulfilledQty = formatRequestedQuantityValue(rawItem.fulfilled_qty);
    const lineAmount = formatMonetaryPriceValue(rawItem.line_amount);
    if (fulfilledQty === null || lineAmount === null) {
      return null;
    }
    sanitizedItems.push({
      invoice_item_id: rawItem.invoice_item_id.trim(),
      order_item_id: isNonEmptyString(rawItem.order_item_id)
        ? rawItem.order_item_id.trim()
        : null,
      item_type: rawItem.item_type,
      product_id: isNonEmptyString(rawItem.product_id) ? rawItem.product_id.trim() : null,
      description_en: rawItem.description_en.trim(),
      description_hi: isNonEmptyString(rawItem.description_hi)
        ? rawItem.description_hi.trim()
        : null,
      fulfilled_qty: fulfilledQty,
      unit_label: rawItem.unit_label.trim(),
      line_amount: lineAmount,
    });
  }

  return {
    invoice_id: raw.invoice_id.trim(),
    invoice_number: raw.invoice_number.trim(),
    invoice_source: raw.invoice_source,
    store_id: raw.store_id.trim(),
    order_id: isNonEmptyString(raw.order_id) ? raw.order_id.trim() : null,
    order_number: isNonEmptyString(raw.order_number) ? raw.order_number.trim() : null,
    customer,
    currency: "INR",
    is_walkin_cash_generic: raw.is_walkin_cash_generic,
    original_total: originalTotal,
    is_immutable: raw.is_immutable,
    item_count: sanitizedItems.length,
    items: sanitizedItems,
    created_at: raw.created_at.trim(),
  };
}

export function sanitizeShopkeeperOrderBillSummary(
  raw: unknown,
): ShopkeeperOrderBillSummary | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.order_id) ||
    !isNonEmptyString(raw.order_number) ||
    !isNonEmptyString(raw.store_id) ||
    raw.currency !== "INR" ||
    typeof raw.is_cancelled !== "boolean" ||
    typeof raw.has_invoice !== "boolean" ||
    !isNonNegativeInt(raw.total_item_count) ||
    !isNonNegativeInt(raw.eligible_item_count) ||
    !isNonNegativeInt(raw.priced_item_count) ||
    !isNonNegativeInt(raw.pending_price_item_count) ||
    !isNonNegativeInt(raw.unfulfilled_item_count) ||
    !isNonNegativeInt(raw.unavailable_item_count) ||
    typeof raw.is_pricing_complete !== "boolean" ||
    typeof raw.is_ready_for_billing !== "boolean" ||
    typeof raw.pricing_status !== "string" ||
    !VALID_PRICING_STATUSES.has(raw.pricing_status as ShopkeeperOrderPricingStatus) ||
    !Array.isArray(raw.billable_items) ||
    !Array.isArray(raw.missing_price_items) ||
    !Array.isArray(raw.unfulfilled_items)
  ) {
    return null;
  }

  let formattedSubtotal: string | null = null;
  if (raw.subtotal !== null && raw.subtotal !== undefined) {
    formattedSubtotal = formatMonetaryPriceValue(raw.subtotal);
    if (formattedSubtotal === null) {
      return null;
    }
  }

  const billableItems: ShopkeeperBillableItemLine[] = [];
  for (const entry of raw.billable_items) {
    const parsed = sanitizeBillableLineItem(entry);
    if (parsed) {
      billableItems.push(parsed);
    }
  }

  const missingPriceItems: ShopkeeperPendingPriceItem[] = [];
  for (const entry of raw.missing_price_items) {
    const parsed = sanitizePendingPriceItem(entry);
    if (parsed) {
      missingPriceItems.push(parsed);
    }
  }

  const unfulfilledItems: ShopkeeperUnfulfilledItem[] = [];
  for (const entry of raw.unfulfilled_items) {
    const parsed = sanitizeUnfulfilledItem(entry);
    if (parsed) {
      unfulfilledItems.push(parsed);
    }
  }

  return {
    order_id: raw.order_id.trim(),
    order_number: raw.order_number.trim(),
    store_id: raw.store_id.trim(),
    currency: "INR",
    is_cancelled: raw.is_cancelled,
    has_invoice: raw.has_invoice,
    total_item_count: raw.total_item_count,
    eligible_item_count: raw.eligible_item_count,
    priced_item_count: raw.priced_item_count,
    pending_price_item_count: raw.pending_price_item_count,
    unfulfilled_item_count: raw.unfulfilled_item_count,
    unavailable_item_count: raw.unavailable_item_count,
    is_pricing_complete: raw.is_pricing_complete,
    is_ready_for_billing: raw.is_ready_for_billing,
    pricing_status: raw.pricing_status as ShopkeeperOrderPricingStatus,
    subtotal: formattedSubtotal,
    billable_items: billableItems,
    missing_price_items: missingPriceItems,
    unfulfilled_items: unfulfilledItems,
  };
}

/**
 * Fetch complete read-only order details & customer info from GET /api/v1/shopkeeper/orders/{order_id}.
 */
export async function loadShopkeeperOrderDetails(
  options: LoadShopkeeperOrderDetailsOptions,
): Promise<ShopkeeperOrderDetailLoadResult> {
  if (!isNonEmptyString(options.orderId)) {
    return {
      status: "not_found",
      message: "Order was not found.",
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
        message: "Sign in with your shopkeeper mobile number and PIN to view order details.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(
      buildShopkeeperOrderDetailsPath(options.orderId),
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );

    const parsedOrder = sanitizeShopkeeperOrderDetail(response.data);
    if (!parsedOrder) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Shopkeeper order details response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== parsedOrder.store_id) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed for order details response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      order: parsedOrder,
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
    return classifyShopkeeperApiError(error, "Unable to load order details.");
  }
}

async function _patchShopkeeperOrderDetail<TPayload extends object>(options: {
  readonly orderId: string;
  readonly path: string;
  readonly body: TPayload;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
  readonly missingTokenMessage: string;
  readonly emptyInputMessage: string;
  readonly invalidResponseMessage: string;
  readonly storeMismatchMessage: string;
  readonly fallbackErrorMessage: string;
  readonly hasUpdates: boolean;
}): Promise<ShopkeeperOrderDetailSaveResult> {
  if (!isNonEmptyString(options.orderId) || !options.hasUpdates) {
    return {
      status: "rejected",
      reason: "validation",
      message: options.emptyInputMessage,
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
        message: options.missingTokenMessage,
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(options.path, {
      method: "PATCH",
      authenticated: true,
      body: options.body,
      signal: options.signal,
    });

    const parsedOrder = sanitizeShopkeeperOrderDetail(response.data);
    if (!parsedOrder) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: options.invalidResponseMessage,
        requestId: response.requestId,
      };
    }

    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== parsedOrder.store_id) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: options.storeMismatchMessage,
        requestId: response.requestId,
      };
    }

    return {
      status: "saved",
      order: parsedOrder,
      requestId: response.requestId,
    };
  } catch (error) {
    if (error instanceof ApiClientError) {
      if (error.statusCode === 404) {
        return {
          status: "rejected",
          reason: "not_found",
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.statusCode === 409) {
        return {
          status: "rejected",
          reason: "conflict",
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.statusCode === 422 || error.statusCode === 400) {
        return {
          status: "rejected",
          reason: "validation",
          message: error.message,
          requestId: error.requestId,
        };
      }
    }
    return classifyShopkeeperApiError(error, options.fallbackErrorMessage);
  }
}

/**
 * Persist shopkeeper quantity & availability reviews via PATCH /api/v1/shopkeeper/orders/{id}/review.
 */
export async function saveShopkeeperOrderItemReviews(
  options: SaveShopkeeperOrderReviewOptions,
): Promise<ShopkeeperOrderDetailSaveResult> {
  return _patchShopkeeperOrderDetail({
    orderId: options.orderId,
    path: isNonEmptyString(options.orderId)
      ? buildShopkeeperOrderReviewPath(options.orderId)
      : SHOPKEEPER_ORDERS_ENDPOINT_PATH,
    body: { items: options.items },
    expectedStoreId: options.expectedStoreId,
    client: options.client,
    tokenProvider: options.tokenProvider,
    signal: options.signal,
    hasUpdates: options.items.length > 0,
    emptyInputMessage: "Valid order and at least one item review update are required.",
    missingTokenMessage:
      "Sign in with your shopkeeper mobile number and PIN to review order items.",
    invalidResponseMessage: "Order review response did not match expected schema.",
    storeMismatchMessage: "Store isolation check failed on order review response.",
    fallbackErrorMessage: "Unable to save order review.",
  });
}

/**
 * Persist shopkeeper manual line amounts via PATCH /api/v1/shopkeeper/orders/{id}/manual-prices.
 */
export async function saveShopkeeperOrderManualPrices(
  options: SaveShopkeeperOrderManualPricesOptions,
): Promise<ShopkeeperOrderDetailSaveResult> {
  return _patchShopkeeperOrderDetail({
    orderId: options.orderId,
    path: isNonEmptyString(options.orderId)
      ? buildShopkeeperOrderManualPricesPath(options.orderId)
      : SHOPKEEPER_ORDERS_ENDPOINT_PATH,
    body: { items: options.items },
    expectedStoreId: options.expectedStoreId,
    client: options.client,
    tokenProvider: options.tokenProvider,
    signal: options.signal,
    hasUpdates: options.items.length > 0,
    emptyInputMessage: "Valid order and at least one manual price update are required.",
    missingTokenMessage:
      "Sign in with your shopkeeper mobile number and PIN to enter manual prices.",
    invalidResponseMessage: "Manual price response did not match expected schema.",
    storeMismatchMessage: "Store isolation check failed on manual price response.",
    fallbackErrorMessage: "Unable to save manual line price.",
  });
}

/**
 * Fetch authoritative server-calculated bill summary via GET /api/v1/shopkeeper/orders/{id}/bill-summary.
 */
export async function loadShopkeeperOrderBillSummary(
  options: LoadShopkeeperOrderBillSummaryOptions,
): Promise<ShopkeeperOrderBillSummaryLoadResult> {
  if (!isNonEmptyString(options.orderId)) {
    return {
      status: "not_found",
      message: "Order was not found.",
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
        message: "Sign in with your shopkeeper mobile number and PIN to view bill summary.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(
      buildShopkeeperOrderBillSummaryPath(options.orderId),
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );

    const parsedSummary = sanitizeShopkeeperOrderBillSummary(response.data);
    if (!parsedSummary) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Bill summary response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== parsedSummary.store_id) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on bill summary response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      summary: parsedSummary,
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
    return classifyShopkeeperApiError(error, "Unable to calculate bill summary.");
  }
}

/**
 * Retrieve the issued immutable invoice snapshot via GET /api/v1/shopkeeper/orders/{id}/invoice.
 */
export async function loadShopkeeperOrderInvoice(
  options: ShopkeeperOrderInvoiceOptions,
): Promise<ShopkeeperOrderInvoiceLoadResult> {
  if (!isNonEmptyString(options.orderId)) {
    return {
      status: "not_found",
      message: "Order was not found.",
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
        message: "Sign in with your shopkeeper mobile number and PIN to view the invoice.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(
      buildShopkeeperOrderInvoicePath(options.orderId),
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );

    const parsedInvoice = sanitizeShopkeeperInvoice(response.data);
    if (!parsedInvoice) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Invoice response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== parsedInvoice.store_id) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on invoice response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      invoice: parsedInvoice,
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
    return classifyShopkeeperApiError(error, "Unable to load order invoice.");
  }
}

/**
 * Generate an immutable final invoice atomically via POST /api/v1/shopkeeper/orders/{id}/invoice.
 */
export async function generateShopkeeperOrderInvoice(
  options: ShopkeeperOrderInvoiceOptions,
): Promise<ShopkeeperOrderInvoiceGenerateResult> {
  if (!isNonEmptyString(options.orderId)) {
    return {
      status: "rejected",
      reason: "not_found",
      errorCode: "ORDER_NOT_FOUND",
      message: "Order was not found.",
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
        message: "Sign in with your shopkeeper mobile number and PIN to generate an invoice.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(
      buildShopkeeperOrderInvoicePath(options.orderId),
      {
        method: "POST",
        authenticated: true,
        signal: options.signal,
      },
    );

    const parsedInvoice = sanitizeShopkeeperInvoice(response.data);
    if (!parsedInvoice) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Generated invoice response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== parsedInvoice.store_id) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on generated invoice response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "generated",
      invoice: parsedInvoice,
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
    return classifyShopkeeperApiError(error, "Unable to generate final invoice.");
  }
}
