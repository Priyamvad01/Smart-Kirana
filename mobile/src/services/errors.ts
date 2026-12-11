import type { ApiErrorDetail } from "@/types";

export type ApiErrorKind =
  | "HTTP_ERROR"
  | "NETWORK_ERROR"
  | "TIMEOUT_ERROR"
  | "INVALID_RESPONSE_ERROR"
  | "CONFIG_ERROR";

export interface ApiClientErrorOptions {
  readonly kind: ApiErrorKind;
  readonly message: string;
  readonly errorCode: string;
  readonly statusCode?: number | null;
  readonly details?: ApiErrorDetail["details"];
  readonly requestId?: string | null;
  readonly cause?: unknown;
}

/**
 * Normalized API/network error thrown consistently across all mobile HTTP calls.
 */
export class ApiClientError extends Error {
  public readonly kind: ApiErrorKind;
  public readonly errorCode: string;
  public readonly statusCode: number | null;
  public readonly details: ApiErrorDetail["details"];
  public readonly requestId: string | null;

  public constructor(options: ApiClientErrorOptions) {
    super(options.message);
    this.name = "ApiClientError";
    this.kind = options.kind;
    this.errorCode = options.errorCode;
    this.statusCode = options.statusCode ?? null;
    this.details = options.details ?? null;
    this.requestId = options.requestId ?? null;
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }

  public get isUnauthorized(): boolean {
    return this.statusCode === 401;
  }

  public get isForbidden(): boolean {
    return this.statusCode === 403;
  }

  public get isAuthError(): boolean {
    return this.isUnauthorized || this.isForbidden;
  }

  public get isTimeout(): boolean {
    return this.kind === "TIMEOUT_ERROR";
  }

  public get isNetworkError(): boolean {
    return this.kind === "NETWORK_ERROR";
  }
}
