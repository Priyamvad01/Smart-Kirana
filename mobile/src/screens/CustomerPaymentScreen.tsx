import React, { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  AppTextInput,
  Divider,
  EmptyState,
  ErrorState,
  LoadingIndicator,
  ScreenContainer,
  SectionHeading,
  StatusBadge,
} from "@/components";
import { useTranslation } from "@/hooks";
import type { CustomerStackScreenProps } from "@/navigation";
import {
  buildDirectStoreUpiUri,
  formatOrderTimestampLabel,
  loadCustomerInvoicePaymentInterface,
  submitCustomerDirectUpiPayment,
  type CustomerInvoicePaymentInterface,
  type CustomerInvoicePaymentRecord,
  type CustomerPaymentInterfaceLoadResult,
  type CustomerPaymentMethodCode,
  type CustomerPaymentMethodOption,
  type CustomerUnavailablePaymentMethod,
  type CustomerUpiPaymentSubmitResult,
  type LoadCustomerPaymentInterfaceOptions,
  type PaymentVerificationStatus,
  type SubmitCustomerUpiPaymentOptions,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import {
  formatCustomerInrCurrency,
  validateCustomerPaymentAmountInput,
  validateUpiReferenceInput,
  type CustomerPaymentAmountErrorCode,
} from "@/utils";

export type CustomerPaymentNavigator = Pick<
  CustomerStackScreenProps<"CustomerPayment">["navigation"],
  "goBack" | "canGoBack"
>;

export interface CustomerPaymentScreenProps {
  readonly navigation: CustomerPaymentNavigator;
  readonly route: CustomerStackScreenProps<"CustomerPayment">["route"];
  readonly loadPaymentInterface?: (
    options: LoadCustomerPaymentInterfaceOptions,
  ) => Promise<CustomerPaymentInterfaceLoadResult>;
  readonly submitDirectUpiPayment?: (
    options: SubmitCustomerUpiPaymentOptions,
  ) => Promise<CustomerUpiPaymentSubmitResult>;
  readonly openExternalUrl?: (url: string) => Promise<boolean>;
  readonly initialState?: CustomerPaymentInterfaceLoadResult;
}

type PaymentAmountMode = "FULL" | "PARTIAL";

interface ConfirmedInterfacePreviewState {
  readonly paymentType: "FULL" | "PARTIAL";
  readonly amountInr: string;
  readonly remainingAfterInr: string;
  readonly method: CustomerPaymentMethodOption;
}

const AMOUNT_ERROR_KEY_MAP = {
  required: "customerPayments.screen.errors.required",
  negative: "customerPayments.screen.errors.negative",
  nonPositive: "customerPayments.screen.errors.nonPositive",
  tooManyDecimals: "customerPayments.screen.errors.tooManyDecimals",
  invalid: "customerPayments.screen.errors.invalid",
  tooLarge: "customerPayments.screen.errors.tooLarge",
  exceedsOutstanding: "customerPayments.screen.errors.exceedsOutstanding",
  partialNotAllowed: "customerPayments.screen.errors.partialNotAllowed",
  unreliableBalance: "customerPayments.screen.errors.unreliableBalance",
  noOutstandingBalance: "customerPayments.screen.errors.noOutstandingBalance",
} as const satisfies Record<CustomerPaymentAmountErrorCode, string>;

function resolveMethodCopy(
  method: CustomerPaymentMethodOption,
  t: ReturnType<typeof useTranslation>["t"],
): { readonly title: string; readonly description: string } {
  switch (method.method_code) {
    case "CASH":
      return {
        title: t("customerPayments.screen.methods.cashTitle"),
        description: t("customerPayments.screen.methods.cashDesc"),
      };
    case "UPI":
      return {
        title: t("customerPayments.screen.methods.upiTitle"),
        description: t("customerPayments.screen.methods.upiDesc"),
      };
    case "RAZORPAY":
      return {
        title: t("customerPayments.screen.methods.razorpayTitle"),
        description: t("customerPayments.screen.methods.razorpayDesc"),
      };
  }
}

function resolveUnavailableReasonCopy(
  item: CustomerUnavailablePaymentMethod,
  t: ReturnType<typeof useTranslation>["t"],
): string | null {
  switch (item.reason_code) {
    case "STORE_UPI_NOT_CONFIGURED":
      return t("customerPayments.screen.unavailableReasons.uPiNotConfigured");
    case "GATEWAY_NOT_CONFIGURED":
      return t("customerPayments.screen.unavailableReasons.gatewayNotConfigured");
    case "INVOICE_ALREADY_SETTLED":
    default:
      return null;
  }
}

/**
 * Phase 50 Customer Payment Interface screen.
 * Displays authoritative store/invoice/balance details, full & partial BigInt-paise validated
 * amount selection, backend-configured available methods only, and a pre-proceed summary
 * without creating Payment/Udhaar rows or simulating fake transactions.
 */
function resolvePaymentStatusBadgeMeta(status: PaymentVerificationStatus): {
  readonly key:
    | "customerPayments.screen.upi.statusPendingBadge"
    | "customerPayments.screen.upi.statusVerifiedBadge"
    | "customerPayments.screen.upi.statusRejectedBadge"
    | "customerPayments.screen.upi.statusFailedBadge";
  readonly tone: "warning" | "success" | "neutral";
} {
  switch (status) {
    case "VERIFIED":
      return {
        key: "customerPayments.screen.upi.statusVerifiedBadge",
        tone: "success",
      };
    case "PENDING":
      return {
        key: "customerPayments.screen.upi.statusPendingBadge",
        tone: "warning",
      };
    case "REJECTED":
      return {
        key: "customerPayments.screen.upi.statusRejectedBadge",
        tone: "neutral",
      };
    case "FAILED":
    default:
      return {
        key: "customerPayments.screen.upi.statusFailedBadge",
        tone: "neutral",
      };
  }
}

export function CustomerPaymentScreen({
  navigation,
  route,
  loadPaymentInterface,
  submitDirectUpiPayment,
  openExternalUrl,
  initialState,
}: CustomerPaymentScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { language, t } = useTranslation();
  const { invoiceId, invoiceNumber, expectedStoreId } = route.params;

  const [loadState, setLoadState] =
    useState<CustomerPaymentInterfaceLoadResult | null>(initialState ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);

  const [amountMode, setAmountMode] = useState<PaymentAmountMode>("FULL");
  const [partialAmountText, setPartialAmountText] = useState<string>("");
  const [selectedMethodCode, setSelectedMethodCode] =
    useState<CustomerPaymentMethodCode | null>(() => {
      if (initialState?.status === "ready") {
        return initialState.paymentInterface.available_payment_methods[0]?.method_code ?? null;
      }
      return null;
    });
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isReviewingSummary, setIsReviewingSummary] = useState<boolean>(false);
  const [isConfirmingInterface, setIsConfirmingInterface] = useState<boolean>(false);
  const [confirmedPreview, setConfirmedPreview] =
    useState<ConfirmedInterfacePreviewState | null>(null);

  const [upiReferenceText, setUpiReferenceText] = useState<string>("");
  const [upiActionError, setUpiActionError] = useState<string | null>(null);
  const [upiAppUnavailable, setUpiAppUnavailable] = useState<boolean>(false);
  const [isOpeningUpiApp, setIsOpeningUpiApp] = useState<boolean>(false);
  const [isSubmittingUpi, setIsSubmittingUpi] = useState<boolean>(false);
  const [submittedUpiBanner, setSubmittedUpiBanner] =
    useState<CustomerInvoicePaymentRecord | null>(null);

  const inFlightRef = useRef<boolean>(false);
  const isConfirmingRef = useRef<boolean>(false);
  const isSubmittingUpiRef = useRef<boolean>(false);
  const upiIdempotencyKeyRef = useRef<string | null>(null);
  const activeControllerRef = useRef<AbortController | null>(null);

  const syncDefaultMethodSelection = useCallback(
    (iface: CustomerInvoicePaymentInterface) => {
      const available = iface.available_payment_methods;
      if (available.length === 0) {
        setSelectedMethodCode(null);
        return;
      }
      setSelectedMethodCode((prev) =>
        prev && available.some((m) => m.method_code === prev)
          ? prev
          : available[0]?.method_code ?? null,
      );
    },
    [],
  );

  const runLoad = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setIsLoading(true);
      try {
        const result = loadPaymentInterface
          ? await loadPaymentInterface({ invoiceId, expectedStoreId, signal })
          : await loadCustomerInvoicePaymentInterface({
              invoiceId,
              expectedStoreId,
              signal,
            });
        if (!signal?.aborted) {
          setLoadState(result);
          if (result.status === "ready") {
            syncDefaultMethodSelection(result.paymentInterface);
            setIsReviewingSummary(false);
            setConfirmedPreview(null);
            setValidationError(null);
          }
        }
      } finally {
        inFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [expectedStoreId, invoiceId, loadPaymentInterface, syncDefaultMethodSelection],
  );

  useEffect(() => {
    if (initialState !== undefined) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(controller.signal);
    return () => {
      controller.abort();
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      inFlightRef.current = false;
    };
  }, [initialState, runLoad]);

  const handleRefresh = (): void => {
    if (inFlightRef.current || isLoading || isConfirmingRef.current) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(controller.signal);
  };

  const activeData = loadState?.status === "ready" ? loadState.paymentInterface : null;

  const resolveActiveValidation = () => {
    if (!activeData) {
      return null;
    }
    const rawCandidate =
      amountMode === "FULL"
        ? activeData.outstanding_amount ?? ""
        : partialAmountText;
    return validateCustomerPaymentAmountInput(rawCandidate, {
      outstandingAmount: activeData.outstanding_amount,
      paymentSummaryReliable: activeData.payment_summary_reliable,
      allowsPartialPayment: activeData.allows_partial_payment,
    });
  };

  const activeMethodOption: CustomerPaymentMethodOption | null = activeData
    ? activeData.available_payment_methods.find(
        (m) => m.method_code === selectedMethodCode,
      ) ?? null
    : null;

  const handleOpenSummaryReview = (): void => {
    if (!activeData || isConfirmingRef.current) {
      return;
    }
    const amountValidation = resolveActiveValidation();
    if (!amountValidation) {
      return;
    }
    if (!amountValidation.valid) {
      setValidationError(t(AMOUNT_ERROR_KEY_MAP[amountValidation.errorCode]));
      return;
    }
    if (!activeMethodOption) {
      setValidationError(t("customerPayments.screen.errors.methodRequired"));
      return;
    }
    setValidationError(null);
    setConfirmedPreview(null);
    setIsReviewingSummary(true);
  };

  const handleConfirmInterfaceProceed = (): void => {
    if (isConfirmingRef.current || !activeData || !activeMethodOption) {
      return;
    }
    const amountValidation = resolveActiveValidation();
    if (!amountValidation || !amountValidation.valid) {
      setValidationError(
        amountValidation
          ? t(AMOUNT_ERROR_KEY_MAP[amountValidation.errorCode])
          : t("customerPayments.screen.errors.required"),
      );
      setIsReviewingSummary(false);
      return;
    }

    isConfirmingRef.current = true;
    setIsConfirmingInterface(true);
    try {
      setConfirmedPreview({
        paymentType: amountValidation.paymentModeType,
        amountInr: amountValidation.formattedInr,
        remainingAfterInr: amountValidation.remainingAfterInr,
        method: activeMethodOption,
      });
      setValidationError(null);
    } finally {
      isConfirmingRef.current = false;
      setIsConfirmingInterface(false);
    }
  };

  const handleOpenUpiApp = async (
    method: CustomerPaymentMethodOption,
    amountDecimal: string,
    invNumber: string,
  ): Promise<void> => {
    if (!method.upi_id || isOpeningUpiApp || isSubmittingUpiRef.current) {
      return;
    }
    setIsOpeningUpiApp(true);
    setUpiAppUnavailable(false);
    setUpiActionError(null);
    try {
      const upiUrl = buildDirectStoreUpiUri({
        upiId: method.upi_id,
        payeeName: method.upi_display_name ?? storePrimaryName,
        amountDecimal,
        invoiceNumber: invNumber,
      });
      let opened = false;
      if (openExternalUrl) {
        opened = await openExternalUrl(upiUrl);
      } else {
        const supported = await Linking.canOpenURL(upiUrl);
        if (supported) {
          await Linking.openURL(upiUrl);
          opened = true;
        }
      }
      if (!opened) {
        setUpiAppUnavailable(true);
      }
    } catch {
      setUpiAppUnavailable(true);
    } finally {
      setIsOpeningUpiApp(false);
    }
  };

  const handleSubmitUpiClaim = async (amountDecimal: string): Promise<void> => {
    if (isSubmittingUpiRef.current || !activeData) {
      return;
    }
    const utrCheck = validateUpiReferenceInput(upiReferenceText, false);
    if (!utrCheck.valid) {
      setUpiActionError(t("customerPayments.screen.upi.invalidUtrError"));
      return;
    }

    if (!upiIdempotencyKeyRef.current) {
      upiIdempotencyKeyRef.current = `cust-upi-${activeData.invoice_id}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
    }

    isSubmittingUpiRef.current = true;
    setIsSubmittingUpi(true);
    setUpiActionError(null);

    try {
      const result = submitDirectUpiPayment
        ? await submitDirectUpiPayment({
            invoiceId: activeData.invoice_id,
            amount: amountDecimal,
            upiReference: utrCheck.normalized,
            idempotencyKey: upiIdempotencyKeyRef.current,
            expectedStoreId: expectedStoreId ?? activeData.store_id,
          })
        : await submitCustomerDirectUpiPayment({
            invoiceId: activeData.invoice_id,
            amount: amountDecimal,
            upiReference: utrCheck.normalized,
            idempotencyKey: upiIdempotencyKeyRef.current,
            expectedStoreId: expectedStoreId ?? activeData.store_id,
          });

      if (result.status === "submitted") {
        setLoadState({
          status: "ready",
          paymentInterface: result.paymentInterface,
          requestId: result.requestId,
        });
        setSubmittedUpiBanner(result.payment);
        setUpiReferenceText("");
        setIsReviewingSummary(false);
        setConfirmedPreview(null);
        upiIdempotencyKeyRef.current = null;
      } else {
        setUpiActionError(result.message);
      }
    } finally {
      isSubmittingUpiRef.current = false;
      setIsSubmittingUpi(false);
    }
  };

  const storePrimaryName = activeData
    ? language === "hi" && activeData.store.name_hi
      ? activeData.store.name_hi
      : activeData.store.name_en
    : "";

  const resolvedOutstandingInr = activeData?.payment_summary_reliable
    ? formatCustomerInrCurrency(activeData.outstanding_amount)
    : null;

  const resolvedTotalInr = activeData
    ? formatCustomerInrCurrency(activeData.original_total) ??
      `₹${activeData.original_total}`
    : "";

  const resolvedNetPayableInr = activeData
    ? formatCustomerInrCurrency(activeData.net_payable_total) ??
      `₹${activeData.net_payable_total}`
    : "";

  const resolvedPaidInr = activeData?.payment_summary_reliable
    ? formatCustomerInrCurrency(activeData.paid_amount)
    : null;

  const resolvedPendingInr = activeData?.payment_summary_reliable
    ? formatCustomerInrCurrency(activeData.pending_payment_amount)
    : null;

  const hasOutstandingBalance = Boolean(
    activeData &&
      activeData.payment_summary_reliable &&
      activeData.outstanding_amount !== null &&
      activeData.outstanding_amount !== "0.00" &&
      activeData.allows_full_payment,
  );

  const reviewValidation =
    isReviewingSummary || confirmedPreview ? resolveActiveValidation() : null;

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
              label={t("customerPayments.screen.headerBadge")}
              tone="info"
              size="sm"
            />
            {activeData ? (
              <StatusBadge
                label={
                  activeData.payment_status === "PAID"
                    ? t("customerPayments.screen.statusPaidBadge")
                    : activeData.payment_status === "EXCESS_PAID"
                      ? t("customerPayments.screen.statusExcessPaidBadge")
                      : activeData.payment_status === "PARTIALLY_PAID"
                        ? t("customerPayments.screen.statusPartiallyPaidBadge")
                        : activeData.payment_status === "PENDING_VERIFICATION"
                          ? t("customerPayments.screen.statusPendingVerificationBadge")
                          : t("customerPayments.screen.statusUnpaidBadge")
                }
                tone={
                  activeData.payment_status === "PAID"
                    ? "success"
                    : activeData.payment_status === "PARTIALLY_PAID"
                      ? "info"
                      : "warning"
                }
                size="sm"
              />
            ) : null}
          </View>
          <Text style={styles.screenTitle}>
            {activeData?.invoice_number ??
              invoiceNumber ??
              t("navigation.headers.customerPayment")}
          </Text>
          {activeData ? (
            <View style={styles.metaStack}>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("customerPayments.screen.invoiceNumberLabel")}
                </Text>
                <Text style={styles.fieldValue}>{activeData.invoice_number}</Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("customerPayments.screen.invoiceDateLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {formatOrderTimestampLabel(activeData.created_at)}
                </Text>
              </View>
              {activeData.order_number ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("customerPayments.screen.orderNumberLabel")}
                  </Text>
                  <Text style={styles.fieldValue}>{activeData.order_number}</Text>
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={styles.topActionsRow}>
            <AppButton
              label={t("customerPayments.screen.refreshButton")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading || isConfirmingInterface}
              onPress={handleRefresh}
            />
          </View>
        </AppCard>

        {isLoading && loadState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator message={t("customerPayments.screen.loadingMessage")} />
          </AppCard>
        ) : loadState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("customerPayments.screen.signInRequiredBadge")}
              title={t("customerPayments.screen.signInRequiredTitle")}
              description={t("customerPayments.screen.signInRequiredDesc")}
              actionLabel={t("customerPayments.screen.retryButton")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : loadState?.status === "not_found" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("customerPayments.screen.notFoundBadge")}
              title={t("customerPayments.screen.notFoundTitle")}
              description={t("customerPayments.screen.notFoundDesc")}
              actionLabel={t("customerPayments.screen.backToBillsButton")}
              onAction={() => navigation.goBack()}
            />
          </AppCard>
        ) : loadState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("customerPayments.screen.errorTitle")}
              message={loadState.message}
              retryLabel={t("customerPayments.screen.retryButton")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          </AppCard>
        ) : activeData ? (
          <View style={styles.sectionsStack}>
            {/* Store Details Card */}
            <AppCard style={styles.cardFull}>
              <SectionHeading title={t("customerPayments.screen.storeSectionTitle")} />
              <Divider spacing="sm" />
              <Text style={styles.storePrimaryText}>{storePrimaryName}</Text>
              {activeData.store.name_hi &&
              activeData.store.name_hi !== storePrimaryName ? (
                <Text style={styles.secondaryMetaText}>
                  {activeData.store.name_hi}
                </Text>
              ) : null}
              {activeData.store.address_line ? (
                <Text style={styles.secondaryMetaText}>
                  {activeData.store.address_line}
                </Text>
              ) : null}
              {activeData.store.phone_number ? (
                <Text style={styles.secondaryMetaText}>
                  {`${t("customerPayments.screen.storePhoneLabel")}: ${activeData.store.phone_number}`}
                </Text>
              ) : null}
              {activeData.store.opening_hours ? (
                <Text style={styles.secondaryMetaText}>
                  {`${t("customerPayments.screen.storeHoursLabel")}: ${activeData.store.opening_hours}`}
                </Text>
              ) : null}
            </AppCard>

            {/* Authoritative Financials & Balance Card */}
            <AppCard elevated style={styles.cardFull}>
              <SectionHeading title={t("customerPayments.screen.balanceSectionTitle")} />
              <Divider spacing="sm" />
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("customerPayments.screen.invoiceTotalLabel")}
                </Text>
                <Text style={styles.fieldValue}>{resolvedTotalInr}</Text>
              </View>

              {activeData.debit_adjustment_total &&
              activeData.debit_adjustment_total !== "0.00" ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("customerPayments.screen.debitAdjustmentsLabel")}
                  </Text>
                  <Text style={styles.fieldValue}>
                    {formatCustomerInrCurrency(activeData.debit_adjustment_total) ??
                      `₹${activeData.debit_adjustment_total}`}
                  </Text>
                </View>
              ) : null}

              {activeData.credit_adjustment_total &&
              activeData.credit_adjustment_total !== "0.00" ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("customerPayments.screen.creditAdjustmentsLabel")}
                  </Text>
                  <Text style={styles.paidValueText}>
                    {formatCustomerInrCurrency(activeData.credit_adjustment_total) ??
                      `₹${activeData.credit_adjustment_total}`}
                  </Text>
                </View>
              ) : null}

              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("customerPayments.screen.netPayableLabel")}
                </Text>
                <Text style={styles.fieldValue}>{resolvedNetPayableInr}</Text>
              </View>

              {activeData.payment_summary_reliable && resolvedPaidInr !== null ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("customerPayments.screen.previouslyPaidLabel")}
                  </Text>
                  <Text style={styles.paidValueText}>{resolvedPaidInr}</Text>
                </View>
              ) : null}

              {activeData.payment_summary_reliable &&
              resolvedPendingInr !== null &&
              activeData.pending_payment_amount !== "0.00" ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("customerPayments.screen.pendingVerificationLabel")}
                  </Text>
                  <Text style={styles.pendingValueText}>{resolvedPendingInr}</Text>
                </View>
              ) : null}

              <Divider spacing="sm" />

              {activeData.payment_summary_reliable && resolvedOutstandingInr !== null ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("customerPayments.screen.outstandingBalanceLabel")}
                  </Text>
                  <Text style={styles.outstandingLargeText}>
                    {resolvedOutstandingInr}
                  </Text>
                </View>
              ) : (
                <View style={[styles.bannerBox, styles.bannerWarning]}>
                  <Text style={styles.bannerWarningText}>
                    {t("customerPayments.screen.unreliableBalanceNotice")}
                  </Text>
                </View>
              )}

              {activeData.payment_summary_reliable &&
              activeData.has_excess_payment &&
              activeData.excess_paid_amount ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("customerPayments.screen.excessPaidLabel")}
                  </Text>
                  <Text style={styles.pendingValueText}>
                    {formatCustomerInrCurrency(activeData.excess_paid_amount) ??
                      `₹${activeData.excess_paid_amount}`}
                  </Text>
                </View>
              ) : null}

              {activeData.payment_status === "PARTIALLY_PAID" && hasOutstandingBalance ? (
                <Text style={styles.secondaryMetaText}>
                  {t("customerPayments.screen.multiplePaymentsNote")}
                </Text>
              ) : null}
            </AppCard>

            {/* Read-only Billed Items Card (No Shopkeeper Reference Prices) */}
            {activeData.items.length > 0 ? (
              <AppCard style={styles.cardFull}>
                <SectionHeading
                  title={t("customerPayments.screen.itemsSectionTitle", {
                    count: activeData.item_count,
                  })}
                />
                <Divider spacing="sm" />
                {activeData.items.map((item) => {
                  const primaryName =
                    language === "hi" && item.description_hi
                      ? item.description_hi
                      : item.description_en;
                  const lineInr =
                    formatCustomerInrCurrency(item.line_amount) ?? `₹${item.line_amount}`;
                  return (
                    <View key={item.invoice_item_id} style={styles.itemLineRow}>
                      <View style={styles.itemLineLeft}>
                        <Text style={styles.fieldValue}>{primaryName}</Text>
                        <Text style={styles.secondaryMetaText}>
                          {`${item.fulfilled_qty} ${item.unit_label}`}
                        </Text>
                      </View>
                      <Text style={styles.fieldValue}>{lineInr}</Text>
                    </View>
                  );
                })}
              </AppCard>
            ) : null}

            {/* Customer-visible Invoice Payment History (Pending / Verified / Rejected) */}
            {(activeData.payments && activeData.payments.length > 0) ||
            submittedUpiBanner ? (
              <AppCard style={styles.cardFull}>
                <SectionHeading
                  title={t("customerPayments.screen.upi.historySectionTitle", {
                    count: activeData.payments?.length ?? 0,
                  })}
                />
                <Divider spacing="sm" />
                {submittedUpiBanner ? (
                  <View style={[styles.bannerBox, styles.bannerWarning]}>
                    <Text style={styles.bannerWarningTitle}>
                      {t("customerPayments.screen.upi.submittedBannerTitle")}
                    </Text>
                    <Text style={styles.bannerWarningText}>
                      {t("customerPayments.screen.upi.submittedBannerDesc", {
                        amount: submittedUpiBanner.amount,
                        invoiceNumber: activeData.invoice_number,
                      })}
                    </Text>
                  </View>
                ) : null}
                {(activeData.payments ?? []).map((pay) => {
                  const statusMeta = resolvePaymentStatusBadgeMeta(
                    pay.verification_status,
                  );
                  const amtInr =
                    formatCustomerInrCurrency(pay.amount) ?? `₹${pay.amount}`;
                  return (
                    <View key={pay.payment_id} style={styles.itemLineRow}>
                      <View style={styles.itemLineLeft}>
                        <Text style={styles.fieldValue}>
                          {`${pay.payment_mode} • ${amtInr}`}
                        </Text>
                        <Text style={styles.secondaryMetaText}>
                          {formatOrderTimestampLabel(pay.created_at)}
                        </Text>
                        {pay.reference ? (
                          <Text style={styles.secondaryMetaText}>
                            {`${t("customerPayments.screen.upi.referenceLabel")}: ${pay.reference}`}
                          </Text>
                        ) : null}
                      </View>
                      <StatusBadge
                        label={t(statusMeta.key)}
                        tone={statusMeta.tone}
                        size="sm"
                      />
                    </View>
                  );
                })}
              </AppCard>
            ) : null}

            {/* Customer-visible Post-Invoice Credit / Debit Adjustments */}
            {activeData.adjustments && activeData.adjustments.length > 0 ? (
              <AppCard style={styles.cardFull}>
                <SectionHeading
                  title={t("customerPayments.screen.adjustmentsSectionTitle", {
                    count: activeData.adjustments.length,
                  })}
                />
                <Divider spacing="sm" />
                {activeData.adjustments.map((adj) => {
                  const adjInr =
                    formatCustomerInrCurrency(adj.amount) ?? `₹${adj.amount}`;
                  const badgeLabel =
                    adj.adjustment_type === "CREDIT"
                      ? t("customerPayments.screen.adjustmentTypeCreditBadge")
                      : t("customerPayments.screen.adjustmentTypeDebitBadge");
                  return (
                    <View key={adj.adjustment_id} style={styles.itemLineRow}>
                      <View style={styles.itemLineLeft}>
                        <Text style={styles.fieldValue}>
                          {`${adj.adjustment_number} • ${adjInr}`}
                        </Text>
                        <Text style={styles.secondaryMetaText}>{adj.reason}</Text>
                        <Text style={styles.secondaryMetaText}>
                          {formatOrderTimestampLabel(adj.created_at)}
                        </Text>
                      </View>
                      <StatusBadge
                        label={badgeLabel}
                        tone={adj.adjustment_type === "CREDIT" ? "info" : "warning"}
                        size="sm"
                      />
                    </View>
                  );
                })}
              </AppCard>
            ) : null}

            {/* Settled, Excess Credit, or Payment Amount + Method Controls */}
            {activeData.payment_summary_reliable &&
            activeData.has_excess_payment &&
            activeData.excess_paid_amount ? (
              <AppCard style={styles.cardFull}>
                <View style={[styles.bannerBox, styles.bannerWarning]}>
                  <Text style={styles.bannerWarningTitle}>
                    {t("customerPayments.screen.statusExcessPaidBadge")}
                  </Text>
                  <Text style={styles.bannerWarningText}>
                    {t("customerPayments.screen.excessPaidNotice", {
                      amount:
                        formatCustomerInrCurrency(activeData.excess_paid_amount) ??
                        `₹${activeData.excess_paid_amount}`,
                    })}
                  </Text>
                </View>
              </AppCard>
            ) : activeData.payment_summary_reliable && !hasOutstandingBalance ? (
              <AppCard style={styles.cardFull}>
                <View style={[styles.bannerBox, styles.bannerSuccess]}>
                  <Text style={styles.bannerSuccessText}>
                    {t("customerPayments.screen.settledNotice")}
                  </Text>
                </View>
              </AppCard>
            ) : activeData.payment_summary_reliable && hasOutstandingBalance ? (
              <View style={styles.sectionsStack}>
                {/* Payment Amount Selection Card */}
                <AppCard elevated style={styles.cardFull}>
                  <SectionHeading
                    title={t("customerPayments.screen.amountSectionTitle")}
                    subtitle={t("customerPayments.screen.amountSectionSubtitle")}
                  />
                  <Divider spacing="sm" />

                  <View style={styles.modeSelectorRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: amountMode === "FULL" }}
                      onPress={() => {
                        setAmountMode("FULL");
                        setValidationError(null);
                        setIsReviewingSummary(false);
                        setConfirmedPreview(null);
                      }}
                      style={[
                        styles.modeOptionCard,
                        amountMode === "FULL" ? styles.modeOptionSelected : null,
                      ]}
                    >
                      <Text
                        style={[
                          styles.modeOptionTitle,
                          amountMode === "FULL" ? styles.modeOptionTextSelected : null,
                        ]}
                      >
                        {t("customerPayments.screen.fullPaymentOption")}
                      </Text>
                      <Text style={styles.secondaryMetaText}>
                        {t("customerPayments.screen.fullPaymentDesc", {
                          amount: resolvedOutstandingInr ?? "",
                        })}
                      </Text>
                    </Pressable>

                    {activeData.allows_partial_payment ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: amountMode === "PARTIAL" }}
                        onPress={() => {
                          setAmountMode("PARTIAL");
                          setValidationError(null);
                          setIsReviewingSummary(false);
                          setConfirmedPreview(null);
                        }}
                        style={[
                          styles.modeOptionCard,
                          amountMode === "PARTIAL" ? styles.modeOptionSelected : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.modeOptionTitle,
                            amountMode === "PARTIAL" ? styles.modeOptionTextSelected : null,
                          ]}
                        >
                          {t("customerPayments.screen.partialPaymentOption")}
                        </Text>
                        <Text style={styles.secondaryMetaText}>
                          {t("customerPayments.screen.partialPaymentDesc")}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {amountMode === "PARTIAL" && activeData.allows_partial_payment ? (
                    <View style={styles.customAmountBlock}>
                      <AppTextInput
                        label={t("customerPayments.screen.customAmountLabel")}
                        placeholder={t("customerPayments.screen.customAmountPlaceholder")}
                        helperText={t("customerPayments.screen.customAmountHelper", {
                          maxAmount: activeData.outstanding_amount ?? "0.00",
                        })}
                        keyboardType="decimal-pad"
                        value={partialAmountText}
                        onChangeText={(nextText) => {
                          setPartialAmountText(nextText);
                          setValidationError(null);
                          setIsReviewingSummary(false);
                          setConfirmedPreview(null);
                        }}
                        required
                      />
                    </View>
                  ) : null}
                </AppCard>

                {/* Available Payment Methods Card */}
                <AppCard elevated style={styles.cardFull}>
                  <SectionHeading
                    title={t("customerPayments.screen.methodsSectionTitle")}
                    subtitle={t("customerPayments.screen.methodsSectionSubtitle")}
                  />
                  <Divider spacing="sm" />

                  {activeData.available_payment_methods.length === 0 ? (
                    <EmptyState
                      badge={t("customerPayments.screen.unavailableMethodsBadge")}
                      title={t("customerPayments.screen.unavailableMethodsTitle")}
                      description={t("customerPayments.screen.unavailableMethodsDesc")}
                    />
                  ) : (
                    <View style={styles.methodsList}>
                      {activeData.available_payment_methods.map((method) => {
                        const isSelected = selectedMethodCode === method.method_code;
                        const copy = resolveMethodCopy(method, t);
                        return (
                          <Pressable
                            key={method.method_code}
                            accessibilityRole="button"
                            accessibilityState={{ selected: isSelected }}
                            onPress={() => {
                              setSelectedMethodCode(method.method_code);
                              setValidationError(null);
                              setIsReviewingSummary(false);
                              setConfirmedPreview(null);
                            }}
                            style={[
                              styles.methodCard,
                              isSelected ? styles.methodCardSelected : null,
                            ]}
                          >
                            <View style={styles.methodHeaderRow}>
                              <Text
                                style={[
                                  styles.methodTitle,
                                  isSelected ? styles.modeOptionTextSelected : null,
                                ]}
                              >
                                {copy.title}
                              </Text>
                              <StatusBadge
                                label={method.method_code}
                                tone={isSelected ? "success" : "neutral"}
                                size="sm"
                              />
                            </View>
                            <Text style={styles.secondaryMetaText}>
                              {copy.description}
                            </Text>
                            {method.method_code === "UPI" && method.upi_id ? (
                              <View style={styles.upiMetaBox}>
                                <Text style={styles.upiHandleText}>
                                  {`${t("customerPayments.screen.methods.upiHandleLabel")}: ${method.upi_id}`}
                                </Text>
                                {method.upi_display_name ? (
                                  <Text style={styles.secondaryMetaText}>
                                    {`${t("customerPayments.screen.methods.upiPayeeLabel")}: ${method.upi_display_name}`}
                                  </Text>
                                ) : null}
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  )}

                  {activeData.unavailable_payment_methods.length > 0 ? (
                    <View style={styles.unavailableNotesBox}>
                      {activeData.unavailable_payment_methods.map((item) => {
                        const note = resolveUnavailableReasonCopy(item, t);
                        return note ? (
                          <Text key={item.method_code} style={styles.unavailableNoteLine}>
                            {`• ${note}`}
                          </Text>
                        ) : null;
                      })}
                    </View>
                  ) : null}

                  {validationError ? (
                    <View style={[styles.bannerBox, styles.bannerError]}>
                      <Text style={styles.bannerErrorText}>{validationError}</Text>
                    </View>
                  ) : null}

                  {activeData.available_payment_methods.length > 0 &&
                  !isReviewingSummary ? (
                    <View style={styles.reviewActionRow}>
                      <AppButton
                        label={t("customerPayments.screen.reviewSummaryButton")}
                        variant="primary"
                        onPress={handleOpenSummaryReview}
                      />
                    </View>
                  ) : null}
                </AppCard>

                {/* Pre-Proceed Payment Summary Card */}
                {isReviewingSummary &&
                reviewValidation?.valid &&
                activeMethodOption ? (
                  <AppCard elevated style={styles.cardFull}>
                    <SectionHeading
                      title={t("customerPayments.screen.summaryCardTitle")}
                    />
                    <Divider spacing="sm" />

                    <View style={styles.pairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("customerPayments.screen.invoiceNumberLabel")}
                      </Text>
                      <Text style={styles.fieldValue}>
                        {activeData.invoice_number}
                      </Text>
                    </View>
                    <View style={styles.pairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("customerPayments.screen.summaryPaymentTypeLabel")}
                      </Text>
                      <Text style={styles.fieldValue}>
                        {reviewValidation.paymentModeType === "FULL"
                          ? t("customerPayments.screen.summaryModeFull")
                          : t("customerPayments.screen.summaryModePartial")}
                      </Text>
                    </View>
                    <View style={styles.pairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("customerPayments.screen.summaryAmountLabel")}
                      </Text>
                      <Text style={styles.outstandingLargeText}>
                        {reviewValidation.formattedInr}
                      </Text>
                    </View>
                    <View style={styles.pairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("customerPayments.screen.summaryRemainingAfterLabel")}
                      </Text>
                      <Text style={styles.fieldValue}>
                        {reviewValidation.remainingAfterInr}
                      </Text>
                    </View>
                    <View style={styles.pairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("customerPayments.screen.summaryMethodLabel")}
                      </Text>
                      <Text style={styles.fieldValue}>
                        {resolveMethodCopy(activeMethodOption, t).title}
                      </Text>
                    </View>

                    <Text style={styles.noticeParagraph}>
                      {t("customerPayments.screen.summaryVerificationNotice")}
                    </Text>

                    {confirmedPreview ? (
                      <View style={[styles.bannerBox, styles.bannerSuccess]}>
                        <Text style={styles.bannerSuccessTitle}>
                          {t("customerPayments.screen.interfaceReadyFeedbackTitle")}
                        </Text>
                        <Text style={styles.bannerSuccessText}>
                          {confirmedPreview.method.method_code === "CASH"
                            ? t("customerPayments.screen.interfaceReadyCashNotice", {
                                amount: confirmedPreview.amountInr,
                                store: storePrimaryName,
                                invoiceNumber: activeData.invoice_number,
                              })
                            : confirmedPreview.method.method_code === "UPI"
                              ? t("customerPayments.screen.interfaceReadyUpiNotice", {
                                  amount: confirmedPreview.amountInr,
                                  upiId: confirmedPreview.method.upi_id ?? "",
                                  invoiceNumber: activeData.invoice_number,
                                })
                              : t(
                                  "customerPayments.screen.interfaceReadyGatewayNotice",
                                  {
                                    amount: confirmedPreview.amountInr,
                                    invoiceNumber: activeData.invoice_number,
                                  },
                                )}
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.summaryButtons}>
                      {activeMethodOption.method_code === "UPI" &&
                      activeMethodOption.upi_id ? (
                        <View style={styles.upiActionContainer}>
                          <AppButton
                            label={
                              isOpeningUpiApp
                                ? t("customerPayments.screen.upi.openingAppButton")
                                : t("customerPayments.screen.upi.openAppButton")
                            }
                            variant="outline"
                            loading={isOpeningUpiApp}
                            disabled={isOpeningUpiApp || isSubmittingUpi}
                            onPress={() =>
                              handleOpenUpiApp(
                                activeMethodOption,
                                reviewValidation.amountDecimal,
                                activeData.invoice_number,
                              )
                            }
                          />

                          {upiAppUnavailable ? (
                            <View style={[styles.bannerBox, styles.bannerWarning]}>
                              <Text style={styles.bannerWarningText}>
                                {t("customerPayments.screen.upi.appUnavailableNotice")}
                              </Text>
                            </View>
                          ) : null}

                          <AppTextInput
                            label={t("customerPayments.screen.upi.utrLabel")}
                            placeholder={t("customerPayments.screen.upi.utrPlaceholder")}
                            helperText={t("customerPayments.screen.upi.utrHelper")}
                            value={upiReferenceText}
                            onChangeText={(nextRef) => {
                              setUpiReferenceText(nextRef);
                              setUpiActionError(null);
                              upiIdempotencyKeyRef.current = null;
                            }}
                          />

                          <Text style={styles.noticeParagraph}>
                            {t("customerPayments.screen.upi.pendingNotice")}
                          </Text>

                          {upiActionError ? (
                            <View style={[styles.bannerBox, styles.bannerError]}>
                              <Text style={styles.bannerErrorText}>
                                {upiActionError}
                              </Text>
                            </View>
                          ) : null}

                          <AppButton
                            label={
                              isSubmittingUpi
                                ? t("customerPayments.screen.upi.submittingClaimButton")
                                : t("customerPayments.screen.upi.submitClaimButton")
                            }
                            variant="primary"
                            loading={isSubmittingUpi}
                            disabled={isSubmittingUpi || isConfirmingInterface}
                            onPress={() =>
                              handleSubmitUpiClaim(reviewValidation.amountDecimal)
                            }
                          />
                        </View>
                      ) : (
                        <AppButton
                          label={
                            isConfirmingInterface
                              ? t("customerPayments.screen.confirmingButton")
                              : t("customerPayments.screen.confirmInterfaceButton")
                          }
                          variant="primary"
                          loading={isConfirmingInterface}
                          disabled={isConfirmingInterface}
                          onPress={handleConfirmInterfaceProceed}
                        />
                      )}
                      <AppButton
                        label={t("customerPayments.screen.editSelectionButton")}
                        variant="outline"
                        disabled={isConfirmingInterface || isSubmittingUpi}
                        onPress={() => {
                          setIsReviewingSummary(false);
                          setConfirmedPreview(null);
                          setUpiActionError(null);
                        }}
                      />
                    </View>
                  </AppCard>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}

        {navigation.canGoBack() ? (
          <AppButton
            label={t("customerPayments.screen.backToBillsButton")}
            variant="secondary"
            onPress={() => navigation.goBack()}
          />
        ) : null}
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
  sectionsStack: {
    width: "100%",
    gap: theme.spacing.md,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  screenTitle: {
    ...theme.typography.h1,
    color: theme.colors.text,
    marginBottom: theme.spacing.xs,
  },
  metaStack: {
    gap: theme.spacing.xxs,
  },
  topActionsRow: {
    marginTop: theme.spacing.md,
  },
  pairRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  fieldLabel: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    fontWeight: "600",
  },
  fieldValue: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "600",
  },
  storePrimaryText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  secondaryMetaText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  paidValueText: {
    ...theme.typography.body,
    color: theme.colors.success,
    fontWeight: "700",
  },
  pendingValueText: {
    ...theme.typography.body,
    color: theme.colors.warning,
    fontWeight: "700",
  },
  outstandingLargeText: {
    ...theme.typography.h2,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  itemLineRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  itemLineLeft: {
    flex: 1,
    minWidth: 140,
  },
  modeSelectorRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
  },
  modeOptionCard: {
    flex: 1,
    minWidth: 140,
    minHeight: theme.layout.touchTargetMinHeight,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    justifyContent: "center",
  },
  modeOptionSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.background,
  },
  modeOptionTitle: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "700",
  },
  modeOptionTextSelected: {
    color: theme.colors.primary,
  },
  customAmountBlock: {
    marginTop: theme.spacing.md,
  },
  methodsList: {
    gap: theme.spacing.sm,
  },
  methodCard: {
    minHeight: theme.layout.touchTargetMinHeight,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  methodCardSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.background,
  },
  methodHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xxs,
  },
  methodTitle: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "700",
    flex: 1,
  },
  upiMetaBox: {
    marginTop: theme.spacing.xs,
    padding: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  upiHandleText: {
    ...theme.typography.caption,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  unavailableNotesBox: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.xxs,
  },
  unavailableNoteLine: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  reviewActionRow: {
    marginTop: theme.spacing.md,
  },
  bannerBox: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
  },
  bannerWarning: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.warning,
  },
  bannerError: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.error,
  },
  bannerSuccess: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.success,
    gap: theme.spacing.xxs,
  },
  bannerWarningTitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.warning,
    fontWeight: "700",
  },
  bannerWarningText: {
    ...theme.typography.caption,
    color: theme.colors.warning,
    fontWeight: "600",
  },
  upiActionContainer: {
    gap: theme.spacing.xs,
  },
  bannerErrorText: {
    ...theme.typography.caption,
    color: theme.colors.error,
    fontWeight: "600",
  },
  bannerSuccessTitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.success,
    fontWeight: "700",
  },
  bannerSuccessText: {
    ...theme.typography.caption,
    color: theme.colors.success,
    fontWeight: "600",
  },
  noticeParagraph: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.sm,
  },
  summaryButtons: {
    marginTop: theme.spacing.md,
    gap: theme.spacing.xs,
  },
});
