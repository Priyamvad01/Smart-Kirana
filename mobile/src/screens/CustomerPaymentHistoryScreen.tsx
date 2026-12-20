import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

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
  DEFAULT_PAYMENT_HISTORY_PAGE_SIZE,
  formatOrderTimestampLabel,
  loadCustomerOutstandingSummary,
  loadCustomerPaymentHistory,
  mergePaginatedCustomerPaymentHistory,
  validatePaymentHistoryFilters,
  type CustomerOutstandingSummaryLoadResult,
  type CustomerPaymentHistoryItem,
  type CustomerPaymentHistoryLoadResult,
  type CustomerPaymentMethodCode,
  type LoadCustomerPaymentHistoryOptions,
  type PaymentVerificationStatus,
  type UdhaarRequestOptions,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { formatCustomerInrCurrency } from "@/utils";

export type CustomerPaymentHistoryNavigator = Pick<
  CustomerStackScreenProps<"CustomerPaymentHistory">["navigation"],
  "navigate" | "goBack"
>;

export interface CustomerPaymentHistoryScreenProps {
  readonly navigation: CustomerPaymentHistoryNavigator;
  readonly route?: CustomerStackScreenProps<"CustomerPaymentHistory">["route"];
  readonly expectedStoreId?: string;
  readonly expectedCustomerId?: string;
  readonly loadHistory?: (
    options?: LoadCustomerPaymentHistoryOptions,
  ) => Promise<CustomerPaymentHistoryLoadResult>;
  readonly loadSummary?: (
    options?: UdhaarRequestOptions,
  ) => Promise<CustomerOutstandingSummaryLoadResult>;
  readonly initialHistoryState?: CustomerPaymentHistoryLoadResult;
  readonly initialSummaryState?: CustomerOutstandingSummaryLoadResult;
}

function formatMoney(value: string): string {
  return formatCustomerInrCurrency(value) ?? `₹${value}`;
}

function statusBadgeTone(
  status: PaymentVerificationStatus,
): "success" | "warning" | "info" | "neutral" {
  switch (status) {
    case "VERIFIED":
      return "success";
    case "PENDING":
      return "info";
    case "REJECTED":
    case "FAILED":
      return "warning";
    default:
      return "neutral";
  }
}

export function CustomerPaymentHistoryScreen({
  navigation,
  route,
  expectedStoreId,
  expectedCustomerId,
  loadHistory,
  loadSummary,
  initialHistoryState,
  initialSummaryState,
}: CustomerPaymentHistoryScreenProps): React.JSX.Element {
  const { t, language } = useTranslation();
  const responsive = useResponsiveLayout();
  const scopedStoreId = expectedStoreId ?? route?.params?.expectedStoreId;
  const scopedInvoiceId = route?.params?.invoiceId;
  const scopedInvoiceNumber = route?.params?.invoiceNumber ?? "";

  const [historyState, setHistoryState] =
    useState<CustomerPaymentHistoryLoadResult | null>(initialHistoryState ?? null);
  const [summaryState, setSummaryState] =
    useState<CustomerOutstandingSummaryLoadResult | null>(initialSummaryState ?? null);

  const [modeFilter, setModeFilter] = useState<CustomerPaymentMethodCode | undefined>(undefined);
  const [statusFilter, setStatusFilter] = useState<PaymentVerificationStatus | undefined>(
    undefined,
  );
  const [invoiceNumberInput, setInvoiceNumberInput] = useState<string>(scopedInvoiceNumber);
  const [dateFromInput, setDateFromInput] = useState<string>("");
  const [dateToInput, setDateToInput] = useState<string>("");
  const [minAmountInput, setMinAmountInput] = useState<string>("");
  const [maxAmountInput, setMaxAmountInput] = useState<string>("");
  const [filterError, setFilterError] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(
    initialHistoryState === undefined && initialSummaryState === undefined,
  );
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);
  const controllerRef = useRef<AbortController | null>(null);

  const runLoad = useCallback(
    async (options: {
      readonly page: number;
      readonly append: boolean;
      readonly paymentMode?: CustomerPaymentMethodCode;
      readonly verificationStatus?: PaymentVerificationStatus;
      readonly invoiceNumber?: string;
      readonly dateFrom?: string;
      readonly dateTo?: string;
      readonly minAmount?: string;
      readonly maxAmount?: string;
      readonly signal?: AbortSignal;
    }): Promise<void> => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (options.append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      try {
        const histPromise = (loadHistory ?? loadCustomerPaymentHistory)({
          invoiceId: scopedInvoiceId,
          page: options.page,
          pageSize: DEFAULT_PAYMENT_HISTORY_PAGE_SIZE,
          paymentMode: options.paymentMode,
          verificationStatus: options.verificationStatus,
          invoiceNumber: scopedInvoiceId ? undefined : options.invoiceNumber,
          dateFrom: options.dateFrom,
          dateTo: options.dateTo,
          minAmount: options.minAmount,
          maxAmount: options.maxAmount,
          expectedStoreId: scopedStoreId,
          expectedCustomerId,
          signal: options.signal,
        });
        const sumPromise = options.append
          ? Promise.resolve(null)
          : (loadSummary ?? loadCustomerOutstandingSummary)({
              expectedStoreId: scopedStoreId,
              expectedCustomerId,
              signal: options.signal,
            });
        const [histRes, sumRes] = await Promise.all([histPromise, sumPromise]);
        if (!mountedRef.current || options.signal?.aborted) return;
        if (options.append && histRes.status === "ready") {
          setHistoryState((prev) =>
            prev?.status === "ready"
              ? {
                  ...histRes,
                  payments: mergePaginatedCustomerPaymentHistory(
                    prev.payments,
                    histRes.payments,
                  ),
                }
              : histRes,
          );
        } else {
          setHistoryState(histRes);
        }
        if (sumRes !== null) {
          setSummaryState(sumRes);
        }
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && !options.signal?.aborted) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [
      expectedCustomerId,
      loadHistory,
      loadSummary,
      scopedInvoiceId,
      scopedStoreId,
    ],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (initialHistoryState !== undefined && initialSummaryState !== undefined) {
      return () => {
        mountedRef.current = false;
      };
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad({ page: 1, append: false, signal: controller.signal });
    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [initialHistoryState, initialSummaryState, runLoad]);

  const applyFilters = (overrides?: {
    readonly paymentMode?: CustomerPaymentMethodCode;
    readonly verificationStatus?: PaymentVerificationStatus;
    readonly resetAll?: boolean;
  }): void => {
    const nextMode = overrides?.resetAll
      ? undefined
      : overrides && "paymentMode" in overrides
        ? overrides.paymentMode
        : modeFilter;
    const nextStatus = overrides?.resetAll
      ? undefined
      : overrides && "verificationStatus" in overrides
        ? overrides.verificationStatus
        : statusFilter;
    const nextInv = overrides?.resetAll ? scopedInvoiceNumber : invoiceNumberInput;
    const nextFrom = overrides?.resetAll ? "" : dateFromInput;
    const nextTo = overrides?.resetAll ? "" : dateToInput;
    const nextMin = overrides?.resetAll ? "" : minAmountInput;
    const nextMax = overrides?.resetAll ? "" : maxAmountInput;

    if (overrides?.resetAll) {
      setModeFilter(undefined);
      setStatusFilter(undefined);
      setInvoiceNumberInput(scopedInvoiceNumber);
      setDateFromInput("");
      setDateToInput("");
      setMinAmountInput("");
      setMaxAmountInput("");
    }

    const validation = validatePaymentHistoryFilters({
      dateFrom: nextFrom,
      dateTo: nextTo,
      minAmount: nextMin,
      maxAmount: nextMax,
    });
    if (!validation.ok) {
      const msgMap = {
        invalid_date: t("paymentHistory.filters.invalidDateError"),
        invalid_date_range: t("paymentHistory.filters.invalidDateRangeError"),
        invalid_amount: t("paymentHistory.filters.invalidAmountError"),
        invalid_amount_range: t("paymentHistory.filters.invalidAmountRangeError"),
      } as const;
      setFilterError(msgMap[validation.error]);
      return;
    }

    setFilterError(null);
    controllerRef.current?.abort();
    inFlightRef.current = false;
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad({
      page: 1,
      append: false,
      paymentMode: nextMode,
      verificationStatus: nextStatus,
      invoiceNumber: nextInv,
      dateFrom: nextFrom,
      dateTo: nextTo,
      minAmount: nextMin,
      maxAmount: nextMax,
      signal: controller.signal,
    });
  };

  const handleLoadMore = (): void => {
    if (
      inFlightRef.current ||
      isLoading ||
      isLoadingMore ||
      historyState?.status !== "ready" ||
      !historyState.meta.has_next
    ) {
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad({
      page: historyState.meta.page + 1,
      append: true,
      paymentMode: modeFilter,
      verificationStatus: statusFilter,
      invoiceNumber: invoiceNumberInput,
      dateFrom: dateFromInput,
      dateTo: dateToInput,
      minAmount: minAmountInput,
      maxAmount: maxAmountInput,
      signal: controller.signal,
    });
  };

  const summary = summaryState?.status === "ready" ? summaryState.summary : null;
  const loadedPayments: ReadonlyArray<CustomerPaymentHistoryItem> =
    historyState?.status === "ready" ? historyState.payments : [];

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
              label={t("paymentHistory.customer.headerBadge")}
              tone="info"
              size="sm"
            />
            {summary ? (
              <StatusBadge
                label={
                  summary.ledger_reconciled
                    ? t("udhaar.common.reconciledBadge")
                    : t("udhaar.common.reconciledWarning")
                }
                tone={summary.ledger_reconciled ? "success" : "warning"}
                size="sm"
              />
            ) : null}
          </View>
          <Text style={styles.screenTitle}>{t("paymentHistory.customer.title")}</Text>
          <Text style={styles.screenSubtitle}>
            {t("paymentHistory.customer.subtitle")}
          </Text>

          <View style={styles.topButtonRow}>
            <AppButton
              label={t("paymentHistory.common.refreshButton")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading || isLoadingMore}
              onPress={() => applyFilters()}
            />
            <AppButton
              label={t("common.goBack")}
              variant="secondary"
              onPress={() => navigation.goBack()}
            />
          </View>
        </AppCard>

        {summary ? (
          <AppCard elevated style={styles.cardFull}>
            <SectionHeading title={t("paymentHistory.customer.summaryCardTitle")} />
            <Divider spacing="sm" />
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>{t("udhaar.customer.totalDueLabel")}</Text>
              <Text
                style={
                  summary.total_outstanding_udhaar === "0.00"
                    ? styles.settledAmountText
                    : styles.dueAmountText
                }
              >
                {formatMoney(summary.total_outstanding_udhaar)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("udhaar.common.verifiedPaymentsLabel")}
              </Text>
              <Text style={styles.fieldValue}>
                {formatMoney(summary.total_verified_payments)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>{t("paymentHistory.common.pendingUpiLabel")}</Text>
              <Text style={styles.fieldValue}>
                {formatMoney(summary.total_pending_upi_claims)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("paymentHistory.customer.rejectedClaimsLabel")}
              </Text>
              <Text style={styles.fieldValue}>
                {formatMoney(summary.total_rejected_or_failed_claims)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("paymentHistory.customer.debitCreditAdjLabel")}
              </Text>
              <Text style={styles.fieldValue}>
                +{formatMoney(summary.total_debit_adjustments)} / −
                {formatMoney(summary.total_credit_adjustments)}
              </Text>
            </View>
            {summary.latest_payment_at ? (
              <Text style={styles.metaText}>
                {t("paymentHistory.customer.latestPaymentLabel")}:{" "}
                {formatOrderTimestampLabel(summary.latest_payment_at)}
              </Text>
            ) : null}
            {summary.latest_activity_at ? (
              <Text style={styles.metaText}>
                {t("paymentHistory.customer.latestActivityLabel")}:{" "}
                {formatOrderTimestampLabel(summary.latest_activity_at)}
              </Text>
            ) : null}
            {summary.total_excess_credit !== "0.00" ? (
              <View style={styles.infoBox}>
                <Text style={styles.infoBoxText}>
                  {t("udhaar.common.excessCreditNotice", {
                    amount: formatMoney(summary.total_excess_credit),
                  })}
                </Text>
              </View>
            ) : null}
          </AppCard>
        ) : null}

        <AppCard style={styles.cardFull}>
          <SectionHeading title={t("paymentHistory.filters.title")} />
          <Text style={styles.filterGroupLabel}>
            {t("paymentHistory.filters.methodLabel")}
          </Text>
          <View style={styles.chipRow}>
            {(
              [
                { value: undefined, label: t("paymentHistory.modes.ALL") },
                { value: "CASH", label: t("paymentHistory.modes.CASH") },
                { value: "UPI", label: t("paymentHistory.modes.UPI") },
              ] as const
            ).map((opt) => (
              <View key={opt.label} style={styles.chipSlot}>
                <AppButton
                  label={opt.label}
                  variant={modeFilter === opt.value ? "primary" : "outline"}
                  onPress={() => {
                    setModeFilter(opt.value);
                    applyFilters({ paymentMode: opt.value });
                  }}
                />
              </View>
            ))}
          </View>

          <Text style={styles.filterGroupLabel}>
            {t("paymentHistory.filters.statusLabel")}
          </Text>
          <View style={styles.chipRow}>
            {(
              [
                { value: undefined, label: t("paymentHistory.statuses.ALL") },
                { value: "VERIFIED", label: t("paymentHistory.statuses.VERIFIED") },
                { value: "PENDING", label: t("paymentHistory.statuses.PENDING") },
                { value: "REJECTED", label: t("paymentHistory.statuses.REJECTED") },
                { value: "FAILED", label: t("paymentHistory.statuses.FAILED") },
              ] as const
            ).map((opt) => (
              <View key={opt.label} style={styles.chipSlot}>
                <AppButton
                  label={opt.label}
                  variant={statusFilter === opt.value ? "primary" : "outline"}
                  onPress={() => {
                    setStatusFilter(opt.value);
                    applyFilters({ verificationStatus: opt.value });
                  }}
                />
              </View>
            ))}
          </View>

          {!scopedInvoiceId ? (
            <AppTextInput
              label={t("paymentHistory.filters.invoiceNumberLabel")}
              value={invoiceNumberInput}
              placeholder={t("paymentHistory.filters.invoiceNumberPlaceholder")}
              onChangeText={setInvoiceNumberInput}
            />
          ) : null}

          <View style={styles.twoColRow}>
            <View style={styles.twoColSlot}>
              <AppTextInput
                label={t("paymentHistory.filters.dateFromLabel")}
                value={dateFromInput}
                placeholder={t("paymentHistory.filters.datePlaceholder")}
                onChangeText={setDateFromInput}
              />
            </View>
            <View style={styles.twoColSlot}>
              <AppTextInput
                label={t("paymentHistory.filters.dateToLabel")}
                value={dateToInput}
                placeholder={t("paymentHistory.filters.datePlaceholder")}
                onChangeText={setDateToInput}
              />
            </View>
          </View>

          <View style={styles.twoColRow}>
            <View style={styles.twoColSlot}>
              <AppTextInput
                label={t("paymentHistory.filters.minAmountLabel")}
                value={minAmountInput}
                placeholder="0.00"
                keyboardType="decimal-pad"
                onChangeText={setMinAmountInput}
              />
            </View>
            <View style={styles.twoColSlot}>
              <AppTextInput
                label={t("paymentHistory.filters.maxAmountLabel")}
                value={maxAmountInput}
                placeholder="1000.00"
                keyboardType="decimal-pad"
                onChangeText={setMaxAmountInput}
              />
            </View>
          </View>

          {filterError ? <Text style={styles.errorBannerText}>{filterError}</Text> : null}

          <View style={styles.twoColRow}>
            <View style={styles.twoColSlot}>
              <AppButton
                label={t("paymentHistory.filters.applyButton")}
                variant="primary"
                onPress={() => applyFilters()}
              />
            </View>
            <View style={styles.twoColSlot}>
              <AppButton
                label={t("paymentHistory.filters.resetButton")}
                variant="secondary"
                onPress={() => applyFilters({ resetAll: true })}
              />
            </View>
          </View>
        </AppCard>

        {isLoading && historyState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator message={t("paymentHistory.customer.loadingMessage")} />
          </AppCard>
        ) : historyState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("udhaar.customer.signInRequiredBadge")}
              title={t("udhaar.customer.signInRequiredTitle")}
              description={t("udhaar.customer.signInRequiredDesc")}
              actionLabel={t("common.retry")}
              onAction={() => applyFilters()}
            />
          </AppCard>
        ) : historyState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("paymentHistory.customer.errorTitle")}
              message={historyState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={() => applyFilters()}
            />
          </AppCard>
        ) : historyState?.status === "ready" ? (
          <>
            <AppCard style={styles.cardFull}>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("paymentHistory.common.summaryCountLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {historyState.summary.total_matching_count}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("paymentHistory.common.verifiedTotalLabel")}
                </Text>
                <Text style={styles.settledAmountSmall}>
                  {formatMoney(historyState.summary.verified_total)}
                </Text>
              </View>
              {historyState.summary.pending_upi_total !== "0.00" ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("paymentHistory.common.pendingUpiLabel")}
                  </Text>
                  <Text style={styles.fieldValue}>
                    {formatMoney(historyState.summary.pending_upi_total)}
                  </Text>
                </View>
              ) : null}
            </AppCard>

            {loadedPayments.length === 0 ? (
              <AppCard style={styles.cardFull}>
                <EmptyState
                  badge={t("paymentHistory.customer.emptyBadge")}
                  title={t("paymentHistory.customer.emptyTitle")}
                  description={t("paymentHistory.customer.emptyDesc")}
                />
              </AppCard>
            ) : (
              <View style={styles.listStack}>
                {loadedPayments.map((item) => {
                  const storeDisplay =
                    language === "hi" && item.store_name_hi
                      ? item.store_name_hi
                      : item.store_name_en;
                  const statusLabel = t(`paymentHistory.statuses.${item.verification_status}`);
                  const modeLabel = t(`paymentHistory.modes.${item.payment_mode}`);
                  return (
                    <AppCard key={item.payment_id} elevated style={styles.cardFull}>
                      <View style={styles.rowHeader}>
                        <View style={styles.rowTitleBlock}>
                          <Text style={styles.itemTitleText}>{item.invoice_number}</Text>
                          <Text style={styles.metaText}>
                            {storeDisplay} • {formatOrderTimestampLabel(item.created_at)}
                          </Text>
                        </View>
                        <StatusBadge
                          label={statusLabel}
                          tone={statusBadgeTone(item.verification_status)}
                          size="sm"
                        />
                      </View>

                      <Divider spacing="sm" />

                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>{modeLabel}</Text>
                        <Text style={styles.itemAmountText}>{formatMoney(item.amount)}</Text>
                      </View>

                      {item.reference_masked ? (
                        <Text style={styles.metaText}>
                          {t("paymentHistory.common.referenceLabel")}:{" "}
                          {item.reference_masked}
                        </Text>
                      ) : null}

                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("paymentHistory.common.invoiceTotalLabel")}
                        </Text>
                        <Text style={styles.fieldValue}>
                          {formatMoney(item.invoice_net_payable)}
                        </Text>
                      </View>

                      {item.verification_status === "VERIFIED" &&
                      item.outstanding_after_payment !== null ? (
                        <View style={styles.pairRow}>
                          <Text style={styles.fieldLabel}>
                            {t("paymentHistory.common.afterPaymentBalanceLabel")}
                          </Text>
                          <Text style={styles.fieldValue}>
                            {formatMoney(item.outstanding_after_payment)}
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.noticeBox}>
                          <Text style={styles.noticeText}>
                            {t("paymentHistory.common.unverifiedNoBalanceChange")}
                          </Text>
                        </View>
                      )}

                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("paymentHistory.common.currentOutstandingLabel")}
                        </Text>
                        <Text
                          style={
                            item.invoice_current_outstanding === "0.00"
                              ? styles.settledAmountSmall
                              : styles.dueAmountSmall
                          }
                        >
                          {formatMoney(item.invoice_current_outstanding)}
                        </Text>
                      </View>

                      <View style={styles.itemButtonRow}>
                        <AppButton
                          label={t("paymentHistory.customer.payBillButton")}
                          variant="outline"
                          onPress={() =>
                            navigation.navigate("CustomerPayment", {
                              invoiceId: item.invoice_id,
                              invoiceNumber: item.invoice_number,
                              expectedStoreId: scopedStoreId ?? item.store_id,
                            })
                          }
                        />
                      </View>
                    </AppCard>
                  );
                })}

                {historyState.meta.has_next ? (
                  <AppButton
                    label={
                      isLoadingMore
                        ? t("paymentHistory.common.loadingMore")
                        : t("paymentHistory.common.loadMoreButton")
                    }
                    variant="secondary"
                    loading={isLoadingMore}
                    disabled={isLoading || isLoadingMore}
                    onPress={handleLoadMore}
                  />
                ) : null}
              </View>
            )}
          </>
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
  topButtonRow: {
    marginTop: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  pairRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  fieldLabel: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    fontWeight: "600",
    flexShrink: 1,
  },
  fieldValue: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "600",
  },
  dueAmountText: {
    ...theme.typography.h2,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  settledAmountText: {
    ...theme.typography.h2,
    color: theme.colors.success,
    fontWeight: "700",
  },
  dueAmountSmall: {
    ...theme.typography.body,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  settledAmountSmall: {
    ...theme.typography.body,
    color: theme.colors.success,
    fontWeight: "700",
  },
  itemAmountText: {
    ...theme.typography.h3,
    color: theme.colors.text,
    fontWeight: "700",
  },
  filterGroupLabel: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    fontWeight: "700",
    marginTop: theme.spacing.sm,
    marginBottom: theme.spacing.xs,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  chipSlot: {
    minWidth: 100,
  },
  twoColRow: {
    flexDirection: "row",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  twoColSlot: {
    flex: 1,
  },
  errorBannerText: {
    ...theme.typography.caption,
    color: theme.colors.error,
    fontWeight: "600",
    marginTop: theme.spacing.xs,
  },
  infoBox: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.infoBackground,
  },
  infoBoxText: {
    ...theme.typography.caption,
    color: theme.colors.info,
    fontWeight: "600",
  },
  noticeBox: {
    marginTop: theme.spacing.xs,
    padding: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.warningBackground,
  },
  noticeText: {
    ...theme.typography.caption,
    color: theme.colors.warningText,
    fontWeight: "600",
  },
  listStack: {
    width: "100%",
    gap: theme.spacing.md,
  },
  rowHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  rowTitleBlock: {
    flex: 1,
    minWidth: 160,
  },
  itemTitleText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  metaText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  itemButtonRow: {
    marginTop: theme.spacing.md,
  },
});
