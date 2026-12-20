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
import type { ShopkeeperStackScreenProps } from "@/navigation";
import {
  DEFAULT_PAYMENT_HISTORY_PAGE_SIZE,
  formatOrderTimestampLabel,
  loadShopkeeperOutstandingSummary,
  loadShopkeeperPaymentHistory,
  mergePaginatedShopkeeperPaymentHistory,
  validatePaymentHistoryFilters,
  type CustomerPaymentMethodCode,
  type LoadShopkeeperPaymentHistoryOptions,
  type PaymentVerificationStatus,
  type ShopkeeperOutstandingSummaryLoadResult,
  type ShopkeeperPaymentHistoryItem,
  type ShopkeeperPaymentHistoryLoadResult,
  type UdhaarRequestOptions,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { formatCustomerInrCurrency } from "@/utils";

export type ShopkeeperPaymentHistoryNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperPaymentHistory">["navigation"],
  "navigate" | "goBack"
>;

export interface ShopkeeperPaymentHistoryScreenProps {
  readonly navigation: ShopkeeperPaymentHistoryNavigator;
  readonly route?: ShopkeeperStackScreenProps<"ShopkeeperPaymentHistory">["route"];
  readonly expectedStoreId?: string;
  readonly loadHistory?: (
    options?: LoadShopkeeperPaymentHistoryOptions,
  ) => Promise<ShopkeeperPaymentHistoryLoadResult>;
  readonly loadSummary?: (
    options?: UdhaarRequestOptions & {
      readonly dateFrom?: string;
      readonly dateTo?: string;
    },
  ) => Promise<ShopkeeperOutstandingSummaryLoadResult>;
  readonly initialHistoryState?: ShopkeeperPaymentHistoryLoadResult;
  readonly initialSummaryState?: ShopkeeperOutstandingSummaryLoadResult;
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

export function ShopkeeperPaymentHistoryScreen({
  navigation,
  route,
  expectedStoreId,
  loadHistory,
  loadSummary,
  initialHistoryState,
  initialSummaryState,
}: ShopkeeperPaymentHistoryScreenProps): React.JSX.Element {
  const { t } = useTranslation();
  const responsive = useResponsiveLayout();
  const scopedStoreId = expectedStoreId ?? route?.params?.expectedStoreId;
  const scopedCustomerId = route?.params?.customerId;
  const scopedInvoiceId = route?.params?.invoiceId;
  const scopedInvoiceNumber = route?.params?.invoiceNumber ?? "";

  const [historyState, setHistoryState] =
    useState<ShopkeeperPaymentHistoryLoadResult | null>(initialHistoryState ?? null);
  const [summaryState, setSummaryState] =
    useState<ShopkeeperOutstandingSummaryLoadResult | null>(initialSummaryState ?? null);

  const [searchInput, setSearchInput] = useState<string>(scopedInvoiceNumber);
  const [modeFilter, setModeFilter] = useState<CustomerPaymentMethodCode | undefined>(undefined);
  const [statusFilter, setStatusFilter] = useState<PaymentVerificationStatus | undefined>(
    undefined,
  );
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
      readonly search?: string;
      readonly paymentMode?: CustomerPaymentMethodCode;
      readonly verificationStatus?: PaymentVerificationStatus;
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
        const histPromise = (loadHistory ?? loadShopkeeperPaymentHistory)({
          customerId: scopedCustomerId,
          invoiceId: scopedInvoiceId,
          page: options.page,
          pageSize: DEFAULT_PAYMENT_HISTORY_PAGE_SIZE,
          search: options.search,
          paymentMode: options.paymentMode,
          verificationStatus: options.verificationStatus,
          dateFrom: options.dateFrom,
          dateTo: options.dateTo,
          minAmount: options.minAmount,
          maxAmount: options.maxAmount,
          expectedStoreId: scopedStoreId,
          signal: options.signal,
        });
        const sumPromise = options.append
          ? Promise.resolve(null)
          : (loadSummary ?? loadShopkeeperOutstandingSummary)({
              expectedStoreId: scopedStoreId,
              dateFrom: options.dateFrom,
              dateTo: options.dateTo,
              signal: options.signal,
            });
        const [histRes, sumRes] = await Promise.all([histPromise, sumPromise]);
        if (!mountedRef.current || options.signal?.aborted) return;
        if (options.append && histRes.status === "ready") {
          setHistoryState((prev) =>
            prev?.status === "ready"
              ? {
                  ...histRes,
                  payments: mergePaginatedShopkeeperPaymentHistory(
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
    [loadHistory, loadSummary, scopedCustomerId, scopedInvoiceId, scopedStoreId],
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
    const nextSearch = overrides?.resetAll ? scopedInvoiceNumber : searchInput;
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
    const nextFrom = overrides?.resetAll ? "" : dateFromInput;
    const nextTo = overrides?.resetAll ? "" : dateToInput;
    const nextMin = overrides?.resetAll ? "" : minAmountInput;
    const nextMax = overrides?.resetAll ? "" : maxAmountInput;

    if (overrides?.resetAll) {
      setSearchInput(scopedInvoiceNumber);
      setModeFilter(undefined);
      setStatusFilter(undefined);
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
      search: nextSearch,
      paymentMode: nextMode,
      verificationStatus: nextStatus,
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
      search: searchInput,
      paymentMode: modeFilter,
      verificationStatus: statusFilter,
      dateFrom: dateFromInput,
      dateTo: dateToInput,
      minAmount: minAmountInput,
      maxAmount: maxAmountInput,
      signal: controller.signal,
    });
  };

  const summary = summaryState?.status === "ready" ? summaryState.summary : null;
  const loadedPayments: ReadonlyArray<ShopkeeperPaymentHistoryItem> =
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
              label={t("paymentHistory.shopkeeper.headerBadge")}
              tone="info"
              size="sm"
            />
          </View>
          <Text style={styles.screenTitle}>{t("paymentHistory.shopkeeper.title")}</Text>
          <Text style={styles.screenSubtitle}>
            {t("paymentHistory.shopkeeper.subtitle")}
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
            <SectionHeading title={t("paymentHistory.shopkeeper.overviewCardTitle")} />
            <Divider spacing="sm" />
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("udhaar.shopkeeper.storeTotalDueLabel")}
              </Text>
              <Text style={styles.dueAmountText}>
                {formatMoney(summary.total_outstanding_udhaar)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("udhaar.shopkeeper.customersWithDueLabel")}
              </Text>
              <Text style={styles.fieldValue}>
                {summary.customers_with_outstanding_count} /{" "}
                {summary.total_registered_customers_count}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("paymentHistory.shopkeeper.registeredCashLabel")}
              </Text>
              <Text style={styles.fieldValue}>
                {formatMoney(summary.registered_verified_cash_payments)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("paymentHistory.shopkeeper.walkinCashLabel")}
              </Text>
              <Text style={styles.fieldValue}>
                {formatMoney(summary.walkin_verified_cash_payments)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("paymentHistory.common.verifiedUpiLabel")}
              </Text>
              <Text style={styles.fieldValue}>
                {formatMoney(summary.total_verified_upi_payments)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("paymentHistory.common.pendingUpiLabel")}
              </Text>
              <Text style={styles.fieldValue}>
                {formatMoney(summary.total_pending_upi_claims)}
              </Text>
            </View>
            <View style={styles.pairRow}>
              <Text style={styles.fieldLabel}>
                {t("paymentHistory.shopkeeper.rangeCollectionsLabel")}
              </Text>
              <Text style={styles.settledAmountSmall}>
                {formatMoney(summary.date_range_verified_collections)}
              </Text>
            </View>
            {summary.total_excess_credit !== "0.00" ? (
              <View style={styles.infoBox}>
                <Text style={styles.infoBoxText}>
                  {t("udhaar.shopkeeper.storeExcessCreditLabel")}:{" "}
                  {formatMoney(summary.total_excess_credit)}
                </Text>
              </View>
            ) : null}
          </AppCard>
        ) : null}

        <AppCard style={styles.cardFull}>
          <SectionHeading title={t("paymentHistory.filters.title")} />
          <AppTextInput
            label={t("paymentHistory.filters.searchLabel")}
            value={searchInput}
            placeholder={t("paymentHistory.filters.searchPlaceholder")}
            onChangeText={setSearchInput}
          />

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
            <LoadingIndicator message={t("paymentHistory.shopkeeper.loadingMessage")} />
          </AppCard>
        ) : historyState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("udhaar.shopkeeper.signInRequiredBadge")}
              title={t("udhaar.shopkeeper.signInRequiredTitle")}
              description={t("udhaar.shopkeeper.signInRequiredDesc")}
              actionLabel={t("common.retry")}
              onAction={() => applyFilters()}
            />
          </AppCard>
        ) : historyState?.status === "not_found" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("udhaar.shopkeeper.detailNotFoundBadge")}
              title={t("udhaar.shopkeeper.detailNotFoundTitle")}
              description={t("udhaar.shopkeeper.detailNotFoundDesc")}
              actionLabel={t("common.goBack")}
              onAction={() => navigation.goBack()}
            />
          </AppCard>
        ) : historyState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("paymentHistory.shopkeeper.errorTitle")}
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
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("paymentHistory.common.pendingUpiLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {formatMoney(historyState.summary.pending_upi_total)}
                </Text>
              </View>
            </AppCard>

            {loadedPayments.length === 0 ? (
              <AppCard style={styles.cardFull}>
                <EmptyState
                  badge={t("paymentHistory.shopkeeper.emptyBadge")}
                  title={t("paymentHistory.shopkeeper.emptyTitle")}
                  description={t("paymentHistory.shopkeeper.emptyDesc")}
                />
              </AppCard>
            ) : (
              <View style={styles.listStack}>
                {loadedPayments.map((item) => {
                  const statusLabel = t(`paymentHistory.statuses.${item.verification_status}`);
                  const modeLabel = t(`paymentHistory.modes.${item.payment_mode}`);
                  return (
                    <AppCard key={item.payment_id} elevated style={styles.cardFull}>
                      <View style={styles.rowHeader}>
                        <View style={styles.rowTitleBlock}>
                          <Text style={styles.itemTitleText}>{item.invoice_number}</Text>
                          <Text style={styles.metaText}>
                            {item.customer_name}
                            {item.customer_mobile ? ` • ${item.customer_mobile}` : ""}
                          </Text>
                          <Text style={styles.metaText}>
                            {formatOrderTimestampLabel(item.created_at)}
                          </Text>
                        </View>
                        <StatusBadge
                          label={statusLabel}
                          tone={statusBadgeTone(item.verification_status)}
                          size="sm"
                        />
                      </View>

                      {item.is_walkin_cash_generic ? (
                        <View style={styles.badgeRow}>
                          <StatusBadge
                            label={t("paymentHistory.shopkeeper.walkinPrivacyBadge")}
                            tone="neutral"
                            size="sm"
                          />
                        </View>
                      ) : null}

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

                      {item.recorded_by_name ? (
                        <Text style={styles.metaText}>
                          {t("paymentHistory.shopkeeper.recordedByLabel")}:{" "}
                          {item.recorded_by_name}
                        </Text>
                      ) : null}

                      {item.verified_by_name ? (
                        <Text style={styles.metaText}>
                          {t("paymentHistory.shopkeeper.verifiedByLabel")}:{" "}
                          {item.verified_by_name}
                        </Text>
                      ) : null}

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

                      {!item.is_walkin_cash_generic ? (
                        <View style={styles.itemButtonRow}>
                          <AppButton
                            label={t("udhaar.shopkeeper.openDetailButton")}
                            variant="outline"
                            onPress={() =>
                              navigation.navigate("ShopkeeperCustomerUdhaarDetail", {
                                customerId: item.customer_id,
                                customerName: item.customer_name,
                                mobileNumber: item.customer_mobile ?? undefined,
                                expectedStoreId: scopedStoreId ?? item.store_id,
                              })
                            }
                          />
                        </View>
                      ) : null}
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
