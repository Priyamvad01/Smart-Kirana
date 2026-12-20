import AsyncStorage from "@react-native-async-storage/async-storage";

import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import { isNonEmptyString, isPlainRecord } from "@/services/shopkeeperApiHelpers";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { UserRole } from "@/types";
import {
  buildFcmSyncSignature,
  type NotificationPermissionUiState,
} from "@/utils";

export const FCM_DEVICE_TOKEN_REGISTER_PATH = "/notifications/device-tokens";
export const FCM_DEVICE_TOKEN_UNREGISTER_PATH = "/notifications/device-tokens/unregister";
export const ANDROID_DEFAULT_NOTIFICATION_CHANNEL_ID = "smart_kirana_default";
const FCM_STORAGE_STATE_KEY = "@smart_kirana/fcm_device_state_v1";

export interface FcmRegistrationResult {
  readonly tokenId: string;
  readonly storeId: string;
  readonly userId: string;
  readonly role: UserRole;
  readonly fcmTokenMasked: string;
  readonly isActive: boolean;
}

export interface StoredFcmSyncState {
  readonly userId: string;
  readonly storeId: string;
  readonly fcmToken: string;
  readonly hasPromptedPermission: boolean;
}

export interface ExpoNotificationsPermissionResponse {
  readonly status: "granted" | "denied" | "undetermined";
  readonly canAskAgain?: boolean;
}

export interface ExpoNotificationReceivedLike {
  readonly request?: {
    readonly content?: {
      readonly title?: string | null;
      readonly body?: string | null;
      readonly data?: unknown;
    };
  };
}

export interface ExpoNotificationResponseLike {
  readonly notification?: ExpoNotificationReceivedLike;
}

export interface ExpoNotificationsAdapter {
  getPermissionsAsync(): Promise<ExpoNotificationsPermissionResponse>;
  requestPermissionsAsync(): Promise<ExpoNotificationsPermissionResponse>;
  getDevicePushTokenAsync(): Promise<{ readonly type: string; readonly data: unknown }>;
  setNotificationChannelAsync?(
    channelId: string,
    channel: {
      readonly name: string;
      readonly importance: number;
      readonly vibrationPattern?: number[];
      readonly lightColor?: string;
    },
  ): Promise<unknown>;
  setNotificationHandler?(handler: {
    handleNotification: (notification: ExpoNotificationReceivedLike) => Promise<{
      shouldShowBanner: boolean;
      shouldShowList: boolean;
      shouldPlaySound: boolean;
      shouldSetBadge: boolean;
    }>;
  }): void;
  addNotificationReceivedListener?(
    listener: (notification: ExpoNotificationReceivedLike) => void,
  ): { remove(): void };
  addNotificationResponseReceivedListener?(
    listener: (response: ExpoNotificationResponseLike) => void,
  ): { remove(): void };
  addPushTokenListener?(
    listener: (token: { readonly type: string; readonly data: unknown }) => void,
  ): { remove(): void };
  getLastNotificationResponseAsync?(): Promise<ExpoNotificationResponseLike | null>;
}

export interface RegisterFcmTokenOptions {
  readonly fcmToken: string;
  readonly previousFcmToken?: string | null;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly signal?: AbortSignal;
}

export interface UnregisterFcmTokenOptions {
  readonly fcmToken: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly signal?: AbortSignal;
}

export type FcmApiOutcome =
  | {
      readonly status: "ok";
      readonly record: FcmRegistrationResult;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "rejected";
      readonly errorCode: string | null;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly message: string;
      readonly requestId: string | null;
    };

export type SyncFcmSessionResult =
  | {
      readonly status: "registered" | "already_synced";
      readonly permissionState: NotificationPermissionUiState;
      readonly maskedToken: string;
    }
  | {
      readonly status:
        | "permission_denied"
        | "firebase_unconfigured"
        | "unauthenticated"
        | "retry_later";
      readonly permissionState: NotificationPermissionUiState;
      readonly message: string;
    };

let cachedNativeHandlerConfigured = false;

async function getDefaultNotificationsAdapter(): Promise<ExpoNotificationsAdapter | null> {
  try {
    const mod = await import("expo-notifications");
    return mod as unknown as ExpoNotificationsAdapter;
  } catch {
    return null;
  }
}

async function resolveClient(
  options: { readonly client?: ApiClient; readonly tokenProvider?: TokenProvider },
): Promise<ApiClient | null> {
  if (options.client) {
    return options.client;
  }
  const provider = options.tokenProvider ?? createNullTokenProvider();
  const token = await Promise.resolve(provider.getAccessToken());
  if (!token || token.trim().length === 0) {
    return null;
  }
  return createApiClient({ tokenProvider: provider });
}

function sanitizeFcmRegistrationRecord(raw: unknown): FcmRegistrationResult | null {
  if (
    !isPlainRecord(raw) ||
    !isNonEmptyString(raw.token_id) ||
    !isNonEmptyString(raw.store_id) ||
    !isNonEmptyString(raw.user_id) ||
    (raw.role !== "CUSTOMER" && raw.role !== "SHOPKEEPER") ||
    !isNonEmptyString(raw.fcm_token_masked) ||
    typeof raw.is_active !== "boolean"
  ) {
    return null;
  }
  return {
    tokenId: raw.token_id.trim(),
    storeId: raw.store_id.trim(),
    userId: raw.user_id.trim(),
    role: raw.role,
    fcmTokenMasked: raw.fcm_token_masked.trim(),
    isActive: raw.is_active,
  };
}

export async function loadStoredFcmSyncState(): Promise<StoredFcmSyncState | null> {
  try {
    const raw = await AsyncStorage.getItem(FCM_STORAGE_STATE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    return {
      userId: typeof parsed.userId === "string" ? parsed.userId : "",
      storeId: typeof parsed.storeId === "string" ? parsed.storeId : "",
      fcmToken: typeof parsed.fcmToken === "string" ? parsed.fcmToken : "",
      hasPromptedPermission: parsed.hasPromptedPermission === true,
    };
  } catch {
    return null;
  }
}

export async function saveStoredFcmSyncState(next: StoredFcmSyncState): Promise<void> {
  try {
    await AsyncStorage.setItem(FCM_STORAGE_STATE_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal local storage persistence fallback
  }
}

/**
 * Map Expo permission response into a deterministic UI state for Android notifications.
 */
export function mapPermissionResponseToUiState(
  perm: ExpoNotificationsPermissionResponse,
): NotificationPermissionUiState {
  if (perm.status === "granted") {
    return "granted";
  }
  if (perm.status === "denied") {
    return perm.canAskAgain === false ? "blocked_os" : "denied";
  }
  return "undetermined";
}

/**
 * Configure Android default importance channel and foreground display policy once.
 */
export async function configureAndroidNotificationsRuntime(
  adapter?: ExpoNotificationsAdapter | null,
): Promise<void> {
  const resolved = adapter ?? (await getDefaultNotificationsAdapter());
  if (!resolved) {
    return;
  }
  if (!cachedNativeHandlerConfigured && resolved.setNotificationHandler) {
    resolved.setNotificationHandler({
      async handleNotification() {
        return {
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
        };
      },
    });
    cachedNativeHandlerConfigured = true;
  }
  try {
    const rn = await import("react-native");
    if (rn?.Platform?.OS === "android" && resolved.setNotificationChannelAsync) {
      await resolved.setNotificationChannelAsync(
        ANDROID_DEFAULT_NOTIFICATION_CHANNEL_ID,
        {
          name: "Smart Kirana Updates",
          importance: 4, // AndroidNotificationImportance.HIGH
          vibrationPattern: [0, 250, 250, 250],
          lightColor: "#1B6B46",
        },
      );
    }
  } catch {
    // Safe no-op in mocked / non-native environments
  }
}

export async function registerFcmDeviceToken(
  options: RegisterFcmTokenOptions,
): Promise<FcmApiOutcome> {
  const client = await resolveClient(options);
  if (!client) {
    return {
      status: "unauthenticated",
      message: "Authentication token required to register push notifications.",
      requestId: null,
    };
  }
  try {
    const res = await client.requestEnvelope<unknown>(FCM_DEVICE_TOKEN_REGISTER_PATH, {
      method: "POST",
      authenticated: true,
      body: {
        fcm_token: options.fcmToken.trim(),
        ...(options.previousFcmToken
          ? { previous_fcm_token: options.previousFcmToken.trim() }
          : {}),
      },
      signal: options.signal,
    });
    const record = sanitizeFcmRegistrationRecord(res.data);
    if (!record) {
      return {
        status: "unavailable",
        message: "Received invalid device token registration payload.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && record.storeId !== options.expectedStoreId.trim()) {
      return {
        status: "rejected",
        errorCode: "STORE_ISOLATION_MISMATCH",
        message: "Store isolation check failed on device token response.",
        requestId: res.requestId,
      };
    }
    return { status: "ok", record, requestId: res.requestId };
  } catch (err) {
    if (err instanceof ApiClientError) {
      if (err.statusCode === 401 || err.statusCode === 403) {
        return {
          status: "unauthenticated",
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (err.statusCode === 409 || err.statusCode === 422) {
        return {
          status: "rejected",
          errorCode: err.errorCode,
          message: err.message,
          requestId: err.requestId,
        };
      }
      return { status: "unavailable", message: err.message, requestId: err.requestId };
    }
    return {
      status: "unavailable",
      message: "Network error registering push notification device.",
      requestId: null,
    };
  }
}

export async function unregisterFcmDeviceToken(
  options: UnregisterFcmTokenOptions,
): Promise<FcmApiOutcome> {
  const client = await resolveClient(options);
  if (!client) {
    return {
      status: "unauthenticated",
      message: "Authentication token required to unregister push notifications.",
      requestId: null,
    };
  }
  try {
    const res = await client.requestEnvelope<unknown>(FCM_DEVICE_TOKEN_UNREGISTER_PATH, {
      method: "POST",
      authenticated: true,
      body: { fcm_token: options.fcmToken.trim() },
      signal: options.signal,
    });
    const record = sanitizeFcmRegistrationRecord(res.data);
    if (!record) {
      return {
        status: "unavailable",
        message: "Received invalid device token deactivation payload.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && record.storeId !== options.expectedStoreId.trim()) {
      return {
        status: "rejected",
        errorCode: "STORE_ISOLATION_MISMATCH",
        message: "Store isolation check failed on token deactivation.",
        requestId: res.requestId,
      };
    }
    return { status: "ok", record, requestId: res.requestId };
  } catch (err) {
    if (err instanceof ApiClientError) {
      if (err.statusCode === 401 || err.statusCode === 403) {
        return {
          status: "unauthenticated",
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (err.statusCode === 404 || err.statusCode === 422) {
        return {
          status: "rejected",
          errorCode: err.errorCode,
          message: err.message,
          requestId: err.requestId,
        };
      }
      return { status: "unavailable", message: err.message, requestId: err.requestId };
    }
    return {
      status: "unavailable",
      message: "Network error deactivating push notification device.",
      requestId: null,
    };
  }
}

/**
 * Inspect notification permission without prompting (used safely on authenticated screens).
 */
export async function getAndroidNotificationPermissionStatus(
  adapter?: ExpoNotificationsAdapter | null,
): Promise<NotificationPermissionUiState> {
  const resolved = adapter ?? (await getDefaultNotificationsAdapter());
  if (!resolved) {
    return "denied";
  }
  try {
    const perm = await resolved.getPermissionsAsync();
    return mapPermissionResponseToUiState(perm);
  } catch {
    return "denied";
  }
}

/**
 * Obtain native Android FCM token, avoid duplicate registrations, handle token rotation & safe retry.
 */
export async function syncFcmDeviceTokenForSession(options: {
  readonly userId: string;
  readonly storeId: string;
  readonly requestPermissionIfUndetermined: boolean;
  readonly forceRefresh?: boolean;
  readonly adapter?: ExpoNotificationsAdapter | null;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
}): Promise<SyncFcmSessionResult> {
  const resolved = options.adapter ?? (await getDefaultNotificationsAdapter());
  const stored = await loadStoredFcmSyncState();

  if (!resolved) {
    return {
      status: "firebase_unconfigured",
      permissionState: "denied",
      message: "Notifications native module is unavailable in this runtime.",
    };
  }

  await configureAndroidNotificationsRuntime(resolved);

  let perm = await resolved.getPermissionsAsync();
  let uiState = mapPermissionResponseToUiState(perm);

  if (
    uiState === "undetermined" &&
    options.requestPermissionIfUndetermined &&
    perm.canAskAgain !== false
  ) {
    perm = await resolved.requestPermissionsAsync();
    uiState = mapPermissionResponseToUiState(perm);
    await saveStoredFcmSyncState({
      userId: stored?.userId ?? options.userId,
      storeId: stored?.storeId ?? options.storeId,
      fcmToken: stored?.fcmToken ?? "",
      hasPromptedPermission: true,
    });
  }

  if (uiState !== "granted") {
    return {
      status: "permission_denied",
      permissionState: uiState,
      message: "Android notification permission has not been granted.",
    };
  }

  let rawFcmToken: string | null = null;
  try {
    const pushTokenResult = await resolved.getDevicePushTokenAsync();
    if (typeof pushTokenResult?.data === "string" && pushTokenResult.data.trim().length >= 20) {
      rawFcmToken = pushTokenResult.data.trim();
    }
  } catch {
    return {
      status: "firebase_unconfigured",
      permissionState: uiState,
      message:
        "Firebase device token unavailable. An Android development build with google-services.json is required for real FCM.",
    };
  }

  if (!rawFcmToken) {
    return {
      status: "firebase_unconfigured",
      permissionState: uiState,
      message: "Android FCM device token is unavailable in this environment.",
    };
  }

  if (
    !options.forceRefresh &&
    stored &&
    stored.fcmToken &&
    buildFcmSyncSignature({
      userId: stored.userId,
      storeId: stored.storeId,
      fcmToken: stored.fcmToken,
    }) ===
      buildFcmSyncSignature({
        userId: options.userId,
        storeId: options.storeId,
        fcmToken: rawFcmToken,
      })
  ) {
    return {
      status: "already_synced",
      permissionState: uiState,
      maskedToken: `****${rawFcmToken.slice(-8)}`,
    };
  }

  const previousToken =
    stored &&
    stored.userId === options.userId &&
    stored.storeId === options.storeId &&
    stored.fcmToken &&
    stored.fcmToken !== rawFcmToken
      ? stored.fcmToken
      : null;

  const regResult = await registerFcmDeviceToken({
    fcmToken: rawFcmToken,
    previousFcmToken: previousToken,
    client: options.client,
    tokenProvider: options.tokenProvider,
    expectedStoreId: options.storeId,
  });

  if (regResult.status === "ok") {
    await saveStoredFcmSyncState({
      userId: options.userId,
      storeId: options.storeId,
      fcmToken: rawFcmToken,
      hasPromptedPermission: true,
    });
    return {
      status: "registered",
      permissionState: uiState,
      maskedToken: regResult.record.fcmTokenMasked,
    };
  }

  if (regResult.status === "unauthenticated") {
    return {
      status: "unauthenticated",
      permissionState: uiState,
      message: regResult.message,
    };
  }

  return {
    status: "retry_later",
    permissionState: uiState,
    message: regResult.message,
  };
}

/**
 * Deactivate currently stored FCM token cleanly on explicit logout.
 */
export async function clearFcmDeviceTokenOnLogout(options?: {
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
}): Promise<void> {
  const stored = await loadStoredFcmSyncState();
  if (stored?.fcmToken) {
    await unregisterFcmDeviceToken({
      fcmToken: stored.fcmToken,
      client: options?.client,
      tokenProvider: options?.tokenProvider,
      expectedStoreId: options?.expectedStoreId ?? (stored.storeId || undefined),
    });
  }
  await saveStoredFcmSyncState({
    userId: "",
    storeId: "",
    fcmToken: "",
    hasPromptedPermission: stored?.hasPromptedPermission ?? false,
  });
}

/**
 * Open Android application notification settings safely when permission is OS-blocked.
 */
export async function openAndroidNotificationSettings(): Promise<boolean> {
  try {
    const rn = await import("react-native");
    if (rn?.Linking?.openSettings) {
      await rn.Linking.openSettings();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
