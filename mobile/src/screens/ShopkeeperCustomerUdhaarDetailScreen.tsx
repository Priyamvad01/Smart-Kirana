import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  Divider,
  EmptyState,
  ErrorState,
  LoadingIndicator,
  ScreenContainer,
  StatusBadge,
} from "@/components";
import { useTranslation } from "@/hooks";
import type { ShopkeeperStackScreenProps } from "@/navigation";
import {
  DEFAULT_UDHAAR_PAGE_SIZE,
  formatOrderTimestampLabel,
  loadShopkeeperCustomerUdhaarEntries,
  loadShopkeeperCustomerUdhaarInvoices,
  loadShopkeeperCustomerUdhaarSummary,
  mergePaginatedUdhaarEntries,
  mergePaginatedUdhaarInvoices,
  type CustomerInvoicePaymentStatus,
  type ShopkeeperCustomerUdhaarSummaryLoadResult,
  type UdhaarCustomerInvoiceDetail,
  type UdhaarEntriesLoadResult,
  type UdhaarEntryType,
  type UdhaarInvoicesLoadResult,
  type UdhaarLedgerEntry,
  type UdhaarPaginatedRequestOptions,
  type UdhaarRequestOptions,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { formatCustomerInrCurrency } from "@/utils";

export type ShopkeeperCustomerUdhaarDetailNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperCustomerUdhaarDetail">["navigation"],
  "navigate" | "goBack"
>;

export type ShopkeeperCustomerUdhaarViewTab = "invoices" | "statement";

export interface ShopkeeperCustomerUdhaarDetailScreenProps {
  readonly navigation: ShopkeeperCustomerUdhaarDetailNavigator;
  readonly route: ShopkeeperStackScreenProps<"ShopkeeperCustomerUdhaarDetail">["route"];
  readonly loadSummary?: (
    options: UdhaarRequestOptions & { readonly customerId: string },
  ) => Promise<ShopkeeperCustomerUdhaarSummaryLoadResult>;
  readonly loadEntries?: (
    options: UdhaarPaginatedRequestOptions & { readonly customerId: string },
  ) => Promise<UdhaarEntriesLoadResult>;
  readonly loadInvoices?: (
    options: UdhaarPaginatedRequestOptions & { readonly customerId: string },
  ) => Promise<UdhaarInvoicesLoadResult>;
  readonly initialSummaryState?: ShopkeeperCustomerUdhaarSummaryLoadResult;
  readonly initialEntriesState?: UdhaarEntriesLoadResult;
  readonly initialInvoicesState?: UdhaarInvoicesLoadResult;
}

function formatMoney(value: string): string {
  return formatCustomerInrCurrency(value) ?? `₹${value}`;
}

function resolveInvoiceBadgeMeta(status: CustomerInvoicePaymentStatus): {
  readonly key:
    | "customerPayments.list.statusUnpaidBadge"
    | "customerPayments.list.statusPartiallyPaidBadge"
    | "customerPayments.list.statusPendingVerificationBadge"
    | "customerPayments.list.statusExcessPaidBadge"
    | "customerPayments.list.statusPaidBadge";
  readonly tone: "warning" | "info" | "success";
} {
  switch (status) {
    case "PAID":
      return { key: "customerPayments.list.statusPaidBadge", tone: "success" };
    case "EXCESS_PAID":
      return { key: "customerPayments.list.statusExcessPaidBadge", tone: "info" };
    case "PENDING_VERIFICATION":
      return { key: "customerPayments.list.statusPendingVerificationBadge", tone: "info" };
    case "PARTIALLY_PAID":
      return { key: "customerPayments.list.statusPartiallyPaidBadge", tone: "warning" };
    default:
      return { key: "customerPayments.list.statusUnpaidBadge", tone: "warning" };
  }
}

function resolveEntryLabelKey(
  entryType: UdhaarEntryType,
):
  | "udhaar.entryTypes.INVOICE_DEBIT"
  | "udhaar.entryTypes.PAYMENT_CREDIT"
  | "udhaar.entryTypes.ADJUSTMENT_DEBIT"
  | "udhaar.entryTypes.ADJUSTMENT_CREDIT" {
  switch (entryType) {
    case "INVOICE_DEBIT":
      return "udhaar.entryTypes.INVOICE_DEBIT";
    case "PAYMENT_CREDIT":
      return "udhaar.entryTypes.PAYMENT_CREDIT";
    case "ADJUSTMENT_DEBIT":
      return "udhaar.entryTypes.ADJUSTMENT_DEBIT";
    default:
      return "udhaar.entryTypes.ADJUSTMENT_CREDIT";
  }
}

export function ShopkeeperCustomerUdhaarDetailScreen({
  navigation,
  route,
  loadSummary,
  loadEntries,
  loadInvoices,
  initialSummaryState,
  initialEntriesState,
  initialInvoicesState,
}: ShopkeeperCustomerUdhaarDetailScreenProps): React.JSX.Element {
  const { t } = useTranslation();
  const responsive = useResponsiveLayout();
  const { customerId, customerName, mobileNumber, expectedStoreId } = route.params;

  const [activeTab, setActiveTab] = useState<ShopkeeperCustomerUdhaarViewTab>("invoices");
  const [summaryState, setSummaryState] =
    useState<ShopkeeperCustomerUdhaarSummaryLoadResult | null>(initialSummaryState ?? null);
  const [invoicesState, setInvoicesState] = useState<UdhaarInvoicesLoadResult | null>(
    initialInvoicesState ?? null,
  );
  const [entriesState, setEntriesState] = useState<UdhaarEntriesLoadResult | null>(
    initialEntriesState ?? null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    initialSummaryState === undefined &&
      initialInvoicesState === undefined &&
      initialEntriesState === undefined,
  );
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);
  const controllerRef = useRef<AbortController | null>(null);

  const runLoad = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setIsLoading(true);
      try {
        const [sumRes, invRes, entRes] = await Promise.all([
          (loadSummary ?? loadShopkeeperCustomerUdhaarSummary)({
            customerId,
            expectedCustomerId: customerId,
            signal,
          }),
          (loadInvoices ?? loadShopkeeperCustomerUdhaarInvoices)({
            customerId,
            page: 1,
            pageSize: DEFAULT_UDHAAR_PAGE_SIZE,
            expectedStoreId,
            signal,
          }),
          (loadEntries ?? loadShopkeeperCustomerUdhaarEntries)({
            customerId,
            page: 1,
            pageSize: DEFAULT_UDHAAR_PAGE_SIZE,
            expectedStoreId,
            signal,
          }),
        ]);
        if (!mountedRef.current || signal?.aborted) return;
        setSummaryState(sumRes);
        setInvoicesState(invRes);
        setEntriesState(entRes);
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && !signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [customerId, expectedStoreId, loadEntries, loadInvoices, loadSummary],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (
      initialSummaryState !== undefined &&
      initialInvoicesState !== undefined &&
      initialEntriesState !== undefined
    ) {
      return () => {
        mountedRef.current = false;
      };
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad(controller.signal);
    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [initialEntriesState, initialInvoicesState, initialSummaryState, runLoad]);

  const handleRefresh = (): void => {
    if (inFlightRef.current || isLoading || isLoadingMore) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad(controller.signal);
  };

  const handleLoadMoreInvoices = async (): Promise<void> => {
    if (
      inFlightRef.current ||
      isLoading ||
      isLoadingMore ||
      invoicesState?.status !== "ready" ||
      !invoicesState.meta.has_next
    ) {
      return;
    }
    inFlightRef.current = true;
    setIsLoadingMore(true);
    try {
      const nextRes = await (loadInvoices ?? loadShopkeeperCustomerUdhaarInvoices)({
        customerId,
        page: invoicesState.meta.page + 1,
        pageSize: invoicesState.meta.page_size,
        expectedStoreId,
      });
      if (!mountedRef.current) return;
      if (nextRes.status === "ready") {
        setInvoicesState({
          ...nextRes,
          invoices: mergePaginatedUdhaarInvoices(invoicesState.invoices, nextRes.invoices),
        });
      } else {
        setInvoicesState(nextRes);
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setIsLoadingMore(false);
    }
  };

  const handleLoadMoreEntries = async (): Promise<void> => {
    if (
      inFlightRef.current ||
      isLoading ||
      isLoadingMore ||
      entriesState?.status !== "ready" ||
      !entriesState.meta.has_next
    ) {
      return;
    }
    inFlightRef.current = true;
    setIsLoadingMore(true);
    try {
      const nextRes = await (loadEntries ?? loadShopkeeperCustomerUdhaarEntries)({
        customerId,
        page: entriesState.meta.page + 1,
        pageSize: entriesState.meta.page_size,
        expectedStoreId,
      });
      if (!mountedRef.current) return;
      if (nextRes.status === "ready") {
        setEntriesState({
          ...nextRes,
          entries: mergePaginatedUdhaarEntries(entriesState.entries, nextRes.entries),
        });
      } else {
        setEntriesState(nextRes);
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setIsLoadingMore(false);
    }
  };

  const customerSummary = summaryState?.status === "ready" ? summaryState.customer : null;
  const loadedInvoices: ReadonlyArray<UdhaarCustomerInvoiceDetail> =
    invoicesState?.status === "ready" ? invoicesState.invoices : [];
  const loadedEntries: ReadonlyArray<UdhaarLedgerEntry> =
    entriesState?.status === "ready" ? entriesState.entries : [];

  const titleName = customerSummary?.customer_name ?? customerName ?? "";
  const titleMobile = customerSummary?.mobile_number ?? mobileNumber ?? "";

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
              label={t("udhaar.shopkeeper.detailHeaderBadge")}
              tone="info"
              size="sm"
            />
            {customerSummary ? (
              <StatusBadge
                label={
                  customerSummary.ledger_reconciled
                    ? t("udhaar.common.reconciledBadge")
                    : t("udhaar.common.reconciledWarning")
                }
                tone={customerSummary.ledger_reconciled ? "success" : "warning"}
                size="sm"
              />
            ) : null}
          </View>
          <Text style={styles.screenTitle}>
            {titleName || t("navigation.headers.shopkeeperCustomerUdhaarDetail")}
          </Text>
          {titleMobile ? <Text style={styles.screenSubtitle}>{titleMobile}</Text> : null}

          <View style={styles.actionStack}>
            <AppButton
              label={t("udhaar.customer.refreshButton")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading || isLoadingMore}
              onPress={handleRefresh}
            />
            <AppButton
              label={t("udhaar.shopkeeper.backToUdhaarButton")}
              variant="secondary"
              onPress={() => navigation.goBack()}
            />
          </View>
        </AppCard>

        {isLoading && summaryState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator message={t("udhaar.shopkeeper.loadingMessage")} />
          </AppCard>
        ) : summaryState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("udhaar.shopkeeper.signInRequiredBadge")}
              title={t("udhaar.shopkeeper.signInRequiredTitle")}
              description={t("udhaar.shopkeeper.signInRequiredDesc")}
              actionLabel={t("common.retry")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : summaryState?.status === "not_found" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("udhaar.shopkeeper.detailNotFoundBadge")}
              title={t("udhaar.shopkeeper.detailNotFoundTitle")}
              description={t("udhaar.shopkeeper.detailNotFoundDesc")}
              actionLabel={t("udhaar.shopkeeper.backToUdhaarButton")}
              onAction={() => navigation.goBack()}
            />
          </AppCard>
        ) : summaryState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("udhaar.shopkeeper.errorTitle")}
              message={summaryState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          </AppCard>
        ) : customerSummary ? (
          <>
            <AppCard elevated style={styles.cardFull}>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>{t("udhaar.customer.totalDueLabel")}</Text>
                <Text
                  style={
                    customerSummary.total_outstanding_udhaar === "0.00"
                      ? styles.settledAmountText
                      : styles.dueAmountText
                  }
                >
                  {formatMoney(customerSummary.total_outstanding_udhaar)}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("udhaar.common.totalDebitEntriesLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {formatMoney(customerSummary.total_debit_entries)}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("udhaar.common.totalCreditEntriesLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {formatMoney(customerSummary.total_credit_entries)}
                </Text>
              </View>
              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("udhaar.common.verifiedPaymentsLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {formatMoney(customerSummary.total_verified_payments)}
                </Text>
              </View>
              {customerSummary.pending_payment_amount !== "0.00" ? (
                <View style={styles.noticeBox}>
                  <Text style={styles.noticeText}>
                    {t("udhaar.common.pendingUpiNote", {
                      amount: customerSummary.pending_payment_amount,
                    })}
                  </Text>
                </View>
              ) : null}
              {customerSummary.total_excess_credit !== "0.00" ? (
                <View style={styles.infoBox}>
                  <Text style={styles.infoBoxText}>
                    {t("udhaar.common.excessCreditNotice", {
                      amount: formatMoney(customerSummary.total_excess_credit),
                    })}
                  </Text>
                </View>
              ) : null}
            </AppCard>

            <View style={styles.tabRow}>
              <View style={styles.tabSlot}>
                <AppButton
                  label={t("udhaar.common.viewInvoicesTab", {
                    count:
                      invoicesState?.status === "ready"
                        ? invoicesState.meta.total_items
                        : loadedInvoices.length,
                  })}
                  variant={activeTab === "invoices" ? "primary" : "outline"}
                  onPress={() => setActiveTab("invoices")}
                />
              </View>
              <View style={styles.tabSlot}>
                <AppButton
                  label={t("udhaar.common.viewStatementTab", {
                    count:
                      entriesState?.status === "ready"
                        ? entriesState.meta.total_items
                        : loadedEntries.length,
                  })}
                  variant={activeTab === "statement" ? "primary" : "outline"}
                  onPress={() => setActiveTab("statement")}
                />
              </View>
            </View>

            {activeTab === "invoices" ? (
              loadedInvoices.length === 0 ? (
                <AppCard style={styles.cardFull}>
                  <EmptyState
                    badge={t("udhaar.customer.emptyInvoicesBadge")}
                    title={t("udhaar.customer.emptyInvoicesTitle")}
                    description={t("udhaar.customer.emptyInvoicesDesc")}
                  />
                </AppCard>
              ) : (
                <View style={styles.listStack}>
                  {loadedInvoices.map((inv) => {
                    const badge = resolveInvoiceBadgeMeta(inv.payment_status);
                    const hasDue = inv.outstanding_amount !== "0.00";
                    return (
                      <AppCard key={inv.invoice_id} elevated style={styles.cardFull}>
                        <View style={styles.rowHeader}>
                          <View style={styles.rowTitleBlock}>
                            <Text style={styles.itemTitleText}>{inv.invoice_number}</Text>
                            <Text style={styles.metaText}>
                              {formatOrderTimestampLabel(inv.created_at)}
                              {inv.order_number
                                ? ` • ${t("udhaar.common.orderRefLabel", {
                                    orderNumber: inv.order_number,
                                  })}`
                                : ""}
                            </Text>
                          </View>
                          <StatusBadge label={t(badge.key)} tone={badge.tone} size="sm" />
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
                        <View style={styles.pairRow}>
                          <Text style={styles.fieldLabel}>
                            {t("udhaar.common.outstandingLabel")}
                          </Text>
                          <Text
                            style={hasDue ? styles.dueAmountSmall : styles.settledAmountSmall}
                          >
                            {formatMoney(inv.outstanding_amount)}
                          </Text>
                        </View>
                        {inv.adjustments.length > 0 ? (
                          <Text style={styles.metaText}>
                            {t("udhaar.common.adjustmentsHistoryTitle", {
                              count: inv.adjustments.length,
                            })}
                          </Text>
                        ) : null}
                        {inv.payments.length > 0 ? (
                          <Text style={styles.metaText}>
                            {t("udhaar.common.paymentsHistoryTitle", {
                              count: inv.payments.length,
                            })}
                          </Text>
                        ) : null}
                        {inv.order_id ? (
                          <View style={styles.itemButtonRow}>
                            <AppButton
                              label={t("shopkeeperOrders.openOrderButton")}
                              variant="outline"
                              onPress={() =>
                                navigation.navigate("ShopkeeperOrderDetails", {
                                  orderId: inv.order_id as string,
                                  orderNumber: inv.order_number ?? undefined,
                                  expectedStoreId: expectedStoreId ?? inv.store_id,
                                })
                              }
                            />
                          </View>
                        ) : null}
                      </AppCard>
                    );
                  })}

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
                      onPress={() => {
                        void handleLoadMoreInvoices();
                      }}
                    />
                  ) : null}
                </View>
              )
            ) : loadedEntries.length === 0 ? (
              <AppCard style={styles.cardFull}>
                <EmptyState
                  badge={t("udhaar.customer.emptyEntriesBadge")}
                  title={t("udhaar.customer.emptyEntriesTitle")}
                  description={t("udhaar.customer.emptyEntriesDesc")}
                />
              </AppCard>
            ) : (
              <View style={styles.listStack}>
                {loadedEntries.map((entry) => {
                  const isDebit = entry.debit_amount !== "0.00";
                  return (
                    <AppCard key={entry.ledger_entry_id} style={styles.cardFull}>
                      <View style={styles.rowHeader}>
                        <View style={styles.rowTitleBlock}>
                          <Text style={styles.itemTitleText}>
                            {t(resolveEntryLabelKey(entry.entry_type))}
                          </Text>
                          <Text style={styles.metaText}>
                            {t("udhaar.common.entryInvoiceLabel", {
                              invoiceNumber: entry.invoice_number,
                            })}{" "}
                            • {formatOrderTimestampLabel(entry.created_at)}
                          </Text>
                        </View>
                        <StatusBadge
                          label={
                            isDebit
                              ? t("udhaar.common.debitBadge")
                              : t("udhaar.common.creditBadge")
                          }
                          tone={isDebit ? "warning" : "success"}
                          size="sm"
                        />
                      </View>
                      <View style={styles.pairRow}>
                        <Text style={styles.fieldLabel}>
                          {entry.reference_label ?? entry.reference_type}
                        </Text>
                        <Text style={isDebit ? styles.dueAmountSmall : styles.settledAmountSmall}>
                          {isDebit
                            ? `+${formatMoney(entry.debit_amount)}`
                            : `−${formatMoney(entry.credit_amount)}`}
                        </Text>
                      </View>
                      {entry.adjustment_reason ? (
                        <Text style={styles.metaText}>
                          {t("udhaar.common.entryReasonLabel", {
                            reason: entry.adjustment_reason,
                          })}
                        </Text>
                      ) : null}
                    </AppCard>
                  );
                })}
                {entriesState?.status === "ready" && entriesState.meta.has_next ? (
                  <AppButton
                    label={
                      isLoadingMore
                        ? t("udhaar.common.loadingMore")
                        : t("udhaar.common.loadMoreEntries")
                    }
                    variant="secondary"
                    loading={isLoadingMore}
                    disabled={isLoading || isLoadingMore}
                    onPress={() => {
                      void handleLoadMoreEntries();
                    }}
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
  actionStack: {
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
  noticeBox: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.warningBackground,
  },
  noticeText: {
    ...theme.typography.caption,
    color: theme.colors.warning,
    fontWeight: "600",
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
  tabRow: {
    flexDirection: "row",
    gap: theme.spacing.sm,
    width: "100%",
  },
  tabSlot: {
    flex: 1,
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
