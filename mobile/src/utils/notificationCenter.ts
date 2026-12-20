import type { UserRole } from "@/types";
import {
  resolveNotificationNavigationTarget,
  type ApprovedPushEventType,
  type ResolvedNotificationNavigationTarget,
} from "@/utils/fcmNotifications";

export type NotificationReadFilter = "ALL" | "UNREAD" | "READ";

export interface NotificationCenterItem {
  readonly notification_id: string;
  readonly store_id: string;
  readonly recipient_user_id: string;
  readonly notification_type: ApprovedPushEventType;
  readonly reference_type: "ORDER" | "INVOICE" | "PAYMENT";
  readonly reference_id: string;
  readonly order_id: string | null;
  readonly order_number: string | null;
  readonly invoice_id: string | null;
  readonly invoice_number: string | null;
  readonly title_en: string;
  readonly title_hi: string;
  readonly body_en: string;
  readonly body_hi: string;
  readonly is_read: boolean;
  readonly read_at: string | null;
  readonly created_at: string;
}

/**
 * Format unread notification count for UI badges:
 * hidden when 0 (returns null), exact integer 1..99, and capped "99+" above 99.
 */
export function formatUnreadBadgeCount(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) {
    return null;
  }
  const normalized = Math.floor(count);
  if (normalized <= 0) {
    return null;
  }
  return normalized > 99 ? "99+" : String(normalized);
}

/**
 * Deduplicate and merge paginated notification pages preserving newest-first order.
 */
export function mergePaginatedNotifications(
  existing: ReadonlyArray<NotificationCenterItem>,
  incoming: ReadonlyArray<NotificationCenterItem>,
): ReadonlyArray<NotificationCenterItem> {
  if (existing.length === 0) {
    return incoming;
  }
  const merged = [...existing];
  const seen = new Set(existing.map((item) => item.notification_id));
  for (const item of incoming) {
    if (!seen.has(item.notification_id)) {
      seen.add(item.notification_id);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Resolve localized title/body cleanly according to active mobile language.
 */
export function resolveNotificationLocalizedCopy(
  item: Pick<NotificationCenterItem, "title_en" | "title_hi" | "body_en" | "body_hi">,
  language: "en" | "hi",
): { readonly title: string; readonly body: string } {
  if (language === "hi") {
    return {
      title: item.title_hi.trim() || item.title_en.trim(),
      body: item.body_hi.trim() || item.body_en.trim(),
    };
  }
  return {
    title: item.title_en.trim() || item.title_hi.trim(),
    body: item.body_en.trim() || item.body_hi.trim(),
  };
}

/**
 * Map a persisted notification item into a validated navigation target using Phase 61 rules.
 */
export function mapNotificationCenterItemToTarget(
  item: NotificationCenterItem,
  currentRole: UserRole | null,
  expectedStoreId: string | null,
): ResolvedNotificationNavigationTarget {
  return resolveNotificationNavigationTarget({
    rawData: {
      event_type: item.notification_type,
      store_id: item.store_id,
      notification_id: item.notification_id,
      reference_type: item.reference_type,
      reference_id: item.reference_id,
      ...(item.order_id ? { order_id: item.order_id } : {}),
      ...(item.order_number ? { order_number: item.order_number } : {}),
      ...(item.invoice_id ? { invoice_id: item.invoice_id } : {}),
      ...(item.invoice_number ? { invoice_number: item.invoice_number } : {}),
    },
    currentRole,
    expectedStoreId,
  });
}
