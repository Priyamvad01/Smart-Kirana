export const MAX_MONETARY_PAISE = 999999999999n;

const STRICT_MONETARY_RE = /^(\d+)(?:\.(\d{1,2}))?$/;
const TOO_MANY_DECIMALS_RE = /^\d+\.\d{3,}$/;

export type CustomerPaymentAmountErrorCode =
  | "required"
  | "negative"
  | "nonPositive"
  | "tooManyDecimals"
  | "invalid"
  | "tooLarge"
  | "exceedsOutstanding"
  | "partialNotAllowed"
  | "unreliableBalance"
  | "noOutstandingBalance";

export type CustomerPaymentAmountValidationResult =
  | {
      readonly valid: true;
      readonly amountPaise: bigint;
      readonly amountDecimal: string;
      readonly formattedInr: string;
      readonly paymentModeType: "FULL" | "PARTIAL";
      readonly remainingAfterPaise: bigint;
      readonly remainingAfterDecimal: string;
      readonly remainingAfterInr: string;
    }
  | {
      readonly valid: false;
      readonly errorCode: CustomerPaymentAmountErrorCode;
    };

/**
 * Parse a clean 2-decimal monetary string into exact integer paise (BigInt)
 * without JavaScript floating-point arithmetic.
 */
export function parseMonetaryStringToPaise(raw: unknown): bigint | null {
  let candidate: string;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) {
      return null;
    }
    candidate = raw.toFixed(2);
  } else if (typeof raw === "string") {
    candidate = raw.trim();
  } else {
    return null;
  }

  const match = STRICT_MONETARY_RE.exec(candidate);
  if (!match || !match[1]) {
    return null;
  }

  const rupees = BigInt(match[1]);
  const paisePart = BigInt((match[2] ?? "").padEnd(2, "0"));
  const totalPaise = rupees * 100n + paisePart;
  if (totalPaise > MAX_MONETARY_PAISE) {
    return null;
  }
  return totalPaise;
}

/**
 * Normalize an authoritative monetary string into a canonical "0.00" string using BigInt paise.
 */
export function normalizeMonetaryDecimalString(raw: unknown): string | null {
  const paise = parseMonetaryStringToPaise(raw);
  if (paise === null) {
    return null;
  }
  return formatPaiseToDecimal(paise);
}

/**
 * Convert non-negative integer paise (BigInt) into a canonical 2-decimal string (e.g. "125.50").
 */
export function formatPaiseToDecimal(paise: bigint): string {
  const safe = paise < 0n ? 0n : paise;
  const rupees = safe / 100n;
  const cents = safe % 100n;
  return `${rupees.toString()}.${cents.toString().padStart(2, "0")}`;
}

/**
 * Apply Indian digit grouping (1,23,456) strictly via string operations (zero float conversion).
 */
function groupIndianDigits(intStr: string): string {
  const cleaned = intStr.replace(/^0+(?=\d)/, "") || "0";
  if (cleaned.length <= 3) {
    return cleaned;
  }
  const lastThree = cleaned.slice(-3);
  const leading = cleaned.slice(0, -3);
  const groupedLeading = leading.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${groupedLeading},${lastThree}`;
}

/**
 * Format non-negative integer paise (BigInt) into Indian Rupee display (e.g. "₹1,250.50").
 */
export function formatPaiseToInr(paise: bigint): string {
  const safe = paise < 0n ? 0n : paise;
  const rupeesStr = (safe / 100n).toString();
  const centsStr = (safe % 100n).toString().padStart(2, "0");
  return `₹${groupIndianDigits(rupeesStr)}.${centsStr}`;
}

/**
 * Safely format a decimal INR string into "₹..." without using JavaScript floating-point math.
 */
export function formatCustomerInrCurrency(raw: unknown): string | null {
  const paise = parseMonetaryStringToPaise(raw);
  if (paise === null) {
    return null;
  }
  return formatPaiseToInr(paise);
}

export interface ValidateCustomerPaymentAmountOptions {
  readonly outstandingAmount: string | null;
  readonly paymentSummaryReliable: boolean;
  readonly allowsPartialPayment: boolean;
}

/**
 * Validate a customer's payment amount using exact BigInt paise arithmetic against
 * the backend-confirmed outstanding balance.
 */
export function validateCustomerPaymentAmountInput(
  rawInput: string,
  options: ValidateCustomerPaymentAmountOptions,
): CustomerPaymentAmountValidationResult {
  if (!options.paymentSummaryReliable) {
    return { valid: false, errorCode: "unreliableBalance" };
  }

  const outstandingPaise = parseMonetaryStringToPaise(options.outstandingAmount);
  if (outstandingPaise === null || outstandingPaise <= 0n) {
    return { valid: false, errorCode: "noOutstandingBalance" };
  }

  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { valid: false, errorCode: "required" };
  }
  if (trimmed.startsWith("-")) {
    return { valid: false, errorCode: "negative" };
  }
  if (TOO_MANY_DECIMALS_RE.test(trimmed)) {
    return { valid: false, errorCode: "tooManyDecimals" };
  }

  const match = STRICT_MONETARY_RE.exec(trimmed);
  if (!match || !match[1]) {
    return { valid: false, errorCode: "invalid" };
  }

  const enteredPaise = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (enteredPaise > MAX_MONETARY_PAISE) {
    return { valid: false, errorCode: "tooLarge" };
  }
  if (enteredPaise <= 0n) {
    return { valid: false, errorCode: "nonPositive" };
  }
  if (enteredPaise > outstandingPaise) {
    return { valid: false, errorCode: "exceedsOutstanding" };
  }
  if (!options.allowsPartialPayment && enteredPaise < outstandingPaise) {
    return { valid: false, errorCode: "partialNotAllowed" };
  }

  const remainingAfterPaise = outstandingPaise - enteredPaise;
  return {
    valid: true,
    amountPaise: enteredPaise,
    amountDecimal: formatPaiseToDecimal(enteredPaise),
    formattedInr: formatPaiseToInr(enteredPaise),
    paymentModeType: enteredPaise === outstandingPaise ? "FULL" : "PARTIAL",
    remainingAfterPaise,
    remainingAfterDecimal: formatPaiseToDecimal(remainingAfterPaise),
    remainingAfterInr: formatPaiseToInr(remainingAfterPaise),
  };
}

const UPI_REF_CHARS_RE = /^[A-Za-z0-9._-]{6,64}$/;
const HAS_DIGIT_RE = /\d/;

export type UpiReferenceValidationResult =
  | { readonly valid: true; readonly normalized: string | null }
  | { readonly valid: false; readonly errorCode: "invalidUpiReference" | "requiredUpiReference" };

/**
 * Validate a UPI UTR / transaction reference without accepting spaces or plain words.
 */
export function validateUpiReferenceInput(
  rawInput: string,
  required = false,
): UpiReferenceValidationResult {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return required
      ? { valid: false, errorCode: "requiredUpiReference" }
      : { valid: true, normalized: null };
  }
  if (!UPI_REF_CHARS_RE.test(trimmed) || !HAS_DIGIT_RE.test(trimmed)) {
    return { valid: false, errorCode: "invalidUpiReference" };
  }
  return { valid: true, normalized: trimmed };
}
