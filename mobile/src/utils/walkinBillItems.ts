import { APPROVED_STANDARD_UNITS } from "@/utils/quantity";
import {
  MAX_CUSTOM_PRODUCT_NAME_LENGTH,
  MAX_CUSTOM_REQUEST_NOTES_LENGTH,
  buildCatalogListItemKey,
  buildCustomRequestListItemKey,
} from "@/utils/shoppingList";

export const MAX_WALKIN_QUANTITY_TEXT_LENGTH = 50;

export type WalkinQuantityErrorCode =
  | "EMPTY_QUANTITY"
  | "INVALID_QUANTITY"
  | "QUANTITY_TOO_LONG";

export type WalkinBillItemErrorCode =
  | WalkinQuantityErrorCode
  | "PRODUCT_INACTIVE"
  | "INVALID_PRODUCT"
  | "EMPTY_CUSTOM_NAME"
  | "CUSTOM_NAME_TOO_LONG"
  | "NOTES_TOO_LONG"
  | "ITEM_NOT_FOUND";

export interface WalkinQuantityValidationResult {
  readonly isValid: boolean;
  readonly errorCode: WalkinQuantityErrorCode | null;
  readonly normalizedQuantityText: string | null;
}

export interface WalkinBillCatalogItem {
  readonly key: string;
  readonly itemType: "CATALOG";
  readonly storeId: string;
  readonly productId: string;
  readonly nameEn: string;
  readonly nameHi: string | null;
  readonly categoryId: string;
  readonly categoryNameEn: string;
  readonly categoryNameHi: string | null;
  readonly defaultUnit: string;
  readonly quantityText: string;
  readonly updatedAt: string;
}

export interface WalkinBillCustomItem {
  readonly key: string;
  readonly itemType: "CUSTOM_REQUEST";
  readonly storeId: string;
  readonly productId: null;
  readonly customProductName: string;
  readonly quantityText: string;
  readonly notes: string | null;
  readonly updatedAt: string;
}

export type WalkinBillLineItem = WalkinBillCatalogItem | WalkinBillCustomItem;

export interface AddWalkinCatalogProductInput {
  readonly storeId: string;
  readonly productId: string;
  readonly nameEn: string;
  readonly nameHi: string | null;
  readonly categoryId: string;
  readonly categoryNameEn: string;
  readonly categoryNameHi: string | null;
  readonly defaultUnit: string;
  readonly isActive: boolean;
  readonly quantityText: string;
  readonly timestamp?: string;
}

export interface AddWalkinCustomItemInput {
  readonly storeId: string;
  readonly customProductName: string;
  readonly quantityText: string;
  readonly notes?: string | null;
  readonly timestamp?: string;
}

export type AddWalkinCatalogItemResult =
  | {
      readonly ok: true;
      readonly outcome: "added" | "updated";
      readonly item: WalkinBillCatalogItem;
      readonly items: ReadonlyArray<WalkinBillLineItem>;
      readonly errorCode: null;
    }
  | {
      readonly ok: false;
      readonly outcome: null;
      readonly item: null;
      readonly items: ReadonlyArray<WalkinBillLineItem>;
      readonly errorCode: WalkinBillItemErrorCode;
    };

export type AddWalkinCustomItemResult =
  | {
      readonly ok: true;
      readonly outcome: "added" | "updated";
      readonly item: WalkinBillCustomItem;
      readonly items: ReadonlyArray<WalkinBillLineItem>;
      readonly errorCode: null;
    }
  | {
      readonly ok: false;
      readonly outcome: null;
      readonly item: null;
      readonly items: ReadonlyArray<WalkinBillLineItem>;
      readonly errorCode: WalkinBillItemErrorCode;
    };

export type UpdateWalkinBillItemResult =
  | {
      readonly ok: true;
      readonly item: WalkinBillLineItem;
      readonly items: ReadonlyArray<WalkinBillLineItem>;
      readonly errorCode: null;
    }
  | {
      readonly ok: false;
      readonly item: null;
      readonly items: ReadonlyArray<WalkinBillLineItem>;
      readonly errorCode: WalkinBillItemErrorCode;
    };

const ALPHANUMERIC_UNICODE_RE = /[\p{L}\p{N}]/u;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
const LEADING_NUMBER_RE = /^([-+]?\d+(?:\.\d+)?)(?=\s|$)/;

/**
 * Validate free-form walk-in counter quantity strings (e.g. "5 kg", "500 gram", "half dozen").
 * Trims extra whitespace, preserves user intent, and rejects empty, zero/negative, or oversized input.
 */
export function validateWalkinQuantityText(raw: string): WalkinQuantityValidationResult {
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (collapsed.length === 0) {
    return {
      isValid: false,
      errorCode: "EMPTY_QUANTITY",
      normalizedQuantityText: null,
    };
  }
  if (collapsed.length > MAX_WALKIN_QUANTITY_TEXT_LENGTH) {
    return {
      isValid: false,
      errorCode: "QUANTITY_TOO_LONG",
      normalizedQuantityText: null,
    };
  }
  if (CONTROL_CHARS_RE.test(collapsed) || !ALPHANUMERIC_UNICODE_RE.test(collapsed)) {
    return {
      isValid: false,
      errorCode: "INVALID_QUANTITY",
      normalizedQuantityText: null,
    };
  }
  if (collapsed.startsWith("-")) {
    return {
      isValid: false,
      errorCode: "INVALID_QUANTITY",
      normalizedQuantityText: null,
    };
  }
  const leadingMatch = collapsed.match(LEADING_NUMBER_RE);
  if (leadingMatch && leadingMatch[1]) {
    const val = Number(leadingMatch[1]);
    if (!Number.isFinite(val) || val <= 0) {
      return {
        isValid: false,
        errorCode: "INVALID_QUANTITY",
        normalizedQuantityText: null,
      };
    }
  }
  return {
    isValid: true,
    errorCode: null,
    normalizedQuantityText: collapsed,
  };
}

/**
 * Helper to apply or swap one of the 10 approved Q-07 standard units into free-form quantity text.
 */
export function applyStandardUnitToQuantityText(
  currentText: string,
  unit: string,
): string {
  const cleanUnit = unit.trim();
  const collapsed = currentText.trim().replace(/\s+/g, " ");
  if (!collapsed) {
    return `1 ${cleanUnit}`;
  }
  const tokens = collapsed.split(" ");
  const lastToken = tokens[tokens.length - 1]?.toLowerCase() ?? "";
  const approvedLower = new Set<string>(APPROVED_STANDARD_UNITS.map((u) => u.toLowerCase()));
  if (
    tokens.length >= 2 &&
    (approvedLower.has(lastToken) || approvedLower.has(lastToken.replace(/s$/, "")))
  ) {
    return [...tokens.slice(0, -1), cleanUnit].join(" ");
  }
  return `${collapsed} ${cleanUnit}`;
}

export function getWalkinBillItemsForStore(
  items: ReadonlyArray<WalkinBillLineItem>,
  storeId?: string | null,
): ReadonlyArray<WalkinBillLineItem> {
  if (!storeId || storeId.trim().length === 0) {
    return [];
  }
  const normalizedStore = storeId.trim();
  return items.filter((item) => item.storeId === normalizedStore);
}

export function addCatalogProductToWalkinBill(
  existingItems: ReadonlyArray<WalkinBillLineItem>,
  input: AddWalkinCatalogProductInput,
): AddWalkinCatalogItemResult {
  const storeId = input.storeId.trim();
  const productId = input.productId.trim();
  const nameEn = input.nameEn.trim();
  if (!storeId || !productId || !nameEn) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items: existingItems,
      errorCode: "INVALID_PRODUCT",
    };
  }
  if (!input.isActive) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items: existingItems,
      errorCode: "PRODUCT_INACTIVE",
    };
  }
  const qtyValidation = validateWalkinQuantityText(input.quantityText);
  if (!qtyValidation.isValid || qtyValidation.normalizedQuantityText === null) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items: existingItems,
      errorCode: qtyValidation.errorCode ?? "INVALID_QUANTITY",
    };
  }

  const key = buildCatalogListItemKey(storeId, productId);
  const nowIso = input.timestamp ?? new Date().toISOString();
  const nextItem: WalkinBillCatalogItem = {
    key,
    itemType: "CATALOG",
    storeId,
    productId,
    nameEn,
    nameHi: input.nameHi?.trim() || null,
    categoryId: input.categoryId.trim(),
    categoryNameEn: input.categoryNameEn.trim(),
    categoryNameHi: input.categoryNameHi?.trim() || null,
    defaultUnit: input.defaultUnit.trim(),
    quantityText: qtyValidation.normalizedQuantityText,
    updatedAt: nowIso,
  };

  const existingIndex = existingItems.findIndex(
    (entry) => entry.itemType === "CATALOG" && entry.key === key,
  );
  if (existingIndex >= 0) {
    const nextItems = existingItems.map((entry, idx) =>
      idx === existingIndex ? nextItem : entry,
    );
    return {
      ok: true,
      outcome: "updated",
      item: nextItem,
      items: nextItems,
      errorCode: null,
    };
  }

  return {
    ok: true,
    outcome: "added",
    item: nextItem,
    items: [...existingItems, nextItem],
    errorCode: null,
  };
}

export function addCustomItemToWalkinBill(
  existingItems: ReadonlyArray<WalkinBillLineItem>,
  input: AddWalkinCustomItemInput,
): AddWalkinCustomItemResult {
  const storeId = input.storeId.trim();
  const cleanedName = input.customProductName.trim().replace(/\s+/g, " ");
  if (!cleanedName) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items: existingItems,
      errorCode: "EMPTY_CUSTOM_NAME",
    };
  }
  if (cleanedName.length > MAX_CUSTOM_PRODUCT_NAME_LENGTH) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items: existingItems,
      errorCode: "CUSTOM_NAME_TOO_LONG",
    };
  }
  const qtyValidation = validateWalkinQuantityText(input.quantityText);
  if (!qtyValidation.isValid || qtyValidation.normalizedQuantityText === null) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items: existingItems,
      errorCode: qtyValidation.errorCode ?? "INVALID_QUANTITY",
    };
  }
  const cleanedNotes = input.notes?.trim() ?? "";
  if (cleanedNotes.length > MAX_CUSTOM_REQUEST_NOTES_LENGTH) {
    return {
      ok: false,
      outcome: null,
      item: null,
      items: existingItems,
      errorCode: "NOTES_TOO_LONG",
    };
  }

  const key = buildCustomRequestListItemKey(
    storeId,
    cleanedName.toLowerCase(),
  );
  const nowIso = input.timestamp ?? new Date().toISOString();
  const nextItem: WalkinBillCustomItem = {
    key,
    itemType: "CUSTOM_REQUEST",
    storeId,
    productId: null,
    customProductName: cleanedName,
    quantityText: qtyValidation.normalizedQuantityText,
    notes: cleanedNotes.length > 0 ? cleanedNotes : null,
    updatedAt: nowIso,
  };

  const existingIndex = existingItems.findIndex(
    (entry) => entry.itemType === "CUSTOM_REQUEST" && entry.key === key,
  );
  if (existingIndex >= 0) {
    const nextItems = existingItems.map((entry, idx) =>
      idx === existingIndex ? nextItem : entry,
    );
    return {
      ok: true,
      outcome: "updated",
      item: nextItem,
      items: nextItems,
      errorCode: null,
    };
  }

  return {
    ok: true,
    outcome: "added",
    item: nextItem,
    items: [...existingItems, nextItem],
    errorCode: null,
  };
}

export function updateWalkinBillItemQuantity(
  existingItems: ReadonlyArray<WalkinBillLineItem>,
  input: {
    readonly key: string;
    readonly expectedStoreId?: string;
    readonly quantityText: string;
    readonly timestamp?: string;
  },
): UpdateWalkinBillItemResult {
  const index = existingItems.findIndex(
    (item) =>
      item.key === input.key &&
      (!input.expectedStoreId || item.storeId === input.expectedStoreId),
  );
  if (index < 0) {
    return {
      ok: false,
      item: null,
      items: existingItems,
      errorCode: "ITEM_NOT_FOUND",
    };
  }
  const qtyValidation = validateWalkinQuantityText(input.quantityText);
  if (!qtyValidation.isValid || qtyValidation.normalizedQuantityText === null) {
    return {
      ok: false,
      item: null,
      items: existingItems,
      errorCode: qtyValidation.errorCode ?? "INVALID_QUANTITY",
    };
  }

  const target = existingItems[index]!;
  const updated: WalkinBillLineItem = {
    ...target,
    quantityText: qtyValidation.normalizedQuantityText,
    updatedAt: input.timestamp ?? new Date().toISOString(),
  };
  const nextItems = existingItems.map((item, idx) => (idx === index ? updated : item));
  return {
    ok: true,
    item: updated,
    items: nextItems,
    errorCode: null,
  };
}

export function removeWalkinBillItem(
  existingItems: ReadonlyArray<WalkinBillLineItem>,
  input: { readonly key: string; readonly expectedStoreId?: string },
): ReadonlyArray<WalkinBillLineItem> {
  return existingItems.filter(
    (item) =>
      !(
        item.key === input.key &&
        (!input.expectedStoreId || item.storeId === input.expectedStoreId)
      ),
  );
}
