import { ApiClientError } from "@/services/errors";
import type { PaginationMeta } from "@/types";

export type ShopkeeperApiUnavailableKind =
  | "network"
  | "timeout"
  | "server"
  | "invalid_response"
  | "config";

export type ShopkeeperUnauthenticatedReason =
  | "missing_token"
  | "unauthorized"
  | "forbidden";

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function normalizePaginationMeta(
  rawMeta: unknown,
  fallbackPage: number,
  fallbackPageSize: number,
  loadedCount: number,
): PaginationMeta {
  if (
    isPlainRecord(rawMeta) &&
    typeof rawMeta.page === "number" &&
    typeof rawMeta.page_size === "number" &&
    typeof rawMeta.total_items === "number" &&
    typeof rawMeta.total_pages === "number" &&
    typeof rawMeta.has_next === "boolean" &&
    typeof rawMeta.has_previous === "boolean"
  ) {
    return {
      page: rawMeta.page,
      page_size: rawMeta.page_size,
      total_items: rawMeta.total_items,
      total_pages: rawMeta.total_pages,
      has_next: rawMeta.has_next,
      has_previous: rawMeta.has_previous,
    };
  }
  return {
    page: fallbackPage,
    page_size: fallbackPageSize,
    total_items: loadedCount,
    total_pages: loadedCount > 0 ? 1 : 0,
    has_next: false,
    has_previous: fallbackPage > 1 && loadedCount > 0,
  };
}

export function classifyShopkeeperApiError(
  error: unknown,
  fallbackMessage: string,
):
  | {
      readonly status: "unauthenticated";
      readonly reason: ShopkeeperUnauthenticatedReason;
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly errorKind: ShopkeeperApiUnavailableKind;
      readonly message: string;
      readonly requestId: string | null;
    } {
  if (error instanceof ApiClientError) {
    if (error.errorCode === "MISSING_TOKEN" || error.isUnauthorized) {
      return {
        status: "unauthenticated",
        reason: error.errorCode === "MISSING_TOKEN" ? "missing_token" : "unauthorized",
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
    const errorKind: ShopkeeperApiUnavailableKind =
      error.kind === "INVALID_RESPONSE_ERROR" ? "invalid_response" : "server";
    return {
      status: "unavailable",
      errorKind,
      message: error.message,
      requestId: error.requestId,
    };
  }

  return {
    status: "unavailable",
    errorKind: "network",
    message: error instanceof Error ? error.message : fallbackMessage,
    requestId: null,
  };
}
