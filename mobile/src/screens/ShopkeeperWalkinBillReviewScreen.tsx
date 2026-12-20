import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  AppTextInput,
  Divider,
  EmptyState,
  LoadingIndicator,
  ScreenContainer,
  SectionHeading,
  StatusBadge,
} from "@/components";
import { useWalkinBillingOptional } from "@/contexts";
import { useTranslation } from "@/hooks";
import type { ShopkeeperStackScreenProps } from "@/navigation";
import {
  createShopkeeperInvoiceUpiClaim,
  generateWalkinInvoice,
  loadShopkeeperStoreContext,
  recordShopkeeperCashPayment,
  verifyShopkeeperUpiPayment,
  type CreateShopkeeperUpiClaimOptions,
  type GenerateWalkinInvoiceOptions,
  type LoadShopkeeperStoreOptions,
  type RecordShopkeeperCashPaymentOptions,
  type ShopkeeperInvoice,
  type ShopkeeperInvoicePaymentsSummary,
  type ShopkeeperPaymentMutationResult,
  type ShopkeeperPaymentRecord,
  type ShopkeeperStoreContext,
  type ShopkeeperStoreLoadResult,
  type ShopkeeperUpiClaimResult,
  type VerifyShopkeeperUpiPaymentOptions,
  type WalkinCustomerSelection,
  type WalkinInvoiceMutationResult,
} from "@/services";
import {
  previewInvoicePdfDocument,
  shareInvoicePdfViaAndroidSheet,
  shareInvoiceSummaryTextViaSheet,
  type InvoicePdfPreviewResult,
  type InvoiceShareOutcomeResult,
  type PreviewInvoicePdfOptions,
  type ShareInvoicePdfOptions,
  type ShareInvoiceSummaryTextOptions,
} from "@/services/invoiceShareService";
import { theme, useResponsiveLayout } from "@/theme";
import {
  buildWalkinInvoiceRequestItems,
  buildWalkinUpiUri,
  calculateWalkinBillSummary,
  formatCustomerInrCurrency,
  formatInvoiceIssuedDate,
  formatPaiseToDecimal,
  getWalkinBillItemsForStore,
  parseMonetaryStringToPaise,
  parseWalkinQuantityForInvoice,
  validateCustomerPaymentAmountInput,
  validateUpiReferenceInput,
  validateWalkinPaymentSelection,
  type WalkinBillLineItem,
  type WalkinLineAmountErrorCode,
  type WalkinPaymentModeChoice,
  type WalkinPaymentValidationErrorCode,
} from "@/utils";

export type ShopkeeperWalkinBillReviewNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperWalkinBillReview">["navigation"],
  "navigate" | "goBack"
>;

export interface ShopkeeperWalkinBillReviewScreenProps {
  readonly navigation: ShopkeeperWalkinBillReviewNavigator;
  readonly route?: ShopkeeperStackScreenProps<"ShopkeeperWalkinBillReview">["route"];
  readonly expectedStoreId?: string;
  readonly selectedCustomer?: WalkinCustomerSelection | null;
  readonly initialBillItems?: ReadonlyArray<WalkinBillLineItem>;
  readonly initialLineAmounts?: Readonly<Record<string, string>>;
  readonly initialStoreState?: ShopkeeperStoreLoadResult;
  readonly initialInvoiceState?: {
    readonly invoice: ShopkeeperInvoice;
    readonly paymentSummary: ShopkeeperInvoicePaymentsSummary;
    readonly storeUpiId: string | null;
    readonly storeUpiDisplayName: string | null;
  };
  readonly loadStore?: (
    options?: LoadShopkeeperStoreOptions,
  ) => Promise<ShopkeeperStoreLoadResult>;
  readonly onGenerateInvoice?: (
    options: GenerateWalkinInvoiceOptions,
  ) => Promise<WalkinInvoiceMutationResult>;
  readonly onRecordCashPayment?: (
    options: RecordShopkeeperCashPaymentOptions,
  ) => Promise<ShopkeeperPaymentMutationResult>;
  readonly onCreateUpiClaim?: (
    options: CreateShopkeeperUpiClaimOptions,
  ) => Promise<ShopkeeperUpiClaimResult>;
  readonly onVerifyUpiPayment?: (
    options: VerifyShopkeeperUpiPaymentOptions,
  ) => Promise<ShopkeeperPaymentMutationResult>;
  readonly onSharePdf?: (
    options: ShareInvoicePdfOptions,
  ) => Promise<InvoiceShareOutcomeResult>;
  readonly onPreviewPdf?: (
    options: PreviewInvoicePdfOptions,
  ) => Promise<InvoicePdfPreviewResult>;
  readonly onShareSummary?: (
    options: ShareInvoiceSummaryTextOptions,
  ) => Promise<InvoiceShareOutcomeResult>;
}

function createIdempotencyNonce(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function mapLineAmountError(
  code: WalkinLineAmountErrorCode,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  switch (code) {
    case "required":
      return t("walkinBilling.billReview.lineAmountRequiredError");
    case "negative":
      return t("walkinBilling.billReview.lineAmountNegativeError");
    case "tooManyDecimals":
      return t("walkinBilling.billReview.lineAmountTooManyDecimalsError");
    case "nonPositive":
      return t("walkinBilling.billReview.lineAmountNonPositiveError");
    case "tooLarge":
      return t("walkinBilling.billReview.lineAmountTooLargeError");
    case "invalid":
    default:
      return t("walkinBilling.billReview.lineAmountInvalidError");
  }
}

function mapPaymentValidationError(
  code: WalkinPaymentValidationErrorCode,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  switch (code) {
    case "emptyBill":
      return t("walkinBilling.billReview.validationEmptyBill");
    case "incompleteLineAmounts":
      return t("walkinBilling.billReview.validationIncompleteAmounts");
    case "anonymousUpiNotAllowed":
      return t("walkinBilling.billReview.validationAnonymousUpi");
    case "anonymousFullCashRequired":
      return t("walkinBilling.billReview.validationAnonymousFullCash");
    case "storeUpiNotConfigured":
      return t("walkinBilling.billReview.validationUpiNotConfigured");
    case "amountRequired":
      return t("walkinBilling.billReview.validationAmountRequired");
    case "amountNegative":
      return t("walkinBilling.billReview.validationAmountNegative");
    case "amountTooManyDecimals":
      return t("walkinBilling.billReview.validationAmountDecimals");
    case "amountNonPositive":
      return t("walkinBilling.billReview.validationAmountNonPositive");
    case "amountTooLarge":
      return t("walkinBilling.billReview.validationAmountTooLarge");
    case "amountExceedsTotal":
      return t("walkinBilling.billReview.validationAmountExceeds");
    case "invalidUpiReference":
      return t("walkinBilling.billReview.validationInvalidUpiRef");
    case "amountInvalid":
    default:
      return t("walkinBilling.billReview.validationAmountInvalid");
  }
}

function resolvePaymentStatusMeta(
  status: ShopkeeperInvoicePaymentsSummary["payment_status"],
  t: ReturnType<typeof useTranslation>["t"],
): {
  readonly label: string;
  readonly tone: "success" | "warning" | "info" | "error";
} {
  switch (status) {
    case "PAID":
      return { label: t("walkinBilling.billReview.statusPaid"), tone: "success" };
    case "EXCESS_PAID":
      return { label: t("walkinBilling.billReview.statusExcessPaid"), tone: "success" };
    case "PARTIALLY_PAID":
      return { label: t("walkinBilling.billReview.statusPartiallyPaid"), tone: "warning" };
    case "PENDING_VERIFICATION":
      return {
        label: t("walkinBilling.billReview.statusPendingVerification"),
        tone: "info",
      };
    case "UNPAID":
    default:
      return { label: t("walkinBilling.billReview.statusUnpaid"), tone: "error" };
  }
}

export function ShopkeeperWalkinBillReviewScreen({
  navigation,
  route,
  expectedStoreId,
  selectedCustomer: selectedCustomerProp,
  initialBillItems = [],
  initialLineAmounts = {},
  initialStoreState,
  initialInvoiceState,
  loadStore,
  onGenerateInvoice,
  onRecordCashPayment,
  onCreateUpiClaim,
  onVerifyUpiPayment,
  onSharePdf,
  onPreviewPdf,
  onShareSummary,
}: ShopkeeperWalkinBillReviewScreenProps): React.JSX.Element {
  const { t, language } = useTranslation();
  const responsive = useResponsiveLayout();
  const walkinCtx = useWalkinBillingOptional();

  const routeStoreId = expectedStoreId ?? route?.params?.expectedStoreId;

  const [storeState, setStoreState] = useState<ShopkeeperStoreLoadResult | null>(
    initialStoreState ?? null,
  );
  const [isStoreLoading, setIsStoreLoading] = useState<boolean>(
    initialStoreState === undefined && initialInvoiceState === undefined,
  );

  // Pre-invoice draft states (with standalone fallback when WalkinBillingProvider is absent)
  const [localLineAmounts, setLocalLineAmounts] =
    useState<Readonly<Record<string, string>>>(initialLineAmounts);
  const [showAllValidationErrors, setShowAllValidationErrors] = useState<boolean>(false);

  const [paymentMode, setPaymentMode] = useState<WalkinPaymentModeChoice>("CASH");
  const [cashAmountText, setCashAmountText] = useState<string>("");
  const [cashNotes, setCashNotes] = useState<string>("");
  const [upiAmountText, setUpiAmountText] = useState<string>("");
  const [upiReferenceText, setUpiReferenceText] = useState<string>("");

  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Issued immutable invoice state
  const [issuedInvoice, setIssuedInvoice] = useState<ShopkeeperInvoice | null>(
    initialInvoiceState?.invoice ?? null,
  );
  const [paymentSummary, setPaymentSummary] =
    useState<ShopkeeperInvoicePaymentsSummary | null>(
      initialInvoiceState?.paymentSummary ?? null,
    );
  const [resolvedStoreUpiId, setResolvedStoreUpiId] = useState<string | null>(
    initialInvoiceState?.storeUpiId ?? null,
  );
  const [resolvedStoreUpiName, setResolvedStoreUpiName] = useState<string | null>(
    initialInvoiceState?.storeUpiDisplayName ?? null,
  );

  // Post-invoice further payment / verification / sharing states
  const [utrByPaymentId, setUtrByPaymentId] = useState<Readonly<Record<string, string>>>({});
  const [postCashAmount, setPostCashAmount] = useState<string>("");
  const [postCashNotes, setPostCashNotes] = useState<string>("");
  const [postUpiAmount, setPostUpiAmount] = useState<string>("");
  const [postUpiRef, setPostUpiRef] = useState<string>("");
  const [postActionBusy, setPostActionBusy] = useState<boolean>(false);
  const [postActionBanner, setPostActionBanner] = useState<string | null>(null);
  const [postActionError, setPostActionError] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState<boolean>(false);
  const [shareFeedback, setShareFeedback] = useState<{
    readonly tone: "success" | "warning" | "danger";
    readonly message: string;
  } | null>(null);

  const idempotencyKeyRef = useRef<string>(createIdempotencyNonce("walkin-inv"));
  const mountedRef = useRef<boolean>(true);

  const storeContext: ShopkeeperStoreContext | null =
    storeState?.status === "ready" ? storeState.store : null;

  const activeCustomer =
    selectedCustomerProp !== undefined
      ? selectedCustomerProp
      : (walkinCtx?.selectedCustomer ?? null);

  const scopedStoreId =
    routeStoreId ??
    storeContext?.store_id ??
    activeCustomer?.storeId ??
    issuedInvoice?.store_id;

  const currentBillItems = walkinCtx
    ? scopedStoreId
      ? walkinCtx.getBillItemsForStore(scopedStoreId)
      : walkinCtx.billItems
    : scopedStoreId
      ? getWalkinBillItemsForStore(initialBillItems, scopedStoreId)
      : initialBillItems;

  const lineAmountDrafts = walkinCtx ? walkinCtx.lineAmountsByKey : localLineAmounts;

  const setLineAmountDraft = useCallback(
    (key: string, val: string): void => {
      setSubmitError(null);
      if (walkinCtx) {
        walkinCtx.setBillItemLineAmount(key, val);
      } else {
        setLocalLineAmounts((prev) => ({ ...prev, [key]: val }));
      }
    },
    [walkinCtx],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (initialStoreState !== undefined || initialInvoiceState !== undefined) {
      return () => {
        mountedRef.current = false;
      };
    }
    const controller = new AbortController();
    setIsStoreLoading(true);
    void (loadStore ?? loadShopkeeperStoreContext)({
      expectedStoreId: routeStoreId,
      signal: controller.signal,
    }).then((res) => {
      if (!mountedRef.current || controller.signal.aborted) {
        return;
      }
      setStoreState(res);
      setIsStoreLoading(false);
    });
    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [initialInvoiceState, initialStoreState, loadStore, routeStoreId]);

  const billSummary = useMemo(
    () => calculateWalkinBillSummary(currentBillItems, lineAmountDrafts),
    [currentBillItems, lineAmountDrafts],
  );

  const EFFECTIVE_STORE_UPI = resolvedStoreUpiId ?? storeContext?.upi_id ?? null;

  // Anonymous Walk-in is strictly Cash 100% only; enforce automatically if customer changes.
  useEffect(() => {
    if (activeCustomer?.mode === "ANONYMOUS_WALKIN") {
      if (paymentMode !== "CASH") {
        setPaymentMode("CASH");
      }
      if (billSummary.allItemsPriced) {
        setCashAmountText(billSummary.totalDecimal);
      }
    }
  }, [activeCustomer?.mode, billSummary.allItemsPriced, billSummary.totalDecimal, paymentMode]);

  const effectivePaymentMode: WalkinPaymentModeChoice =
    activeCustomer?.mode === "ANONYMOUS_WALKIN" ? "CASH" : paymentMode;
  const effectiveCashAmountText =
    activeCustomer?.mode === "ANONYMOUS_WALKIN"
      ? billSummary.allItemsPriced
        ? billSummary.totalDecimal
        : ""
      : cashAmountText;

  const formatMoney = (raw: string): string => formatCustomerInrCurrency(raw) ?? `₹${raw}`;

  const handleGenerateAndProcess = async (): Promise<void> => {
    if (isSubmitting || !activeCustomer) {
      return;
    }
    setShowAllValidationErrors(true);
    setSubmitError(null);

    const payCheck = validateWalkinPaymentSelection({
      customerMode: activeCustomer.mode,
      billSummary,
      paymentMode: effectivePaymentMode,
      cashAmountText: effectiveCashAmountText,
      cashNotes,
      upiAmountText,
      upiReference: upiReferenceText,
      storeUpiId: EFFECTIVE_STORE_UPI,
    });
    if (!payCheck.valid) {
      setSubmitError(mapPaymentValidationError(payCheck.errorCode, t));
      return;
    }

    const requestItems = buildWalkinInvoiceRequestItems(currentBillItems, lineAmountDrafts);
    if (!requestItems) {
      setSubmitError(t("walkinBilling.billReview.validationIncompleteAmounts"));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await (onGenerateInvoice ?? generateWalkinInvoice)({
        customerMode: activeCustomer.mode,
        customerId: activeCustomer.mode === "REGISTERED" ? activeCustomer.customer.customer_id : null,
        items: requestItems,
        initialPayment:
          payCheck.mode === "CASH"
            ? {
                mode: "CASH",
                cash_amount: payCheck.paidOrClaimedDecimal,
                notes: payCheck.normalizedCashNotes,
              }
            : payCheck.mode === "UPI_CLAIM"
              ? {
                  mode: "UPI_CLAIM",
                  upi_amount: payCheck.paidOrClaimedDecimal,
                  upi_reference: payCheck.normalizedUpiReference,
                }
              : { mode: "NONE" },
        idempotencyKey: idempotencyKeyRef.current,
        expectedStoreId: scopedStoreId,
      });

      if (!mountedRef.current) {
        return;
      }

      if (result.status === "ready") {
        setIssuedInvoice(result.invoice);
        setPaymentSummary(result.paymentSummary);
        setResolvedStoreUpiId(result.storeUpiId);
        setResolvedStoreUpiName(result.storeUpiDisplayName);
        setPostCashAmount(
          result.paymentSummary.outstanding_amount !== "0.00"
            ? result.paymentSummary.outstanding_amount
            : "",
        );
        setPostUpiAmount(
          result.paymentSummary.outstanding_amount !== "0.00"
            ? result.paymentSummary.outstanding_amount
            : "",
        );
        idempotencyKeyRef.current = createIdempotencyNonce("walkin-inv");
        return;
      }

      setSubmitError(result.message);
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const handleVerifyOrRejectUpi = async (
    payment: ShopkeeperPaymentRecord,
    decision: "VERIFIED" | "REJECTED",
  ): Promise<void> => {
    if (postActionBusy || !issuedInvoice) {
      return;
    }
    setPostActionError(null);
    setPostActionBanner(null);

    const typedRef = utrByPaymentId[payment.payment_id] ?? payment.reference ?? "";
    let effectiveRef: string | null = null;
    if (decision === "VERIFIED") {
      const refCheck = validateUpiReferenceInput(typedRef, true);
      if (!refCheck.valid || !refCheck.normalized) {
        setPostActionError(t("walkinBilling.billReview.validationInvalidUpiRef"));
        return;
      }
      effectiveRef = refCheck.normalized;
    }

    setPostActionBusy(true);
    try {
      const res = await (onVerifyUpiPayment ?? verifyShopkeeperUpiPayment)({
        paymentId: payment.payment_id,
        decision,
        upiReference: effectiveRef,
        expectedStoreId: issuedInvoice.store_id,
      });
      if (!mountedRef.current) {
        return;
      }
      if (res.status === "saved") {
        setPaymentSummary(res.summary);
        setPostActionBanner(t("walkinBilling.billReview.actionSuccessBanner"));
        return;
      }
      setPostActionError(res.message);
    } finally {
      if (mountedRef.current) {
        setPostActionBusy(false);
      }
    }
  };

  const handleRecordAdditionalCash = async (): Promise<void> => {
    if (postActionBusy || !issuedInvoice || !paymentSummary) {
      return;
    }
    setPostActionError(null);
    setPostActionBanner(null);

    const amountCheck = validateCustomerPaymentAmountInput(postCashAmount, {
      outstandingAmount: paymentSummary.outstanding_amount,
      paymentSummaryReliable: true,
      allowsPartialPayment: true,
    });
    if (!amountCheck.valid) {
      setPostActionError(t("walkinBilling.billReview.validationAmountExceeds"));
      return;
    }

    setPostActionBusy(true);
    try {
      const res = await (onRecordCashPayment ?? recordShopkeeperCashPayment)({
        invoiceId: issuedInvoice.invoice_id,
        amount: amountCheck.amountDecimal,
        notes: postCashNotes.trim() || null,
        idempotencyKey: createIdempotencyNonce("walkin-cash"),
        expectedStoreId: issuedInvoice.store_id,
      });
      if (!mountedRef.current) {
        return;
      }
      if (res.status === "saved") {
        setPaymentSummary(res.summary);
        setPostCashAmount(
          res.summary.outstanding_amount !== "0.00" ? res.summary.outstanding_amount : "",
        );
        setPostCashNotes("");
        setPostActionBanner(t("walkinBilling.billReview.actionSuccessBanner"));
        return;
      }
      setPostActionError(res.message);
    } finally {
      if (mountedRef.current) {
        setPostActionBusy(false);
      }
    }
  };

  const handleCreatePostUpiClaim = async (): Promise<void> => {
    if (postActionBusy || !issuedInvoice || !paymentSummary) {
      return;
    }
    setPostActionError(null);
    setPostActionBanner(null);

    if (!EFFECTIVE_STORE_UPI) {
      setPostActionError(t("walkinBilling.billReview.validationUpiNotConfigured"));
      return;
    }

    const amountCheck = validateCustomerPaymentAmountInput(postUpiAmount, {
      outstandingAmount: paymentSummary.outstanding_amount,
      paymentSummaryReliable: true,
      allowsPartialPayment: true,
    });
    if (!amountCheck.valid) {
      setPostActionError(t("walkinBilling.billReview.validationAmountExceeds"));
      return;
    }

    const refCheck = validateUpiReferenceInput(postUpiRef, false);
    if (!refCheck.valid) {
      setPostActionError(t("walkinBilling.billReview.validationInvalidUpiRef"));
      return;
    }

    setPostActionBusy(true);
    try {
      const res = await (onCreateUpiClaim ?? createShopkeeperInvoiceUpiClaim)({
        invoiceId: issuedInvoice.invoice_id,
        amount: amountCheck.amountDecimal,
        upiReference: refCheck.normalized,
        idempotencyKey: createIdempotencyNonce("walkin-upi"),
        expectedStoreId: issuedInvoice.store_id,
      });
      if (!mountedRef.current) {
        return;
      }
      if (res.status === "saved") {
        setPaymentSummary(res.summary);
        setPostUpiRef("");
        setPostActionBanner(t("walkinBilling.billReview.actionSuccessBanner"));
        return;
      }
      setPostActionError(res.message);
    } finally {
      if (mountedRef.current) {
        setPostActionBusy(false);
      }
    }
  };

  const handleSharePdfAction = async (): Promise<void> => {
    if (!issuedInvoice || shareBusy) {
      return;
    }
    setShareBusy(true);
    setShareFeedback(null);
    try {
      const outcome = await (onSharePdf ?? shareInvoicePdfViaAndroidSheet)({
        invoice: issuedInvoice,
        language,
        expectedStoreId: issuedInvoice.store_id,
      });
      if (!mountedRef.current) {
        return;
      }
      if (outcome.status === "opened") {
        setShareFeedback({
          tone: "success",
          message: t("walkinBilling.billReview.shareOpenedSuccess"),
        });
      } else if (outcome.status === "cancelled") {
        setShareFeedback({
          tone: "warning",
          message: t("walkinBilling.billReview.shareCancelledNotice"),
        });
      } else if (outcome.status === "unavailable") {
        setShareFeedback({
          tone: "danger",
          message: t("walkinBilling.billReview.shareUnavailableError"),
        });
      } else {
        setShareFeedback({
          tone: "danger",
          message: t("walkinBilling.billReview.shareFailedError"),
        });
      }
    } finally {
      if (mountedRef.current) {
        setShareBusy(false);
      }
    }
  };

  const handlePreviewPdfAction = async (): Promise<void> => {
    if (!issuedInvoice || shareBusy) {
      return;
    }
    setShareBusy(true);
    setShareFeedback(null);
    try {
      const res = await (onPreviewPdf ?? previewInvoicePdfDocument)({
        invoice: issuedInvoice,
        language,
      });
      if (!mountedRef.current) {
        return;
      }
      if (res.status === "cancelled") {
        setShareFeedback({
          tone: "warning",
          message: t("walkinBilling.billReview.shareCancelledNotice"),
        });
      } else if (res.status === "failed") {
        setShareFeedback({
          tone: "danger",
          message: t("walkinBilling.billReview.shareFailedError"),
        });
      }
    } finally {
      if (mountedRef.current) {
        setShareBusy(false);
      }
    }
  };

  const handleShareSummaryAction = async (): Promise<void> => {
    if (!issuedInvoice || shareBusy) {
      return;
    }
    setShareBusy(true);
    setShareFeedback(null);
    try {
      const outcome = await (onShareSummary ?? shareInvoiceSummaryTextViaSheet)({
        invoice: issuedInvoice,
        language,
        expectedStoreId: issuedInvoice.store_id,
      });
      if (!mountedRef.current) {
        return;
      }
      if (outcome.status === "opened") {
        setShareFeedback({
          tone: "success",
          message: t("walkinBilling.billReview.shareOpenedSuccess"),
        });
      } else if (outcome.status === "cancelled") {
        setShareFeedback({
          tone: "warning",
          message: t("walkinBilling.billReview.shareCancelledNotice"),
        });
      } else {
        setShareFeedback({
          tone: "danger",
          message: t("walkinBilling.billReview.shareFailedError"),
        });
      }
    } finally {
      if (mountedRef.current) {
        setShareBusy(false);
      }
    }
  };

  const handleStartNewBill = (): void => {
    walkinCtx?.clearWalkinSession(scopedStoreId);
    navigation.navigate("ShopkeeperWalkinBillEntry", {
      expectedStoreId: scopedStoreId,
    });
  };

  // RENDER 1: Immutable Walk-in Invoice Issued + Payment Collection & Sharing
  if (issuedInvoice && paymentSummary) {
    const statusMeta = resolvePaymentStatusMeta(paymentSummary.payment_status, t);
    const pendingUpiPayments = paymentSummary.payments.filter(
      (p) => p.payment_mode === "UPI" && p.verification_status === "PENDING",
    );
    const outstandingPaise = parseMonetaryStringToPaise(paymentSummary.outstanding_amount) ?? 0n;
    const isRegisteredInvoice = !issuedInvoice.is_walkin_cash_generic;
    const activeUpiAmount =
      pendingUpiPayments[0]?.amount ??
      (outstandingPaise > 0n ? paymentSummary.outstanding_amount : issuedInvoice.original_total);
    const upiDeepLink =
      isRegisteredInvoice && EFFECTIVE_STORE_UPI
        ? buildWalkinUpiUri({
            storeUpiId: EFFECTIVE_STORE_UPI,
            storeName:
              resolvedStoreUpiName ??
              issuedInvoice.store?.name_en ??
              "Smart Kirana",
            amountDecimal: activeUpiAmount,
            invoiceNumber: issuedInvoice.invoice_number,
          })
        : null;

    return (
      <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
        <View
          style={[
            styles.innerContainer,
            responsive.isTablet ? styles.innerContainerTablet : null,
          ]}
        >
          <AppCard elevated style={styles.cardFull}>
            <View style={styles.badgeRow}>
              <StatusBadge
                label={t("walkinBilling.billReview.invoiceGeneratedBadge")}
                tone="success"
                size="sm"
              />
              <StatusBadge
                label={t("walkinBilling.billReview.invoiceSourceBadge")}
                tone="info"
                size="sm"
              />
              <StatusBadge
                label={statusMeta.label}
                tone={statusMeta.tone}
                size="sm"
              />
            </View>
            <Text style={styles.screenTitle}>{issuedInvoice.invoice_number}</Text>
            <Text style={styles.screenSubtitle}>
              {t("walkinBilling.billReview.invoiceDateLabel")}:{" "}
              {formatInvoiceIssuedDate(issuedInvoice.created_at, language)}
            </Text>
            <Divider spacing="sm" />

            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("walkinBilling.billReview.customerSummaryTitle")}
              </Text>
              <Text style={styles.fieldValue}>
                {issuedInvoice.customer.display_name}
                {issuedInvoice.customer.mobile_number
                  ? ` (${issuedInvoice.customer.mobile_number})`
                  : ""}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("walkinBilling.billReview.finalBillTotalLabel")}
              </Text>
              <Text style={styles.totalAmountText}>
                {formatMoney(paymentSummary.net_payable_total)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("walkinBilling.billReview.paidAmountLabel")}
              </Text>
              <Text style={styles.settledText}>
                {formatMoney(paymentSummary.paid_amount)}
              </Text>
            </View>
            {paymentSummary.pending_payment_amount !== "0.00" ? (
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("walkinBilling.billReview.pendingUpiAmountLabel")}
                </Text>
                <Text style={styles.pendingText}>
                  {formatMoney(paymentSummary.pending_payment_amount)}
                </Text>
              </View>
            ) : null}
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("walkinBilling.billReview.outstandingBalanceLabel")}
              </Text>
              <Text
                style={
                  outstandingPaise === 0n ? styles.settledText : styles.dueAmountText
                }
              >
                {formatMoney(paymentSummary.outstanding_amount)}
              </Text>
            </View>
          </AppCard>

          {postActionBanner ? (
            <AppCard style={styles.successBannerCard}>
              <Text style={styles.successBannerText}>{postActionBanner}</Text>
            </AppCard>
          ) : null}
          {postActionError ? (
            <AppCard style={styles.errorBannerCard}>
              <Text style={styles.errorBannerText}>{postActionError}</Text>
            </AppCard>
          ) : null}

          {/* Pending Direct UPI Verification Controls */}
          {pendingUpiPayments.length > 0 ? (
            <AppCard elevated style={styles.cardFull}>
              <SectionHeading title={t("walkinBilling.billReview.pendingUpiClaimsTitle")} />
              <Divider spacing="sm" />
              <Text style={styles.helperText}>
                {t("walkinBilling.billReview.upiClaimVerifyHint")}
              </Text>
              {EFFECTIVE_STORE_UPI ? (
                <View style={styles.upiBox}>
                  <Text style={styles.upiIdLabel}>
                    {t("walkinBilling.billReview.storeUpiLabel")}: {EFFECTIVE_STORE_UPI}
                  </Text>
                  {upiDeepLink ? (
                    <Text style={styles.upiUriText} numberOfLines={2}>
                      {upiDeepLink}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {pendingUpiPayments.map((payment) => (
                <AppCard key={payment.payment_id} style={styles.subCard}>
                  <View style={styles.pairRow}>
                    <Text style={styles.fieldValue}>{formatMoney(payment.amount)}</Text>
                    <StatusBadge
                      label={t("walkinBilling.billReview.statusPendingVerification")}
                      tone="info"
                      size="sm"
                    />
                  </View>
                  <AppTextInput
                    label={t("walkinBilling.billReview.utrInputLabel")}
                    value={utrByPaymentId[payment.payment_id] ?? payment.reference ?? ""}
                    placeholder={t("walkinBilling.billReview.utrInputPlaceholder")}
                    maxLength={64}
                    onChangeText={(txt) =>
                      setUtrByPaymentId((prev) => ({
                        ...prev,
                        [payment.payment_id]: txt,
                      }))
                    }
                  />
                  <View style={styles.actionRow}>
                    <View style={styles.actionFlex}>
                      <AppButton
                        label={t("walkinBilling.billReview.verifyUpiReceiptButton")}
                        variant="primary"
                        loading={postActionBusy}
                        disabled={postActionBusy}
                        onPress={() => void handleVerifyOrRejectUpi(payment, "VERIFIED")}
                      />
                    </View>
                    <View style={styles.actionFlex}>
                      <AppButton
                        label={t("walkinBilling.billReview.rejectUpiClaimButton")}
                        variant="danger"
                        disabled={postActionBusy}
                        onPress={() => void handleVerifyOrRejectUpi(payment, "REJECTED")}
                      />
                    </View>
                  </View>
                </AppCard>
              ))}
            </AppCard>
          ) : null}

          {/* Collect Further Cash or Direct UPI on Registered Open Invoices */}
          {isRegisteredInvoice && outstandingPaise > 0n ? (
            <AppCard style={styles.cardFull}>
              <SectionHeading title={t("walkinBilling.billReview.recordFurtherPaymentTitle")} />
              <Divider spacing="sm" />

              <AppTextInput
                label={t("walkinBilling.billReview.cashAmountLabel")}
                value={postCashAmount}
                placeholder={t("walkinBilling.billReview.cashAmountPlaceholder")}
                keyboardType="decimal-pad"
                onChangeText={setPostCashAmount}
              />
              <AppTextInput
                label={t("walkinBilling.billReview.cashNotesLabel")}
                value={postCashNotes}
                placeholder={t("walkinBilling.billReview.cashNotesPlaceholder")}
                maxLength={100}
                onChangeText={setPostCashNotes}
              />
              <AppButton
                label={t("walkinBilling.billReview.recordAdditionalCashButton")}
                variant="primary"
                loading={postActionBusy}
                disabled={postActionBusy}
                onPress={() => void handleRecordAdditionalCash()}
              />

              {EFFECTIVE_STORE_UPI ? (
                <View style={styles.furtherUpiBlock}>
                  <Divider spacing="md" />
                  <Text style={styles.upiIdLabel}>
                    {t("walkinBilling.billReview.storeUpiLabel")}: {EFFECTIVE_STORE_UPI}
                  </Text>
                  <AppTextInput
                    label={t("walkinBilling.billReview.upiAmountLabel")}
                    value={postUpiAmount}
                    placeholder={paymentSummary.outstanding_amount}
                    keyboardType="decimal-pad"
                    onChangeText={setPostUpiAmount}
                  />
                  <AppTextInput
                    label={t("walkinBilling.billReview.upiReferenceLabel")}
                    value={postUpiRef}
                    placeholder={t("walkinBilling.billReview.upiReferencePlaceholder")}
                    maxLength={64}
                    onChangeText={setPostUpiRef}
                  />
                  <AppButton
                    label={t("walkinBilling.billReview.initiateUpiClaimButton")}
                    variant="secondary"
                    loading={postActionBusy}
                    disabled={postActionBusy}
                    onPress={() => void handleCreatePostUpiClaim()}
                  />
                </View>
              ) : null}
            </AppCard>
          ) : null}

          {/* Persisted Immutable Invoice Items */}
          <AppCard style={styles.cardFull}>
            <SectionHeading
              title={`${t("walkinBilling.billReview.itemsSectionTitle")} (${issuedInvoice.item_count})`}
            />
            <Divider spacing="sm" />
            <View style={styles.itemsStack}>
              {issuedInvoice.items.map((item) => (
                <View key={item.invoice_item_id} style={styles.persistedItemRow}>
                  <View style={styles.persistedItemMeta}>
                    <Text style={styles.itemTitle}>
                      {language === "hi" && item.description_hi
                        ? item.description_hi
                        : item.description_en}
                    </Text>
                    <Text style={styles.itemQtyLabel}>
                      {item.fulfilled_qty} {item.unit_label}
                    </Text>
                  </View>
                  <Text style={styles.fieldValue}>{formatMoney(item.line_amount)}</Text>
                </View>
              ))}
            </View>
          </AppCard>

          {/* Phase 49 Reused PDF & WhatsApp Share */}
          <AppCard elevated style={styles.cardFull}>
            <SectionHeading title={t("walkinBilling.billReview.shareSectionTitle")} />
            <Divider spacing="sm" />
            <View style={styles.shareButtonsStack}>
              <AppButton
                label={t("walkinBilling.billReview.sharePdfButton")}
                variant="primary"
                loading={shareBusy}
                disabled={shareBusy}
                onPress={() => void handleSharePdfAction()}
              />
              <AppButton
                label={t("walkinBilling.billReview.previewPdfButton")}
                variant="outline"
                disabled={shareBusy}
                onPress={() => void handlePreviewPdfAction()}
              />
              <AppButton
                label={t("walkinBilling.billReview.shareSummaryTextButton")}
                variant="secondary"
                disabled={shareBusy}
                onPress={() => void handleShareSummaryAction()}
              />
            </View>
            {shareFeedback ? (
              <View
                style={[
                  styles.feedbackBox,
                  shareFeedback.tone === "success"
                    ? styles.successBannerCard
                    : shareFeedback.tone === "warning"
                      ? styles.warningBannerCard
                      : styles.errorBannerCard,
                ]}
              >
                <Text
                  style={
                    shareFeedback.tone === "success"
                      ? styles.successBannerText
                      : shareFeedback.tone === "warning"
                        ? styles.warningBannerText
                        : styles.errorBannerText
                  }
                >
                  {shareFeedback.message}
                </Text>
              </View>
            ) : null}
          </AppCard>

          <AppButton
            label={t("walkinBilling.billReview.startNewBillButton")}
            variant="outline"
            onPress={handleStartNewBill}
          />
        </View>
      </ScreenContainer>
    );
  }

  // RENDER 2: Loading store context cleanly
  if (isStoreLoading && !storeContext) {
    return (
      <ScreenContainer edges={[]}>
        <LoadingIndicator message={t("common.loading")} />
      </ScreenContainer>
    );
  }

  // RENDER 3: Guard missing customer or empty bill
  if (!activeCustomer) {
    return (
      <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
        <EmptyState
          badge={t("walkinBilling.billReview.headerBadge")}
          title={t("walkinBilling.billReview.missingCustomerTitle")}
          description={t("walkinBilling.billReview.missingCustomerDesc")}
          actionLabel={t("walkinBilling.billReview.goToCustomerSelectionButton")}
          onAction={() =>
            navigation.navigate("ShopkeeperWalkinBillEntry", {
              expectedStoreId: scopedStoreId,
            })
          }
        />
      </ScreenContainer>
    );
  }

  if (currentBillItems.length === 0) {
    return (
      <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
        <EmptyState
          badge={t("walkinBilling.billReview.headerBadge")}
          title={t("walkinBilling.billReview.emptyBillTitle")}
          description={t("walkinBilling.billReview.emptyBillDesc")}
          actionLabel={t("walkinBilling.billReview.backToQuickEntryButton")}
          onAction={() =>
            navigation.navigate("ShopkeeperWalkinQuickEntry", {
              expectedStoreId: scopedStoreId,
            })
          }
        />
      </ScreenContainer>
    );
  }

  const isAnonymous = activeCustomer.mode === "ANONYMOUS_WALKIN";
  const cashValidation = validateCustomerPaymentAmountInput(cashAmountText, {
    outstandingAmount: billSummary.totalDecimal,
    paymentSummaryReliable: true,
    allowsPartialPayment: true,
  });
  const remainingUdhaarPreview =
    !isAnonymous && paymentMode === "CASH" && cashValidation.valid
      ? formatPaiseToDecimal(
          billSummary.totalPaise - cashValidation.amountPaise > 0n
            ? billSummary.totalPaise - cashValidation.amountPaise
            : 0n,
        )
      : !isAnonymous && paymentMode === "NONE"
        ? billSummary.totalDecimal
        : null;

  return (
    <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
      <View
        style={[
          styles.innerContainer,
          responsive.isTablet ? styles.innerContainerTablet : null,
        ]}
      >
        <AppCard elevated style={styles.cardFull}>
          <View style={styles.badgeRow}>
            <StatusBadge
              label={t("walkinBilling.billReview.headerBadge")}
              tone="info"
              size="sm"
            />
            <StatusBadge
              label={
                isAnonymous
                  ? t("walkinBilling.billReview.anonymousCustomerBadge")
                  : t("walkinBilling.billReview.registeredCustomerBadge")
              }
              tone={isAnonymous ? "warning" : "success"}
              size="sm"
            />
          </View>
          <Text style={styles.screenTitle}>{t("walkinBilling.billReview.title")}</Text>
          <Text style={styles.screenSubtitle}>
            {t("walkinBilling.billReview.subtitle")}
          </Text>

          <View style={styles.infoNoteBox}>
            <Text style={styles.infoNoteText}>
              {t("walkinBilling.billReview.manualPricingNotice")}
            </Text>
          </View>

          <View style={styles.customerBar}>
            <Text style={styles.customerBarTitle}>
              {t("walkinBilling.billReview.customerSummaryTitle")}
            </Text>
            <Text style={styles.customerBarName}>
              {isAnonymous
                ? t("walkinBilling.entry.selectedAnonymousTitle")
                : `${activeCustomer.customer.customer_name} • ${activeCustomer.customer.mobile_number}`}
            </Text>
          </View>
        </AppCard>

        {/* Manual Line Amount Entry for Every Item */}
        <AppCard elevated style={styles.cardFull}>
          <SectionHeading title={t("walkinBilling.billReview.itemsSectionTitle")} />
          <Divider spacing="sm" />
          <View style={styles.itemsStack}>
            {currentBillItems.map((item) => {
              const draft = lineAmountDrafts[item.key] ?? "";
              const valResult = billSummary.itemValidations[item.key];
              const shouldShowError =
                valResult && !valResult.valid && (showAllValidationErrors || draft.length > 0);
              const parsedQty = parseWalkinQuantityForInvoice(
                item.quantityText,
                item.itemType === "CATALOG" ? item.defaultUnit : "unit",
              );
              const displayTitle =
                item.itemType === "CATALOG"
                  ? language === "hi" && item.nameHi
                    ? item.nameHi
                    : item.nameEn
                  : item.customProductName;

              return (
                <AppCard key={item.key} style={styles.subCard}>
                  <View style={styles.badgeRow}>
                    <StatusBadge
                      label={
                        item.itemType === "CATALOG"
                          ? t("walkinBilling.quickEntry.catalogItemBadge")
                          : t("walkinBilling.quickEntry.customItemBadge")
                      }
                      tone={item.itemType === "CATALOG" ? "info" : "warning"}
                      size="sm"
                    />
                  </View>
                  <Text style={styles.itemTitle}>{displayTitle}</Text>
                  <Text style={styles.itemQtyLabel}>
                    {parsedQty.fulfilledQty} {parsedQty.unitLabel}
                  </Text>
                  <AppTextInput
                    label={t("walkinBilling.billReview.lineAmountLabel")}
                    required
                    value={draft}
                    placeholder={t("walkinBilling.billReview.lineAmountPlaceholder")}
                    keyboardType="decimal-pad"
                    errorText={
                      shouldShowError && !valResult.valid
                        ? mapLineAmountError(valResult.errorCode, t)
                        : undefined
                    }
                    onChangeText={(txt) => setLineAmountDraft(item.key, txt)}
                  />
                </AppCard>
              );
            })}
          </View>
        </AppCard>

        {/* Live Automatic Sum Total */}
        <AppCard elevated style={styles.cardFull}>
          <SectionHeading title={t("walkinBilling.billReview.totalCardTitle")} />
          <Divider spacing="sm" />
          <View style={styles.pairRow}>
            <Text style={styles.fieldLabel}>
              {t("walkinBilling.billReview.pricedItemsProgress", {
                priced: String(billSummary.pricedCount),
                total: String(billSummary.totalItemCount),
              })}
            </Text>
            <StatusBadge
              label={billSummary.allItemsPriced ? "Ready" : "Incomplete"}
              tone={billSummary.allItemsPriced ? "success" : "warning"}
              size="sm"
            />
          </View>
          <View style={styles.pairRow}>
            <Text style={styles.fieldLabel}>
              {t("walkinBilling.billReview.finalBillTotalLabel")}
            </Text>
            <Text style={styles.totalAmountText}>{billSummary.formattedTotalInr}</Text>
          </View>
        </AppCard>

        {/* Payment Mode & Business Rule Enforcement */}
        <AppCard elevated style={styles.cardFull}>
          <SectionHeading title={t("walkinBilling.billReview.paymentSectionTitle")} />
          <Divider spacing="sm" />

          <View
            style={
              isAnonymous ? styles.warningBannerCard : styles.successBannerCard
            }
          >
            <Text
              style={
                isAnonymous ? styles.warningBannerText : styles.successBannerText
              }
            >
              {isAnonymous
                ? t("walkinBilling.billReview.anonymousCashOnlyBanner")
                : t("walkinBilling.billReview.registeredPaymentRuleBanner")}
            </Text>
          </View>

          {!isAnonymous ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.modeRow}
            >
              <AppButton
                label={t("walkinBilling.billReview.modeCashLabel")}
                variant={paymentMode === "CASH" ? "primary" : "outline"}
                onPress={() => {
                  setSubmitError(null);
                  setPaymentMode("CASH");
                }}
              />
              <AppButton
                label={t("walkinBilling.billReview.modeUpiLabel")}
                variant={paymentMode === "UPI_CLAIM" ? "primary" : "outline"}
                onPress={() => {
                  setSubmitError(null);
                  setPaymentMode("UPI_CLAIM");
                }}
              />
              <AppButton
                label={t("walkinBilling.billReview.modeUdhaarLabel")}
                variant={paymentMode === "NONE" ? "primary" : "outline"}
                onPress={() => {
                  setSubmitError(null);
                  setPaymentMode("NONE");
                }}
              />
            </ScrollView>
          ) : null}

          {paymentMode === "CASH" ? (
            <View style={styles.paymentFieldsStack}>
              <AppTextInput
                label={t("walkinBilling.billReview.cashAmountLabel")}
                required
                value={isAnonymous && billSummary.allItemsPriced ? billSummary.totalDecimal : cashAmountText}
                placeholder={billSummary.totalDecimal}
                keyboardType="decimal-pad"
                editable={!isAnonymous}
                onChangeText={(txt) => {
                  setSubmitError(null);
                  setCashAmountText(txt);
                }}
              />
              {!isAnonymous && billSummary.allItemsPriced ? (
                <AppButton
                  label={t("walkinBilling.billReview.useFullAmountButton")}
                  variant="outline"
                  onPress={() => {
                    setSubmitError(null);
                    setCashAmountText(billSummary.totalDecimal);
                  }}
                />
              ) : null}
              <AppTextInput
                label={t("walkinBilling.billReview.cashNotesLabel")}
                value={cashNotes}
                placeholder={t("walkinBilling.billReview.cashNotesPlaceholder")}
                maxLength={100}
                onChangeText={setCashNotes}
              />
              {remainingUdhaarPreview && remainingUdhaarPreview !== "0.00" ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("walkinBilling.billReview.remainingToUdhaarLabel")}
                  </Text>
                  <Text style={styles.dueAmountText}>
                    {formatMoney(remainingUdhaarPreview)}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}

          {!isAnonymous && paymentMode === "UPI_CLAIM" ? (
            <View style={styles.paymentFieldsStack}>
              {EFFECTIVE_STORE_UPI ? (
                <>
                  <View style={styles.upiBox}>
                    <Text style={styles.upiIdLabel}>
                      {t("walkinBilling.billReview.storeUpiLabel")}: {EFFECTIVE_STORE_UPI}
                    </Text>
                    <Text style={styles.helperText}>
                      {t("walkinBilling.billReview.upiVerificationNotice")}
                    </Text>
                  </View>
                  <AppTextInput
                    label={t("walkinBilling.billReview.upiAmountLabel")}
                    required
                    value={upiAmountText}
                    placeholder={billSummary.totalDecimal}
                    keyboardType="decimal-pad"
                    onChangeText={(txt) => {
                      setSubmitError(null);
                      setUpiAmountText(txt);
                    }}
                  />
                  {billSummary.allItemsPriced ? (
                    <AppButton
                      label={t("walkinBilling.billReview.useFullAmountButton")}
                      variant="outline"
                      onPress={() => {
                        setSubmitError(null);
                        setUpiAmountText(billSummary.totalDecimal);
                      }}
                    />
                  ) : null}
                  <AppTextInput
                    label={t("walkinBilling.billReview.upiReferenceLabel")}
                    value={upiReferenceText}
                    placeholder={t("walkinBilling.billReview.upiReferencePlaceholder")}
                    maxLength={64}
                    onChangeText={(txt) => {
                      setSubmitError(null);
                      setUpiReferenceText(txt);
                    }}
                  />
                </>
              ) : (
                <View style={styles.warningBannerCard}>
                  <Text style={styles.warningBannerText}>
                    {t("walkinBilling.billReview.storeUpiMissingBanner")}
                  </Text>
                </View>
              )}
            </View>
          ) : null}

          {!isAnonymous && paymentMode === "NONE" ? (
            <View style={styles.paymentFieldsStack}>
              <Text style={styles.helperText}>
                {t("walkinBilling.billReview.udhaarSummaryHint")}
              </Text>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("walkinBilling.billReview.remainingToUdhaarLabel")}
                </Text>
                <Text style={styles.dueAmountText}>{billSummary.formattedTotalInr}</Text>
              </View>
            </View>
          ) : null}

          {submitError ? (
            <View style={styles.errorBannerCard}>
              <Text style={styles.errorBannerText}>{submitError}</Text>
            </View>
          ) : null}

          <View style={styles.submitButtonBlock}>
            <AppButton
              label={
                isAnonymous
                  ? t("walkinBilling.billReview.generateAnonymousCashButton")
                  : paymentMode === "CASH"
                    ? t("walkinBilling.billReview.generateCashInvoiceButton")
                    : paymentMode === "UPI_CLAIM"
                      ? t("walkinBilling.billReview.generateUpiInvoiceButton")
                      : t("walkinBilling.billReview.generateUdhaarInvoiceButton")
              }
              variant="primary"
              loading={isSubmitting}
              disabled={isSubmitting || (!isAnonymous && paymentMode === "UPI_CLAIM" && !EFFECTIVE_STORE_UPI)}
              onPress={() => void handleGenerateAndProcess()}
            />
          </View>
        </AppCard>
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    paddingTop: theme.spacing.md,
    paddingBottom: theme.spacing.xl,
  },
  innerContainer: {
    width: "100%",
    gap: theme.spacing.md,
  },
  innerContainerTablet: {
    gap: theme.spacing.lg,
  },
  cardFull: {
    width: "100%",
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  screenTitle: {
    ...theme.typography.h1,
    color: theme.colors.text,
    marginBottom: theme.spacing.xs,
  },
  screenSubtitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
  },
  infoNoteBox: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.infoBackground,
  },
  infoNoteText: {
    ...theme.typography.caption,
    color: theme.colors.infoText,
    fontWeight: "600",
  },
  customerBar: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceMuted,
  },
  customerBarTitle: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    fontWeight: "600",
  },
  customerBarName: {
    ...theme.typography.h3,
    color: theme.colors.text,
    marginTop: theme.spacing.xxs,
  },
  itemsStack: {
    gap: theme.spacing.sm,
  },
  subCard: {
    width: "100%",
    backgroundColor: theme.colors.surfaceMuted,
  },
  itemTitle: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  itemQtyLabel: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginBottom: theme.spacing.xs,
  },
  pairRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xxs,
  },
  fieldLabel: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
  },
  fieldValue: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
    fontWeight: "700",
  },
  totalAmountText: {
    ...theme.typography.h2,
    color: theme.colors.text,
    fontWeight: "700",
  },
  settledText: {
    ...theme.typography.bodySmall,
    color: theme.colors.successText,
    fontWeight: "700",
  },
  pendingText: {
    ...theme.typography.bodySmall,
    color: theme.colors.infoText,
    fontWeight: "700",
  },
  dueAmountText: {
    ...theme.typography.bodySmall,
    color: theme.colors.errorText,
    fontWeight: "700",
  },
  modeRow: {
    flexDirection: "row",
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
  },
  paymentFieldsStack: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  upiBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceMuted,
    gap: theme.spacing.xxs,
  },
  upiIdLabel: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
    fontWeight: "700",
  },
  upiUriText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  helperText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  submitButtonBlock: {
    marginTop: theme.spacing.md,
  },
  successBannerCard: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.successBackground,
  },
  successBannerText: {
    ...theme.typography.caption,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  warningBannerCard: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.warningBackground,
  },
  warningBannerText: {
    ...theme.typography.caption,
    color: theme.colors.warningText,
    fontWeight: "600",
  },
  errorBannerCard: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.errorBackground,
  },
  errorBannerText: {
    ...theme.typography.caption,
    color: theme.colors.errorText,
    fontWeight: "600",
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.sm,
  },
  actionFlex: {
    flex: 1,
    minWidth: 120,
  },
  furtherUpiBlock: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  persistedItemRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  persistedItemMeta: {
    flex: 1,
    paddingRight: theme.spacing.sm,
  },
  shareButtonsStack: {
    gap: theme.spacing.sm,
  },
  feedbackBox: {
    marginTop: theme.spacing.sm,
  },
});
