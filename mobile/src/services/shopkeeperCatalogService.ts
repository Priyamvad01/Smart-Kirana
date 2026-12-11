import { createApiClient, type ApiClient } from "@/services/apiClient";
import {
  sanitizeCatalogCategory,
  type CatalogCategory,
} from "@/services/customerCatalogService";
import { ApiClientError } from "@/services/errors";
import {
  classifyShopkeeperApiError,
  isNonEmptyString,
  isPlainRecord,
  normalizePaginationMeta,
  type ShopkeeperApiUnavailableKind,
  type ShopkeeperUnauthenticatedReason,
} from "@/services/shopkeeperApiHelpers";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { PaginationMeta } from "@/types";

export const SHOPKEEPER_CATEGORIES_ENDPOINT_PATH = "/shopkeeper/categories";
export const SHOPKEEPER_PRODUCTS_ENDPOINT_PATH = "/shopkeeper/products";
export const DEFAULT_SHOPKEEPER_PRODUCTS_PAGE_SIZE = 50;
export const MAX_PRODUCT_NAME_LENGTH = 150;
export const MAX_PRODUCT_UNIT_LENGTH = 30;
export const MAX_PRODUCT_PRICE = 9999999999.99;

export function buildShopkeeperProductPath(productId: string): string {
  return `${SHOPKEEPER_PRODUCTS_ENDPOINT_PATH}/${encodeURIComponent(productId.trim())}`;
}

export function buildShopkeeperProductPricePath(productId: string): string {
  return `${buildShopkeeperProductPath(productId)}/price`;
}

export function buildShopkeeperProductActivatePath(productId: string): string {
  return `${buildShopkeeperProductPath(productId)}/activate`;
}

export function buildShopkeeperProductDeactivatePath(productId: string): string {
  return `${buildShopkeeperProductPath(productId)}/deactivate`;
}

export type ShopkeeperProductStatusFilter = "ALL" | "ACTIVE" | "INACTIVE";

export interface ShopkeeperProductSummary {
  readonly id: string;
  readonly store_id: string;
  readonly category_id: string;
  readonly category_name_en: string;
  readonly category_name_hi: string;
  readonly name_en: string;
  readonly name_hi: string;
  readonly default_unit: string;
  readonly internal_reference_price: string | null;
  readonly is_active: boolean;
  readonly is_available: boolean;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface ShopkeeperProductFormInput {
  readonly categoryId: string;
  readonly nameEn: string;
  readonly nameHi: string;
  readonly defaultUnit: string;
  readonly isActive: boolean;
  readonly internalReferencePrice?: string;
}

export type ShopkeeperPriceValidationErrorKey =
  | "shopkeeperProducts.price.errors.negative"
  | "shopkeeperProducts.price.errors.invalid"
  | "shopkeeperProducts.price.errors.tooManyDecimals"
  | "shopkeeperProducts.price.errors.tooLarge";

export type ShopkeeperPriceValidationResult =
  | { readonly valid: true; readonly value: string | null }
  | { readonly valid: false; readonly errorKey: ShopkeeperPriceValidationErrorKey };

export type ShopkeeperProductFormValidationErrorKey =
  | "shopkeeperProducts.errors.categoryRequired"
  | "shopkeeperProducts.errors.nameEnRequired"
  | "shopkeeperProducts.errors.nameEnTooLong"
  | "shopkeeperProducts.errors.nameHiRequired"
  | "shopkeeperProducts.errors.nameHiTooLong"
  | "shopkeeperProducts.errors.unitRequired"
  | "shopkeeperProducts.errors.unitTooLong"
  | ShopkeeperPriceValidationErrorKey;

export type ShopkeeperProductFormValidationResult =
  | {
      readonly valid: true;
      readonly value: {
        readonly categoryId: string;
        readonly nameEn: string;
        readonly nameHi: string;
        readonly defaultUnit: string;
        readonly isActive: boolean;
        readonly internalReferencePrice: string | null;
      };
    }
  | {
      readonly valid: false;
      readonly errorKey: ShopkeeperProductFormValidationErrorKey;
    };

export interface LoadShopkeeperProductsOptions {
  readonly page?: number;
  readonly pageSize?: number;
  readonly search?: string;
  readonly categoryId?: string | null;
  readonly includeInactive?: boolean;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type ShopkeeperProductsLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string;
      readonly categories: ReadonlyArray<CatalogCategory>;
      readonly products: ReadonlyArray<ShopkeeperProductSummary>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
  | {
      readonly status: "empty";
      readonly storeId: string;
      readonly categories: ReadonlyArray<CatalogCategory>;
      readonly products: ReadonlyArray<ShopkeeperProductSummary>;
      readonly meta: PaginationMeta;
      readonly requestId: string | null;
    }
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
    };

export interface CreateShopkeeperProductOptions {
  readonly input: ShopkeeperProductFormInput;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface UpdateShopkeeperProductOptions {
  readonly productId: string;
  readonly input: Partial<ShopkeeperProductFormInput>;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface UpdateShopkeeperProductPriceOptions {
  readonly productId: string;
  readonly price: string | null;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export interface ToggleShopkeeperProductActiveOptions {
  readonly productId: string;
  readonly isActive: boolean;
  readonly expectedStoreId?: string;
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly signal?: AbortSignal;
}

export type ShopkeeperProductMutationResult =
  | {
      readonly status: "saved";
      readonly product: ShopkeeperProductSummary;
      readonly requestId: string | null;
    }
  | {
      readonly status: "rejected";
      readonly reason: "duplicate" | "validation" | "not_found";
      readonly message: string;
      readonly requestId: string | null;
    }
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
    };

export function formatMonetaryPriceValue(raw: unknown): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const strVal =
    typeof raw === "number"
      ? Number.isFinite(raw)
        ? String(raw)
        : ""
      : typeof raw === "string"
        ? raw.trim()
        : "";
  if (!strVal) {
    return null;
  }
  if (!/^\d+(\.\d{1,2})?$/.test(strVal)) {
    return null;
  }
  const parsed = Number(strVal);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_PRODUCT_PRICE) {
    return null;
  }
  const [wholePart = "0", fracPart = ""] = strVal.split(".");
  const normalizedWhole = wholePart.replace(/^0+(?=\d)/, "") || "0";
  const normalizedFrac = fracPart.padEnd(2, "0");
  return `${normalizedWhole}.${normalizedFrac}`;
}

export function validateProductPriceInput(
  rawText: string,
): ShopkeeperPriceValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { valid: true, value: null };
  }
  if (trimmed.startsWith("-")) {
    return { valid: false, errorKey: "shopkeeperProducts.price.errors.negative" };
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { valid: false, errorKey: "shopkeeperProducts.price.errors.invalid" };
  }
  const parts = trimmed.split(".");
  if (parts[1] && parts[1].length > 2) {
    return {
      valid: false,
      errorKey: "shopkeeperProducts.price.errors.tooManyDecimals",
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { valid: false, errorKey: "shopkeeperProducts.price.errors.invalid" };
  }
  if (parsed > MAX_PRODUCT_PRICE) {
    return { valid: false, errorKey: "shopkeeperProducts.price.errors.tooLarge" };
  }
  const formatted = formatMonetaryPriceValue(trimmed);
  if (!formatted) {
    return { valid: false, errorKey: "shopkeeperProducts.price.errors.invalid" };
  }
  return { valid: true, value: formatted };
}

export function validateShopkeeperProductForm(
  input: ShopkeeperProductFormInput,
): ShopkeeperProductFormValidationResult {
  const categoryId = input.categoryId.trim();
  if (!categoryId) {
    return { valid: false, errorKey: "shopkeeperProducts.errors.categoryRequired" };
  }

  const nameEn = input.nameEn.trim();
  if (!nameEn) {
    return { valid: false, errorKey: "shopkeeperProducts.errors.nameEnRequired" };
  }
  if (nameEn.length > MAX_PRODUCT_NAME_LENGTH) {
    return { valid: false, errorKey: "shopkeeperProducts.errors.nameEnTooLong" };
  }

  const nameHi = input.nameHi.trim();
  if (!nameHi) {
    return { valid: false, errorKey: "shopkeeperProducts.errors.nameHiRequired" };
  }
  if (nameHi.length > MAX_PRODUCT_NAME_LENGTH) {
    return { valid: false, errorKey: "shopkeeperProducts.errors.nameHiTooLong" };
  }

  const defaultUnit = input.defaultUnit.trim();
  if (!defaultUnit) {
    return { valid: false, errorKey: "shopkeeperProducts.errors.unitRequired" };
  }
  if (defaultUnit.length > MAX_PRODUCT_UNIT_LENGTH) {
    return { valid: false, errorKey: "shopkeeperProducts.errors.unitTooLong" };
  }

  const priceCheck = validateProductPriceInput(input.internalReferencePrice ?? "");
  if (!priceCheck.valid) {
    return { valid: false, errorKey: priceCheck.errorKey };
  }

  return {
    valid: true,
    value: {
      categoryId,
      nameEn,
      nameHi,
      defaultUnit,
      isActive: Boolean(input.isActive),
      internalReferencePrice: priceCheck.value,
    },
  };
}

export function sanitizeShopkeeperProduct(raw: unknown): ShopkeeperProductSummary | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  if (
    !isNonEmptyString(raw.id) ||
    !isNonEmptyString(raw.store_id) ||
    !isNonEmptyString(raw.category_id) ||
    !isNonEmptyString(raw.category_name_en) ||
    !isNonEmptyString(raw.category_name_hi) ||
    !isNonEmptyString(raw.name_en) ||
    !isNonEmptyString(raw.name_hi) ||
    !isNonEmptyString(raw.default_unit) ||
    typeof raw.is_active !== "boolean" ||
    typeof raw.is_available !== "boolean" ||
    !isNonEmptyString(raw.created_at) ||
    !isNonEmptyString(raw.updated_at)
  ) {
    return null;
  }

  return {
    id: raw.id.trim(),
    store_id: raw.store_id.trim(),
    category_id: raw.category_id.trim(),
    category_name_en: raw.category_name_en.trim(),
    category_name_hi: raw.category_name_hi.trim(),
    name_en: raw.name_en.trim(),
    name_hi: raw.name_hi.trim(),
    default_unit: raw.default_unit.trim(),
    internal_reference_price: formatMonetaryPriceValue(raw.internal_reference_price),
    is_active: raw.is_active,
    is_available: raw.is_available,
    created_at: raw.created_at.trim(),
    updated_at: raw.updated_at.trim(),
  };
}

export function mergePaginatedShopkeeperProducts(
  existingProducts: ReadonlyArray<ShopkeeperProductSummary>,
  nextProducts: ReadonlyArray<ShopkeeperProductSummary>,
): ReadonlyArray<ShopkeeperProductSummary> {
  if (nextProducts.length === 0) {
    return existingProducts;
  }
  const seen = new Set(existingProducts.map((item) => item.id));
  const merged = [...existingProducts];
  for (const item of nextProducts) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function filterShopkeeperProducts(
  products: ReadonlyArray<ShopkeeperProductSummary>,
  options: {
    readonly searchQuery: string;
    readonly categoryId: string | "ALL";
    readonly statusFilter: ShopkeeperProductStatusFilter;
  },
): ReadonlyArray<ShopkeeperProductSummary> {
  const normalizedQuery = options.searchQuery.trim().replace(/\s+/g, " ").toLowerCase();
  return products.filter((product) => {
    if (options.categoryId !== "ALL" && product.category_id !== options.categoryId) {
      return false;
    }
    if (options.statusFilter === "ACTIVE" && !product.is_active) {
      return false;
    }
    if (options.statusFilter === "INACTIVE" && product.is_active) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    return (
      product.name_en.toLowerCase().includes(normalizedQuery) ||
      product.name_hi.toLowerCase().includes(normalizedQuery) ||
      product.category_name_en.toLowerCase().includes(normalizedQuery) ||
      product.category_name_hi.toLowerCase().includes(normalizedQuery)
    );
  });
}

async function resolveShopkeeperClient(
  client?: ApiClient,
  tokenProvider?: TokenProvider,
): Promise<
  | { readonly ok: true; readonly client: ApiClient }
  | {
      readonly ok: false;
      readonly result: {
        readonly status: "unauthenticated";
        readonly reason: "missing_token";
        readonly message: string;
        readonly requestId: null;
      };
    }
> {
  if (client) {
    return { ok: true, client };
  }
  const provider = tokenProvider ?? createNullTokenProvider();
  const token = await Promise.resolve(provider.getAccessToken());
  if (!token || token.trim().length === 0) {
    return {
      ok: false,
      result: {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in with your shopkeeper mobile number and PIN to manage store products.",
        requestId: null,
      },
    };
  }
  return { ok: true, client: createApiClient({ tokenProvider: provider }) };
}

export async function loadShopkeeperProducts(
  options: LoadShopkeeperProductsOptions = {},
): Promise<ShopkeeperProductsLoadResult> {
  const page = options.page && options.page >= 1 ? Math.floor(options.page) : 1;
  const pageSize =
    options.pageSize && options.pageSize >= 1
      ? Math.floor(options.pageSize)
      : DEFAULT_SHOPKEEPER_PRODUCTS_PAGE_SIZE;

  const clientResolution = await resolveShopkeeperClient(
    options.client,
    options.tokenProvider,
  );
  if (!clientResolution.ok) {
    return clientResolution.result;
  }

  try {
    const query: Record<string, string | number | boolean> = {
      page,
      page_size: pageSize,
      include_inactive: options.includeInactive !== false ? "true" : "false",
    };
    if (options.search?.trim()) {
      query.search = options.search.trim();
    }
    if (options.categoryId?.trim()) {
      query.category_id = options.categoryId.trim();
    }

    const response = await clientResolution.client.requestEnvelope<unknown>(
      SHOPKEEPER_PRODUCTS_ENDPOINT_PATH,
      {
        method: "GET",
        authenticated: true,
        query,
        signal: options.signal,
      },
    );

    if (
      !isPlainRecord(response.data) ||
      !isNonEmptyString(response.data.store_id) ||
      !Array.isArray(response.data.categories) ||
      !Array.isArray(response.data.products)
    ) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Shopkeeper products response did not match expected schema.",
        requestId: response.requestId,
      };
    }

    const responseStoreId = response.data.store_id.trim();
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && expectedStoreId !== responseStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed for shopkeeper products response.",
        requestId: response.requestId,
      };
    }

    const categories = response.data.categories
      .map(sanitizeCatalogCategory)
      .filter(
        (cat): cat is CatalogCategory => cat !== null && cat.store_id === responseStoreId,
      )
      .sort((a, b) => a.sort_order - b.sort_order || a.name_en.localeCompare(b.name_en));

    const products = response.data.products
      .map(sanitizeShopkeeperProduct)
      .filter(
        (prod): prod is ShopkeeperProductSummary =>
          prod !== null && prod.store_id === responseStoreId,
      );

    const meta = normalizePaginationMeta(
      response.meta,
      page,
      pageSize,
      products.length,
    );

    if (products.length === 0 && meta.total_items === 0) {
      return {
        status: "empty",
        storeId: responseStoreId,
        categories,
        products: [],
        meta,
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      storeId: responseStoreId,
      categories,
      products,
      meta,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyShopkeeperApiError(error, "Unable to load store products.");
  }
}

function classifyProductMutationError(error: unknown, fallbackMessage: string): ShopkeeperProductMutationResult {
  if (error instanceof ApiClientError) {
    if (error.statusCode === 409 || error.errorCode === "DUPLICATE_PRODUCT") {
      return {
        status: "rejected",
        reason: "duplicate",
        message: error.message,
        requestId: error.requestId,
      };
    }
    if (error.statusCode === 404) {
      return {
        status: "rejected",
        reason: "not_found",
        message: error.message,
        requestId: error.requestId,
      };
    }
    if (error.statusCode === 422 || error.statusCode === 400) {
      return {
        status: "rejected",
        reason: "validation",
        message: error.message,
        requestId: error.requestId,
      };
    }
  }
  return classifyShopkeeperApiError(error, fallbackMessage);
}

export async function createShopkeeperProduct(
  options: CreateShopkeeperProductOptions,
): Promise<ShopkeeperProductMutationResult> {
  const clientResolution = await resolveShopkeeperClient(
    options.client,
    options.tokenProvider,
  );
  if (!clientResolution.ok) {
    return clientResolution.result;
  }

  try {
    const response = await clientResolution.client.requestEnvelope<unknown>(
      SHOPKEEPER_PRODUCTS_ENDPOINT_PATH,
      {
        method: "POST",
        authenticated: true,
        body: {
          category_id: options.input.categoryId.trim(),
          name_en: options.input.nameEn.trim(),
          name_hi: options.input.nameHi.trim(),
          default_unit: options.input.defaultUnit.trim(),
          internal_reference_price:
            options.input.internalReferencePrice !== undefined
              ? formatMonetaryPriceValue(options.input.internalReferencePrice)
              : null,
          is_active: Boolean(options.input.isActive),
        },
        signal: options.signal,
      },
    );

    const parsed = sanitizeShopkeeperProduct(response.data);
    if (!parsed) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Created product response did not match expected schema.",
        requestId: response.requestId,
      };
    }
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && parsed.store_id !== expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on created product.",
        requestId: response.requestId,
      };
    }

    return {
      status: "saved",
      product: parsed,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyProductMutationError(error, "Unable to create product.");
  }
}

export async function updateShopkeeperProduct(
  options: UpdateShopkeeperProductOptions,
): Promise<ShopkeeperProductMutationResult> {
  if (!isNonEmptyString(options.productId)) {
    return {
      status: "rejected",
      reason: "not_found",
      message: "Product was not found.",
      requestId: null,
    };
  }

  const clientResolution = await resolveShopkeeperClient(
    options.client,
    options.tokenProvider,
  );
  if (!clientResolution.ok) {
    return clientResolution.result;
  }

  const body: Record<string, unknown> = {};
  if (options.input.categoryId !== undefined) {
    body.category_id = options.input.categoryId.trim();
  }
  if (options.input.nameEn !== undefined) {
    body.name_en = options.input.nameEn.trim();
  }
  if (options.input.nameHi !== undefined) {
    body.name_hi = options.input.nameHi.trim();
  }
  if (options.input.defaultUnit !== undefined) {
    body.default_unit = options.input.defaultUnit.trim();
  }
  if (options.input.internalReferencePrice !== undefined) {
    body.internal_reference_price = formatMonetaryPriceValue(
      options.input.internalReferencePrice,
    );
  }
  if (options.input.isActive !== undefined) {
    body.is_active = Boolean(options.input.isActive);
  }

  try {
    const response = await clientResolution.client.requestEnvelope<unknown>(
      buildShopkeeperProductPath(options.productId),
      {
        method: "PATCH",
        authenticated: true,
        body,
        signal: options.signal,
      },
    );

    const parsed = sanitizeShopkeeperProduct(response.data);
    if (!parsed) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Updated product response did not match expected schema.",
        requestId: response.requestId,
      };
    }
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && parsed.store_id !== expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on updated product.",
        requestId: response.requestId,
      };
    }

    return {
      status: "saved",
      product: parsed,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyProductMutationError(error, "Unable to update product.");
  }
}

export async function toggleShopkeeperProductActiveState(
  options: ToggleShopkeeperProductActiveOptions,
): Promise<ShopkeeperProductMutationResult> {
  if (!isNonEmptyString(options.productId)) {
    return {
      status: "rejected",
      reason: "not_found",
      message: "Product was not found.",
      requestId: null,
    };
  }

  const clientResolution = await resolveShopkeeperClient(
    options.client,
    options.tokenProvider,
  );
  if (!clientResolution.ok) {
    return clientResolution.result;
  }

  const endpointPath = options.isActive
    ? buildShopkeeperProductActivatePath(options.productId)
    : buildShopkeeperProductDeactivatePath(options.productId);

  try {
    const response = await clientResolution.client.requestEnvelope<unknown>(
      endpointPath,
      {
        method: "POST",
        authenticated: true,
        signal: options.signal,
      },
    );

    const parsed = sanitizeShopkeeperProduct(response.data);
    if (!parsed) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Product status response did not match expected schema.",
        requestId: response.requestId,
      };
    }
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && parsed.store_id !== expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on product status update.",
        requestId: response.requestId,
      };
    }

    return {
      status: "saved",
      product: parsed,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyProductMutationError(error, "Unable to update product active status.");
  }
}

/**
 * Set, update, or clear shopkeeper-only internal reference price via PATCH /shopkeeper/products/{id}/price.
 */
export async function updateShopkeeperProductPrice(
  options: UpdateShopkeeperProductPriceOptions,
): Promise<ShopkeeperProductMutationResult> {
  if (!isNonEmptyString(options.productId)) {
    return {
      status: "rejected",
      reason: "not_found",
      message: "Product was not found.",
      requestId: null,
    };
  }

  const clientResolution = await resolveShopkeeperClient(
    options.client,
    options.tokenProvider,
  );
  if (!clientResolution.ok) {
    return clientResolution.result;
  }

  try {
    const response = await clientResolution.client.requestEnvelope<unknown>(
      buildShopkeeperProductPricePath(options.productId),
      {
        method: "PATCH",
        authenticated: true,
        body: {
          internal_reference_price:
            options.price !== null ? formatMonetaryPriceValue(options.price) : null,
        },
        signal: options.signal,
      },
    );

    const parsed = sanitizeShopkeeperProduct(response.data);
    if (!parsed) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Product price response did not match expected schema.",
        requestId: response.requestId,
      };
    }
    const expectedStoreId = options.expectedStoreId?.trim() || null;
    if (expectedStoreId && parsed.store_id !== expectedStoreId) {
      return {
        status: "unavailable",
        errorKind: "invalid_response",
        message: "Store isolation check failed on product price update.",
        requestId: response.requestId,
      };
    }

    return {
      status: "saved",
      product: parsed,
      requestId: response.requestId,
    };
  } catch (error) {
    return classifyProductMutationError(error, "Unable to update product reference price.");
  }
}
