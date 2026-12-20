import {
  MAX_MONETARY_PAISE,
  formatPaiseToDecimal,
  formatPaiseToInr,
  parseMonetaryStringToPaise,
  validateUpiReferenceInput,
} from "./money";
import type { WalkinBillLineItem } from "./walkinBillItems";

const LEADING_QUANTITY_RE = /^(\d+(?:\.\d{1,3})?)(?:\s+(.*))?$/;
const STRICT_NUMBER_FORMAT_RE = /^\d+(?:\.\d+)?$/;
const TOO_MANY_DECIMALS_RE = /^\d+\.\d{3,}$/;

export type WalkinLineAmountErrorCode =
  | "required"
  | "negative"
  | "tooManyDecimals"
  | "invalid"
  | "nonPositive"
  | "tooLarge";

export type WalkinLineAmountValidationResult =
  | {
      readonly valid: true;
      readonly paise: bigint;
      readonly decimalString: string;
      readonly formattedInr: string;
    }
  | {
      readonly valid: false;
      readonly errorCode: WalkinLineAmountErrorCode;
    };

export interface ParsedWalkinInvoiceQuantity {
  readonly fulfilledQty: string;
  readonly unitLabel: string;
}

export interface WalkinBillSummarySnapshot {
  readonly itemValidations: Readonly<Record<string, WalkinLineAmountValidationResult>>;
  readonly totalPaise: bigint;
  readonly totalDecimal: string;
  readonly formattedTotalInr: string;
  readonly pricedCount: number;
  readonly totalItemCount: number;
  readonly allItemsPriced: boolean;
}

export interface WalkinBillInvoiceItemPayload {
  readonly item_type: "CATALOG" | "WALKIN_ADHOC";
  readonly product_id: string | null;
  readonly description_en: string;
  readonly description_hi: string | null;
  readonly fulfilled_qty: string;
  readonly unit_label: string;
  readonly line_amount: string;
}

export type WalkinPaymentModeChoice = "CASH" | "UPI_CLAIM" | "NONE";

export type WalkinPaymentValidationErrorCode =
  | "emptyBill"
  | "incompleteLineAmounts"
  | "anonymousUpiNotAllowed"
  | "anonymousFullCashRequired"
  | "storeUpiNotConfigured"
  | "amountRequired"
  | "amountNegative"
  | "amountTooManyDecimals"
  | "amountInvalid"
  | "amountNonPositive"
  | "amountTooLarge"
  | "amountExceedsTotal"
  | "invalidUpiReference";

export type WalkinPaymentValidationResult =
  | {
      readonly valid: true;
      readonly mode: WalkinPaymentModeChoice;
      readonly paidOrClaimedPaise: bigint;
      readonly paidOrClaimedDecimal: string;
      readonly remainingUdhaarPaise: bigint;
      readonly remainingUdhaarDecimal: string;
      readonly normalizedUpiReference: string | null;
      readonly normalizedCashNotes: string | null;
    }
  | {
      readonly valid: false;
      readonly errorCode: WalkinPaymentValidationErrorCode;
    };

/**
 * Parse a free-form walk-in quantity label (e.g. "2 kg", "500 gram", "half dozen")
 * into backend-compatible decimal fulfilled_qty and unit_label (max 30 chars).
 */
export function parseWalkinQuantityForInvoice(
  quantityText: string,
  defaultUnit?: string | null,
): ParsedWalkinInvoiceQuantity {
  const collapsed = quantityText.trim().replace(/\s+/g, " ");
  const fallbackUnit = (defaultUnit ?? "").trim().replace(/\s+/g, " ").slice(0, 30) || "unit";
  if (!collapsed) {
    return { fulfilledQty: "1.000", unitLabel: fallbackUnit };
  }

  const match = LEADING_QUANTITY_RE.exec(collapsed);
  if (match && match[1]) {
    const qtyNum = Number(match[1]);
    if (Number.isFinite(qtyNum) && qtyNum > 0) {
      const [intPart = "1", fracPart = ""] = match[1].split(".");
      const normalizedQty = `${intPart}.${fracPart.padEnd(3, "0").slice(0, 3)}`;
      const restUnit = (match[2] ?? "").trim().slice(0, 30);
      return {
        fulfilledQty: normalizedQty,
        unitLabel: restUnit.length > 0 ? restUnit : fallbackUnit,
      };
    }
  }

  // Free-form non-numeric quantity strings (e.g. "half dozen", "1 box" handled above)
  return {
    fulfilledQty: "1.000",
    unitLabel: collapsed.slice(0, 30),
  };
}

/**
 * Validate a manually entered final line amount using exact BigInt paise arithmetic.
 */
export function validateWalkinLineAmountDraft(
  rawText: string,
): WalkinLineAmountValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { valid: false, errorCode: "required" };
  }
  if (trimmed.startsWith("-")) {
    return { valid: false, errorCode: "negative" };
  }
  if (TOO_MANY_DECIMALS_RE.test(trimmed)) {
    return { valid: false, errorCode: "tooManyDecimals" };
  }
  if (!STRICT_NUMBER_FORMAT_RE.test(trimmed)) {
    return { valid: false, errorCode: "invalid" };
  }
  const paise = parseMonetaryStringToPaise(trimmed);
  if (paise === null) {
    return { valid: false, errorCode: "tooLarge" };
  }
  if (paise <= 0n) {
    return { valid: false, errorCode: "nonPositive" };
  }
  return {
    valid: true,
    paise,
    decimalString: formatPaiseToDecimal(paise),
    formattedInr: formatPaiseToInr(paise),
  };
}

/**
 * Sum all validated manually entered line amounts without touching product reference prices.
 */
export function calculateWalkinBillSummary(
  items: ReadonlyArray<WalkinBillLineItem>,
  lineAmountDraftsByKey: Readonly<Record<string, string>>,
): WalkinBillSummarySnapshot {
  const validations: Record<string, WalkinLineAmountValidationResult> = {};
  let totalPaise = 0n;
  let pricedCount = 0;

  for (const item of items) {
    const raw = lineAmountDraftsByKey[item.key] ?? "";
    const result = validateWalkinLineAmountDraft(raw);
    validations[item.key] = result;
    if (result.valid) {
      if (totalPaise + result.paise <= MAX_MONETARY_PAISE) {
        totalPaise += result.paise;
      } else {
        totalPaise = MAX_MONETARY_PAISE;
      }
      pricedCount += 1;
    }
  }

  return {
    itemValidations: validations,
    totalPaise,
    totalDecimal: formatPaiseToDecimal(totalPaise),
    formattedTotalInr: formatPaiseToInr(totalPaise),
    pricedCount,
    totalItemCount: items.length,
    allItemsPriced: items.length > 0 && pricedCount === items.length,
  };
}

/**
 * Convert mobile bill items and validated manual line amounts into the backend API item payload.
 */
export function buildWalkinInvoiceRequestItems(
  items: ReadonlyArray<WalkinBillLineItem>,
  lineAmountDraftsByKey: Readonly<Record<string, string>>,
): WalkinBillInvoiceItemPayload[] | null {
  if (items.length === 0) {
    return null;
  }
  const result: WalkinBillInvoiceItemPayload[] = [];
  for (const item of items) {
    const validation = validateWalkinLineAmountDraft(lineAmountDraftsByKey[item.key] ?? "");
    if (!validation.valid) {
      return null;
    }
    if (item.itemType === "CATALOG") {
      const parsedQty = parseWalkinQuantityForInvoice(item.quantityText, item.defaultUnit);
      result.push({
        item_type: "CATALOG",
        product_id: item.productId,
        description_en: item.nameEn.trim().slice(0, 255),
        description_hi: item.nameHi ? item.nameHi.trim().slice(0, 255) : null,
        fulfilled_qty: parsedQty.fulfilledQty,
        unit_label: parsedQty.unitLabel,
        line_amount: validation.decimalString,
      });
    } else {
      const parsedQty = parseWalkinQuantityForInvoice(item.quantityText, "unit");
      result.push({
        item_type: "WALKIN_ADHOC",
        product_id: null,
        description_en: item.customProductName.trim().slice(0, 255),
        description_hi: null,
        fulfilled_qty: parsedQty.fulfilledQty,
        unit_label: parsedQty.unitLabel,
        line_amount: validation.decimalString,
      });
    }
  }
  return result;
}

function mapAmountErrorCode(
  code: WalkinLineAmountErrorCode,
): WalkinPaymentValidationErrorCode {
  switch (code) {
    case "required":
      return "amountRequired";
    case "negative":
      return "amountNegative";
    case "tooManyDecimals":
      return "amountTooManyDecimals";
    case "nonPositive":
      return "amountNonPositive";
    case "tooLarge":
      return "amountTooLarge";
    case "invalid":
    default:
      return "amountInvalid";
  }
}

/**
 * Validate walk-in initial payment rules cleanly against anonymous vs registered customer rules.
 */
export function validateWalkinPaymentSelection(options: {
  readonly customerMode: "ANONYMOUS_WALKIN" | "REGISTERED";
  readonly billSummary: WalkinBillSummarySnapshot;
  readonly paymentMode: WalkinPaymentModeChoice;
  readonly cashAmountText: string;
  readonly cashNotes: string;
  readonly upiAmountText: string;
  readonly upiReference: string;
  readonly storeUpiId: string | null;
}): WalkinPaymentValidationResult {
  if (options.billSummary.totalItemCount === 0) {
    return { valid: false, errorCode: "emptyBill" };
  }
  if (!options.billSummary.allItemsPriced || options.billSummary.totalPaise <= 0n) {
    return { valid: false, errorCode: "incompleteLineAmounts" };
  }

  const totalPaise = options.billSummary.totalPaise;

  if (options.customerMode === "ANONYMOUS_WALKIN") {
    if (options.paymentMode === "UPI_CLAIM") {
      return { valid: false, errorCode: "anonymousUpiNotAllowed" };
    }
    if (options.paymentMode === "NONE") {
      return { valid: false, errorCode: "anonymousFullCashRequired" };
    }
    const cashVal = validateWalkinLineAmountDraft(options.cashAmountText);
    if (!cashVal.valid) {
      return { valid: false, errorCode: mapAmountErrorCode(cashVal.errorCode) };
    }
    if (cashVal.paise !== totalPaise) {
      return { valid: false, errorCode: "anonymousFullCashRequired" };
    }
    const cleanedNotes = options.cashNotes.trim().replace(/\s+/g, " ");
    return {
      valid: true,
      mode: "CASH",
      paidOrClaimedPaise: totalPaise,
      paidOrClaimedDecimal: formatPaiseToDecimal(totalPaise),
      remainingUdhaarPaise: 0n,
      remainingUdhaarDecimal: "0.00",
      normalizedUpiReference: null,
      normalizedCashNotes: cleanedNotes.length > 0 ? cleanedNotes.slice(0, 100) : null,
    };
  }

  // REGISTERED customer
  if (options.paymentMode === "NONE") {
    return {
      valid: true,
      mode: "NONE",
      paidOrClaimedPaise: 0n,
      paidOrClaimedDecimal: "0.00",
      remainingUdhaarPaise: totalPaise,
      remainingUdhaarDecimal: formatPaiseToDecimal(totalPaise),
      normalizedUpiReference: null,
      normalizedCashNotes: null,
    };
  }

  if (options.paymentMode === "CASH") {
    const cashVal = validateWalkinLineAmountDraft(options.cashAmountText);
    if (!cashVal.valid) {
      return { valid: false, errorCode: mapAmountErrorCode(cashVal.errorCode) };
    }
    if (cashVal.paise > totalPaise) {
      return { valid: false, errorCode: "amountExceedsTotal" };
    }
    const remaining = totalPaise - cashVal.paise;
    const cleanedNotes = options.cashNotes.trim().replace(/\s+/g, " ");
    return {
      valid: true,
      mode: "CASH",
      paidOrClaimedPaise: cashVal.paise,
      paidOrClaimedDecimal: cashVal.decimalString,
      remainingUdhaarPaise: remaining,
      remainingUdhaarDecimal: formatPaiseToDecimal(remaining),
      normalizedUpiReference: null,
      normalizedCashNotes: cleanedNotes.length > 0 ? cleanedNotes.slice(0, 100) : null,
    };
  }

  // Direct UPI claim
  const cleanStoreUpi = (options.storeUpiId ?? "").trim();
  if (!cleanStoreUpi) {
    return { valid: false, errorCode: "storeUpiNotConfigured" };
  }
  const upiVal = validateWalkinLineAmountDraft(options.upiAmountText);
  if (!upiVal.valid) {
    return { valid: false, errorCode: mapAmountErrorCode(upiVal.errorCode) };
  }
  if (upiVal.paise > totalPaise) {
    return { valid: false, errorCode: "amountExceedsTotal" };
  }
  const refCheck = validateUpiReferenceInput(options.upiReference, false);
  if (!refCheck.valid) {
    return { valid: false, errorCode: "invalidUpiReference" };
  }
  // Pending UPI claim has NOT yet settled Udhaar until shopkeeper verifies receipt.
  return {
    valid: true,
    mode: "UPI_CLAIM",
    paidOrClaimedPaise: upiVal.paise,
    paidOrClaimedDecimal: upiVal.decimalString,
    remainingUdhaarPaise: totalPaise,
    remainingUdhaarDecimal: formatPaiseToDecimal(totalPaise),
    normalizedUpiReference: refCheck.normalized,
    normalizedCashNotes: null,
  };
}

/**
 * Construct a standard Direct UPI deep link for in-shop counter scan or payment verification.
 */
export function buildWalkinUpiUri(options: {
  readonly storeUpiId: string;
  readonly storeName: string;
  readonly amountDecimal: string;
  readonly invoiceNumber?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set("pa", options.storeUpiId.trim());
  params.set("pn", options.storeName.trim() || "Smart Kirana");
  params.set("am", options.amountDecimal.trim());
  params.set("cu", "INR");
  if (options.invoiceNumber && options.invoiceNumber.trim().length > 0) {
    params.set("tn", `Smart Kirana ${options.invoiceNumber.trim()}`);
  }
  return `upi://pay?${params.toString()}`;
}
