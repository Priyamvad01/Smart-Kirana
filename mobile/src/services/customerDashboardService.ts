import { DEFAULT_LANGUAGE } from "@/constants";
import { createTranslator } from "@/localization";
import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { SupportedLanguage } from "@/types";

/**
 * Store contact and identity details exposed inside GET /api/v1/customer/profile.
 */
export interface CustomerStoreSummary {
  readonly store_id: string;
  readonly name_en: string;
  readonly name_hi: string | null;
  readonly phone_number: string | null;
  readonly address_line: string | null;
  readonly opening_hours: string | null;
  readonly is_active: boolean | null;
}

export interface StoreInformationDisplay {
  readonly nameEn: string;
  readonly nameHi: string;
  readonly hasNameHi: boolean;
  readonly addressLine: string;
  readonly hasAddress: boolean;
  readonly phoneNumber: string;
  readonly hasPhoneNumber: boolean;
  readonly openingHours: string;
  readonly hasOpeningHours: boolean;
  readonly statusLabel: string;
  readonly statusTone: "success" | "warning" | "neutral";
}

/**
 * Customer profile payload returned by GET /api/v1/customer/profile.
 */
export interface CustomerDashboardProfile {
  readonly user_id: string;
  readonly customer_id: string;
  readonly store_id: string;
  readonly role: "CUSTOMER";
  readonly full_name: string;
  readonly mobile_number: string;
  readonly preferred_language: SupportedLanguage;
  readonly is_active: boolean;
  readonly created_at: string;
  readonly updated_at: string;
  readonly store: CustomerStoreSummary;
}

export type CustomerUnauthenticatedReason = "missing_token" | "unauthorized" | "forbidden";

export type CustomerUnavailableKind =
  | "network"
  | "timeout"
  | "server"
  | "invalid_response"
  | "config";

/**
 * Explicit discriminated state so the Customer Dashboard never fabricates profile or store data.
 */
export type CustomerDashboardLoadResult =
  | {
      readonly status: "ready";
      readonly profile: CustomerDashboardProfile;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: CustomerUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: CustomerUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    };

export interface LoadCustomerDashboardOptions {
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNullableStringOrMissing(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isNullableBooleanOrMissing(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "boolean";
}

function normalizeOptionalText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return value === "en" || value === "hi";
}

function isValidStoreSummary(value: unknown): value is CustomerStoreSummary {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isNonEmptyString(value.store_id) &&
    isNonEmptyString(value.name_en) &&
    isNullableStringOrMissing(value.name_hi) &&
    isNullableStringOrMissing(value.phone_number) &&
    isNullableStringOrMissing(value.address_line) &&
    isNullableStringOrMissing(value.opening_hours) &&
    isNullableBooleanOrMissing(value.is_active)
  );
}

function isValidCustomerProfile(value: unknown): value is CustomerDashboardProfile {
  if (!isPlainRecord(value)) {
    return false;
  }
  return (
    isNonEmptyString(value.user_id) &&
    isNonEmptyString(value.customer_id) &&
    isNonEmptyString(value.store_id) &&
    value.role === "CUSTOMER" &&
    isNonEmptyString(value.full_name) &&
    isNonEmptyString(value.mobile_number) &&
    isSupportedLanguage(value.preferred_language) &&
    typeof value.is_active === "boolean" &&
    isNonEmptyString(value.created_at) &&
    isNonEmptyString(value.updated_at) &&
    isValidStoreSummary(value.store)
  );
}

function normalizeStoreSummary(raw: CustomerStoreSummary): CustomerStoreSummary {
  return {
    store_id: raw.store_id.trim(),
    name_en: raw.name_en.trim(),
    name_hi: normalizeOptionalText(raw.name_hi),
    phone_number: normalizeOptionalText(raw.phone_number),
    address_line: normalizeOptionalText(raw.address_line),
    opening_hours: normalizeOptionalText(raw.opening_hours),
    is_active: typeof raw.is_active === "boolean" ? raw.is_active : null,
  };
}

/**
 * Pure display formatter ensuring any missing store field renders an explicit localized unavailable label
 * rather than fabricated data, while preserving actual store values untouched.
 */
export function buildStoreInformationDisplay(
  store: CustomerStoreSummary,
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): StoreInformationDisplay {
  const t = createTranslator(language);
  const nameHi = normalizeOptionalText(store.name_hi);
  const addressLine = normalizeOptionalText(store.address_line);
  const phoneNumber = normalizeOptionalText(store.phone_number);
  const openingHours = normalizeOptionalText(store.opening_hours);

  let statusLabel = t("customerDashboard.storeStatusUnavailable");
  let statusTone: StoreInformationDisplay["statusTone"] = "neutral";
  if (store.is_active === true) {
    statusLabel = t("customerDashboard.storeActive");
    statusTone = "success";
  } else if (store.is_active === false) {
    statusLabel = t("customerDashboard.storeInactive");
    statusTone = "warning";
  }

  return {
    nameEn: store.name_en.trim(),
    nameHi: nameHi ?? t("customerDashboard.missingNameHi"),
    hasNameHi: nameHi !== null,
    addressLine: addressLine ?? t("customerDashboard.missingAddress"),
    hasAddress: addressLine !== null,
    phoneNumber: phoneNumber ?? t("customerDashboard.missingPhone"),
    hasPhoneNumber: phoneNumber !== null,
    openingHours: openingHours ?? t("customerDashboard.missingHours"),
    hasOpeningHours: openingHours !== null,
    statusLabel,
    statusTone,
  };
}

/**
 * Safely load the authenticated customer's profile and store info from GET /api/v1/customer/profile.
 * Returns an explicit unauthenticated or unavailable state instead of fabricating mock data.
 */
export async function loadCustomerDashboardProfile(
  options: LoadCustomerDashboardOptions = {},
): Promise<CustomerDashboardLoadResult> {
  let targetClient = options.client;

  if (!targetClient) {
    const provider = options.tokenProvider ?? createNullTokenProvider();
    const token = await Promise.resolve(provider.getAccessToken());
    if (!token || token.trim().length === 0) {
      return {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in with your customer mobile number and PIN to view your profile and store.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const result = await targetClient.requestEnvelope<unknown>("/customer/profile", {
      method: "GET",
      signal: options.signal,
    });

    if (!isValidCustomerProfile(result.data)) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Customer profile response did not match the expected backend schema.",
        requestId: result.requestId,
      };
    }

    return {
      status: "ready",
      profile: {
        ...result.data,
        store: normalizeStoreSummary(result.data.store),
      },
      requestId: result.requestId,
    };
  } catch (error) {
    if (error instanceof ApiClientError) {
      if (error.isUnauthorized) {
        return {
          status: "unauthenticated",
          reason: "unauthorized",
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
      if (error.kind === "CONFIG_ERROR") {
        return {
          status: "unavailable",
          errorKind: "config",
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.kind === "INVALID_RESPONSE_ERROR") {
        return {
          status: "unavailable",
          errorKind: "invalid_response",
          message: error.message,
          requestId: error.requestId,
        };
      }
      return {
        status: "unavailable",
        errorKind: "server",
        message: error.message,
        requestId: error.requestId,
      };
    }

    return {
      status: "unavailable",
      errorKind: "server",
      message: "Unable to load customer dashboard details right now.",
      requestId: null,
    };
  }
}
