import { loadApiEnvironmentConfig } from "@/services/config";
import { ApiClientError } from "@/services/errors";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { ApiEnvelope, ApiErrorDetail, PaginationMeta } from "@/types";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRequestOptions {
  readonly method?: HttpMethod;
  readonly headers?: Readonly<Record<string, string>>;
  readonly query?: Readonly<Record<string, string | number | boolean | null | undefined>>;
  readonly body?: unknown;
  readonly timeoutMs?: number;
  readonly authenticated?: boolean;
  readonly signal?: AbortSignal;
}

export interface ApiEnvelopeResult<TData> {
  readonly data: TData;
  readonly message: string;
  readonly meta: PaginationMeta | Record<string, unknown> | null;
  readonly requestId: string | null;
  readonly statusCode: number;
}

export interface ApiRawResult<TData> {
  readonly data: TData;
  readonly requestId: string | null;
  readonly statusCode: number;
}

export interface ApiClientConfig {
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
  readonly tokenProvider?: TokenProvider;
  readonly fetchFn?: typeof fetch;
  readonly onAuthError?: (error: ApiClientError) => void;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isApiEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  if (!isPlainRecord(value)) {
    return false;
  }
  return typeof value.success === "boolean" && typeof value.message === "string";
}

function buildRequestUrl(
  baseUrl: string,
  path: string,
  query?: ApiRequestOptions["query"],
): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${baseUrl}${normalizedPath}`);
  if (query) {
    for (const [key, rawVal] of Object.entries(query)) {
      if (rawVal !== undefined && rawVal !== null) {
        url.searchParams.set(key, String(rawVal));
      }
    }
  }
  return url.toString();
}

function defaultHttpErrorCode(statusCode: number): string {
  if (statusCode === 401) {
    return "UNAUTHORIZED";
  }
  if (statusCode === 403) {
    return "FORBIDDEN";
  }
  if (statusCode === 404) {
    return "NOT_FOUND";
  }
  if (statusCode === 422) {
    return "VALIDATION_ERROR";
  }
  if (statusCode === 429) {
    return "RATE_LIMITED";
  }
  if (statusCode >= 500) {
    return "INTERNAL_SERVER_ERROR";
  }
  return "HTTP_ERROR";
}

function parseApiErrorFromBody(
  parsedBody: unknown,
  statusCode: number,
  requestId: string | null,
): ApiClientError {
  if (isApiEnvelope(parsedBody)) {
    const errObj = isPlainRecord(parsedBody.error)
      ? (parsedBody.error as unknown as ApiErrorDetail)
      : null;
    return new ApiClientError({
      kind: "HTTP_ERROR",
      statusCode,
      errorCode:
        errObj && typeof errObj.code === "string" && errObj.code
          ? errObj.code
          : defaultHttpErrorCode(statusCode),
      message: parsedBody.message || `Request failed with HTTP ${statusCode}.`,
      details: errObj?.details ?? null,
      requestId,
    });
  }

  return new ApiClientError({
    kind: "HTTP_ERROR",
    statusCode,
    errorCode: defaultHttpErrorCode(statusCode),
    message: `Request failed with HTTP ${statusCode}.`,
    requestId,
  });
}

/**
 * Centralized, strongly typed Fetch HTTP client aligned with Smart Kirana FastAPI contracts.
 */
export class ApiClient {
  public readonly baseUrl: string;
  public readonly defaultTimeoutMs: number;
  private readonly tokenProvider: TokenProvider;
  private readonly fetchFn: typeof fetch;
  private readonly onAuthError?: (error: ApiClientError) => void;

  public constructor(config: ApiClientConfig = {}) {
    const envConfig = loadApiEnvironmentConfig({
      baseUrl: config.baseUrl,
      timeoutMs: config.timeoutMs,
    });
    this.baseUrl = envConfig.baseUrl;
    this.defaultTimeoutMs = envConfig.timeoutMs;
    this.tokenProvider = config.tokenProvider ?? createNullTokenProvider();
    this.fetchFn = config.fetchFn ?? fetch;
    this.onAuthError = config.onAuthError;
  }

  public async requestEnvelope<TData>(
    path: string,
    options: ApiRequestOptions = {},
  ): Promise<ApiEnvelopeResult<TData>> {
    const { parsedBody, requestId, statusCode } = await this.performJsonRequest(path, options);

    if (statusCode === 204 || statusCode === 205) {
      return {
        data: null as TData,
        message: "Request successful.",
        meta: null,
        requestId,
        statusCode,
      };
    }

    if (!isApiEnvelope(parsedBody)) {
      throw new ApiClientError({
        kind: "INVALID_RESPONSE_ERROR",
        statusCode,
        errorCode: "INVALID_RESPONSE",
        message: "Server response does not match expected API envelope.",
        requestId,
      });
    }

    if (!parsedBody.success) {
      const apiErr = parseApiErrorFromBody(parsedBody, statusCode, requestId);
      if (apiErr.isAuthError) {
        this.onAuthError?.(apiErr);
      }
      throw apiErr;
    }

    return {
      data: (parsedBody.data ?? null) as TData,
      message: parsedBody.message,
      meta: parsedBody.meta ?? null,
      requestId,
      statusCode,
    };
  }

  public async requestRawJson<TData>(
    path: string,
    options: ApiRequestOptions = {},
  ): Promise<ApiRawResult<TData>> {
    const { parsedBody, requestId, statusCode } = await this.performJsonRequest(path, options);
    if (!isPlainRecord(parsedBody)) {
      throw new ApiClientError({
        kind: "INVALID_RESPONSE_ERROR",
        statusCode,
        errorCode: "INVALID_RESPONSE",
        message: "Expected a valid JSON object response from server.",
        requestId,
      });
    }
    return {
      data: parsedBody as TData,
      requestId,
      statusCode,
    };
  }

  private async performJsonRequest(
    path: string,
    options: ApiRequestOptions,
  ): Promise<{
    readonly parsedBody: unknown;
    readonly requestId: string | null;
    readonly statusCode: number;
  }> {
    const method = options.method ?? "GET";
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const url = buildRequestUrl(this.baseUrl, path, options.query);

    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(options.headers ?? {}),
    };

    const hasJsonBody = options.body !== undefined;
    if (hasJsonBody && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }

    if (options.authenticated !== false) {
      const token = await Promise.resolve(this.tokenProvider.getAccessToken());
      const trimmedToken = token?.trim();
      if (trimmedToken) {
        headers.Authorization = `Bearer ${trimmedToken}`;
      }
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onExternalAbort = (): void => {
      controller.abort();
    };
    if (options.signal) {
      if (options.signal.aborted) {
        clearTimeout(timeoutHandle);
        throw new ApiClientError({
          kind: "NETWORK_ERROR",
          errorCode: "REQUEST_ABORTED",
          message: "Request was aborted before execution.",
        });
      }
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method,
        headers,
        body: hasJsonBody ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      if (timedOut) {
        throw new ApiClientError({
          kind: "TIMEOUT_ERROR",
          errorCode: "REQUEST_TIMEOUT",
          message: `Request timed out after ${timeoutMs} ms.`,
          cause: err,
        });
      }
      throw new ApiClientError({
        kind: "NETWORK_ERROR",
        errorCode: "NETWORK_UNAVAILABLE",
        message: "Unable to reach the Smart Kirana server. Check connectivity and API URL.",
        cause: err,
      });
    } finally {
      clearTimeout(timeoutHandle);
      if (options.signal) {
        options.signal.removeEventListener("abort", onExternalAbort);
      }
    }

    const requestId = response.headers.get("X-Request-ID");
    const statusCode = response.status;

    if (statusCode === 204 || statusCode === 205) {
      if (!response.ok) {
        throw parseApiErrorFromBody(null, statusCode, requestId);
      }
      return { parsedBody: null, requestId, statusCode };
    }

    let rawText = "";
    try {
      rawText = await response.text();
    } catch (err) {
      throw new ApiClientError({
        kind: "INVALID_RESPONSE_ERROR",
        statusCode,
        errorCode: "INVALID_RESPONSE",
        message: "Failed to read response payload from server.",
        requestId,
        cause: err,
      });
    }

    let parsedBody: unknown = null;
    if (rawText.trim().length > 0) {
      try {
        parsedBody = JSON.parse(rawText);
      } catch (err) {
        if (!response.ok) {
          throw parseApiErrorFromBody(null, statusCode, requestId);
        }
        throw new ApiClientError({
          kind: "INVALID_RESPONSE_ERROR",
          statusCode,
          errorCode: "INVALID_RESPONSE",
          message: "Server returned malformed JSON.",
          requestId,
          cause: err,
        });
      }
    }

    if (!response.ok) {
      const apiErr = parseApiErrorFromBody(parsedBody, statusCode, requestId);
      if (apiErr.isAuthError) {
        this.onAuthError?.(apiErr);
      }
      throw apiErr;
    }

    return { parsedBody, requestId, statusCode };
  }
}

export function createApiClient(config?: ApiClientConfig): ApiClient {
  return new ApiClient(config);
}
