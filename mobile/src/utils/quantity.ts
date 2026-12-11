/**
 * Approved Q-07 standard units suggested across customer product selection flows.
 * Customers remain free to enter any custom unit up to 30 characters.
 */
export const APPROVED_STANDARD_UNITS = [
  "kg",
  "gram",
  "litre",
  "ml",
  "packet",
  "piece",
  "dozen",
  "bottle",
  "box",
  "bundle",
] as const;

export type ApprovedStandardUnit = (typeof APPROVED_STANDARD_UNITS)[number];

export const MAX_UNIT_LABEL_LENGTH = 30;
export const MAX_QUANTITY_VALUE = 9999999.999;

const POSITIVE_DECIMAL_PATTERN = /^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/;

export type QuantityErrorCode = "EMPTY_QUANTITY" | "INVALID_QUANTITY";
export type UnitErrorCode = "EMPTY_UNIT" | "UNIT_TOO_LONG";

export interface ProductQuantityDraft {
  readonly quantityText: string;
  readonly unitText: string;
  readonly quantityTouched: boolean;
  readonly unitTouched: boolean;
}

export interface ProductQuantityValidationResult {
  readonly isValid: boolean;
  readonly quantityErrorCode: QuantityErrorCode | null;
  readonly unitErrorCode: UnitErrorCode | null;
  readonly quantityValue: number | null;
  readonly preservedQuantityText: string | null;
  readonly preservedUnitText: string | null;
}

/**
 * Create a clean per-product quantity/unit draft without altering optional suggested unit casing.
 */
export function createInitialProductQuantityDraft(
  defaultUnit?: string | null,
): ProductQuantityDraft {
  return {
    quantityText: "",
    unitText: defaultUnit ?? "",
    quantityTouched: false,
    unitTouched: false,
  };
}

/**
 * Retrieve the isolated draft for a product, or an initial untouched draft if none exists.
 */
export function getProductQuantityDraft(
  drafts: Readonly<Record<string, ProductQuantityDraft>>,
  productId: string,
  defaultUnit?: string | null,
): ProductQuantityDraft {
  return drafts[productId] ?? createInitialProductQuantityDraft(defaultUnit);
}

/**
 * Immutably update quantity or unit for a single product without affecting other products.
 */
export function updateProductQuantityDraft(
  drafts: Readonly<Record<string, ProductQuantityDraft>>,
  productId: string,
  patch: {
    readonly quantityText?: string;
    readonly unitText?: string;
    readonly quantityTouched?: boolean;
    readonly unitTouched?: boolean;
  },
  defaultUnit?: string | null,
): Record<string, ProductQuantityDraft> {
  const existing = getProductQuantityDraft(drafts, productId, defaultUnit);
  return {
    ...drafts,
    [productId]: {
      quantityText: patch.quantityText !== undefined ? patch.quantityText : existing.quantityText,
      unitText: patch.unitText !== undefined ? patch.unitText : existing.unitText,
      quantityTouched:
        patch.quantityTouched !== undefined
          ? patch.quantityTouched
          : patch.quantityText !== undefined
            ? true
            : existing.quantityTouched,
      unitTouched:
        patch.unitTouched !== undefined
          ? patch.unitTouched
          : patch.unitText !== undefined
            ? true
            : existing.unitTouched,
    },
  };
}

/**
 * Validate manual quantity and unit input while preserving the customer's exact entered text.
 * Rejects empty/whitespace-only entries, non-positive numbers, and units longer than 30 chars.
 */
export function validateProductQuantityDraft(
  draft: Pick<ProductQuantityDraft, "quantityText" | "unitText">,
): ProductQuantityValidationResult {
  const trimmedQuantity = draft.quantityText.trim();
  const trimmedUnit = draft.unitText.trim();

  let quantityErrorCode: QuantityErrorCode | null = null;
  let parsedQuantity: number | null = null;

  if (trimmedQuantity.length === 0) {
    quantityErrorCode = "EMPTY_QUANTITY";
  } else if (!POSITIVE_DECIMAL_PATTERN.test(trimmedQuantity)) {
    quantityErrorCode = "INVALID_QUANTITY";
  } else {
    const candidate = Number(trimmedQuantity);
    if (!Number.isFinite(candidate) || candidate <= 0 || candidate > MAX_QUANTITY_VALUE) {
      quantityErrorCode = "INVALID_QUANTITY";
    } else {
      parsedQuantity = candidate;
    }
  }

  let unitErrorCode: UnitErrorCode | null = null;
  if (trimmedUnit.length === 0) {
    unitErrorCode = "EMPTY_UNIT";
  } else if (trimmedUnit.length > MAX_UNIT_LABEL_LENGTH) {
    unitErrorCode = "UNIT_TOO_LONG";
  }

  const isValid = quantityErrorCode === null && unitErrorCode === null && parsedQuantity !== null;

  return {
    isValid,
    quantityErrorCode,
    unitErrorCode,
    quantityValue: isValid ? parsedQuantity : null,
    preservedQuantityText: isValid ? draft.quantityText : null,
    preservedUnitText: isValid ? draft.unitText : null,
  };
}
