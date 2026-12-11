import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";

/**
 * Shape returned by backend GET /api/v1/health (app/api/router.py).
 */
export interface ApiV1HealthData {
  readonly status: string;
  readonly api_version: string;
  readonly service: string;
  readonly version: string;
  readonly environment: string;
  readonly requestId: string | null;
}

/**
 * Shape returned inside ApiResponse.data by backend GET /api/v1/health/ready.
 */
export interface ApiV1ReadinessData {
  readonly status: string;
  readonly service: string;
  readonly version: string;
  readonly environment: string;
  readonly checks: {
    readonly database: string;
  };
  readonly message: string;
  readonly requestId: string | null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Verify backend API v1 liveness via GET /api/v1/health (unauthenticated, no DB required).
 */
export async function checkApiHealth(
  client: ApiClient = createApiClient(),
): Promise<ApiV1HealthData> {
  const result = await client.requestRawJson<Record<string, unknown>>("/health", {
    method: "GET",
    authenticated: false,
  });

  const payload = result.data;
  if (
    !isNonEmptyString(payload.status) ||
    !isNonEmptyString(payload.api_version) ||
    !isNonEmptyString(payload.service) ||
    !isNonEmptyString(payload.version) ||
    !isNonEmptyString(payload.environment)
  ) {
    throw new ApiClientError({
      kind: "INVALID_RESPONSE_ERROR",
      statusCode: result.statusCode,
      errorCode: "INVALID_RESPONSE",
      message: "Health endpoint returned an unexpected payload structure.",
      requestId: result.requestId,
    });
  }

  return {
    status: payload.status,
    api_version: payload.api_version,
    service: payload.service,
    version: payload.version,
    environment: payload.environment,
    requestId: result.requestId,
  };
}

/**
 * Verify backend API v1 + PostgreSQL dependency readiness via GET /api/v1/health/ready.
 */
export async function checkApiReadiness(
  client: ApiClient = createApiClient(),
): Promise<ApiV1ReadinessData> {
  const result = await client.requestEnvelope<Record<string, unknown>>("/health/ready", {
    method: "GET",
    authenticated: false,
  });

  const payload = result.data;
  const checks =
    typeof payload?.checks === "object" && payload.checks !== null
      ? (payload.checks as Record<string, unknown>)
      : null;

  if (
    !payload ||
    !isNonEmptyString(payload.status) ||
    !isNonEmptyString(payload.service) ||
    !isNonEmptyString(payload.version) ||
    !isNonEmptyString(payload.environment) ||
    !checks ||
    !isNonEmptyString(checks.database)
  ) {
    throw new ApiClientError({
      kind: "INVALID_RESPONSE_ERROR",
      statusCode: result.statusCode,
      errorCode: "INVALID_RESPONSE",
      message: "Readiness endpoint returned an unexpected payload structure.",
      requestId: result.requestId,
    });
  }

  return {
    status: payload.status,
    service: payload.service,
    version: payload.version,
    environment: payload.environment,
    checks: { database: checks.database },
    message: result.message,
    requestId: result.requestId,
  };
}
