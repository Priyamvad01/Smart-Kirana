import {
  validateProductQuantityDraft,
  type QuantityErrorCode,
  type UnitErrorCode,
} from "@/utils/quantity";

export const DEFAULT_LOCAL_PREVIEW_STORE_ID = "local-store-unassigned";
export const MAX_CUSTOM_PRODUCT_NAME_LENGTH = 180;
export const MAX_CUSTOM_REQUEST_NOTES_LENGTH = 250;

export type ShoppingListItemType = "CATALOG" | "CUSTOM_REQUEST";

/**
 * Store-isolated shopping-list line item created from an available catalog product.
 * Prices and images are strictly omitted per approved Smart Kirana requirements.
 */
export interface ShoppingListCatalogItem {
  readonly key: string;
  readonly itemType: "CATALOG";
  readonly productId: string;
  readonly storeId: string;
  readonly customerId?: string | null;
  readonly nameEn: string;
  readonly nameHi: string | null;
  readonly quantityValue: number;
  readonly quantityText: string;
  readonly unitLabel: string;
  readonly updatedAt: string;
}

/**
 * Store-isolated custom product request line item entered manually by a customer (Phase 35).
 * Distinct from official catalog products (`productId: null`) and never auto-inserted into catalog.
 */
export interface ShoppingListCustomRequestItem {
  readonly key: string;
  readonly itemType: "CUSTOM_REQUEST";
  readonly productId: null;
  readonly storeId: string;
  readonly customerId: string | null;
  readonly customProductName: string;
  readonly quantityValue: number | null;
  readonly quantityText: string | null;
  readonly unitLabel: string | null;
  readonly notes: string | null;
  readonly updatedAt: string;
}

export type ShoppingListItem = ShoppingListCatalogItem | ShoppingListCustomRequestItem;

export interface AddCatalogProductInput {
  readonly productId: string;
  readonly storeId: string;
  readonly customerId?: string | null;
  readonly nameEn: string;
  readonly nameHi: string | null;
  readonly quantityText: string;
  readonly unitText: string;
  readonly isAvailable?: boolean | null;
  readonly timestamp?: string;
}

export interface AddCustomProductRequestInput {
  readonly storeId?: string | null;
  readonly customerId?: string | null;
  readonly customProductName: string;
  readonly quantityText?: string | null;
  readonly unitText?: string | null;
  readonly notes?: string | null;
  readonly requestId?: string;
  readonly timestamp?: string;
}

export type AddCatalogErrorCode =
  | QuantityErrorCode
  | UnitErrorCode
  | "PRODUCT_UNAVAILABLE"
  | "INVALID_PRODUCT";

export type CustomRequestErrorCode =
  | "EMPTY_CUSTOM_NAME"
  | "CUSTOM_NAME_TOO_LONG"
  | "NOTES_TOO_LONG"
  | QuantityErrorCode
  | UnitErrorCode;

export type UpdateShoppingListErrorCode =
  | QuantityErrorCode
  | UnitErrorCode
  | "ITEM_NOT_FOUND";

export type ShoppingListMutationErrorCode =
  | AddCatalogErrorCode
  | CustomRequestErrorCode
  | UpdateShoppingListErrorCode;

export interface CustomProductRequestValidationResult {
  readonly isValid: boolean;
  readonly errorCode: CustomRequestErrorCode | null;
  readonly preservedCustomProductName: string | null;
  readonly quantityValue: number | null;
  readonly preservedQuantityText: string | null;
  readonly preservedUnitText: string | null;
  readonly preservedNotes: string | null;
}

export interface UpdateShoppingListItemInput {
  readonly key: string;
  readonly expectedStoreId?: string;
  readonly quantityText: string;
  readonly unitText: string;
  readonly timestamp?: string;
}

export type UpdateShoppingListItemResult =
  | {
      readonly ok: true;
      readonly item: ShoppingListItem;
      readonly items: ReadonlyArray<ShoppingListItem>;
      readonly errorCode: null;
    }
  | {
      readonly ok: false;
      readonly item: null;
      readonly items: ReadonlyArray<ShoppingListItem>;
      readonly errorCode: UpdateShoppingListErrorCode;
    };

export interface RemoveShoppingListItemInput {
  readonly key: string;
  readonly expectedStoreId?: string;
}

export type RemoveShoppingListItemResult =
  | {
      readonly ok: true;
      readonly removedItem: ShoppingListItem;
      readonly items: ReadonlyArray<ShoppingListItem>;
      readonly errorCode: null;
    }
  | {
      readonly ok: false;
      readonly removedItem: null;
      readonly items: ReadonlyArray<ShoppingListItem>;
      readonly errorCode: "ITEM_NOT_FOUND";
    };

export type AddShoppingListItemResult =
  | {
      readonly ok: true;
      readonly outcome: "added" | "updated";
      readonly item: ShoppingListCatalogItem;
      readonly items: ReadonlyArray<ShoppingListItem>;
      readonly errorCode: null;
    }
  | {
      readonly ok: false;
      readonly outcome: null;
      readonly item: null;
      readonly items: ReadonlyArray<ShoppingListItem>;
      readonly errorCode: AddCatalogErrorCode;
    };

export type AddCustomRequestResult =
  | {
      readonly ok: true;
      readonly item: ShoppingListCustomRequestItem;
      readonly items: ReadonlyArray<ShoppingListItem>;
      readonly errorCode: null;
    }
  | {
      readonly ok: false;
      readonly item: null;
      readonly items: ReadonlyArray<ShoppingListItem>;
      readonly errorCode: CustomRequestErrorCode;
    };

let nextCustomRequestCounter = 1;

export function buildCatalogListItemKey(storeId: string, productId: string): string {
  return `CATALOG:${storeId.trim()}:${productId.trim()}`;
}

export function buildCustomRequestListItemKey(storeId: string, requestToken: string): string {
  return `CUSTOM_REQUEST:${storeId.trim()}:${requestToken.trim()}`;
}

export function findCatalogItemInShoppingList(
  items: ReadonlyArray<ShoppingListItem>,
  productId: string,
  storeId?: string,
): ShoppingListCatalogItem | undefined {
  return items.find(
    (entry): entry is ShoppingListCatalogItem =>
      entry.itemType === "CATALOG" &&
      entry.productId === productId &&
      (!storeId || entry.storeId === storeId),
  );
}

/**
 * Enforce store-level (and optional customer-level) isolation when viewing or counting
 * shopping-list entries across catalog items and custom product requests.
 */
export function getShoppingListItemsForStore(
  items: ReadonlyArray<ShoppingListItem>,
  expectedStoreId?: string,
  expectedCustomerId?: string | null,
): ReadonlyArray<ShoppingListItem> {
  const normalizedStoreId = expectedStoreId?.trim() || undefined;
  const hasCustomerFilter = expectedCustomerId !== undefined;
  const normalizedCustomerId = expectedCustomerId?.trim() || null;

  if (!normalizedStoreId && !hasCustomerFilter) {
    return items;
  }

  return items.filter((entry) => {
    if (normalizedStoreId && entry.storeId !== normalizedStoreId) {
      return false;
    }
    if (hasCustomerFilter && (entry.customerId ?? null) !== normalizedCustomerId) {
      return false;
    }
    return true;
  });
}

/**
 * Count distinct items (catalog products + custom product requests) in the active store's list.
 */
export function countDistinctShoppingListItems(
  items: ReadonlyArray<ShoppingListItem>,
  expectedStoreId?: string,
  expectedCustomerId?: string | null,
): number {
  const scopedItems = getShoppingListItemsForStore(items, expectedStoreId, expectedCustomerId);
  return new Set(scopedItems.map((entry) => entry.key)).size;
}

/**
 * Validate a custom product request form submission while preserving exact customer-entered text.
 * Quantity and unit are optional unless either field contains non-whitespace characters.
 */
export function validateCustomProductRequestInput(
  input: Pick<AddCustomProductRequestInput, "customProductName" | "quantityText" | "unitText" | "notes">,
): CustomProductRequestValidationResult {
  const rawName = input.customProductName ?? "";
  if (rawName.trim().length === 0) {
    return {
      isValid: false,
      errorCode: "EMPTY_CUSTOM_NAME",
      preservedCustomProductName: null,
      quantityValue: null,
      preservedQuantityText: null,
      preservedUnitText: null,
      preservedNotes: null,
    };
  }

  if (rawName.length > MAX_CUSTOM_PRODUCT_NAME_LENGTH) {
    return {
      isValid: false,
      errorCode: "CUSTOM_NAME_TOO_LONG",
      preservedCustomProductName: null,
      quantityValue: null,
      preservedQuantityText: null,
      preservedUnitText: null,
      preservedNotes: null,
    };
  }

  const rawNotes = input.notes ?? "";
  let preservedNotes: string | null = null;
  if (rawNotes.trim().length > 0) {
    if (rawNotes.length > MAX_CUSTOM_REQUEST_NOTES_LENGTH) {
      return {
        isValid: false,
        errorCode: "NOTES_TOO_LONG",
        preservedCustomProductName: null,
        quantityValue: null,
        preservedQuantityText: null,
        preservedUnitText: null,
        preservedNotes: null,
      };
    }
    preservedNotes = rawNotes;
  }

  const rawQty = input.quantityText ?? "";
  const rawUnit = input.unitText ?? "";
  const hasQtyOrUnit = rawQty.trim().length > 0 || rawUnit.trim().length > 0;

  if (!hasQtyOrUnit) {
    return {
      isValid: true,
      errorCode: null,
      preservedCustomProductName: rawName,
      quantityValue: null,
      preservedQuantityText: null,
      preservedUnitText: null,
      preservedNotes,
    };
  }

  const quantityValidation = validateProductQuantityDraft({
    quantityText: rawQty,
    unitText: rawUnit,
  });

  if (!quantityValidation.isValid || quantityValidation.quantityValue === null) {
    const qtyError =
      quantityValidation.quantityErrorCode ??
      quantityValidation.unitErrorCode ??
      "EMPTY_QUANTITY";
    return {
      isValid: false,
      errorCode: qtyError,
      preservedCustomProductName: null,
      quantityValue: null,
      preservedQuantityText: null,
      preservedUnitText: null,
      preservedNotes: null,
    };
  }

  return {
    isValid: true,
    errorCode: null,
    preservedCustomProductName: rawName,
    quantityValue: quantityValidation.quantityValue,
    preservedQuantityText: quantityValidation.preservedQuantityText ?? rawQty,
    preservedUnitText: quantityValidation.preservedUnitText ?? rawUnit,
    preservedNotes,
  };
}

/**
 * Validate quantity & unit via Phase 31 rules and add/update a catalog item in the shopping list.
 * Re-adding the same store product updates its existing entry with the latest quantity & unit
 * without creating duplicate rows or overwriting unrelated items.
 */
export function addCatalogProductToShoppingList(
  items: ReadonlyArray<ShoppingListItem>,
  input: AddCatalogProductInput,
): AddShoppingListItemResult {
  const productId = input.productId.trim();
  const storeId = input.storeId.trim();
  const customerId = input.customerId?.trim() || null;
  const nameEn = input.nameEn.trim();
  const nameHi = input.nameHi?.trim() ? input.nameHi.trim() : null;

  if (!productId || !storeId || (!nameEn && !nameHi)) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items,
      errorCode: "INVALID_PRODUCT",
    };
  }

  if (input.isAvailable === false) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items,
      errorCode: "PRODUCT_UNAVAILABLE",
    };
  }

  const validation = validateProductQuantityDraft({
    quantityText: input.quantityText,
    unitText: input.unitText,
  });

  if (!validation.isValid || validation.quantityValue === null) {
    const code = validation.quantityErrorCode ?? validation.unitErrorCode ?? "EMPTY_QUANTITY";
    return {
      ok: false,
      outcome: null,
      item: null,
      items,
      errorCode: code,
    };
  }

  const key = buildCatalogListItemKey(storeId, productId);
  const nextItem: ShoppingListCatalogItem = {
    key,
    itemType: "CATALOG",
    productId,
    storeId,
    customerId,
    nameEn: nameEn || (nameHi as string),
    nameHi,
    quantityValue: validation.quantityValue,
    quantityText: validation.preservedQuantityText ?? input.quantityText,
    unitLabel: validation.preservedUnitText ?? input.unitText,
    updatedAt: input.timestamp ?? new Date().toISOString(),
  };

  const existingIndex = items.findIndex((entry) => entry.key === key);
  if (existingIndex >= 0) {
    const updatedItems = items.map((entry, idx) => (idx === existingIndex ? nextItem : entry));
    return {
      ok: true,
      outcome: "updated",
      item: nextItem,
      items: updatedItems,
      errorCode: null,
    };
  }

  return {
    ok: true,
    outcome: "added",
    item: nextItem,
    items: [...items, nextItem],
    errorCode: null,
  };
}

/**
 * Add an independent custom product request item (`itemType: "CUSTOM_REQUEST"`, `productId: null`)
 * to the shopping list without modifying or creating any official catalog product.
 */
export function addCustomProductRequestToShoppingList(
  items: ReadonlyArray<ShoppingListItem>,
  input: AddCustomProductRequestInput,
): AddCustomRequestResult {
  const validation = validateCustomProductRequestInput(input);
  if (!validation.isValid || !validation.preservedCustomProductName) {
    return {
      ok: false,
      item: null,
      items,
      errorCode: validation.errorCode ?? "EMPTY_CUSTOM_NAME",
    };
  }

  const storeId = input.storeId?.trim() || DEFAULT_LOCAL_PREVIEW_STORE_ID;
  const customerId = input.customerId?.trim() || null;
  const requestToken =
    input.requestId?.trim() || `${Date.now()}-${nextCustomRequestCounter++}`;
  const key = buildCustomRequestListItemKey(storeId, requestToken);

  const nextItem: ShoppingListCustomRequestItem = {
    key,
    itemType: "CUSTOM_REQUEST",
    productId: null,
    storeId,
    customerId,
    customProductName: validation.preservedCustomProductName,
    quantityValue: validation.quantityValue,
    quantityText: validation.preservedQuantityText,
    unitLabel: validation.preservedUnitText,
    notes: validation.preservedNotes,
    updatedAt: input.timestamp ?? new Date().toISOString(),
  };

  return {
    ok: true,
    item: nextItem,
    items: [...items, nextItem],
    errorCode: null,
  };
}

/**
 * Validate and update an existing shopping-list item's quantity & unit in place.
 * Rejects invalid edits without overwriting saved values and enforces store isolation.
 * For CUSTOM_REQUEST items, clearing both quantity and unit sets them back to null.
 */
export function updateShoppingListItemQuantity(
  items: ReadonlyArray<ShoppingListItem>,
  input: UpdateShoppingListItemInput,
): UpdateShoppingListItemResult {
  const normalizedStoreId = input.expectedStoreId?.trim();
  const targetIndex = items.findIndex(
    (entry) =>
      entry.key === input.key &&
      (!normalizedStoreId || entry.storeId === normalizedStoreId),
  );

  if (targetIndex < 0) {
    return {
      ok: false,
      item: null,
      items,
      errorCode: "ITEM_NOT_FOUND",
    };
  }

  const existing = items[targetIndex]!;
  const isClearingOptionalQty =
    existing.itemType === "CUSTOM_REQUEST" &&
    input.quantityText.trim().length === 0 &&
    input.unitText.trim().length === 0;

  if (existing.itemType === "CUSTOM_REQUEST" && isClearingOptionalQty) {
    const updatedCustomItem: ShoppingListCustomRequestItem = {
      ...existing,
      quantityValue: null,
      quantityText: null,
      unitLabel: null,
      updatedAt: input.timestamp ?? new Date().toISOString(),
    };
    return {
      ok: true,
      item: updatedCustomItem,
      items: items.map((entry, idx) => (idx === targetIndex ? updatedCustomItem : entry)),
      errorCode: null,
    };
  }

  const validation = validateProductQuantityDraft({
    quantityText: input.quantityText,
    unitText: input.unitText,
  });

  if (!validation.isValid || validation.quantityValue === null) {
    const code = validation.quantityErrorCode ?? validation.unitErrorCode ?? "EMPTY_QUANTITY";
    return {
      ok: false,
      item: null,
      items,
      errorCode: code,
    };
  }

  const updatedItem: ShoppingListItem = {
    ...existing,
    quantityValue: validation.quantityValue,
    quantityText: validation.preservedQuantityText ?? input.quantityText,
    unitLabel: validation.preservedUnitText ?? input.unitText,
    updatedAt: input.timestamp ?? new Date().toISOString(),
  };

  return {
    ok: true,
    item: updatedItem,
    items: items.map((entry, idx) => (idx === targetIndex ? updatedItem : entry)),
    errorCode: null,
  };
}

/**
 * Remove a store-isolated shopping-list item without touching other stores or items.
 */
export function removeShoppingListItem(
  items: ReadonlyArray<ShoppingListItem>,
  input: RemoveShoppingListItemInput,
): RemoveShoppingListItemResult {
  const normalizedStoreId = input.expectedStoreId?.trim();
  const targetIndex = items.findIndex(
    (entry) =>
      entry.key === input.key &&
      (!normalizedStoreId || entry.storeId === normalizedStoreId),
  );

  if (targetIndex < 0) {
    return {
      ok: false,
      removedItem: null,
      items,
      errorCode: "ITEM_NOT_FOUND",
    };
  }

  const removedItem = items[targetIndex]!;
  return {
    ok: true,
    removedItem,
    items: items.filter((_, idx) => idx !== targetIndex),
    errorCode: null,
  };
}

/**
 * Remove a deleted product/item key cleanly from draft or feedback records so stale state never remains.
 */
export function removeKeyFromRecord<T>(
  record: Readonly<Record<string, T>>,
  keyToRemove: string,
): Record<string, T> {
  if (!(keyToRemove in record)) {
    return { ...record };
  }
  const next: Record<string, T> = {};
  for (const [k, value] of Object.entries(record)) {
    if (k !== keyToRemove) {
      next[k] = value;
    }
  }
  return next;
}
