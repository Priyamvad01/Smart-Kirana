/**
 * Shared foundational TypeScript types aligned with Smart Kirana backend contracts.
 */

export type UserRole = "CUSTOMER" | "SHOPKEEPER";

export type SupportedLanguage = "en" | "hi";

export type Nullable<T> = T | null;

export interface PaginationMeta {
  readonly page: number;
  readonly page_size: number;
  readonly total_items: number;
  readonly total_pages: number;
  readonly has_next: boolean;
  readonly has_previous: boolean;
}

export interface ValidationFieldError {
  readonly field: string;
  readonly message: string;
  readonly code: string;
}

export interface ApiErrorDetail {
  readonly code: string;
  readonly details?:
    | ReadonlyArray<ValidationFieldError | Record<string, unknown>>
    | Record<string, unknown>
    | null;
}

export interface ApiEnvelope<TData> {
  readonly success: boolean;
  readonly message: string;
  readonly data: TData | null;
  readonly error: ApiErrorDetail | null;
  readonly meta: PaginationMeta | Record<string, unknown> | null;
}
