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
import type { PaginationMeta, UserRole } from "@/types";
import type {
  NotificationCenterItem,
  NotificationReadFilter,
} from "@/utils/notificationCenter";

export const CUSTOMER_NOTIFICATIONS_ENDPOINT_PATH = "/customer/notifications";
export const CUSTOMER_NOTIFICATIONS_UNREAD_COUNT_PATH =
  "/customer/notifications/unread-count";
export const CUSTOMER_NOTIFICATIONS_READ_ALL_PATH = "/customer/notifications/read-all";

export const SHOPKEEPER_NOTIFICATIONS_CENTER_PATH = "/shopkeeper/notifications";
export const SHOPKEEPER_NOTIFICATIONS_UNREAD_COUNT_PATH =
  "/shopkeeper/notifications/unread-count";
export const SHOPKEEPER_NOTIFICATIONS_CENTER_READ_ALL_PATH =
  "/shopkeeper/notifications/read-all";

export const DEFAULT_NOTIFICATION_CENTER_PAGE_SIZE = 20;

export function buildNotificationListEndpointPath(role: UserRole): string {
  return role === "SHOPKEEPER"
    ? SHOPKEEPER_NOTIFICATIONS_CENTER_PATH
    : CUSTOMER_NOTIFICATIONS_ENDPOINT_PATH;
}

export function buildNotificationUnreadCountEndpointPath(role: UserRole): string {
  return role === "SHOPKEEPER"
    ? SHOPKEEPER_NOTIFICATIONS_UNREAD_COUNT_PATH
    : CUSTOMER_NOTIFICATIONS_UNREAD_COUNT_PATH;
}

export function buildNotificationMarkReadPath(
  role: UserRole,
  notificationId: string,
): string {
  return `${buildNotificationListEndpointPath(role)}/${encodeURIComponent(
    notificationId.trim(),
  )}/read`;
}

export function buildNotificationReadAllPath(role: UserRole): string {
  return role === "SHOPKEEPER"
    ? SHOPKEEPER_NOTIFICATIONS_CENTER_READ_ALL_PATH
    : CUSTOMER_NOTIFICATIONS_READ_ALL_PATH;
}

export interface LoadNotificationsListOptions {
  readonly role: UserRole;
  readonly page?: number;
  readonly pageSize?: number;
  readonly readStatus?: NotificationReadFilter;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface LoadUnreadNotificationCountOptions {
  readonly role: UserRole;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface MarkNotificationReadOptions {
  readonly role: UserRole;
  readonly notificationId: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface MarkAllNotificationsReadOptions {
  readonly role: UserRole;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type NotificationCenterListResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly unreadCount: number;
      readonly notifications: ReadonlyArray<NotificationCenterItem>;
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

export type NotificationUnreadCountResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly recipientUserId: string;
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

export type NotificationMarkReadResult =
  | {
      readonly status: "updated";
      readonly notificationId: string;
      readonly storeId: string;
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

export type NotificationMarkAllReadResult =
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

export function sanitizeNotificationCenterItem(
  raw: unknown,
): NotificationCenterItem | null {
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

  if (
    !isNonEmptyString(raw.title_en) ||
    !isNonEmptyString(raw.title_hi) ||
    !isNonEmptyString(raw.body_en) ||
    !isNonEmptyString(raw.body_hi)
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
    order_id: isNonEmptyString(raw.order_id) ? raw.order_id.trim() : null,
    order_number: isNonEmptyString(raw.order_number) ? raw.order_number.trim() : null,
    invoice_id: isNonEmptyString(raw.invoice_id) ? raw.invoice_id.trim() : null,
    invoice_number: isNonEmptyString(raw.invoice_number)
      ? raw.invoice_number.trim()
      : null,
    title_en: raw.title_en.trim(),
    title_hi: raw.title_hi.trim(),
    body_en: raw.body_en.trim(),
    body_hi: raw.body_hi.trim(),
    is_read: raw.is_read,
    read_at: isNonEmptyString(raw.read_at) ? raw.read_at.trim() : null,
    created_at: raw.created_at.trim(),
  };
}

async function resolveAuthenticatedClient(
  options: { readonly client?: ApiClient; readonly tokenProvider?: TokenProvider },
  role: UserRole,
  fallbackMessage: string,
): Promise<
  | { readonly ok: true; readonly client: ApiClient }
  | {
      readonly ok: false;
      readonly failure: {
        readonly status: "unauthenticated";
        readonly reason: ShopkeeperUnauthenticatedReason;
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
        message:
          role === "SHOPKEEPER"
            ? `Sign in with your shopkeeper account to ${fallbackMessage}`
            : `Sign in with your customer account to ${fallbackMessage}`,
        requestId: null,
      },
    };
  }
  return { ok: true, client: createApiClient({ tokenProvider: provider }) };
}

export async function loadNotificationsList(
  options: LoadNotificationsListOptions,
): Promise<NotificationCenterListResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    options.role,
    "view your notifications.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  const page = Math.max(1, Math.floor(options.page ?? 1));
  const pageSize = Math.min(
    100,
    Math.max(1, Math.floor(options.pageSize ?? DEFAULT_NOTIFICATION_CENTER_PAGE_SIZE)),
  );
  const readStatus = options.readStatus ?? "ALL";
  const query = `?page=${page}&page_size=${pageSize}&read_status=${readStatus}`;

  try {
    const response = await clientRes.client.requestEnvelope<unknown>(
      `${buildNotificationListEndpointPath(options.role)}${query}`,
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );

    const rawData = response.data;
    if (
      !isPlainRecord(rawData) ||
      !isNonEmptyString(rawData.store_id) ||
      typeof rawData.unread_count !== "number" ||
      !Number.isFinite(rawData.unread_count) ||
      rawData.unread_count < 0 ||
      !Array.isArray(rawData.notifications)
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Notifications payload did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const storeId = rawData.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== storeId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on notifications response.",
        requestId: response.requestId,
      };
    }

    const sanitized: NotificationCenterItem[] = [];
    for (const rawItem of rawData.notifications) {
      const parsed = sanitizeNotificationCenterItem(rawItem);
      if (!parsed || parsed.store_id !== storeId) {
        return {
          status: "unavailable",
          errorKind: "invalid_response",
          message: "One or more notification records failed validation.",
          requestId: response.requestId,
        };
      }
      sanitized.push(parsed);
    }

    return {
      status: "ready",
      storeId,
      unreadCount: Math.floor(rawData.unread_count),
      notifications: sanitized,
      meta: normalizePaginationMeta(response.meta, page, pageSize, sanitized.length),
      requestId: response.requestId,
    };
  } catch (err) {
    return classifyShopkeeperApiError(err, "Unable to load notifications right now.");
  }
}

export async function loadUnreadNotificationCount(
  options: LoadUnreadNotificationCountOptions,
): Promise<NotificationUnreadCountResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    options.role,
    "load unread notification count.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  try {
    const response = await clientRes.client.requestEnvelope<unknown>(
      buildNotificationUnreadCountEndpointPath(options.role),
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );
    const rawData = response.data;
    if (
      !isPlainRecord(rawData) ||
      !isNonEmptyString(rawData.store_id) ||
      !isNonEmptyString(rawData.recipient_user_id) ||
      typeof rawData.unread_count !== "number" ||
      !Number.isFinite(rawData.unread_count) ||
      rawData.unread_count < 0
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Unread count payload did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const storeId = rawData.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== storeId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on unread count response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      storeId,
      recipientUserId: rawData.recipient_user_id.trim(),
      unreadCount: Math.floor(rawData.unread_count),
      requestId: response.requestId,
    };
  } catch (err) {
    return classifyShopkeeperApiError(err, "Unable to load unread count right now.");
  }
}

export async function markNotificationAsRead(
  options: MarkNotificationReadOptions,
): Promise<NotificationMarkReadResult> {
  if (!isNonEmptyString(options.notificationId)) {
    return {
      status: "unavailable",
      errorKind: "invalid_response",
      message: "Notification was not found.",
      requestId: null,
    };
  }

  const clientRes = await resolveAuthenticatedClient(
    options,
    options.role,
    "mark this notification as read.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  try {
    const response = await clientRes.client.requestEnvelope<unknown>(
      buildNotificationMarkReadPath(options.role, options.notificationId),
      {
        method: "POST",
        authenticated: true,
        signal: options.signal,
      },
    );
    const rawData = response.data;
    if (
      !isPlainRecord(rawData) ||
      !isNonEmptyString(rawData.notification_id) ||
      !isNonEmptyString(rawData.store_id) ||
      typeof rawData.is_read !== "boolean" ||
      typeof rawData.unread_count !== "number" ||
      !Number.isFinite(rawData.unread_count) ||
      rawData.unread_count < 0
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Mark-read payload did not match expected schema.",
        requestId: response.requestId,
      };
    }
    const storeId = rawData.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== storeId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on mark-read response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "updated",
      notificationId: rawData.notification_id.trim(),
      storeId,
      isRead: rawData.is_read,
      readAt: isNonEmptyString(rawData.read_at) ? rawData.read_at.trim() : null,
      unreadCount: Math.floor(rawData.unread_count),
      requestId: response.requestId,
    };
  } catch (err) {
    return classifyShopkeeperApiError(err, "Unable to mark notification as read.");
  }
}

export async function markAllNotificationsAsRead(
  options: MarkAllNotificationsReadOptions,
): Promise<NotificationMarkAllReadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    options.role,
    "mark notifications as read.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  try {
    const response = await clientRes.client.requestEnvelope<unknown>(
      buildNotificationReadAllPath(options.role),
      {
        method: "POST",
        authenticated: true,
        signal: options.signal,
      },
    );
    const rawData = response.data;
    if (
      !isPlainRecord(rawData) ||
      !isNonEmptyString(rawData.store_id) ||
      typeof rawData.marked_count !== "number" ||
      typeof rawData.unread_count !== "number"
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Mark-all-read payload did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const storeId = rawData.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== storeId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on mark-all-read response.",
        requestId: response.requestId,
      };
    }

    return {
      status: "updated",
      storeId,
      markedCount: Math.max(0, Math.floor(rawData.marked_count)),
      unreadCount: Math.max(0, Math.floor(rawData.unread_count)),
      requestId: response.requestId,
    };
  } catch (err) {
    return classifyShopkeeperApiError(err, "Unable to mark all notifications as read.");
  }
}
