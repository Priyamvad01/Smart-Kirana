import { DEFAULT_LANGUAGE } from "@/constants";
import { createTranslator, type TranslationKey } from "@/localization";
import { createApiClient, type ApiClient } from "@/services/apiClient";
import { ApiClientError } from "@/services/errors";
import { createNullTokenProvider, type TokenProvider } from "@/services/tokenProvider";
import type { SupportedLanguage } from "@/types";

export const CUSTOMER_CATALOG_ENDPOINT_PATH = "/customer/catalog";

export type ApprovedCategoryKey =
  | "atta_rice_dal"
  | "oil_ghee"
  | "spices"
  | "snacks_biscuits"
  | "dairy_products"
  | "beverages"
  | "personal_care"
  | "household"
  | "others";

export type CatalogCategoryFilter = "ALL" | ApprovedCategoryKey;

export interface CatalogCategoryFilterOption {
  readonly key: CatalogCategoryFilter;
  readonly label: string;
}

export interface CatalogFilterOptions {
  readonly searchQuery: string;
  readonly selectedCategory: CatalogCategoryFilter;
  readonly language?: SupportedLanguage;
  readonly expectedStoreId?: string;
}

export interface FilteredCatalogResult {
  readonly sections: ReadonlyArray<CatalogCategorySection>;
  readonly totalMatchingItems: number;
  readonly normalizedQuery: string;
  readonly hasActiveFilters: boolean;
}

export interface ApprovedCategorySpec {
  readonly key: ApprovedCategoryKey;
  readonly canonicalNameEn: string;
  readonly translationKey: TranslationKey;
  readonly defaultOrder: number;
}

/**
 * Approved Q-07 seeded kirana categories in canonical order.
 */
export const APPROVED_CATALOG_CATEGORIES: ReadonlyArray<ApprovedCategorySpec> = [
  {
    key: "atta_rice_dal",
    canonicalNameEn: "Atta, Rice & Dal",
    translationKey: "catalog.categories.atta_rice_dal",
    defaultOrder: 1,
  },
  {
    key: "oil_ghee",
    canonicalNameEn: "Oil & Ghee",
    translationKey: "catalog.categories.oil_ghee",
    defaultOrder: 2,
  },
  {
    key: "spices",
    canonicalNameEn: "Spices",
    translationKey: "catalog.categories.spices",
    defaultOrder: 3,
  },
  {
    key: "snacks_biscuits",
    canonicalNameEn: "Snacks & Biscuits",
    translationKey: "catalog.categories.snacks_biscuits",
    defaultOrder: 4,
  },
  {
    key: "dairy_products",
    canonicalNameEn: "Dairy Products",
    translationKey: "catalog.categories.dairy_products",
    defaultOrder: 5,
  },
  {
    key: "beverages",
    canonicalNameEn: "Beverages",
    translationKey: "catalog.categories.beverages",
    defaultOrder: 6,
  },
  {
    key: "personal_care",
    canonicalNameEn: "Personal Care",
    translationKey: "catalog.categories.personal_care",
    defaultOrder: 7,
  },
  {
    key: "household",
    canonicalNameEn: "Household",
    translationKey: "catalog.categories.household",
    defaultOrder: 8,
  },
  {
    key: "others",
    canonicalNameEn: "Others",
    translationKey: "catalog.categories.others",
    defaultOrder: 9,
  },
];

/**
 * Customer-visible bilingual category shape aligned with backend `categories` model.
 */
export interface CatalogCategory {
  readonly id: string;
  readonly store_id: string;
  readonly name_en: string;
  readonly name_hi: string | null;
  readonly sort_order: number;
  readonly is_system_seeded: boolean;
  readonly is_active: boolean;
}

/**
 * Customer-visible bilingual product shape aligned with backend `products` model.
 * Deliberately excludes `internal_reference_price`, stock counts, and image URLs.
 */
export interface CatalogProduct {
  readonly id: string;
  readonly store_id: string;
  readonly category_id: string;
  readonly name_en: string;
  readonly name_hi: string | null;
  readonly default_unit: string | null;
  readonly is_available: boolean | null;
  readonly is_active: boolean;
}

export interface BilingualDisplayText {
  readonly primary: string;
  readonly secondary: string | null;
}

export interface CatalogProductDisplayItem {
  readonly id: string;
  readonly storeId: string;
  readonly categoryId: string;
  readonly nameEn: string;
  readonly nameHi: string | null;
  readonly displayName: BilingualDisplayText;
  readonly defaultUnit: string | null;
  readonly isAvailable: boolean | null;
}

export interface CatalogCategorySection {
  readonly categoryId: string;
  readonly approvedKey: ApprovedCategoryKey | null;
  readonly title: string;
  readonly secondaryTitle: string | null;
  readonly products: ReadonlyArray<CatalogProductDisplayItem>;
}

export type CustomerCatalogUnavailableReason =
  | "api_not_implemented"
  | "network"
  | "timeout"
  | "server"
  | "invalid_response"
  | "config";

export type CustomerCatalogLoadResult =
  | {
      readonly status: "ready";
      readonly storeId: string | null;
      readonly categories: ReadonlyArray<CatalogCategory>;
      readonly products: ReadonlyArray<CatalogProduct>;
      readonly requestId: string | null;
    }
  | {
      readonly status: "empty";
      readonly storeId: string | null;
      readonly categories: ReadonlyArray<CatalogCategory>;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unauthenticated";
      readonly reason: "missing_token" | "unauthorized" | "forbidden";
      readonly message: string;
      readonly requestId: string | null;
    }
  | {
      readonly status: "unavailable";
      readonly reason: CustomerCatalogUnavailableReason;
      readonly message: string;
      readonly requestId: string | null;
    };

export interface LoadCustomerCatalogOptions {
  readonly client?: ApiClient;
  readonly tokenProvider?: TokenProvider;
  readonly endpointPath?: string;
  readonly expectedStoreId?: string;
  readonly signal?: AbortSignal;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeOptionalText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolve bilingual name displaying the active language first and falling back cleanly
 * when one translation field is missing or blank.
 */
export function resolveBilingualLabel(
  nameEn: string | null | undefined,
  nameHi: string | null | undefined,
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): BilingualDisplayText {
  const cleanEn = normalizeOptionalText(nameEn);
  const cleanHi = normalizeOptionalText(nameHi);

  if (language === "hi") {
    if (cleanHi && cleanEn) {
      return {
        primary: cleanHi,
        secondary: cleanHi === cleanEn ? null : cleanEn,
      };
    }
    if (cleanHi) {
      return { primary: cleanHi, secondary: null };
    }
    if (cleanEn) {
      return { primary: cleanEn, secondary: null };
    }
  } else {
    if (cleanEn && cleanHi) {
      return {
        primary: cleanEn,
        secondary: cleanEn === cleanHi ? null : cleanHi,
      };
    }
    if (cleanEn) {
      return { primary: cleanEn, secondary: null };
    }
    if (cleanHi) {
      return { primary: cleanHi, secondary: null };
    }
  }

  return {
    primary: createTranslator(language)("common.unavailable"),
    secondary: null,
  };
}

/**
 * Match a backend category name against one of the 9 approved Smart Kirana categories.
 */
export function matchApprovedCategoryKey(nameEn: string): ApprovedCategoryKey | null {
  const normalized = nameEn.trim().toLowerCase();
  const matched = APPROVED_CATALOG_CATEGORIES.find(
    (spec) => spec.canonicalNameEn.toLowerCase() === normalized,
  );
  return matched ? matched.key : null;
}

/**
 * Strip any non-customer fields (prices, images, metadata) and reject invalid category entries.
 */
export function sanitizeCatalogCategory(raw: unknown): CatalogCategory | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const id = normalizeOptionalText(raw.id);
  const storeId = normalizeOptionalText(raw.store_id);
  const nameEn = normalizeOptionalText(raw.name_en);
  const nameHi = normalizeOptionalText(raw.name_hi);

  if (!id || !storeId || (!nameEn && !nameHi)) {
    return null;
  }

  return {
    id,
    store_id: storeId,
    name_en: nameEn ?? (nameHi as string),
    name_hi: nameHi,
    sort_order: typeof raw.sort_order === "number" && Number.isFinite(raw.sort_order) ? raw.sort_order : 0,
    is_system_seeded: raw.is_system_seeded === true,
    is_active: raw.is_active !== false,
  };
}

/**
 * Strip any price (`internal_reference_price`, `price`) or image fields cleanly from raw API products.
 */
export function sanitizeCatalogProduct(raw: unknown): CatalogProduct | null {
  if (!isPlainRecord(raw)) {
    return null;
  }
  const id = normalizeOptionalText(raw.id);
  const storeId = normalizeOptionalText(raw.store_id);
  const categoryId = normalizeOptionalText(raw.category_id);
  const nameEn = normalizeOptionalText(raw.name_en);
  const nameHi = normalizeOptionalText(raw.name_hi);

  if (!id || !storeId || !categoryId || (!nameEn && !nameHi)) {
    return null;
  }

  return {
    id,
    store_id: storeId,
    category_id: categoryId,
    name_en: nameEn ?? (nameHi as string),
    name_hi: nameHi,
    default_unit: normalizeOptionalText(raw.default_unit),
    is_available: typeof raw.is_available === "boolean" ? raw.is_available : null,
    is_active: raw.is_active !== false,
  };
}

/**
 * Build localized category display items sorted by approved category order, then store sort_order.
 */
export function getLocalizedApprovedCategoryList(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): ReadonlyArray<{ readonly key: ApprovedCategoryKey; readonly label: string; readonly canonicalNameEn: string }> {
  const t = createTranslator(language);
  return APPROVED_CATALOG_CATEGORIES.map((spec) => ({
    key: spec.key,
    label: t(spec.translationKey),
    canonicalNameEn: spec.canonicalNameEn,
  }));
}

/**
 * Build localized category filter options with "All Categories" followed by the 9 approved categories.
 */
export function getLocalizedCatalogFilterOptions(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): ReadonlyArray<CatalogCategoryFilterOption> {
  const t = createTranslator(language);
  return [
    { key: "ALL", label: t("catalog.searchFilter.allCategories") },
    ...APPROVED_CATALOG_CATEGORIES.map((spec) => ({
      key: spec.key,
      label: t(spec.translationKey),
    })),
  ];
}

/**
 * Normalize customer search text: trim edges, collapse repeated whitespace, and lowercase English
 * while preserving Hindi (Devanagari) characters intact.
 */
export function normalizeCatalogSearchQuery(rawQuery: string): string {
  return rawQuery.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeProductSearchTarget(value: string | null): string {
  return value ? value.trim().replace(/\s+/g, " ").toLowerCase() : "";
}

function matchesSearchTokens(haystack: string, normalizedQuery: string, tokens: readonly string[]): boolean {
  if (!haystack) {
    return false;
  }
  if (haystack.includes(normalizedQuery)) {
    return true;
  }
  return tokens.length > 1 && tokens.every((token) => haystack.includes(token));
}

/**
 * Match a catalog product locally against English or Hindi names using partial, case-insensitive,
 * whitespace-normalized search without translating the user's input.
 */
export function matchesCatalogProductQuery(
  product: Pick<CatalogProduct, "name_en" | "name_hi">,
  rawQuery: string,
): boolean {
  const normalizedQuery = normalizeCatalogSearchQuery(rawQuery);
  if (normalizedQuery.length === 0) {
    return true;
  }

  const tokens = normalizedQuery.split(" ").filter((token) => token.length > 0);
  const enTarget = normalizeProductSearchTarget(product.name_en);
  const hiTarget = normalizeProductSearchTarget(product.name_hi);

  return (
    matchesSearchTokens(enTarget, normalizedQuery, tokens) ||
    matchesSearchTokens(hiTarget, normalizedQuery, tokens)
  );
}

/**
 * Filter loaded store-isolated products locally by category and Hindi/English search query,
 * then group matching products cleanly under active categories.
 */
export function filterAndGroupCatalogProducts(
  categories: ReadonlyArray<CatalogCategory>,
  products: ReadonlyArray<CatalogProduct>,
  options: CatalogFilterOptions,
): FilteredCatalogResult {
  const language = options.language ?? DEFAULT_LANGUAGE;
  const normalizedQuery = normalizeCatalogSearchQuery(options.searchQuery);
  const selectedCategory = options.selectedCategory;

  const matchingCategories = categories.filter((category) => {
    if (!category.is_active) {
      return false;
    }
    if (options.expectedStoreId && category.store_id !== options.expectedStoreId) {
      return false;
    }
    if (selectedCategory === "ALL") {
      return true;
    }
    return matchApprovedCategoryKey(category.name_en) === selectedCategory;
  });

  const allowedCategoryIds = new Set(matchingCategories.map((c) => c.id));
  const matchingProducts = products.filter(
    (product) =>
      product.is_active &&
      (!options.expectedStoreId || product.store_id === options.expectedStoreId) &&
      allowedCategoryIds.has(product.category_id) &&
      matchesCatalogProductQuery(product, normalizedQuery),
  );

  const sections = groupCatalogProductsByCategory(
    matchingCategories,
    matchingProducts,
    language,
    options.expectedStoreId,
  );
  const totalMatchingItems = sections.reduce((sum, sec) => sum + sec.products.length, 0);

  return {
    sections,
    totalMatchingItems,
    normalizedQuery,
    hasActiveFilters: normalizedQuery.length > 0 || selectedCategory !== "ALL",
  };
}

/**
 * Group active store-isolated products under active categories in canonical order.
 */
export function groupCatalogProductsByCategory(
  categories: ReadonlyArray<CatalogCategory>,
  products: ReadonlyArray<CatalogProduct>,
  language: SupportedLanguage = DEFAULT_LANGUAGE,
  expectedStoreId?: string,
): ReadonlyArray<CatalogCategorySection> {
  const t = createTranslator(language);
  const activeCategories = categories.filter(
    (category) =>
      category.is_active &&
      (!expectedStoreId || category.store_id === expectedStoreId),
  );
  const activeProducts = products.filter(
    (product) =>
      product.is_active &&
      (!expectedStoreId || product.store_id === expectedStoreId),
  );

  const productsByCategory = new Map<string, CatalogProductDisplayItem[]>();
  for (const product of activeProducts) {
    const item: CatalogProductDisplayItem = {
      id: product.id,
      storeId: product.store_id,
      categoryId: product.category_id,
      nameEn: product.name_en,
      nameHi: product.name_hi,
      displayName: resolveBilingualLabel(product.name_en, product.name_hi, language),
      defaultUnit: product.default_unit,
      isAvailable: product.is_available,
    };
    const bucket = productsByCategory.get(product.category_id) ?? [];
    bucket.push(item);
    productsByCategory.set(product.category_id, bucket);
  }

  const orderLookup = new Map<ApprovedCategoryKey, number>(
    APPROVED_CATALOG_CATEGORIES.map((spec) => [spec.key, spec.defaultOrder]),
  );

  const sortedCategories = [...activeCategories].sort((a, b) => {
    const keyA = matchApprovedCategoryKey(a.name_en);
    const keyB = matchApprovedCategoryKey(b.name_en);
    const rankA = keyA ? (orderLookup.get(keyA) ?? 999) : 1000 + a.sort_order;
    const rankB = keyB ? (orderLookup.get(keyB) ?? 999) : 1000 + b.sort_order;
    if (rankA !== rankB) {
      return rankA - rankB;
    }
    return a.name_en.localeCompare(b.name_en);
  });

  const sections: CatalogCategorySection[] = [];
  for (const category of sortedCategories) {
    const items = productsByCategory.get(category.id) ?? [];
    if (items.length === 0) {
      continue;
    }
    const approvedKey = matchApprovedCategoryKey(category.name_en);
    const approvedSpec = approvedKey
      ? APPROVED_CATALOG_CATEGORIES.find((spec) => spec.key === approvedKey)
      : undefined;

    if (approvedSpec) {
      const primaryTitle = t(approvedSpec.translationKey);
      const secondaryRaw = resolveBilingualLabel(
        category.name_en,
        category.name_hi,
        language,
      ).secondary;
      sections.push({
        categoryId: category.id,
        approvedKey,
        title: primaryTitle,
        secondaryTitle: secondaryRaw && secondaryRaw !== primaryTitle ? secondaryRaw : null,
        products: items,
      });
    } else {
      const customLabel = resolveBilingualLabel(category.name_en, category.name_hi, language);
      sections.push({
        categoryId: category.id,
        approvedKey: null,
        title: customLabel.primary,
        secondaryTitle: customLabel.secondary,
        products: items,
      });
    }
  }

  return sections;
}

/**
 * Fetch store-isolated active bilingual categories and products from GET /api/v1/customer/catalog.
 * Strips any unexpected fields (prices/images), requires authenticated JWT customer context,
 * and validates store isolation strictly against expectedStoreId when provided.
 */
export async function loadCustomerCatalog(
  options: LoadCustomerCatalogOptions = {},
): Promise<CustomerCatalogLoadResult> {
  const targetPath =
    normalizeOptionalText(options.endpointPath) ?? CUSTOMER_CATALOG_ENDPOINT_PATH;

  let targetClient = options.client;
  if (!targetClient) {
    const provider = options.tokenProvider ?? createNullTokenProvider();
    const token = await Promise.resolve(provider.getAccessToken());
    if (!token || token.trim().length === 0) {
      return {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in with your customer mobile number and PIN to view the store catalog.",
        requestId: null,
      };
    }
    targetClient = createApiClient({ tokenProvider: provider });
  }

  try {
    const response = await targetClient.requestEnvelope<unknown>(targetPath, {
      method: "GET",
      authenticated: true,
      signal: options.signal,
    });

    if (!isPlainRecord(response.data)) {
      return {
        status: "unavailable",
        reason: "invalid_response",
        message: "Catalog response payload did not match an expected object structure.",
        requestId: response.requestId,
      };
    }

    const rawCategories = response.data.categories;
    const rawProducts = response.data.products;

    if (!Array.isArray(rawCategories) || !Array.isArray(rawProducts)) {
      return {
        status: "unavailable",
        reason: "invalid_response",
        message: "Catalog response must include category and product arrays.",
        requestId: response.requestId,
      };
    }

    const expectedStoreId = normalizeOptionalText(options.expectedStoreId);
    const responseStoreId = normalizeOptionalText(response.data.store_id);
    if (expectedStoreId && responseStoreId && expectedStoreId !== responseStoreId) {
      return {
        status: "unavailable",
        reason: "invalid_response",
        message: "Store isolation check failed for customer catalog response.",
        requestId: response.requestId,
      };
    }
    const storeId = expectedStoreId ?? responseStoreId;

    const categories = rawCategories
      .map(sanitizeCatalogCategory)
      .filter((item): item is CatalogCategory => item !== null)
      .filter((item) => !storeId || item.store_id === storeId);

    const products = rawProducts
      .map(sanitizeCatalogProduct)
      .filter((item): item is CatalogProduct => item !== null)
      .filter((item) => !storeId || item.store_id === storeId);

    const activeProducts = products.filter((p) => p.is_active);
    if (activeProducts.length === 0) {
      return {
        status: "empty",
        storeId,
        categories: categories.filter((c) => c.is_active),
        requestId: response.requestId,
      };
    }

    return {
      status: "ready",
      storeId,
      categories: categories.filter((c) => c.is_active),
      products: activeProducts,
      requestId: response.requestId,
    };
  } catch (error) {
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
      if (error.statusCode === 404) {
        return {
          status: "unavailable",
          reason: "api_not_implemented",
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.isTimeout) {
        return {
          status: "unavailable",
          reason: "timeout",
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.isNetworkError) {
        return {
          status: "unavailable",
          reason: "network",
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.kind === "CONFIG_ERROR") {
        return {
          status: "unavailable",
          reason: "config",
          message: error.message,
          requestId: error.requestId,
        };
      }
      if (error.kind === "INVALID_RESPONSE_ERROR") {
        return {
          status: "unavailable",
          reason: "invalid_response",
          message: error.message,
          requestId: error.requestId,
        };
      }
      return {
        status: "unavailable",
        reason: "server",
        message: error.message,
        requestId: error.requestId,
      };
    }

    return {
      status: "unavailable",
      reason: "server",
      message: "Unable to load product catalog right now.",
      requestId: null,
    };
  }
}
