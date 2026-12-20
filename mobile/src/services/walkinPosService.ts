import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import { isNonEmptyString, isPlainRecord } from "@/services/shopkeeperApiHelpers";
import {
  sanitizeShopkeeperInvoice,
  sanitizeShopkeeperInvoicePaymentsSummary,
  sanitizeShopkeeperPaymentRecord,
  type ShopkeeperInvoice,
  type ShopkeeperInvoicePaymentsSummary,
  type ShopkeeperPaymentRecord,
} from "@/services/shopkeeperOrdersService";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type {
  UdhaarAuthFailureReason,
  UdhaarUnavailableKind,
} from "@/services/udhaarService";
import type { ValidationFieldError } from "@/types";
import type { WalkinBillInvoiceItemPayload } from "@/utils";

export const SHOPKEEPER_WALKIN_INVOICES_ENDPOINT_PATH = "/shopkeeper/walkin/invoices";

export function buildShopkeeperWalkinInvoiceDetailPath(invoiceId: string): string {
  return `${SHOPKEEPER_WALKIN_INVOICES_ENDPOINT_PATH}/${encodeURIComponent(invoiceId.trim())}`;
}

export function buildShopkeeperInvoiceUpiClaimPath(invoiceId: string): string {
  return `/shopkeeper/invoices/${encodeURIComponent(invoiceId.trim())}/payments/upi-claim`;
}

export interface WalkinInitialPaymentPayload {
  readonly mode: "CASH" | "UPI_CLAIM" | "NONE";
  readonly cash_amount?: string | null;
  readonly upi_amount?: string | null;
  readonly upi_reference?: string | null;
  readonly notes?: string | null;
}

export interface GenerateWalkinInvoiceOptions {
  readonly customerMode: "ANONYMOUS_WALKIN" | "REGISTERED";
  readonly customerId?: string | null;
  readonly items: ReadonlyArray<WalkinBillInvoiceItemPayload>;
  readonly initialPayment?: WalkinInitialPaymentPayload | null;
  readonly idempotencyKey?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly signal?: AbortSignal;
}

export interface LoadWalkinInvoiceOptions {
  readonly invoiceId: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly signal?: AbortSignal;
}

export type WalkinInvoiceMutationResult =
  | {
      readonly status: "ready";
      readonly invoice: ShopkeeperInvoice;
      readonly paymentSummary: ShopkeeperInvoicePaymentsSummary;
      readonly initialPayment: ShopkeeperPaymentRecord | null;
      readonly storeUpiId: string | null;
      readonly storeUpiDisplayName: string | null;
      readonly requestId: string | null;
    }
  | {
      readonly status: "rejected";
      readonly errorCode: string | null;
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

export interface CreateShopkeeperUpiClaimOptions {
  readonly invoiceId: string;
  readonly amount: string;
  readonly upiReference?: string | null;
  readonly idempotencyKey?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly expectedStoreId?: string;
  readonly signal?: AbortSignal;
}

export type ShopkeeperUpiClaimResult =
  | {
      readonly status: "saved";
      readonly payment: ShopkeeperPaymentRecord;
      readonly summary: ShopkeeperInvoicePaymentsSummary;
      readonly requestId: string | null;
    }
  | {
      readonly status: "rejected";
      readonly errorCode: string | null;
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

function formatFirstValidationError(
  details: ReadonlyArray<ValidationFieldError>,
): string | null {
  for (const item of details) {
    if (isPlainRecord(item) && isNonEmptyString(item.message)) {
      return item.message.trim();
    }
  }
  return null;
}

async function resolveShopkeeperClient(
  options: { readonly client?: ApiClient; readonly tokenProvider?: TokenProvider },
  missingTokenMessage: string,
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
        message: missingTokenMessage,
        requestId: null,
      },
    };
  }
  return { ok: true, client: createApiClient({ tokenProvider: provider }) };
}

function mapNetworkOrAuthFailure(
  err: unknown,
  fallbackMessage: string,
):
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
    } {
  if (err instanceof ApiClientError) {
    if (err.statusCode === 401 || err.statusCode === 403) {
      return {
        status: "unauthenticated",
        reason: err.statusCode === 403 ? "forbidden" : "unauthorized",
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
    message: err instanceof Error ? err.message : fallbackMessage,
    requestId: null,
  };
}

function parseWalkinInvoicePayload(
  rawData: unknown,
  expectedStoreId?: string,
):
  | {
      readonly ok: true;
      readonly invoice: ShopkeeperInvoice;
      readonly paymentSummary: ShopkeeperInvoicePaymentsSummary;
      readonly initialPayment: ShopkeeperPaymentRecord | null;
      readonly storeUpiId: string | null;
      readonly storeUpiDisplayName: string | null;
    }
  | {
      readonly ok: false;
      readonly errorKind: "malformed" | "isolation_mismatch";
      readonly message: string;
    } {
  if (!isPlainRecord(rawData)) {
    return {
      ok: false,
      errorKind: "malformed",
      message: "Walk-in invoice response did not match expected schema.",
    };
  }
  const invoice = sanitizeShopkeeperInvoice(rawData.invoice);
  const paymentSummary = sanitizeShopkeeperInvoicePaymentsSummary(rawData.payment_summary);
  if (!invoice || !paymentSummary) {
    return {
      ok: false,
      errorKind: "malformed",
      message: "Walk-in invoice payload contained invalid invoice or payment data.",
    };
  }
  if (
    expectedStoreId &&
    (invoice.store_id !== expectedStoreId || paymentSummary.store_id !== expectedStoreId)
  ) {
    return {
      ok: false,
      errorKind: "isolation_mismatch",
      message: "Store isolation check failed on walk-in invoice response.",
    };
  }
  const initialPayment =
    rawData.initial_payment !== null && rawData.initial_payment !== undefined
      ? sanitizeShopkeeperPaymentRecord(rawData.initial_payment)
      : null;

  return {
    ok: true,
    invoice,
    paymentSummary,
    initialPayment,
    storeUpiId: isNonEmptyString(rawData.store_upi_id) ? rawData.store_upi_id.trim() : null,
    storeUpiDisplayName: isNonEmptyString(rawData.store_upi_display_name)
      ? rawData.store_upi_display_name.trim()
      : null,
  };
}

/**
 * Generate an immutable WALKIN_POS invoice and optional initial payment atomically (Phase 60).
 */
export async function generateWalkinInvoice(
  options: GenerateWalkinInvoiceOptions,
): Promise<WalkinInvoiceMutationResult> {
  if (options.items.length === 0) {
    return {
      status: "rejected",
      errorCode: "EMPTY_BILL",
      message: "Add at least one bill item before generating an invoice.",
      requestId: null,
    };
  }

  const clientRes = await resolveShopkeeperClient(
    options,
    "Sign in with your shopkeeper mobile number and PIN to generate a walk-in invoice.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  const headers: Record<string, string> = {};
  if (isNonEmptyString(options.idempotencyKey)) {
    headers["Idempotency-Key"] = options.idempotencyKey.trim();
  }

  try {
    const response = await clientRes.client.requestEnvelope<unknown>(
      SHOPKEEPER_WALKIN_INVOICES_ENDPOINT_PATH,
      {
        method: "POST",
        authenticated: true,
        headers,
        body: {
          customer_mode: options.customerMode,
          customer_id:
            options.customerMode === "REGISTERED"
              ? options.customerId?.trim() || null
              : null,
          items: options.items,
          initial_payment: options.initialPayment ?? null,
        },
        signal: options.signal,
      },
    );

    const parsed = parseWalkinInvoicePayload(response.data, options.expectedStoreId);
    if (!parsed.ok) {
      return {
        status: "unavailable",
        errorKind: parsed.errorKind,
        message: parsed.message,
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      invoice: parsed.invoice,
      paymentSummary: parsed.paymentSummary,
      initialPayment: parsed.initialPayment,
      storeUpiId: parsed.storeUpiId,
      storeUpiDisplayName: parsed.storeUpiDisplayName,
      requestId: response.requestId,
    };
  } catch (err) {
    if (
      err instanceof ApiClientError &&
      (err.statusCode === 404 || err.statusCode === 409 || err.statusCode === 422)
    ) {
      const firstFieldMsg = Array.isArray(err.details)
        ? formatFirstValidationError(err.details as ReadonlyArray<ValidationFieldError>)
        : null;
      return {
        status: "rejected",
        errorCode: err.errorCode,
        message: firstFieldMsg ?? err.message,
        requestId: err.requestId,
      };
    }
    return mapNetworkOrAuthFailure(err, "Unable to generate walk-in invoice.");
  }
}

/**
 * Fetch an existing store-scoped walk-in POS invoice and its live payment summary.
 */
export async function loadWalkinInvoiceDetail(
  options: LoadWalkinInvoiceOptions,
): Promise<WalkinInvoiceMutationResult> {
  if (!isNonEmptyString(options.invoiceId)) {
    return {
      status: "rejected",
      errorCode: "INVOICE_NOT_FOUND",
      message: "Walk-in invoice was not found.",
      requestId: null,
    };
  }

  const clientRes = await resolveShopkeeperClient(
    options,
    "Sign in with your shopkeeper mobile number and PIN to load the walk-in invoice.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  try {
    const response = await clientRes.client.requestEnvelope<unknown>(
      buildShopkeeperWalkinInvoiceDetailPath(options.invoiceId),
      {
        method: "GET",
        authenticated: true,
        signal: options.signal,
      },
    );
    const parsed = parseWalkinInvoicePayload(response.data, options.expectedStoreId);
    if (!parsed.ok) {
      return {
        status: "unavailable",
        errorKind: parsed.errorKind,
        message: parsed.message,
        requestId: response.requestId,
      };
    }
    return {
      status: "ready",
      invoice: parsed.invoice,
      paymentSummary: parsed.paymentSummary,
      initialPayment: parsed.initialPayment,
      storeUpiId: parsed.storeUpiId,
      storeUpiDisplayName: parsed.storeUpiDisplayName,
      requestId: response.requestId,
    };
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 404) {
      return {
        status: "rejected",
        errorCode: err.errorCode,
        message: err.message,
        requestId: err.requestId,
      };
    }
    return mapNetworkOrAuthFailure(err, "Unable to load walk-in invoice.");
  }
}

/**
 * Create a PENDING Direct UPI claim on a registered store invoice awaiting verification.
 */
export async function createShopkeeperInvoiceUpiClaim(
  options: CreateShopkeeperUpiClaimOptions,
): Promise<ShopkeeperUpiClaimResult> {
  if (!isNonEmptyString(options.invoiceId)) {
    return {
      status: "rejected",
      errorCode: "INVOICE_NOT_FOUND",
      message: "Invoice was not found.",
      requestId: null,
    };
  }

  const clientRes = await resolveShopkeeperClient(
    options,
    "Sign in with your shopkeeper mobile number and PIN to initiate UPI payment.",
  );
  if (!clientRes.ok) {
    return clientRes.failure;
  }

  const headers: Record<string, string> = {};
  if (isNonEmptyString(options.idempotencyKey)) {
    headers["Idempotency-Key"] = options.idempotencyKey.trim();
  }

  try {
    const response = await clientRes.client.requestEnvelope<unknown>(
      buildShopkeeperInvoiceUpiClaimPath(options.invoiceId),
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
        errorKind: "malformed",
        message: "UPI claim response did not match expected schema.",
        requestId: response.requestId,
      };
    }
    const payment = sanitizeShopkeeperPaymentRecord(rawData.payment);
    const summary = sanitizeShopkeeperInvoicePaymentsSummary(rawData.summary);
    if (!payment || !summary) {
      return {
        status: "unavailable",
        errorKind: "malformed",
        message: "UPI claim payload contained invalid fields.",
        requestId: response.requestId,
      };
    }
    if (options.expectedStoreId && summary.store_id !== options.expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "isolation_mismatch",
        message: "Store isolation check failed on UPI claim response.",
        requestId: response.requestId,
      };
    }
    return {
      status: "saved",
      payment,
      summary,
      requestId: response.requestId,
    };
  } catch (err) {
    if (
      err instanceof ApiClientError &&
      (err.statusCode === 404 || err.statusCode === 409 || err.statusCode === 422)
    ) {
      const firstFieldMsg = Array.isArray(err.details)
        ? formatFirstValidationError(err.details as ReadonlyArray<ValidationFieldError>)
        : null;
      return {
        status: "rejected",
        errorCode: err.errorCode,
        message: firstFieldMsg ?? err.message,
        requestId: err.requestId,
      };
    }
    return mapNetworkOrAuthFailure(err, "Unable to initiate Direct UPI payment claim.");
  }
}
