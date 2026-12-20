import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import {
  isNonEmptyString,
  isPlainRecord,
  normalizePaginationMeta,
} from "@/services/shopkeeperApiHelpers";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type {
  UdhaarAuthFailureReason,
  UdhaarUnavailableKind,
} from "@/services/udhaarService";
import type {
  PaginationMeta,
  SupportedLanguage,
  ValidationFieldError,
} from "@/types";
import { normalizeMonetaryDecimalString} from "@/utils";

export const SHOPKEEPER_STORE_ENDPOINT_PATH = "/shopkeeper/store";
export const SHOPKEEPER_CUSTOMERS_ENDPOINT_PATH = "/shopkeeper/customers";
export const SHOPKEEPER_CUSTOMER_REGISTER_OTP_PATH =
  "/shopkeeper/customers/register/request-otp";
export const SHOPKEEPER_CUSTOMER_REGISTER_PATH = "/shopkeeper/customers/register";
export const DEFAULT_WALKIN_CUSTOMER_SEARCH_PAGE_SIZE = 20;
export const WALKIN_CUSTOMER_SEARCH_DEBOUNCE_MS = 350;

export function buildShopkeeperCustomerDetailPath(customerId: string): string {
  return `/shopkeeper/customers/${encodeURIComponent(customerId)}`;
}

export interface ShopkeeperStoreContext {
  readonly store_id: string;
  readonly name_en: string;
  readonly name_hi: string | null;
  readonly owner_name: string;
  readonly phone_number: string | null;
  readonly address_line: string | null;
  readonly opening_hours: string | null;
  readonly upi_id: string | null;
  readonly is_active: boolean;
}

export type ShopkeeperStoreLoadResult =
  | {
      readonly status: "ready";
      readonly store: ShopkeeperStoreContext;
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

export interface LoadShopkeeperStoreOptions {
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly signal?: AbortSignal;
}

export interface ShopkeeperRegisteredCustomerItem {
  readonly customer_id: string;
  readonly store_id: string;
  readonly customer_name: string;
  readonly mobile_number: string;
  readonly mobile_number_masked: string;
  readonly is_active: boolean;
  readonly total_outstanding_udhaar: string;
  readonly outstanding_invoice_count: number;
  readonly currency: "INR";
}

export type WalkinCustomerSelection =
  | {
      readonly mode: "REGISTERED";
      readonly storeId: string;
      readonly customer: ShopkeeperRegisteredCustomerItem;
    }
  | {
      readonly mode: "ANONYMOUS_WALKIN";
      readonly storeId: string;
    };

export type CustomerSearchValidationFailureReason =
  | "too_short"
  | "invalid_characters"
  | "invalid_mobile";

export type CustomerSearchValidationResult =
  | {
      readonly valid: true;
      readonly query: string;
      readonly isPhoneLike: boolean;
    }
  | {
      readonly valid: false;
      readonly reason: CustomerSearchValidationFailureReason;
    };

export type ShopkeeperCustomerSearchResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly query: string | null;
      readonly normalizedMobile: string | null;
      readonly customers: ReadonlyArray<ShopkeeperRegisteredCustomerItem>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "invalid_input";
      readonly reason: CustomerSearchValidationFailureReason;
      readonly message: string;
      readonly requestId: null;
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

export type ShopkeeperCustomerDetailResult =
  | {
      readonly status: "ready";
      readonly customer: ShopkeeperRegisteredCustomerItem;
      readonly requestId: string | null;
    }
  | {
      readonly status: "not_found";
      readonly message: string;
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

export interface SearchShopkeeperCustomersOptions {
  readonly search?: string;
  readonly page?: number;
  readonly pageSize?: number;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly signal?: AbortSignal;
}

export interface LoadShopkeeperCustomerDetailOptions {
  readonly customerId: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly expectedCustomerId?: string;
  readonly signal?: AbortSignal;
}

export type OtpDeliveryChannelCode = "WHATSAPP" | "SMS" | "MOCK";
export type OtpDeliveryStatusCode = "SENT" | "FALLBACK_SENT";

export interface ShopkeeperWalkinCustomerOtpInfo {
  readonly store_id: string;
  readonly mobile_number_masked: string;
  readonly delivery_channel: OtpDeliveryChannelCode;
  readonly delivery_status: OtpDeliveryStatusCode;
  readonly expires_in_seconds: number;
  readonly dev_mock_otp: string | null;
}

export interface ShopkeeperRegisteredWalkinCustomer extends ShopkeeperRegisteredCustomerItem {
  readonly user_id: string;
  readonly role: "CUSTOMER";
  readonly preferred_language: SupportedLanguage;
  readonly registered_at: string;
}

export type WalkinRegistrationValidationField =
  | "full_name"
  | "mobile_number"
  | "otp_code"
  | "pin"
  | "confirm_pin"
  | "preferred_language";

export type WalkinOtpRequestResult =
  | {
      readonly status: "ready";
      readonly normalizedMobile: string;
      readonly otpInfo: ShopkeeperWalkinCustomerOtpInfo;
      readonly requestId: string | null;
    }
  | {
      readonly status: "invalid_input";
      readonly field: "mobile_number";
      readonly message: string;
      readonly requestId: null;
    }
  | {
      readonly status: "duplicate_customer";
      readonly normalizedMobile: string;
      readonly message: string;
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
      readonly errorKind:
        | UdhaarUnavailableKind
        | "rate_limited"
        | "otp_delivery_unavailable";
      readonly message: string;
      readonly requestId: string | null;
    };

export type WalkinCustomerRegistrationResult =
  | {
      readonly status: "ready";
      readonly customer: ShopkeeperRegisteredWalkinCustomer;
      readonly selection: WalkinCustomerSelection;
      readonly requestId: string | null;
    }
  | {
      readonly status: "invalid_input";
      readonly field: WalkinRegistrationValidationField;
      readonly message: string;
      readonly requestId: null;
    }
  | {
      readonly status: "duplicate_customer";
      readonly normalizedMobile: string;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "otp_failed";
      readonly reason: "invalid_otp" | "expired_or_used" | "max_attempts" | "otp_not_found";
      readonly attemptsRemaining: number | null;
      readonly message: string;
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

export interface RequestWalkinCustomerOtpOptions {
  readonly mobileNumber: string;
  readonly storeId?: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface RegisterWalkinCustomerOptions {
  readonly fullName: string;
  readonly mobileNumber: string;
  readonly otpCode: string;
  readonly pin: string;
  readonly confirmPin: string;
  readonly preferredLanguage: SupportedLanguage;
  readonly storeId?: string;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

const PHONE_CHARS_RE = /^[\d\s+\-()]+$/;
const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;
const E164_MOBILE_RE = /^\+[1-9]\d{7,14}$/;
const ALPHANUMERIC_UNICODE_RE = /[\p{L}\p{N}]/u;

function optionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function mapFailure(
  err: unknown,
  fallbackMessage: string,
): {
  readonly status: "unauthenticated" | "unavailable";
  readonly reason?: UdhaarAuthFailureReason;
  readonly errorKind?: UdhaarUnavailableKind;
  readonly message: string;
  readonly requestId: string | null;
} {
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
        err.kind === "NETWORK_ERROR" || err.kind === "TIMEOUT_ERROR"
          ? "network"
          : "server",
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

async function resolveAuthenticatedClient(
  options: { readonly client?: ApiClient; readonly tokenProvider?: TokenProvider },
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

export function sanitizeShopkeeperStoreContext(
  raw: unknown,
): ShopkeeperStoreContext | null {
  if (!isPlainRecord(raw)) return null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const nameEn = isNonEmptyString(raw.name_en) ? raw.name_en.trim() : null;
  const ownerName = isNonEmptyString(raw.owner_name) ? raw.owner_name.trim() : null;
  if (!storeId || !nameEn || !ownerName || typeof raw.is_active !== "boolean") {
    return null;
  }
  return {
    store_id: storeId,
    name_en: nameEn,
    name_hi: optionalString(raw.name_hi),
    owner_name: ownerName,
    phone_number: optionalString(raw.phone_number),
    address_line: optionalString(raw.address_line),
    opening_hours: optionalString(raw.opening_hours),
    upi_id: optionalString(raw.upi_id),
    is_active: raw.is_active,
  };
}

export function sanitizeShopkeeperRegisteredCustomerItem(
  raw: unknown,
): ShopkeeperRegisteredCustomerItem | null {
  if (!isPlainRecord(raw)) return null;
  const customerId = isNonEmptyString(raw.customer_id) ? raw.customer_id.trim() : null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const customerName = isNonEmptyString(raw.customer_name)
    ? raw.customer_name.trim()
    : null;
  const mobileNumber = isNonEmptyString(raw.mobile_number)
    ? raw.mobile_number.trim()
    : null;
  const mobileNumberMasked = isNonEmptyString(raw.mobile_number_masked)
    ? raw.mobile_number_masked.trim()
    : null;
  const dueStr = normalizeMonetaryDecimalString(raw.total_outstanding_udhaar);
  if (
    !customerId ||
    !storeId ||
    !customerName ||
    !mobileNumber ||
    !mobileNumberMasked ||
    typeof raw.is_active !== "boolean" ||
    dueStr === null ||
    !isNonNegativeInt(raw.outstanding_invoice_count)
  ) {
    return null;
  }
  return {
    customer_id: customerId,
    store_id: storeId,
    customer_name: customerName,
    mobile_number: mobileNumber,
    mobile_number_masked: mobileNumberMasked,
    is_active: raw.is_active,
    total_outstanding_udhaar: dueStr,
    outstanding_invoice_count: raw.outstanding_invoice_count,
    currency: "INR",
  };
}

/**
 * Pure validator for mobile-number and customer-name search queries.
 */
export function validateCustomerSearchInput(raw: string): CustomerSearchValidationResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { valid: true, query: "", isPhoneLike: false };
  }

  const isPhoneLike = PHONE_CHARS_RE.test(trimmed) && /\d/.test(trimmed);
  if (isPhoneLike) {
    const cleaned = trimmed.replace(/[\s\-()]+/g, "");
    const plusMatches = cleaned.match(/\+/g)?.length ?? 0;
    if (plusMatches > 1 || (plusMatches === 1 && !cleaned.startsWith("+"))) {
      return { valid: false, reason: "invalid_mobile" };
    }
    const digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
    if (!/^\d+$/.test(digits) || digits.length > 15) {
      return { valid: false, reason: "invalid_mobile" };
    }

    const isCompleteMobile =
      (cleaned.startsWith("+91") && digits.length >= 12) ||
      (cleaned.startsWith("+") && !cleaned.startsWith("+91") && digits.length >= 8) ||
      (!cleaned.startsWith("+") && digits.startsWith("0") && digits.length >= 11) ||
      (!cleaned.startsWith("+") &&
        !digits.startsWith("0") &&
        !(digits.length === 11 && digits.startsWith("91")) &&
        digits.length >= 10);

    if (isCompleteMobile) {
      if (cleaned.startsWith("+91")) {
        const national = digits.slice(2);
        if (!INDIAN_MOBILE_RE.test(national)) {
          return { valid: false, reason: "invalid_mobile" };
        }
      } else if (cleaned.startsWith("+")) {
        if (!E164_MOBILE_RE.test(cleaned)) {
          return { valid: false, reason: "invalid_mobile" };
        }
      } else if (digits.length === 10) {
        if (!INDIAN_MOBILE_RE.test(digits)) {
          return { valid: false, reason: "invalid_mobile" };
        }
      } else if (digits.length === 11 && digits.startsWith("0")) {
        if (!INDIAN_MOBILE_RE.test(digits.slice(1))) {
          return { valid: false, reason: "invalid_mobile" };
        }
      } else if (digits.length === 12 && digits.startsWith("91")) {
        if (!INDIAN_MOBILE_RE.test(digits.slice(2))) {
          return { valid: false, reason: "invalid_mobile" };
        }
      } else {
        return { valid: false, reason: "invalid_mobile" };
      }
      return { valid: true, query: trimmed, isPhoneLike: true };
    }

    const partialDigits = cleaned.startsWith("+91")
      ? digits.slice(2)
      : !cleaned.startsWith("+") && digits.startsWith("0") && digits.length > 1
        ? digits.slice(1)
        : digits;

    if (partialDigits.length < 2) {
      return { valid: false, reason: "too_short" };
    }
    return { valid: true, query: trimmed, isPhoneLike: true };
  }

  if (!ALPHANUMERIC_UNICODE_RE.test(trimmed)) {
    return { valid: false, reason: "invalid_characters" };
  }
  if (trimmed.length < 2) {
    return { valid: false, reason: "too_short" };
  }
  return { valid: true, query: trimmed, isPhoneLike: false };
}

export function buildRegisteredCustomerSelection(
  customer: ShopkeeperRegisteredCustomerItem,
  expectedStoreId?: string,
): WalkinCustomerSelection | null {
  if (!customer.is_active) {
    return null;
  }
  if (expectedStoreId && customer.store_id !== expectedStoreId) {
    return null;
  }
  return {
    mode: "REGISTERED",
    storeId: customer.store_id,
    customer,
  };
}

export function buildAnonymousWalkinSelection(
  storeId: string,
): WalkinCustomerSelection | null {
  const trimmed = storeId.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return {
    mode: "ANONYMOUS_WALKIN",
    storeId: trimmed,
  };
}

export function sanitizeWalkinCustomerSelection(
  raw: unknown,
  expectedStoreId?: string,
): WalkinCustomerSelection | null {
  if (!isPlainRecord(raw)) return null;
  if (raw.mode === "ANONYMOUS_WALKIN") {
    const storeId = isNonEmptyString(raw.storeId) ? raw.storeId.trim() : null;
    if (!storeId || (expectedStoreId && storeId !== expectedStoreId)) {
      return null;
    }
    return { mode: "ANONYMOUS_WALKIN", storeId };
  }
  if (raw.mode === "REGISTERED") {
    const storeId = isNonEmptyString(raw.storeId) ? raw.storeId.trim() : null;
    const customer = sanitizeShopkeeperRegisteredCustomerItem(raw.customer);
    if (!storeId || !customer || customer.store_id !== storeId || !customer.is_active) {
      return null;
    }
    if (expectedStoreId && storeId !== expectedStoreId) {
      return null;
    }
    return {
      mode: "REGISTERED",
      storeId,
      customer,
    };
  }
  return null;
}

export function mergePaginatedShopkeeperCustomers(
  existing: ReadonlyArray<ShopkeeperRegisteredCustomerItem>,
  incoming: ReadonlyArray<ShopkeeperRegisteredCustomerItem>,
): ReadonlyArray<ShopkeeperRegisteredCustomerItem> {
  const seen = new Set(existing.map((c) => c.customer_id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.customer_id)) {
      seen.add(item.customer_id);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Read-only loader for existing GET /api/v1/shopkeeper/store metadata (never mutates DB state).
 */
export async function loadShopkeeperStoreContext(
  options: LoadShopkeeperStoreOptions = {},
): Promise<ShopkeeperStoreLoadResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required to load store billing details.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      SHOPKEEPER_STORE_ENDPOINT_PATH,
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );
    const store = sanitizeShopkeeperStoreContext(res.data);
    if (!store) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed store context payload from the server.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && store.store_id !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Authenticated store context mismatch.",
        requestId: res.requestId,
      };
    }
    return { status: "ready", store, requestId: res.requestId };
  } catch (err) {
    const mapped = mapFailure(err, "Unable to load store details.");
    if (mapped.status === "unauthenticated") {
      return {
        status: "unauthenticated",
        reason: mapped.reason ?? "unauthorized",
        message: mapped.message,
        requestId: mapped.requestId,
      };
    }
    return {
      status: "unavailable",
      errorKind: mapped.errorKind ?? "network",
      message: mapped.message,
      requestId: mapped.requestId,
    };
  }
}

/**
 * Read-only search across active registered customers of the shopkeeper's authenticated store.
 * Never mutates customer, invoice, payment, or Udhaar records.
 */
export async function searchShopkeeperCustomers(
  options: SearchShopkeeperCustomersOptions = {},
): Promise<ShopkeeperCustomerSearchResult> {
  const rawSearch = options.search ?? "";
  const validation = validateCustomerSearchInput(rawSearch);
  if (!validation.valid) {
    return {
      status: "invalid_input",
      reason: validation.reason,
      message:
        validation.reason === "invalid_mobile"
          ? "Enter a valid mobile number (10-digit Indian mobile or +91 format)."
          : "Enter at least 2 valid characters to search by customer name or mobile number.",
      requestId: null,
    };
  }

  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required to search store customers.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  const page = options.page ?? 1;
  const pageSize = options.pageSize ?? DEFAULT_WALKIN_CUSTOMER_SEARCH_PAGE_SIZE;

  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      SHOPKEEPER_CUSTOMERS_ENDPOINT_PATH,
      {
        method: "GET",
        authenticated: true,
        query: {
          page,
          page_size: pageSize,
          ...(validation.query.length > 0 ? { search: validation.query } : {}),
        },
        signal: options.signal,
      },
    );
    if (!isPlainRecord(res.data) || !Array.isArray(res.data.customers)) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed customer search payload from the server.",
        requestId: res.requestId,
      };
    }
    const storeId = isNonEmptyString(res.data.store_id)
      ? res.data.store_id.trim()
      : null;
    if (!storeId) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Customer search response is missing store context.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && storeId !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Customer search store context does not match.",
        requestId: res.requestId,
      };
    }

    const customers: ShopkeeperRegisteredCustomerItem[] = [];
    for (const rawItem of res.data.customers) {
      const sanitized = sanitizeShopkeeperRegisteredCustomerItem(rawItem);
      if (!sanitized) {
        return {
          status: "unavailable",
          errorKind: "malformed",
          message: "Received malformed customer record from the server.",
          requestId: res.requestId,
        };
      }
      if (
        sanitized.store_id !== storeId ||
        (options.expectedStoreId && sanitized.store_id !== options.expectedStoreId)
      ) {
        return {
          status: "unavailable",
          errorKind: "isolation_mismatch",
          message: "Customer record belongs to a different store.",
          requestId: res.requestId,
        };
      }
      customers.push(sanitized);
    }

    const meta = normalizePaginationMeta(res.meta, page, pageSize, customers.length);
    if (!meta) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Customer search response is missing pagination metadata.",
        requestId: res.requestId,
      };
    }

    return {
      status: "ready",
      storeId,
      query: optionalString(res.data.query),
      normalizedMobile: optionalString(res.data.normalized_mobile),
      customers,
      meta,
      requestId: res.requestId,
    };
  } catch (err) {
    const mapped = mapFailure(err, "Unable to search store customers.");
    if (mapped.status === "unauthenticated") {
      return {
        status: "unauthenticated",
        reason: mapped.reason ?? "unauthorized",
        message: mapped.message,
        requestId: mapped.requestId,
      };
    }
    return {
      status: "unavailable",
      errorKind: mapped.errorKind ?? "network",
      message: mapped.message,
      requestId: mapped.requestId,
    };
  }
}

/**
 * Read-only store-isolated detail verification for one registered customer.
 */
export async function loadShopkeeperRegisteredCustomerDetail(
  options: LoadShopkeeperCustomerDetailOptions,
): Promise<ShopkeeperCustomerDetailResult> {
  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      buildShopkeeperCustomerDetailPath(options.customerId),
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );
    const customer = sanitizeShopkeeperRegisteredCustomerItem(res.data);
    if (!customer) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed customer detail payload from the server.",
        requestId: res.requestId,
      };
    }
    if (
      (options.expectedStoreId && customer.store_id !== options.expectedStoreId) ||
      (options.expectedCustomerId && customer.customer_id !== options.expectedCustomerId)
    ) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Customer ownership mismatch.",
        requestId: res.requestId,
      };
    }
    return { status: "ready", customer, requestId: res.requestId };
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 404) {
      return { status: "not_found", message: err.message, requestId: err.requestId };
    }
    const mapped = mapFailure(err, "Unable to load customer details.");
    if (mapped.status === "unauthenticated") {
      return {
        status: "unauthenticated",
        reason: mapped.reason ?? "unauthorized",
        message: mapped.message,
        requestId: mapped.requestId,
      };
    }
    return {
      status: "unavailable",
      errorKind: mapped.errorKind ?? "network",
      message: mapped.message,
      requestId: mapped.requestId,
    };
  }
}

export function validateWalkinRegistrationName(raw: string): string | null {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (cleaned.length < 2 || cleaned.length > 120) {
    return null;
  }
  return cleaned;
}

export function normalizeAndValidateIndianMobileInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[\s\-()]+/g, "");
  const plusMatches = cleaned.match(/\+/g)?.length ?? 0;
  if (plusMatches > 1 || (plusMatches === 1 && !cleaned.startsWith("+"))) {
    return null;
  }
  const digits = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
  if (!/^\d+$/.test(digits)) {
    return null;
  }
  if (!cleaned.startsWith("+")) {
    if (digits.length === 10 && INDIAN_MOBILE_RE.test(digits)) {
      return `+91${digits}`;
    }
    if (digits.length === 11 && digits.startsWith("0") && INDIAN_MOBILE_RE.test(digits.slice(1))) {
      return `+91${digits.slice(1)}`;
    }
    if (digits.length === 12 && digits.startsWith("91") && INDIAN_MOBILE_RE.test(digits.slice(2))) {
      return `+91${digits.slice(2)}`;
    }
    return null;
  }
  if (cleaned.startsWith("+91")) {
    const national = digits.slice(2);
    return INDIAN_MOBILE_RE.test(national) ? `+91${national}` : null;
  }
  return E164_MOBILE_RE.test(cleaned) ? cleaned : null;
}

export function validateWalkinOtpInput(raw: string): string | null {
  const cleaned = raw.trim();
  return /^\d{6}$/.test(cleaned) ? cleaned : null;
}

export function validateWalkinPinInput(raw: string): string | null {
  const cleaned = raw.trim();
  return /^\d{4,6}$/.test(cleaned) ? cleaned : null;
}

function sanitizeWalkinCustomerOtpInfo(raw: unknown): ShopkeeperWalkinCustomerOtpInfo | null {
  if (!isPlainRecord(raw)) return null;
  const storeId = isNonEmptyString(raw.store_id) ? raw.store_id.trim() : null;
  const masked = isNonEmptyString(raw.mobile_number_masked)
    ? raw.mobile_number_masked.trim()
    : null;
  const channel =
    raw.delivery_channel === "WHATSAPP" ||
    raw.delivery_channel === "SMS" ||
    raw.delivery_channel === "MOCK"
      ? raw.delivery_channel
      : null;
  const deliveryStatus =
    raw.delivery_status === "SENT" || raw.delivery_status === "FALLBACK_SENT"
      ? raw.delivery_status
      : null;
  const expires =
    typeof raw.expires_in_seconds === "number" &&
    Number.isInteger(raw.expires_in_seconds) &&
    raw.expires_in_seconds > 0
      ? raw.expires_in_seconds
      : null;
  if (!storeId || !masked || !channel || !deliveryStatus || !expires) {
    return null;
  }
  const devMockOtp = isNonEmptyString(raw.dev_mock_otp) ? raw.dev_mock_otp.trim() : null;
  return {
    store_id: storeId,
    mobile_number_masked: masked,
    delivery_channel: channel,
    delivery_status: deliveryStatus,
    expires_in_seconds: expires,
    dev_mock_otp: devMockOtp,
  };
}

function sanitizeRegisteredWalkinCustomer(
  raw: unknown,
): ShopkeeperRegisteredWalkinCustomer | null {
  const base = sanitizeShopkeeperRegisteredCustomerItem(raw);
  if (!base || !isPlainRecord(raw)) return null;
  const userId = isNonEmptyString(raw.user_id) ? raw.user_id.trim() : null;
  const registeredAt = isNonEmptyString(raw.registered_at) ? raw.registered_at.trim() : null;
  const lang =
    raw.preferred_language === "en" || raw.preferred_language === "hi"
      ? raw.preferred_language
      : null;
  if (!userId || !registeredAt || !lang || raw.role !== "CUSTOMER") {
    return null;
  }
  return {
    ...base,
    user_id: userId,
    role: "CUSTOMER",
    preferred_language: lang,
    registered_at: registeredAt,
  };
}

function extractAttemptsRemaining(details: unknown): number | null {
  if (isPlainRecord(details) && typeof details.attempts_remaining === "number") {
    return details.attempts_remaining;
  }
  return null;
}

function formatValidationFieldErrors(errors: ReadonlyArray<ValidationFieldError>): string | null {
  if (!errors.length) return null;
  return errors[0]?.message ?? null;
}

/**
 * Request a Q-01 OTP via shopkeeper-authenticated registration endpoint during walk-in billing.
 */
export async function requestWalkinCustomerRegistrationOtp(
  options: RequestWalkinCustomerOtpOptions,
): Promise<WalkinOtpRequestResult> {
  const normalizedMobile = normalizeAndValidateIndianMobileInput(options.mobileNumber);
  if (!normalizedMobile) {
    return {
      status: "invalid_input",
      field: "mobile_number",
      message: "Enter a valid 10-digit Indian mobile number starting with 6-9.",
      requestId: null,
    };
  }

  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required to register a customer.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      SHOPKEEPER_CUSTOMER_REGISTER_OTP_PATH,
      {
        method: "POST",
        authenticated: true,
        body: {
          mobile_number: normalizedMobile,
          ...(options.storeId ? { store_id: options.storeId } : {}),
        },
        signal: options.signal,
      },
    );
    const otpInfo = sanitizeWalkinCustomerOtpInfo(res.data);
    if (!otpInfo) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed OTP response from the server.",
        requestId: res.requestId,
      };
    }
    if (options.expectedStoreId && otpInfo.store_id !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "OTP store context does not match the authenticated store.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      normalizedMobile,
      otpInfo,
      requestId: res.requestId,
    };
  } catch (err) {
    if (err instanceof ApiClientError) {
      if (err.statusCode === 409) {
        return {
          status: "duplicate_customer",
          normalizedMobile,
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (err.statusCode === 429) {
        return {
          status: "unavailable",
          errorKind: "rate_limited",
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (err.statusCode === 503 || err.errorCode === "OTP_DELIVERY_UNAVAILABLE") {
        return {
          status: "unavailable",
          errorKind: "otp_delivery_unavailable",
          message: err.message,
          requestId: err.requestId,
        };
      }
    }
    const mapped = mapFailure(err, "Unable to send verification OTP.");
    if (mapped.status === "unauthenticated") {
      return {
        status: "unauthenticated",
        reason: mapped.reason ?? "unauthorized",
        message: mapped.message,
        requestId: mapped.requestId,
      };
    }
    return {
      status: "unavailable",
      errorKind: mapped.errorKind ?? "network",
      message: mapped.message,
      requestId: mapped.requestId,
    };
  }
}

/**
 * Verify OTP, atomically create registered customer account with hashed PIN, and return POS selection.
 */
export async function registerWalkinCustomerWithOtp(
  options: RegisterWalkinCustomerOptions,
): Promise<WalkinCustomerRegistrationResult> {
  const cleanedName = validateWalkinRegistrationName(options.fullName);
  if (!cleanedName) {
    return {
      status: "invalid_input",
      field: "full_name",
      message: "Enter customer full name (at least 2 characters).",
      requestId: null,
    };
  }
  const normalizedMobile = normalizeAndValidateIndianMobileInput(options.mobileNumber);
  if (!normalizedMobile) {
    return {
      status: "invalid_input",
      field: "mobile_number",
      message: "Enter a valid 10-digit Indian mobile number starting with 6-9.",
      requestId: null,
    };
  }
  const otpCode = validateWalkinOtpInput(options.otpCode);
  if (!otpCode) {
    return {
      status: "invalid_input",
      field: "otp_code",
      message: "Enter the 6-digit numeric OTP.",
      requestId: null,
    };
  }
  const pin = validateWalkinPinInput(options.pin);
  if (!pin) {
    return {
      status: "invalid_input",
      field: "pin",
      message: "PIN must be a 4 to 6 digit numeric code.",
      requestId: null,
    };
  }
  if (options.confirmPin.trim() !== pin) {
    return {
      status: "invalid_input",
      field: "confirm_pin",
      message: "PIN confirmation does not match the entered PIN.",
      requestId: null,
    };
  }

  const clientRes = await resolveAuthenticatedClient(
    options,
    "Shopkeeper authentication token is required to register a customer.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  try {
    const res = await clientRes.client.requestEnvelope<unknown>(
      SHOPKEEPER_CUSTOMER_REGISTER_PATH,
      {
        method: "POST",
        authenticated: true,
        body: {
          full_name: cleanedName,
          mobile_number: normalizedMobile,
          otp_code: otpCode,
          pin,
          confirm_pin: pin,
          preferred_language: options.preferredLanguage,
          ...(options.storeId ? { store_id: options.storeId } : {}),
        },
        signal: options.signal,
      },
    );
    const registered = sanitizeRegisteredWalkinCustomer(res.data);
    const selection = registered
      ? buildRegisteredCustomerSelection(registered, options.expectedStoreId)
      : null;
    if (!registered || !selection) {
      if (
        registered &&
        options.expectedStoreId &&
        registered.store_id !== options.expectedStoreId
      ) {
        return {
          status: "unavailable",
          errorKind: "isolation_mismatch",
          message: "Registered customer store context mismatch.",
          requestId: res.requestId,
        };
      }
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "Received malformed customer registration payload from the server.",
        requestId: res.requestId,
      };
    }
    return {
      status: "ready",
      customer: registered,
      selection,
      requestId: res.requestId,
    };
  } catch (err) {
    if (err instanceof ApiClientError) {
      if (err.statusCode === 409) {
        return {
          status: "duplicate_customer",
          normalizedMobile,
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (err.errorCode === "INVALID_OTP") {
        return {
          status: "otp_failed",
          reason: "invalid_otp",
          attemptsRemaining: extractAttemptsRemaining(err.details),
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (
        err.errorCode === "OTP_MAX_ATTEMPTS_EXCEEDED" ||
        err.statusCode === 429
      ) {
        return {
          status: "otp_failed",
          reason: "max_attempts",
          attemptsRemaining: 0,
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (
        err.errorCode === "OTP_EXPIRED" ||
        err.errorCode === "OTP_ALREADY_USED"
      ) {
        return {
          status: "otp_failed",
          reason: "expired_or_used",
          attemptsRemaining: null,
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (err.errorCode === "OTP_NOT_FOUND") {
        return {
          status: "otp_failed",
          reason: "otp_not_found",
          attemptsRemaining: null,
          message: err.message,
          requestId: err.requestId,
        };
      }
      if (err.statusCode === 422) {
        const firstFieldMsg = Array.isArray(err.details)
          ? formatValidationFieldErrors(err.details as ReadonlyArray<ValidationFieldError>)
          : null;
        return {
          status: "unavailable",
          errorKind: "server",
          message: firstFieldMsg ?? err.message,
          requestId: err.requestId,
        };
      }
    }
    const mapped = mapFailure(err, "Unable to complete customer registration.");
    if (mapped.status === "unauthenticated") {
      return {
        status: "unauthenticated",
        reason: mapped.reason ?? "unauthorized",
        message: mapped.message,
        requestId: mapped.requestId,
      };
    }
    return {
      status: "unavailable",
      errorKind: mapped.errorKind ?? "network",
      message: mapped.message,
      requestId: mapped.requestId,
    };
  }
}
