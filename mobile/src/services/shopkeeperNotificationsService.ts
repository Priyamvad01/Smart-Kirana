import { createApiClient, type ApiClient } from "@/services/apiClient";
import {
  classifyShopkeeperApiError,
  isNonEmptyString,
  isPlainRecord,
  normalizePaginationMeta,
  type ShopkeeperApiUnavailableKind,
  type ShopkeeperUnauthenticatedReason,
} from "@/services/shopkeeperApiHelpers";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { PaginationMeta } from "@/types";

export const SHOPKEEPER_NOTIFICATIONS_ENDPOINT_PATH = "/shopkeeper/notifications";
export const SHOPKEEPER_NOTIFICATIONS_READ_ALL_PATH = "/shopkeeper/notifications/read-all";
export const DEFAULT_SHOPKEEPER_NOTIFICATIONS_PAGE_SIZE = 100;

export function buildMarkShopkeeperNotificationReadPath(notificationId: string): string {
  return `${SHOPKEEPER_NOTIFICATIONS_ENDPOINT_PATH}/${encodeURIComponent(notificationId.trim())}/read`;
}

export interface ShopkeeperNotificationSummary {
  readonly notification_id: string;
  readonly store_id: string;
  readonly recipient_user_id: string;
  readonly notification_type: "NEW_ORDER" | "INVOICE_GENERATED" | "PAYMENT_RECORDED";
  readonly reference_type: "ORDER" | "INVOICE" | "PAYMENT";
  readonly reference_id: string;
  readonly order_number: string | null;
  readonly title_en: string;
  readonly title_hi: string;
  readonly body_en: string;
  readonly body_hi: string;
  readonly is_read: boolean;
  readonly read_at: string | null;
  readonly created_at: string;
}

export interface LoadShopkeeperNotificationsOptions {
  readonly page?: number;
  readonly pageSize?: number;
  readonly unreadOnly?: boolean;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type ShopkeeperNotificationsLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly unreadCount: number;
      readonly notifications: ReadonlyArray<ShopkeeperNotificationSummary>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: ShopkeeperUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperApiUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export interface MarkShopkeeperNotificationReadOptions {
  readonly notificationId: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type MarkShopkeeperNotificationReadResult =
  | {
      readonly status: "updated";
      readonly notificationId: string;
      readonly storeId: string;
      readonly referenceId: string;
      readonly orderNumber: string | null;
      readonly isRead: boolean;
      readonly readAt: string | null;
      readonly unreadCount: number;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: ShopkeeperUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperApiUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export interface MarkAllShopkeeperNotificationsReadOptions {
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type MarkAllShopkeeperNotificationsReadResult =
  | {
      readonly status: "updated";
      readonly storeId: string;
      readonly markedCount: number;
      readonly unreadCount: number;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: ShopkeeperUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperApiUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export function sanitizeShopkeeperNotification(
  raw: unknown,
): ShopkeeperNotificationSummary | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    !isNonEmptyString(raw.notification_id) ||
    !isNonEmptyString(raw.store_id) ||
    !isNonEmptyString(raw.recipient_user_id) ||
    !isNonEmptyString(raw.reference_id) ||
    !isNonEmptyString(raw.created_at) ||
    typeof raw.is_read !== "boolean"
  ) {
    return null;
  }

  const notificationType = raw.notification_type;
  const referenceType = raw.reference_type;
  if (
    (notificationType !== "NEW_ORDER" &&
      notificationType !== "INVOICE_GENERATED" &&
      notificationType !== "PAYMENT_RECORDED") ||
    (referenceType !== "ORDER" &&
      referenceType !== "INVOICE" &&
      referenceType !== "PAYMENT")
  ) {
    return null;
  }

  return {
    notification_id: raw.notification_id.trim(),
    store_id: raw.store_id.trim(),
    recipient_user_id: raw.recipient_user_id.trim(),
    notification_type: notificationType,
    reference_type: referenceType,
    reference_id: raw.reference_id.trim(),
    order_number: isNonEmptyString(raw.order_number) ? raw.order_number.trim() : null,
    title_en: typeof raw.title_en === "string" ? raw.title_en.trim() : "",
    title_hi: typeof raw.title_hi === "string" ? raw.title_hi.trim() : "",
    body_en: typeof raw.body_en === "string" ? raw.body_en.trim() : "",
    body_hi: typeof raw.body_hi === "string" ? raw.body_hi.trim() : "",
    is_read: raw.is_read,
    read_at: isNonEmptyString(raw.read_at) ? raw.read_at.trim() : null,
    created_at: raw.created_at.trim(),
  };
}

/**
 * Index unread NEW_ORDER notifications by order_id (`reference_id`) strictly within a store.
 */
export function indexUnreadOrderNotifications(
  notifications: ReadonlyArray<ShopkeeperNotificationSummary>,
  expectedStoreId?: string | null,
): ReadonlyMap<string, ShopkeeperNotificationSummary> {
  const byOrderId = new Map<string, ShopkeeperNotificationSummary>();
  const normalizedStoreId = expectedStoreId?.trim() || null;

  for (const notification of notifications) {
    if (
      notification.is_read ||
      notification.notification_type !== "NEW_ORDER" ||
      notification.reference_type !== "ORDER"
    ) {
      continue;
    }
    if (normalizedStoreId && notification.store_id !== normalizedStoreId) {
      continue;
    }
    if (!byOrderId.has(notification.reference_id)) {
      byOrderId.set(notification.reference_id, notification);
    }
  }
  return byOrderId;
}

async function resolveAuthenticatedClient(
  client?: ApiClient,
  tokenProvider?: TokenProvider,
): Promise<
  | { readonly ok: true; readonly client: ApiClient }
  | {
      readonly ok: false;
      readonly result: {
        readonly status: "unauthenticated";
        readonly reason: "missing_token";
        readonly message: string;
        readonly requestId: null;
      };
    }
> {
  if (client) {
    return { ok: true, client };
  }
  const provider = tokenProvider ?? createNullTokenProvider();
  const token = await Promise.resolve(provider.getAccessToken());
  if (!token || token.trim().length === 0) {
    return {
      ok: false,
      result: {
        status: "unauthenticated",
        reason: "missing_token",
        message:
          "Sign in with your shopkeeper mobile number and PIN to manage order notifications.",
        requestId: null,
      },
    };
  }
  return { ok: true, client: createApiClient({ tokenProvider: provider }) };
}

/**
 * Fetch store-scoped NEW_ORDER notifications from GET /api/v1/shopkeeper/notifications.
 */
export async function loadShopkeeperNotifications(
  options: LoadShopkeeperNotificationsOptions = {},
): Promise<ShopkeeperNotificationsLoadResult> {
  const page = options.page && options.page >= 1 ? Math.floor(options.page) : 1;
  const pageSize =
    options.pageSize && options.pageSize >= 1
      ? Math.floor(options.pageSize)
      : DEFAULT_SHOPKEEPER_NOTIFICATIONS_PAGE_SIZE;

  const clientResolution = await resolveAuthenticatedClient(
    options.client,
    options.tokenProvider,
  );
  if (!clientResolution.ok) {
    return clientResolution.result;
  }

  try {
    const response = await clientResolution.client.requestEnvelope<unknown>(
      SHOPKEEPER_NOTIFICATIONS_ENDPOINT_PATH,
      {
        method: "GET",
        authenticated: true,
        query: {
          page,
          page_size: pageSize,
          unread_only: options.unreadOnly ? "true" : "false",
        },
        signal: options.signal,
      },
    );

    if (
      !isPlainRecord(response.data) ||
      !isNonEmptyString(response.data.store_id) ||
      typeof response.data.unread_count !== "number" ||
      !Number.isInteger(response.data.unread_count) ||
      response.data.unread_count < 0 ||
      !Array.isArray(response.data.notifications)
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Shopkeeper notifications response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const responseStoreId = response.data.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== responseStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed for shopkeeper notifications response.",
        requestId: response.requestId,
      };
    }

    const validNotifications: ShopkeeperNotificationSummary[] = [];
    for (const rawEntry of response.data.notifications) {
      const parsed = sanitizeShopkeeperNotification(rawEntry);
      if (parsed && parsed.store_id === responseStoreId) {
        validNotifications.push(parsed);
      }
    }

    const meta = normalizePaginationMeta(
      response.meta,
      page,
      pageSize,
      validNotifications.length,
    );

    return {
      status: "ready",
      storeId: responseStoreId,
      unreadCount: response.data.unread_count,
      notifications: validNotifications,
      meta,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyShopkeeperApiError(
      error,
      "Unable to load shopkeeper notifications.",
    );
  }
}

/**
 * Mark a single store-scoped NEW_ORDER notification as read on the backend.
 */
export async function markShopkeeperNotificationRead(
  options: MarkShopkeeperNotificationReadOptions,
): Promise<MarkShopkeeperNotificationReadResult> {
  if (!isNonEmptyString(options.notificationId)) {
    return {
      status: "unavailable",
      errorKind: "invalid_response",
      message: "A valid notification ID is required.",
      requestId: null,
    };
  }

  const clientResolution = await resolveAuthenticatedClient(
    options.client,
    options.tokenProvider,
  );
  if (!clientResolution.ok) {
    return clientResolution.result;
  }

  try {
    const response = await clientResolution.client.requestEnvelope<unknown>(
      buildMarkShopkeeperNotificationReadPath(options.notificationId),
      {
        method: "POST",
        authenticated: true,
        signal: options.signal,
      },
    );

    if (
      !isPlainRecord(response.data) ||
      !isNonEmptyString(response.data.notification_id) ||
      !isNonEmptyString(response.data.store_id) ||
      !isNonEmptyString(response.data.reference_id) ||
      typeof response.data.is_read !== "boolean" ||
      typeof response.data.unread_count !== "number" ||
      !Number.isInteger(response.data.unread_count) ||
      response.data.unread_count < 0
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Mark notification read response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const responseStoreId = response.data.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== responseStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed when marking notification read.",
        requestId: response.requestId,
      };
    }

    return {
      status: "updated",
      notificationId: response.data.notification_id.trim(),
      storeId: responseStoreId,
      referenceId: response.data.reference_id.trim(),
      orderNumber: isNonEmptyString(response.data.order_number)
        ? response.data.order_number.trim()
        : null,
      isRead: response.data.is_read,
      readAt: isNonEmptyString(response.data.read_at)
        ? response.data.read_at.trim()
        : null,
      unreadCount: response.data.unread_count,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyShopkeeperApiError(
      error,
      "Unable to mark notification as read.",
    );
  }
}

/**
 * Atomically mark all unread NEW_ORDER notifications for the shopkeeper as read.
 */
export async function markAllShopkeeperNotificationsRead(
  options: MarkAllShopkeeperNotificationsReadOptions = {},
): Promise<MarkAllShopkeeperNotificationsReadResult> {
  const clientResolution = await resolveAuthenticatedClient(
    options.client,
    options.tokenProvider,
  );
  if (!clientResolution.ok) {
    return clientResolution.result;
  }

  try {
    const response = await clientResolution.client.requestEnvelope<unknown>(
      SHOPKEEPER_NOTIFICATIONS_READ_ALL_PATH,
      {
        method: "POST",
        authenticated: true,
        signal: options.signal,
      },
    );

    if (
      !isPlainRecord(response.data) ||
      !isNonEmptyString(response.data.store_id) ||
      typeof response.data.marked_count !== "number" ||
      !Number.isInteger(response.data.marked_count) ||
      response.data.marked_count < 0 ||
      typeof response.data.unread_count !== "number" ||
      !Number.isInteger(response.data.unread_count) ||
      response.data.unread_count < 0
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Mark-all notifications read response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const responseStoreId = response.data.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== responseStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed when marking all notifications read.",
        requestId: response.requestId,
      };
    }

    return {
      status: "updated",
      storeId: responseStoreId,
      markedCount: response.data.marked_count,
      unreadCount: response.data.unread_count,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyShopkeeperApiError(
      error,
      "Unable to mark all notifications as read.",
    );
  }
}
