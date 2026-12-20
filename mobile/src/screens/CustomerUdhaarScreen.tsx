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
  SectionHeading,
  StatusBadge,
} from "@/components";
import { useTranslation } from "@/hooks";
import type { CustomerStackScreenProps } from "@/navigation";
import {
  DEFAULT_UDHAAR_PAGE_SIZE,
  formatOrderTimestampLabel,
  loadCustomerUdhaarEntries,
  loadCustomerUdhaarInvoices,
  loadCustomerUdhaarSummary,
  mergePaginatedUdhaarEntries,
  mergePaginatedUdhaarInvoices,
  type CustomerInvoicePaymentStatus,
  type CustomerUdhaarSummaryLoadResult,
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

export type CustomerUdhaarNavigator = Pick<
  CustomerStackScreenProps<"CustomerUdhaar">["navigation"],
  "navigate" | "goBack"
>;

export type CustomerUdhaarViewTab = "invoices" | "statement";

export interface CustomerUdhaarScreenProps {
  readonly navigation: CustomerUdhaarNavigator;
  readonly route?: CustomerStackScreenProps<"CustomerUdhaar">["route"];
  readonly expectedStoreId?: string;
  readonly expectedCustomerId?: string;
  readonly loadSummary?: (options?: UdhaarRequestOptions) => Promise<CustomerUdhaarSummaryLoadResult>;
  readonly loadEntries?: (options?: UdhaarPaginatedRequestOptions) => Promise<UdhaarEntriesLoadResult>;
  readonly loadInvoices?: (
    options?: UdhaarPaginatedRequestOptions,
  ) => Promise<UdhaarInvoicesLoadResult>;
  readonly initialSummaryState?: CustomerUdhaarSummaryLoadResult;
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

export function CustomerUdhaarScreen({
  navigation,
  route,
  expectedStoreId,
  expectedCustomerId,
  loadSummary,
  loadEntries,
  loadInvoices,
  initialSummaryState,
  initialEntriesState,
  initialInvoicesState,
}: CustomerUdhaarScreenProps): React.JSX.Element {
  const { t } = useTranslation();
  const responsive = useResponsiveLayout();
  const scopedStoreId = expectedStoreId ?? route?.params?.expectedStoreId;

  const [activeTab, setActiveTab] = useState<CustomerUdhaarViewTab>("invoices");
  const [summaryState, setSummaryState] = useState<CustomerUdhaarSummaryLoadResult | null>(
    initialSummaryState ?? null,
  );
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

  const runInitialOrRefreshLoad = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setIsLoading(true);
      try {
        const [sumRes, invRes, entRes] = await Promise.all([
          (loadSummary ?? loadCustomerUdhaarSummary)({
            expectedStoreId: scopedStoreId,
            expectedCustomerId,
            signal,
          }),
          (loadInvoices ?? loadCustomerUdhaarInvoices)({
            page: 1,
            pageSize: DEFAULT_UDHAAR_PAGE_SIZE,
            expectedStoreId: scopedStoreId,
            expectedCustomerId,
            signal,
          }),
          (loadEntries ?? loadCustomerUdhaarEntries)({
            page: 1,
            pageSize: DEFAULT_UDHAAR_PAGE_SIZE,
            expectedStoreId: scopedStoreId,
            expectedCustomerId,
            signal,
          }),
        ]);
        if (!mountedRef.current || signal?.aborted) {
          return;
        }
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
    [expectedCustomerId, loadEntries, loadInvoices, loadSummary, scopedStoreId],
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
    void runInitialOrRefreshLoad(controller.signal);
    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [
    initialEntriesState,
    initialInvoicesState,
    initialSummaryState,
    runInitialOrRefreshLoad,
  ]);

  const handleRefresh = (): void => {
    if (inFlightRef.current || isLoading || isLoadingMore) {
      return;
    }
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    void runInitialOrRefreshLoad(controller.signal);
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
      const nextRes = await (loadInvoices ?? loadCustomerUdhaarInvoices)({
        page: invoicesState.meta.page + 1,
        pageSize: invoicesState.meta.page_size,
        expectedStoreId: scopedStoreId,
        expectedCustomerId,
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
      const nextRes = await (loadEntries ?? loadCustomerUdhaarEntries)({
        page: entriesState.meta.page + 1,
        pageSize: entriesState.meta.page_size,
        expectedStoreId: scopedStoreId,
        expectedCustomerId,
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

  const summary = summaryState?.status === "ready" ? summaryState.summary : null;
  const loadedInvoices: ReadonlyArray<UdhaarCustomerInvoiceDetail> =
    invoicesState?.status === "ready" ? invoicesState.invoices : [];
  const loadedEntries: ReadonlyArray<UdhaarLedgerEntry> =
    entriesState?.status === "ready" ? entriesState.entries : [];
  const invoiceTotalCount =
    invoicesState?.status === "ready" ? invoicesState.meta.total_items : loadedInvoices.length;
  const entryTotalCount =
    entriesState?.status === "ready" ? entriesState.meta.total_items : loadedEntries.length;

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
            <StatusBadge label={t("udhaar.customer.headerBadge")} tone="info" size="sm" />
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
          <Text style={styles.screenTitle}>{t("udhaar.customer.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("udhaar.customer.subtitle")}</Text>

          <View style={styles.actionStack}>
            <AppButton
              label={t("udhaar.customer.refreshButton")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading || isLoadingMore}
              accessibilityLabel={t("udhaar.customer.refreshA11y")}
              onPress={handleRefresh}
            />
            <AppButton
              label={t("paymentHistory.customer.navButton")}
              variant="primary"
              accessibilityLabel={t("paymentHistory.customer.navA11y")}
              onPress={() =>
                navigation.navigate("CustomerPaymentHistory", {
                  expectedStoreId: scopedStoreId,
                })
              }
            />
            <AppButton
              label={t("udhaar.customer.backToOrdersButton")}
              variant="secondary"
              onPress={() => navigation.goBack()}
            />
          </View>
        </AppCard>

        {isLoading && summaryState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator message={t("udhaar.customer.loadingMessage")} />
          </AppCard>
        ) : summaryState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("udhaar.customer.signInRequiredBadge")}
              title={t("udhaar.customer.signInRequiredTitle")}
              description={t("udhaar.customer.signInRequiredDesc")}
              actionLabel={t("common.retry")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : summaryState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("udhaar.customer.errorTitle")}
              message={summaryState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          </AppCard>
        ) : summary ? (
          <>
            <AppCard elevated style={styles.cardFull}>
              <SectionHeading title={t("udhaar.customer.summaryTitle")} />
              <Text style={styles.customerIdentityText}>
                {summary.customer_name} • {summary.mobile_number}
              </Text>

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

              {summary.total_outstanding_udhaar === "0.00" ? (
                <Text style={styles.settledHintText}>
                  {t("udhaar.customer.zeroDueSettled")}
                </Text>
              ) : null}

              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("udhaar.common.totalDebitEntriesLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {formatMoney(summary.total_debit_entries)}
                </Text>
              </View>

              <View style={styles.pairRow}>
                <Text style={styles.fieldLabel}>
                  {t("udhaar.common.totalCreditEntriesLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {formatMoney(summary.total_credit_entries)}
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
                <Text style={styles.fieldLabel}>{t("udhaar.customer.navButton")}</Text>
                <Text style={styles.fieldValue}>
                  {t("udhaar.common.invoicesSummaryValue", {
                    dueCount: summary.outstanding_invoice_count,
                    totalCount: summary.total_invoice_count,
                  })}
                </Text>
              </View>

              {summary.pending_payment_amount !== "0.00" ? (
                <View style={styles.noticeBox}>
                  <Text style={styles.noticeText}>
                    {t("udhaar.common.pendingUpiNote", {
                      amount: summary.pending_payment_amount,
                    })}
                  </Text>
                </View>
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

            <View style={styles.tabRow}>
              <View style={styles.tabSlot}>
                <AppButton
                  label={t("udhaar.common.viewInvoicesTab", { count: invoiceTotalCount })}
                  variant={activeTab === "invoices" ? "primary" : "outline"}
                  onPress={() => setActiveTab("invoices")}
                />
              </View>
              <View style={styles.tabSlot}>
                <AppButton
                  label={t("udhaar.common.viewStatementTab", { count: entryTotalCount })}
                  variant={activeTab === "statement" ? "primary" : "outline"}
                  onPress={() => setActiveTab("statement")}
                />
              </View>
            </View>

            {activeTab === "invoices" ? (
              invoicesState?.status === "unavailable" ? (
                <AppCard style={styles.cardFull}>
                  <ErrorState
                    title={t("udhaar.customer.errorTitle")}
                    message={invoicesState.message}
                    retryLabel={t("common.retry")}
                    onRetry={handleRefresh}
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
                            {t("udhaar.common.originalTotalLabel")}
                          </Text>
                          <Text style={styles.fieldValue}>{formatMoney(inv.original_total)}</Text>
                        </View>

                        {inv.debit_adjustment_total !== "0.00" ? (
                          <View style={styles.pairRow}>
                            <Text style={styles.fieldLabel}>
                              {t("udhaar.common.debitAdjLabel")}
                            </Text>
                            <Text style={styles.fieldValue}>
                              {formatMoney(inv.debit_adjustment_total)}
                            </Text>
                          </View>
                        ) : null}

                        {inv.credit_adjustment_total !== "0.00" ? (
                          <View style={styles.pairRow}>
                            <Text style={styles.fieldLabel}>
                              {t("udhaar.common.creditAdjLabel")}
                            </Text>
                            <Text style={styles.fieldValue}>
                              {formatMoney(inv.credit_adjustment_total)}
                            </Text>
                          </View>
                        ) : null}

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

                        {inv.excess_paid_amount !== "0.00" ? (
                          <View style={styles.pairRow}>
                            <Text style={styles.fieldLabel}>
                              {t("udhaar.common.excessPaidLabel")}
                            </Text>
                            <Text style={styles.infoBoxText}>
                              {formatMoney(inv.excess_paid_amount)}
                            </Text>
                          </View>
                        ) : null}

                        <View style={styles.itemButtonRow}>
                          <AppButton
                            label={
                              hasDue
                                ? t("udhaar.customer.payInvoiceButton")
                                : t("udhaar.customer.viewInvoiceButton")
                            }
                            variant={hasDue ? "primary" : "outline"}
                            onPress={() =>
                              navigation.navigate("CustomerPayment", {
                                invoiceId: inv.invoice_id,
                                invoiceNumber: inv.invoice_number,
                                expectedStoreId: scopedStoreId ?? inv.store_id,
                              })
                            }
                          />
                        </View>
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
            ) : entriesState?.status === "unavailable" ? (
              <AppCard style={styles.cardFull}>
                <ErrorState
                  title={t("udhaar.customer.errorTitle")}
                  message={entriesState.message}
                  retryLabel={t("common.retry")}
                  onRetry={handleRefresh}
                />
              </AppCard>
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

                      {entry.payment_mode ? (
                        <Text style={styles.metaText}>
                          {t("udhaar.common.entryModeLabel", { mode: entry.payment_mode })}
                        </Text>
                      ) : null}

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
  customerIdentityText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    fontWeight: "600",
    marginTop: theme.spacing.xxs,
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
  settledHintText: {
    ...theme.typography.caption,
    color: theme.colors.success,
    fontWeight: "600",
    marginTop: theme.spacing.xxs,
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
