import type { CustomerStackParamList, ShopkeeperStackParamList } from "@/navigation/types";
import type { UserRole } from "@/types";

export type ApprovedPushEventType =
  | "NEW_ORDER"
  | "INVOICE_GENERATED"
  | "PAYMENT_RECORDED";

export interface ParsedPushNotificationData {
  readonly eventType: ApprovedPushEventType;
  readonly storeId: string;
  readonly notificationId: string | null;
  readonly referenceType: "ORDER" | "INVOICE" | "PAYMENT" | null;
  readonly referenceId: string | null;
  readonly orderId: string | null;
  readonly orderNumber: string | null;
  readonly invoiceId: string | null;
  readonly invoiceNumber: string | null;
  readonly paymentId: string | null;
}

export type ResolvedNotificationNavigationTarget =
  | {
      readonly status: "navigate_shopkeeper";
      readonly screen: "ShopkeeperOrderDetails";
      readonly params: ShopkeeperStackParamList["ShopkeeperOrderDetails"];
    }
  | {
      readonly status: "fallback_shopkeeper";
      readonly tab: "ShopkeeperOrdersPlaceholder";
      readonly reason: "missing_reference";
    }
  | {
      readonly status: "navigate_customer_payment";
      readonly screen: "CustomerPayment";
      readonly params: CustomerStackParamList["CustomerPayment"];
    }
  | {
      readonly status: "navigate_customer_history";
      readonly screen: "CustomerPaymentHistory";
      readonly params: NonNullable<CustomerStackParamList["CustomerPaymentHistory"]>;
    }
  | {
      readonly status: "fallback_customer";
      readonly tab: "CustomerOrdersPlaceholder";
      readonly reason: "missing_reference";
    }
  | {
      readonly status: "ignore";
      readonly reason:
        | "invalid_payload"
        | "store_mismatch"
        | "role_mismatch"
        | "unauthenticated";
    };

export type NotificationPermissionUiState =
  | "undetermined"
  | "granted"
  | "denied"
  | "blocked_os";

const UUID_OR_SAFE_ID_RE = /^[A-Za-z0-9-]{4,64}$/;

function cleanSafeString(value: unknown, maxLen = 128): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) {
    return null;
  }
  return trimmed;
}

function cleanSafeId(value: unknown): string | null {
  const cleaned = cleanSafeString(value, 64);
  if (!cleaned || !UUID_OR_SAFE_ID_RE.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Validate raw FCM notification data strictly without trusting arbitrary client/push fields.
 */
export function parsePushNotificationPayload(
  rawData: unknown,
): ParsedPushNotificationData | null {
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return null;
  }
  const record = rawData as Record<string, unknown>;
  const eventType = cleanSafeString(record.event_type, 40);
  if (
    eventType !== "NEW_ORDER" &&
    eventType !== "INVOICE_GENERATED" &&
    eventType !== "PAYMENT_RECORDED"
  ) {
    return null;
  }

  const storeId = cleanSafeId(record.store_id);
  if (!storeId) {
    return null;
  }

  const rawRefType = cleanSafeString(record.reference_type, 20);
  const referenceType =
    rawRefType === "ORDER" || rawRefType === "INVOICE" || rawRefType === "PAYMENT"
      ? rawRefType
      : null;

  return {
    eventType,
    storeId,
    notificationId: cleanSafeId(record.notification_id),
    referenceType,
    referenceId: cleanSafeId(record.reference_id),
    orderId: cleanSafeId(record.order_id),
    orderNumber: cleanSafeString(record.order_number, 64),
    invoiceId: cleanSafeId(record.invoice_id),
    invoiceNumber: cleanSafeString(record.invoice_number, 64),
    paymentId: cleanSafeId(record.payment_id),
  };
}

/**
 * Resolve validated push notification target strictly enforcing role & store_id isolation,
 * falling back safely to dashboard tabs when referenced IDs are missing/unavailable.
 */
export function resolveNotificationNavigationTarget(options: {
  readonly rawData: unknown;
  readonly currentRole: UserRole | null;
  readonly expectedStoreId: string | null;
}): ResolvedNotificationNavigationTarget {
  if (!options.currentRole || !options.expectedStoreId) {
    return { status: "ignore", reason: "unauthenticated" };
  }

  const parsed = parsePushNotificationPayload(options.rawData);
  if (!parsed) {
    return { status: "ignore", reason: "invalid_payload" };
  }

  if (parsed.storeId !== options.expectedStoreId.trim()) {
    return { status: "ignore", reason: "store_mismatch" };
  }

  if (parsed.eventType === "NEW_ORDER") {
    if (options.currentRole !== "SHOPKEEPER") {
      return { status: "ignore", reason: "role_mismatch" };
    }
    const targetOrderId =
      parsed.orderId ??
      (parsed.referenceType === "ORDER" ? parsed.referenceId : null);
    if (!targetOrderId) {
      return {
        status: "fallback_shopkeeper",
        tab: "ShopkeeperOrdersPlaceholder",
        reason: "missing_reference",
      };
    }
    return {
      status: "navigate_shopkeeper",
      screen: "ShopkeeperOrderDetails",
      params: {
        orderId: targetOrderId,
        ...(parsed.orderNumber ? { orderNumber: parsed.orderNumber } : {}),
        expectedStoreId: parsed.storeId,
      },
    };
  }

  // INVOICE_GENERATED or PAYMENT_RECORDED target registered CUSTOMER only.
  if (options.currentRole !== "CUSTOMER") {
    return { status: "ignore", reason: "role_mismatch" };
  }

  const targetInvoiceId =
    parsed.invoiceId ??
    (parsed.referenceType === "INVOICE" ? parsed.referenceId : null);

  if (parsed.eventType === "INVOICE_GENERATED") {
    if (!targetInvoiceId) {
      return {
        status: "fallback_customer",
        tab: "CustomerOrdersPlaceholder",
        reason: "missing_reference",
      };
    }
    return {
      status: "navigate_customer_payment",
      screen: "CustomerPayment",
      params: {
        invoiceId: targetInvoiceId,
        ...(parsed.invoiceNumber ? { invoiceNumber: parsed.invoiceNumber } : {}),
        expectedStoreId: parsed.storeId,
      },
    };
  }

  // PAYMENT_RECORDED -> Customer Payment History (filtered cleanly to invoice if present).
  return {
    status: "navigate_customer_history",
    screen: "CustomerPaymentHistory",
    params: {
      ...(targetInvoiceId ? { invoiceId: targetInvoiceId } : {}),
      ...(parsed.invoiceNumber ? { invoiceNumber: parsed.invoiceNumber } : {}),
      expectedStoreId: parsed.storeId,
    },
  };
}

/**
 * Determine whether the app may request OS notification permission without repeatedly nagging.
 */
export function shouldPromptForNotificationPermission(options: {
  readonly uiState: NotificationPermissionUiState;
  readonly hasPromptedBefore: boolean;
  readonly canAskAgain: boolean;
}): boolean {
  if (options.uiState === "granted" || options.uiState === "blocked_os") {
    return false;
  }
  if (!options.canAskAgain) {
    return false;
  }
  return !options.hasPromptedBefore;
}

/**
 * Format a deterministic signature so identical active FCM registrations are never duplicated.
 */
export function buildFcmSyncSignature(options: {
  readonly userId: string;
  readonly storeId: string;
  readonly fcmToken: string;
}): string {
  return `${options.storeId.trim()}:${options.userId.trim()}:${options.fcmToken.trim()}`;
}
