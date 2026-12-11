import { ApiClientError } from "@/services/errors";

/**
 * Default FastAPI v1 base URL for Android Emulator reaching Windows host (:8000).
 * Emulator guests must use 10.0.2.2 rather than localhost/127.0.0.1.
 */
export const DEFAULT_ANDROID_EMULATOR_API_BASE_URL = "http://10.0.2.2:8000/api/v1";
export const DEFAULT_API_TIMEOUT_MS = 15_000;

export interface ApiEnvironmentConfig {
  readonly baseUrl: string;
  readonly timeoutMs: number;
}

/**
 * Validate and normalize an API base URL configured via EXPO_PUBLIC_API_BASE_URL.
 */
export function resolveApiBaseUrl(rawUrl?: string | null): string {
  const envValue = rawUrl !== undefined ? rawUrl : process.env.EXPO_PUBLIC_API_BASE_URL;
  const candidate = (envValue ?? "").trim();
  const effective = candidate || DEFAULT_ANDROID_EMULATOR_API_BASE_URL;

  let parsed: URL;
  try {
    parsed = new URL(effective);
  } catch {
    throw new ApiClientError({
      kind: "CONFIG_ERROR",
      errorCode: "INVALID_API_BASE_URL",
      message: "EXPO_PUBLIC_API_BASE_URL must be a valid http:// or https:// URL.",
    });
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ApiClientError({
      kind: "CONFIG_ERROR",
      errorCode: "INVALID_API_BASE_URL",
      message: "EXPO_PUBLIC_API_BASE_URL must use http:// or https:// protocol.",
    });
  }

  return effective.replace(/\/+$/, "");
}

/**
 * Validate and resolve request timeout milliseconds from EXPO_PUBLIC_API_TIMEOUT_MS.
 */
export function resolveApiTimeoutMs(rawTimeout?: string | number | null): number {
  const source =
    rawTimeout !== undefined ? rawTimeout : process.env.EXPO_PUBLIC_API_TIMEOUT_MS;
  if (source === undefined || source === null || String(source).trim() === "") {
    return DEFAULT_API_TIMEOUT_MS;
  }

  const parsed = typeof source === "number" ? source : Number(String(source).trim());
  if (!Number.isFinite(parsed) || parsed < 500 || parsed > 120_000) {
    throw new ApiClientError({
      kind: "CONFIG_ERROR",
      errorCode: "INVALID_API_TIMEOUT",
      message: "EXPO_PUBLIC_API_TIMEOUT_MS must be a number between 500 and 120000 ms.",
    });
  }
  return Math.floor(parsed);
}

export function loadApiEnvironmentConfig(overrides?: {
  readonly baseUrl?: string | null;
  readonly timeoutMs?: string | number | null;
}): ApiEnvironmentConfig {
  return {
    baseUrl: resolveApiBaseUrl(overrides?.baseUrl),
    timeoutMs: resolveApiTimeoutMs(overrides?.timeoutMs),
  };
}
