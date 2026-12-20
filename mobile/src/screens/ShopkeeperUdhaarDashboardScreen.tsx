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
  DEFAULT_UDHAAR_PAGE_SIZE,
  formatOrderTimestampLabel,
  loadShopkeeperOutstandingInvoices,
  loadShopkeeperOutstandingSummary,
  loadShopkeeperUdhaarDashboard,
  mergePaginatedShopkeeperOutstandingInvoices,
  mergePaginatedShopkeeperUdhaarCustomers,
  type ShopkeeperCustomerUdhaarSummaryItem,
  type ShopkeeperOutstandingInvoiceItem,
  type ShopkeeperOutstandingInvoicesLoadResult,
  type ShopkeeperOutstandingSummaryLoadResult,
  type ShopkeeperUdhaarDashboardLoadResult,
  type ShopkeeperUdhaarDashboardOptions,
  type UdhaarCustomerStatusFilter,
  type UdhaarRequestOptions,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { formatCustomerInrCurrency } from "@/utils";

export type ShopkeeperUdhaarDashboardNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperUdhaar">["navigation"],
  "navigate" | "goBack"
>;

export type ShopkeeperUdhaarFilterMode = UdhaarCustomerStatusFilter | "INVOICES";

export interface ShopkeeperUdhaarDashboardScreenProps {
  readonly navigation: ShopkeeperUdhaarDashboardNavigator;
  readonly route?: ShopkeeperStackScreenProps<"ShopkeeperUdhaar">["route"];
  readonly expectedStoreId?: string;
  readonly loadDashboard?: (
    options?: ShopkeeperUdhaarDashboardOptions,
  ) => Promise<ShopkeeperUdhaarDashboardLoadResult>;
  readonly loadStoreSummary?: (
    options?: UdhaarRequestOptions,
  ) => Promise<ShopkeeperOutstandingSummaryLoadResult>;
  readonly loadOutstandingInvoices?: (options: {
    readonly onlyOutstanding?: boolean;
    readonly search?: string;
    readonly page?: number;
    readonly pageSize?: number;
    readonly expectedStoreId?: string;
    readonly signal?: AbortSignal;
  }) => Promise<ShopkeeperOutstandingInvoicesLoadResult>;
  readonly initialState?: ShopkeeperUdhaarDashboardLoadResult;
  readonly initialStoreSummaryState?: ShopkeeperOutstandingSummaryLoadResult;
  readonly initialInvoicesState?: ShopkeeperOutstandingInvoicesLoadResult;
}

function formatMoney(value: string): string {
  return formatCustomerInrCurrency(value) ?? `₹${value}`;
}

export function ShopkeeperUdhaarDashboardScreen({
  navigation,
  route,
  expectedStoreId,
  loadDashboard,
  loadStoreSummary,
  loadOutstandingInvoices,
  initialState,
  initialStoreSummaryState,
  initialInvoicesState,
}: ShopkeeperUdhaarDashboardScreenProps): React.JSX.Element {
  const { t } = useTranslation();
  const responsive = useResponsiveLayout();
  const scopedStoreId = expectedStoreId ?? route?.params?.expectedStoreId;

  const [dashboardState, setDashboardState] =
    useState<ShopkeeperUdhaarDashboardLoadResult | null>(initialState ?? null);
  const [storeSummaryState, setStoreSummaryState] =
    useState<ShopkeeperOutstandingSummaryLoadResult | null>(
      initialStoreSummaryState ?? null,
    );
  const [invoicesState, setInvoicesState] =
    useState<ShopkeeperOutstandingInvoicesLoadResult | null>(initialInvoicesState ?? null);
  const [searchText, setSearchText] = useState<string>("");
  const [filterMode, setFilterMode] = useState<ShopkeeperUdhaarFilterMode>("ALL");
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);
  const controllerRef = useRef<AbortController | null>(null);

  const runLoad = useCallback(
    async (options: {
      readonly page: number;
      readonly append: boolean;
      readonly search: string;
      readonly mode: ShopkeeperUdhaarFilterMode;
      readonly signal?: AbortSignal;
    }): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      if (options.append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }

      try {
        if (options.mode === "INVOICES") {
          const invRes = await (
            loadOutstandingInvoices ?? loadShopkeeperOutstandingInvoices
          )({
            onlyOutstanding: true,
            search: options.search,
            page: options.page,
            pageSize: DEFAULT_UDHAAR_PAGE_SIZE,
            expectedStoreId: scopedStoreId,
            signal: options.signal,
          });
          if (!mountedRef.current || options.signal?.aborted) return;
          if (options.append && invRes.status === "ready") {
            setInvoicesState((prev) =>
              prev?.status === "ready"
                ? {
                    ...invRes,
                    invoices: mergePaginatedShopkeeperOutstandingInvoices(
                      prev.invoices,
                      invRes.invoices,
                    ),
                  }
                : invRes,
            );
          } else {
            setInvoicesState(invRes);
          }
          return;
        }

        const dashPromise = (loadDashboard ?? loadShopkeeperUdhaarDashboard)({
          page: options.page,
          pageSize: DEFAULT_UDHAAR_PAGE_SIZE,
          search: options.search,
          onlyOutstanding: options.mode === "OUTSTANDING",
          statusFilter: options.mode,
          expectedStoreId: scopedStoreId,
          signal: options.signal,
        });
        const sumPromise = options.append
          ? Promise.resolve(null)
          : (loadStoreSummary ?? loadShopkeeperOutstandingSummary)({
              expectedStoreId: scopedStoreId,
              signal: options.signal,
            });
        const [res, sumRes] = await Promise.all([dashPromise, sumPromise]);
        if (!mountedRef.current || options.signal?.aborted) {
          return;
        }
        if (options.append && res.status === "ready") {
          setDashboardState((prev) => {
            if (prev?.status !== "ready") {
              return res;
            }
            return {
              ...res,
              dashboard: {
                ...res.dashboard,
                customers: mergePaginatedShopkeeperUdhaarCustomers(
                  prev.dashboard.customers,
                  res.dashboard.customers,
                ),
              },
            };
          });
        } else {
          setDashboardState(res);
        }
        if (sumRes !== null) {
          setStoreSummaryState(sumRes);
        }
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && !options.signal?.aborted) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [loadDashboard, loadOutstandingInvoices, loadStoreSummary, scopedStoreId],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (initialState !== undefined) {
      return () => {
        mountedRef.current = false;
      };
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad({
      page: 1,
      append: false,
      search: "",
      mode: "ALL",
      signal: controller.signal,
    });
    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [initialState, runLoad]);

  const triggerQuery = (nextSearch: string, nextMode: ShopkeeperUdhaarFilterMode): void => {
    controllerRef.current?.abort();
    inFlightRef.current = false;
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad({
      page: 1,
      append: false,
      search: nextSearch,
      mode: nextMode,
      signal: controller.signal,
    });
  };

  const handleLoadMore = (): void => {
    if (inFlightRef.current || isLoading || isLoadingMore) {
      return;
    }
    if (filterMode === "INVOICES") {
      if (invoicesState?.status !== "ready" || !invoicesState.meta.has_next) return;
      const controller = new AbortController();
      controllerRef.current = controller;
      void runLoad({
        page: invoicesState.meta.page + 1,
        append: true,
        search: searchText,
        mode: filterMode,
        signal: controller.signal,
      });
      return;
    }
    if (dashboardState?.status !== "ready" || !dashboardState.meta.has_next) {
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad({
      page: dashboardState.meta.page + 1,
      append: true,
      search: searchText,
      mode: filterMode,
      signal: controller.signal,
    });
  };

  const openCustomerDetail = (customer: ShopkeeperCustomerUdhaarSummaryItem): void => {
    const storeId =
      scopedStoreId ??
      (dashboardState?.status === "ready" ? dashboardState.dashboard.store_id : undefined);
    navigation.navigate("ShopkeeperCustomerUdhaarDetail", {
      customerId: customer.customer_id,
      customerName: customer.customer_name,
      mobileNumber: customer.mobile_number,
      expectedStoreId: storeId,
    });
  };

  const dashboard =
    dashboardState?.status === "ready" ? dashboardState.dashboard : null;
  const storeSummary =
    storeSummaryState?.status === "ready" ? storeSummaryState.summary : null;
  const loadedInvoices: ReadonlyArray<ShopkeeperOutstandingInvoiceItem> =
    invoicesState?.status === "ready" ? invoicesState.invoices : [];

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
              label={t("udhaar.shopkeeper.headerBadge")}
              tone="info"
              size="sm"
            />
          </View>
          <Text style={styles.screenTitle}>{t("udhaar.shopkeeper.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("udhaar.shopkeeper.subtitle")}</Text>

          <View style={styles.searchSection}>
            <AppTextInput
              label={t("udhaar.shopkeeper.searchLabel")}
              value={searchText}
              placeholder={t("udhaar.shopkeeper.searchPlaceholder")}
              onChangeText={(text) => {
                setSearchText(text);
                triggerQuery(text, filterMode);
              }}
              returnKeyType="search"
            />
          </View>

          <View style={styles.filterWrapRow}>
            {(
              [
                { mode: "ALL", label: t("udhaar.shopkeeper.filterAllButton") },
                { mode: "OUTSTANDING", label: t("udhaar.shopkeeper.filterDueOnlyButton") },
                { mode: "FULLY_PAID", label: t("udhaar.shopkeeper.filterFullyPaidButton") },
                { mode: "PENDING_UPI", label: t("udhaar.shopkeeper.filterPendingUpiButton") },
                {
                  mode: "INVOICES",
                  label: t("udhaar.shopkeeper.filterOutstandingInvoicesButton"),
                },
              ] as const
            ).map((opt) => (
              <View key={opt.mode} style={styles.filterChipSlot}>
                <AppButton
                  label={opt.label}
                  variant={filterMode === opt.mode ? "primary" : "outline"}
                  onPress={() => {
                    setFilterMode(opt.mode);
                    triggerQuery(searchText, opt.mode);
                  }}
                />
              </View>
            ))}
          </View>

          <View style={styles.refreshRow}>
            <AppButton
              label={t("udhaar.shopkeeper.refreshButton")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading || isLoadingMore}
              onPress={() => triggerQuery(searchText, filterMode)}
            />
            <AppButton
              label={t("paymentHistory.shopkeeper.navButton")}
              variant="secondary"
              accessibilityLabel={t("paymentHistory.shopkeeper.navA11y")}
              onPress={() =>
                navigation.navigate("ShopkeeperPaymentHistory", {
                  expectedStoreId: scopedStoreId ?? dashboard?.store_id,
                })
              }
            />
          </View>
        </AppCard>

        {isLoading && dashboardState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator message={t("udhaar.shopkeeper.loadingMessage")} />
          </AppCard>
        ) : dashboardState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("udhaar.shopkeeper.signInRequiredBadge")}
              title={t("udhaar.shopkeeper.signInRequiredTitle")}
              description={t("udhaar.shopkeeper.signInRequiredDesc")}
              actionLabel={t("common.retry")}
              onAction={() => triggerQuery(searchText, filterMode)}
            />
          </AppCard>
        ) : dashboardState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("udhaar.shopkeeper.errorTitle")}
              message={dashboardState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={() => triggerQuery(searchText, filterMode)}
            />
          </AppCard>
        ) : dashboard ? (
          <>
            <AppCard elevated style={styles.cardFull}>
              <SectionHeading title={t("udhaar.shopkeeper.storeSummaryTitle")} />
              <Divider spacing="sm" />
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("udhaar.shopkeeper.storeTotalDueLabel")}
                </Text>
                <Text style={styles.storeDueAmount}>
                  {formatMoney(
                    storeSummary?.total_outstanding_udhaar ??
                      dashboard.total_store_udhaar_outstanding,
                  )}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("udhaar.shopkeeper.customersWithDueLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {storeSummary?.customers_with_outstanding_count ??
                    dashboard.customers_with_outstanding_count}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("udhaar.shopkeeper.registeredCustomersLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {storeSummary?.total_registered_customers_count ??
                    dashboard.total_registered_customers_count}
                </Text>
              </View>
              {storeSummary ? (
                <>
                  <View style={styles.pairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("udhaar.shopkeeper.verifiedCashLabel")}
                    </Text>
                    <Text style={styles.fieldValue}>
                      {formatMoney(storeSummary.registered_verified_cash_payments)}
                    </Text>
                  </View>
                  <View style={styles.pairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("udhaar.shopkeeper.walkinCashLabel")}
                    </Text>
                    <Text style={styles.fieldValue}>
                      {formatMoney(storeSummary.walkin_verified_cash_payments)}
                    </Text>
                  </View>
                  <View style={styles.pairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("udhaar.shopkeeper.verifiedUpiLabel")}
                    </Text>
                    <Text style={styles.fieldValue}>
                      {formatMoney(storeSummary.total_verified_upi_payments)}
                    </Text>
                  </View>
                  <View style={styles.pairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("udhaar.shopkeeper.pendingUpiTotalLabel")}
                    </Text>
                    <Text style={styles.fieldValue}>
                      {formatMoney(storeSummary.total_pending_upi_claims)}
                    </Text>
                  </View>
                </>
              ) : null}
              {(storeSummary?.total_excess_credit ?? dashboard.total_excess_credit) !==
              "0.00" ? (
                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("udhaar.shopkeeper.storeExcessCreditLabel")}
                  </Text>
                  <Text style={styles.infoText}>
                    {formatMoney(
                      storeSummary?.total_excess_credit ?? dashboard.total_excess_credit,
                    )}
                  </Text>
                </View>
              ) : null}
              <Text style={styles.exclusionNoteText}>
                {t("udhaar.shopkeeper.walkinExcludedNote")}
              </Text>
            </AppCard>

            {filterMode === "INVOICES" ? (
              invoicesState?.status === "unavailable" ? (
                <AppCard style={styles.cardFull}>
                  <ErrorState
                    title={t("udhaar.shopkeeper.errorTitle")}
                    message={invoicesState.message}
                    retryLabel={t("common.retry")}
                    onRetry={() => triggerQuery(searchText, filterMode)}
                  />
                </AppCard>
              ) : loadedInvoices.length === 0 ? (
                <AppCard style={styles.cardFull}>
                  <EmptyState
                    badge={t("udhaar.customer.emptyInvoicesBadge")}
                    title={t("udhaar.customer.emptyInvoicesTitle")}
                    description={t("udhaar.customer.emptyInvoicesDesc")}
                  />
                </AppCard>
              ) : (
                <View style={styles.listStack}>
                  {loadedInvoices.map((inv) => (
                    <AppCard key={inv.invoice_id} elevated style={styles.cardFull}>
                      <View style={styles.rowHeader}>
                        <View style={styles.rowTitleBlock}>
                          <Text style={styles.itemTitleText}>{inv.invoice_number}</Text>
                          <Text style={styles.metaText}>
                            {inv.customer_name}
                            {inv.customer_mobile ? ` • ${inv.customer_mobile}` : ""} •{" "}
                            {formatOrderTimestampLabel(inv.created_at)}
                          </Text>
                        </View>
                        <StatusBadge
                          label={t("udhaar.shopkeeper.customerDueBadge", {
                            amount: formatMoney(inv.outstanding_amount),
                          })}
                          tone="warning"
                          size="sm"
                        />
                      </View>
                      <Divider spacing="sm" />
                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("udhaar.common.netPayableLabel")}
                        </Text>
                        <Text style={styles.fieldValue}>
                          {formatMoney(inv.net_payable_total)}
                        </Text>
                      </View>
                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("udhaar.common.verifiedPaidLabel")}
                        </Text>
                        <Text style={styles.fieldValue}>{formatMoney(inv.paid_amount)}</Text>
                      </View>
                      <View style={styles.detailButtonRow}>
                        <AppButton
                          label={t("udhaar.shopkeeper.openDetailButton")}
                          variant="outline"
                          onPress={() =>
                            navigation.navigate("ShopkeeperCustomerUdhaarDetail", {
                              customerId: inv.customer_id,
                              customerName: inv.customer_name,
                              mobileNumber: inv.customer_mobile ?? undefined,
                              expectedStoreId: scopedStoreId ?? inv.store_id,
                            })
                          }
                        />
                      </View>
                    </AppCard>
                  ))}
                  {invoicesState?.status === "ready" && invoicesState.meta.has_next ? (
                    <AppButton
                      label={
                        isLoadingMore
                          ? t("udhaar.common.loadingMore")
                          : t("udhaar.common.loadMoreInvoices")
                      }
                      variant="secondary"
                      loading={isLoadingMore}
                      disabled={isLoading || isLoadingMore}
                      onPress={handleLoadMore}
                    />
                  ) : null}
                </View>
              )
            ) : dashboard.customers.length === 0 ? (
              <AppCard style={styles.cardFull}>
                <EmptyState
                  badge={t("udhaar.shopkeeper.emptyBadge")}
                  title={t("udhaar.shopkeeper.emptyTitle")}
                  description={t("udhaar.shopkeeper.emptyDesc")}
                />
              </AppCard>
            ) : (
              <View style={styles.listStack}>
                {dashboard.customers.map((customer) => {
                  const hasDue = customer.total_outstanding_udhaar !== "0.00";
                  return (
                    <AppCard key={customer.customer_id} elevated style={styles.cardFull}>
                      <View style={styles.rowHeader}>
                        <View style={styles.rowTitleBlock}>
                          <Text style={styles.itemTitleText}>{customer.customer_name}</Text>
                          <Text style={styles.metaText}>
                            {customer.mobile_number}
                            {customer.latest_activity_at
                              ? ` • ${formatOrderTimestampLabel(customer.latest_activity_at)}`
                              : ""}
                          </Text>
                        </View>
                        <StatusBadge
                          label={
                            hasDue
                              ? t("udhaar.shopkeeper.customerDueBadge", {
                                  amount: formatMoney(customer.total_outstanding_udhaar),
                                })
                              : t("udhaar.shopkeeper.customerSettledBadge")
                          }
                          tone={hasDue ? "warning" : "success"}
                          size="sm"
                        />
                      </View>

                      <Divider spacing="sm" />

                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("udhaar.common.totalDebitEntriesLabel")}
                        </Text>
                        <Text style={styles.fieldValue}>
                          {formatMoney(customer.total_debit_entries)}
                        </Text>
                      </View>

                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("udhaar.common.verifiedPaymentsLabel")}
                        </Text>
                        <Text style={styles.fieldValue}>
                          {formatMoney(customer.total_verified_payments)}
                        </Text>
                      </View>

                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("udhaar.common.outstandingLabel")}
                        </Text>
                        <Text style={hasDue ? styles.dueAmountSmall : styles.settledAmountSmall}>
                          {formatMoney(customer.total_outstanding_udhaar)}
                        </Text>
                      </View>

                      {customer.total_excess_credit !== "0.00" ? (
                        <Text style={styles.infoText}>
                          {t("udhaar.common.excessCreditNotice", {
                            amount: formatMoney(customer.total_excess_credit),
                          })}
                        </Text>
                      ) : null}

                      <View style={styles.detailButtonRow}>
                        <AppButton
                          label={t("udhaar.shopkeeper.openDetailButton")}
                          variant={hasDue ? "primary" : "outline"}
                          accessibilityLabel={t("udhaar.shopkeeper.openDetailA11y", {
                            name: customer.customer_name,
                          })}
                          onPress={() => openCustomerDetail(customer)}
                        />
                      </View>
                    </AppCard>
                  );
                })}

                {dashboardState?.status === "ready" && dashboardState.meta.has_next ? (
                  <AppButton
                    label={
                      isLoadingMore
                        ? t("udhaar.common.loadingMore")
                        : t("udhaar.shopkeeper.loadMoreCustomers")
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
  searchSection: {
    marginTop: theme.spacing.md,
  },
  filterWrapRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginTop: theme.spacing.sm,
  },
  filterChipSlot: {
    minWidth: 115,
  },
  refreshRow: {
    marginTop: theme.spacing.sm,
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
  storeDueAmount: {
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
  infoText: {
    ...theme.typography.caption,
    color: theme.colors.info,
    fontWeight: "600",
    marginTop: theme.spacing.xs,
  },
  exclusionNoteText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.sm,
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
  detailButtonRow: {
    marginTop: theme.spacing.md,
  },
});
