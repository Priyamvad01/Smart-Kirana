import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import {
  getShoppingListItemsForStore,
  normalizeCustomerScope,
  normalizeStoreScope,
  type ShoppingListItem,
} from "@/utils";

export const CUSTOMER_ORDERS_ENDPOINT_PATH = "/customer/orders";

/**
 * Verified customer identity context supplied exclusively by authenticated auth/profile state.
 * Never populate or override this from editable client form inputs; the backend derives the
 * true customer identity from the JWT Bearer token (`authenticated: true`).
 */
export interface AuthenticatedCustomerContext {
  readonly isAuthenticated: boolean;
  readonly verifiedCustomerId?: string | null;
  readonly verifiedStoreId?: string | null;
}

export interface OrderSubmissionCatalogLinePayload {
  readonly item_type: "CATALOG";
  readonly product_id: string;
  readonly item_name_en: string;
  readonly item_name_hi: string | null;
  readonly requested_qty: string;
  readonly requested_unit: string;
}

export interface OrderSubmissionCustomRequestLinePayload {
  readonly item_type: "CUSTOM_REQUEST";
  readonly product_id: null;
  readonly custom_product_name: string;
  readonly requested_qty: string | null;
  readonly requested_unit: string | null;
  readonly notes: string | null;
}

export type OrderSubmissionLinePayload =
  | OrderSubmissionCatalogLinePayload
  | OrderSubmissionCustomRequestLinePayload;

/**
 * Phase 38-ready request payload sent to the FastAPI backend.
 * Deliberately excludes customer-supplied customer_id overrides and product prices/images;
 * authentication is enforced via the JWT Bearer token attached by ApiClient.
 */
export interface OrderSubmissionPayload {
  readonly store_id: string;
  readonly items: ReadonlyArray<OrderSubmissionLinePayload>;
}

export interface BuildOrderPayloadOptions {
  readonly expectedStoreId?: string | null;
  readonly authenticatedCustomer?: AuthenticatedCustomerContext;
}

export type BuildOrderPayloadResult =
  | {
      readonly ok: true;
      readonly payload: OrderSubmissionPayload;
      readonly scopedItems: ReadonlyArray<ShoppingListItem>;
      readonly distinctItemCount: number;
      readonly storeId: string;
      readonly errorReason: null;
    }
  | {
      readonly ok: false;
      readonly payload: null;
      readonly scopedItems: ReadonlyArray<ShoppingListItem>;
      readonly distinctItemCount: 0;
      readonly storeId: string;
      readonly errorReason: "empty_list" | "store_mismatch" | "invalid_items";
    };

export interface SubmitShoppingListOrderOptions {
  readonly expectedStoreId?: string | null;
  readonly authenticatedCustomer?: AuthenticatedCustomerContext;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly endpointPath?: string;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export type OrderSubmissionUnavailableReason =
  | "api_not_implemented"
  | "network"
  | "timeout"
  | "server";

export type OrderSubmissionResult =
  | {
      readonly status: "submitted";
      readonly orderId: string;
      readonly orderNumber: string;
      readonly storeId: string;
      readonly submittedItemCount: number;
      readonly createdAt: string | null;
      readonly message: string;
      readonly payload: OrderSubmissionPayload;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly reason: OrderSubmissionUnavailableReason;
      readonly message: string;
      readonly payload: OrderSubmissionPayload;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: "missing_token" | "unauthorized" | "forbidden";
      readonly message: string;
      readonly payload: OrderSubmissionPayload;
      readonly requestId: string | null;
    }
  | {
      readonly status: "validation_error";
      readonly reason: "empty_list" | "store_mismatch" | "invalid_items";
      readonly message: string;
      readonly payload: null;
      readonly requestId: null;
    }
  | {
      readonly status: "error";
      readonly reason: "rejected" | "invalid_response";
      readonly errorCode: string | null;
      readonly message: string;
      readonly payload: OrderSubmissionPayload;
      readonly requestId: string | null;
    };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Build and validate a strongly typed Phase 38 order-submission payload from the active
 * customer shopping list while strictly enforcing store/customer isolation and omitting
 * prices, images, and spoofable client customer_id overrides.
 */
export function buildOrderSubmissionPayload(
  items: ReadonlyArray<ShoppingListItem>,
  options: BuildOrderPayloadOptions = {},
): BuildOrderPayloadResult {
  const verifiedStoreId = options.authenticatedCustomer?.verifiedStoreId?.trim() || null;
  const requestedStoreId = options.expectedStoreId?.trim() || null;

  if (verifiedStoreId && requestedStoreId && verifiedStoreId !== requestedStoreId) {
    return {
      ok: false,
      payload: null,
      scopedItems: [],
      distinctItemCount: 0,
      storeId: verifiedStoreId,
      errorReason: "store_mismatch",
    };
  }

  const verifiedCustomerId = options.authenticatedCustomer?.verifiedCustomerId;
  const filterCustomerId =
    verifiedCustomerId !== undefined ? normalizeCustomerScope(verifiedCustomerId) : undefined;
  const filterStoreId = verifiedStoreId ?? requestedStoreId ?? undefined;

  const scopedItems = getShoppingListItemsForStore(items, filterStoreId, filterCustomerId);
  const resolvedStoreId = normalizeStoreScope(filterStoreId ?? scopedItems[0]?.storeId);

  if (scopedItems.length === 0) {
    return {
      ok: false,
      payload: null,
      scopedItems: [],
      distinctItemCount: 0,
      storeId: resolvedStoreId,
      errorReason: "empty_list",
    };
  }

  const payloadLines: OrderSubmissionLinePayload[] = [];
  for (const item of scopedItems) {
    if (item.storeId !== resolvedStoreId) {
      return {
        ok: false,
        payload: null,
        scopedItems: [],
        distinctItemCount: 0,
        storeId: resolvedStoreId,
        errorReason: "store_mismatch",
      };
    }

    if (item.itemType === "CATALOG") {
      if (!item.productId.trim() || !item.quantityText.trim() || !item.unitLabel.trim()) {
        return {
          ok: false,
          payload: null,
          scopedItems: [],
          distinctItemCount: 0,
          storeId: resolvedStoreId,
          errorReason: "invalid_items",
        };
      }
      payloadLines.push({
        item_type: "CATALOG",
        product_id: item.productId,
        item_name_en: item.nameEn,
        item_name_hi: item.nameHi,
        requested_qty: item.quantityText,
        requested_unit: item.unitLabel,
      });
    } else {
      if (item.customProductName.trim().length === 0) {
        return {
          ok: false,
          payload: null,
          scopedItems: [],
          distinctItemCount: 0,
          storeId: resolvedStoreId,
          errorReason: "invalid_items",
        };
      }
      payloadLines.push({
        item_type: "CUSTOM_REQUEST",
        product_id: null,
        custom_product_name: item.customProductName,
        requested_qty: item.quantityText,
        requested_unit: item.unitLabel,
        notes: item.notes,
      });
    }
  }

  return {
    ok: true,
    payload: {
      store_id: resolvedStoreId,
      items: payloadLines,
    },
    scopedItems,
    distinctItemCount: new Set(scopedItems.map((entry) => entry.key)).size,
    storeId: resolvedStoreId,
    errorReason: null,
  };
}

/**
 * Customer-facing order submission service connected to Phase 38 POST /api/v1/customer/orders.
 * Enforces JWT Bearer authentication, preflight payload validation, optional Idempotency-Key
 * deduplication, and strict store/response verification without ever trusting spoofed customer IDs.
 */
export async function submitShoppingListOrder(
  items: ReadonlyArray<ShoppingListItem>,
  options: SubmitShoppingListOrderOptions = {},
): Promise<OrderSubmissionResult> {
  const built = buildOrderSubmissionPayload(items, {
    expectedStoreId: options.expectedStoreId,
    authenticatedCustomer: options.authenticatedCustomer,
  });

  if (!built.ok) {
    const messages = {
      empty_list: "Add at least one item before sending your shopping list.",
      store_mismatch: "Shopping list items do not match the selected store.",
      invalid_items: "Some shopping-list items contain incomplete details.",
    } as const;
    return {
      status: "validation_error",
      reason: built.errorReason,
      message: messages[built.errorReason],
      payload: null,
      requestId: null,
    };
  }

  if (options.authenticatedCustomer && !options.authenticatedCustomer.isAuthenticated) {
    return {
      status: "unauthenticated",
      reason: "missing_token",
      message: "Customer authentication is required to send an order to the shopkeeper.",
      payload: built.payload,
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
        message: "Please sign in with your customer mobile number and PIN to send an order to the shopkeeper.",
        payload: built.payload,
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  const endpointPath = isNonEmptyString(options.endpointPath)
    ? options.endpointPath.trim()
    : CUSTOMER_ORDERS_ENDPOINT_PATH;

  const trimmedIdempotencyKey = options.idempotencyKey?.trim();
  const headers = trimmedIdempotencyKey
    ? { "Idempotency-Key": trimmedIdempotencyKey }
    : undefined;

  try {
    const response = await targetClient.requestEnvelope<unknown>(endpointPath, {
      method: "POST",
      authenticated: true,
      headers,
      body: built.payload,
      signal: options.signal,
    });

    if (!isPlainRecord(response.data)) {
      return {
        status: "error",
        reason: "invalid_response",
        errorCode: "INVALID_RESPONSE",
        message: "Order submission response did not match the expected structure.",
        payload: built.payload,
        requestId: response.requestId,
      };
    }

    const orderId = isNonEmptyString(response.data.order_id)
      ? response.data.order_id.trim()
      : isNonEmptyString(response.data.id)
        ? response.data.id.trim()
        : null;
    const orderNumber = isNonEmptyString(response.data.order_number)
      ? response.data.order_number.trim()
      : null;
    const responseStoreId = isNonEmptyString(response.data.store_id)
      ? response.data.store_id.trim()
      : built.storeId;

    if (!orderId || !orderNumber || responseStoreId !== built.storeId) {
      return {
        status: "error",
        reason: "invalid_response",
        errorCode: "INVALID_RESPONSE",
        message: "Order confirmation details were missing or store-mismatched.",
        payload: built.payload,
        requestId: response.requestId,
      };
    }

    return {
      status: "submitted",
      orderId,
      orderNumber,
      storeId: responseStoreId,
      submittedItemCount: built.distinctItemCount,
      createdAt: isNonEmptyString(response.data.created_at)
        ? response.data.created_at.trim()
        : null,
      message: response.message,
      payload: built.payload,
      requestId: response.requestId,
    };
  } catch (error) {
    if (error instanceof ApiClientError) {
      if (error.errorCode === "MISSING_TOKEN" || error.isUnauthorized) {
        return {
          status: "unauthenticated",
          reason: error.errorCode === "MISSING_TOKEN" ? "missing_token" : "unauthorized",
          message: error.message,
          payload: built.payload,
          requestId: error.requestId,
        };
      }
      if (error.isForbidden) {
        if (error.errorCode === "CROSS_STORE_ACCESS_FORBIDDEN") {
          return {
            status: "error",
            reason: "rejected",
            errorCode: error.errorCode,
            message: error.message,
            payload: built.payload,
            requestId: error.requestId,
          };
        }
        return {
          status: "unauthenticated",
          reason: "forbidden",
          message: error.message,
          payload: built.payload,
          requestId: error.requestId,
        };
      }
      if (error.isTimeout) {
        return {
          status: "unavailable",
          reason: "timeout",
          message: error.message,
          payload: built.payload,
          requestId: error.requestId,
        };
      }
      if (error.isNetworkError) {
        return {
          status: "unavailable",
          reason: "network",
          message: error.message,
          payload: built.payload,
          requestId: error.requestId,
        };
      }
      if (
        (error.statusCode === 404 && error.errorCode === "NOT_FOUND") ||
        error.statusCode === 405 ||
        error.statusCode === 501
      ) {
        return {
          status: "unavailable",
          reason: "api_not_implemented",
          message: error.message,
          payload: built.payload,
          requestId: error.requestId,
        };
      }
      if (error.statusCode !== null && error.statusCode >= 500) {
        return {
          status: "unavailable",
          reason: "server",
          message: error.message,
          payload: built.payload,
          requestId: error.requestId,
        };
      }
      return {
        status: "error",
        reason: "rejected",
        errorCode: error.errorCode,
        message: error.message,
        payload: built.payload,
        requestId: error.requestId,
      };
    }

    return {
      status: "error",
      reason: "rejected",
      errorCode: null,
      message: error instanceof Error ? error.message : "Failed to send shopping list.",
      payload: built.payload,
      requestId: null,
    };
  }
}
