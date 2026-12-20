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
import type { CustomerTabScreenProps } from "@/navigation";
import {
  DEFAULT_CUSTOMER_INVOICES_PAGE_SIZE,
  formatOrderTimestampLabel,
  loadCustomerInvoices,
  mergePaginatedCustomerInvoices,
  type CustomerInvoicePaymentStatus,
  type CustomerInvoiceSummary,
  type CustomerInvoicesLoadResult,
  type LoadCustomerInvoicesOptions,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { formatCustomerInrCurrency } from "@/utils";

export type CustomerOrdersInvoicesNavigator = Pick<
  CustomerTabScreenProps<"CustomerOrdersPlaceholder">["navigation"],
  "navigate"
>;

export interface CustomerOrdersInvoicesScreenProps {
  readonly navigation: CustomerOrdersInvoicesNavigator;
  readonly loadInvoices?: (
    options?: LoadCustomerInvoicesOptions,
  ) => Promise<CustomerInvoicesLoadResult>;
  readonly initialState?: CustomerInvoicesLoadResult;
  readonly expectedStoreId?: string;
  readonly expectedCustomerId?: string;
}

function resolveStatusBadgeMeta(status: CustomerInvoicePaymentStatus): {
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
      return {
        key: "customerPayments.list.statusPaidBadge",
        tone: "success",
      };
    case "EXCESS_PAID":
      return {
        key: "customerPayments.list.statusExcessPaidBadge",
        tone: "warning",
      };
    case "PARTIALLY_PAID":
      return {
        key: "customerPayments.list.statusPartiallyPaidBadge",
        tone: "info",
      };
    case "PENDING_VERIFICATION":
      return {
        key: "customerPayments.list.statusPendingVerificationBadge",
        tone: "warning",
      };
    case "UNPAID":
    default:
      return {
        key: "customerPayments.list.statusUnpaidBadge",
        tone: "warning",
      };
  }
}

/**
 * Customer Orders & Bills tab listing authenticated customer-owned invoices
 * with authoritative INR totals/balances and entry to the Phase 50 Payment Interface.
 */
export function CustomerOrdersInvoicesScreen({
  navigation,
  loadInvoices,
  initialState,
  expectedStoreId,
  expectedCustomerId,
}: CustomerOrdersInvoicesScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { t } = useTranslation();

  const [listState, setListState] = useState<CustomerInvoicesLoadResult | null>(
    initialState ?? null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const inFlightRef = useRef<boolean>(false);
  const activeControllerRef = useRef<AbortController | null>(null);

  const runLoadPage = useCallback(
    async (page: number, append: boolean, signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      if (append) {
        setIsLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setIsLoading(true);
      }

      try {
        const result = loadInvoices
          ? await loadInvoices({
              page,
              pageSize: DEFAULT_CUSTOMER_INVOICES_PAGE_SIZE,
              expectedStoreId,
              expectedCustomerId,
              signal,
            })
          : await loadCustomerInvoices({
              page,
              pageSize: DEFAULT_CUSTOMER_INVOICES_PAGE_SIZE,
              expectedStoreId,
              expectedCustomerId,
              signal,
            });

        if (signal?.aborted) {
          return;
        }

        if (append) {
          if (result.status === "ready") {
            setListState((prev) =>
              prev?.status === "ready"
                ? {
                    ...result,
                    invoices: mergePaginatedCustomerInvoices(
                      prev.invoices,
                      result.invoices,
                    ),
                  }
                : result,
            );
          } else if (result.status === "unavailable") {
            setLoadMoreError(result.message);
          } else {
            setListState(result);
          }
        } else {
          setListState(result);
          setLoadMoreError(null);
        }
      } finally {
        inFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [expectedCustomerId, expectedStoreId, loadInvoices],
  );

  useEffect(() => {
    if (initialState !== undefined) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoadPage(1, false, controller.signal);
    return () => {
      controller.abort();
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      inFlightRef.current = false;
    };
  }, [initialState, runLoadPage]);

  const handleRefresh = (): void => {
    if (inFlightRef.current || isLoading || isLoadingMore) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoadPage(1, false, controller.signal);
  };

  const handleLoadMore = (): void => {
    if (listState?.status !== "ready" || !listState.meta.has_next) {
      return;
    }
    if (inFlightRef.current || isLoading || isLoadingMore) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoadPage(listState.meta.page + 1, true, controller.signal);
  };

  const handleOpenInvoicePayment = (invoice: CustomerInvoiceSummary): void => {
    navigation.navigate("CustomerPayment", {
      invoiceId: invoice.invoice_id,
      invoiceNumber: invoice.invoice_number,
      expectedStoreId: expectedStoreId ?? invoice.store_id,
    });
  };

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
              label={t("customerPayments.list.headerBadge")}
              tone="info"
              size="sm"
            />
          </View>
          <Text style={styles.screenTitle}>{t("customerPayments.list.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("customerPayments.list.subtitle")}</Text>

          {listState?.status === "ready" ? (
            <Text style={styles.summaryText}>
              {t("customerPayments.list.showingSummary", {
                shown: listState.invoices.length,
                total: listState.meta.total_items,
              })}
            </Text>
          ) : null}

          <View style={styles.refreshRow}>
            <AppButton
              label={t("customerPayments.list.refreshButton")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading || isLoadingMore}
              accessibilityLabel={t("customerPayments.list.refreshA11y")}
              onPress={handleRefresh}
            />
          </View>
          <View style={styles.refreshRow}>
            <AppButton
              label={t("udhaar.customer.navButton")}
              variant="secondary"
              onPress={() =>
                navigation.navigate("CustomerUdhaar", {
                  expectedStoreId,
                })
              }
            />
          </View>
          <View style={styles.refreshRow}>
            <AppButton
              label={t("paymentHistory.customer.navButton")}
              variant="outline"
              accessibilityLabel={t("paymentHistory.customer.navA11y")}
              onPress={() =>
                navigation.navigate("CustomerPaymentHistory", {
                  expectedStoreId,
                })
              }
            />
          </View>
        </AppCard>

        {isLoading && listState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator message={t("customerPayments.list.loadingMessage")} />
          </AppCard>
        ) : listState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("customerPayments.list.signInRequiredBadge")}
              title={t("customerPayments.list.signInRequiredTitle")}
              description={t("customerPayments.list.signInRequiredDesc")}
              actionLabel={t("common.retry")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : listState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("customerPayments.list.errorTitle")}
              message={listState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          </AppCard>
        ) : listState?.status === "empty" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("customerPayments.list.emptyBadge")}
              title={t("customerPayments.list.emptyTitle")}
              description={t("customerPayments.list.emptyDesc")}
              actionLabel={t("customerPayments.list.browseCatalogButton")}
              onAction={() => navigation.navigate("CustomerCatalogPlaceholder")}
            />
          </AppCard>
        ) : listState?.status === "ready" ? (
          <View style={styles.listStack}>
            {listState.invoices.map((invoice) => {
              const badgeMeta = resolveStatusBadgeMeta(invoice.payment_status);
              const totalInr =
                formatCustomerInrCurrency(invoice.net_payable_total) ??
                `₹${invoice.net_payable_total}`;
              const paidInr = invoice.payment_summary_reliable
                ? formatCustomerInrCurrency(invoice.paid_amount)
                : null;
              const outstandingInr = invoice.payment_summary_reliable
                ? formatCustomerInrCurrency(invoice.outstanding_amount)
                : null;
              const hasOutstanding =
                invoice.payment_summary_reliable &&
                invoice.payment_status !== "PAID" &&
                invoice.payment_status !== "EXCESS_PAID";

              return (
                <AppCard key={invoice.invoice_id} elevated style={styles.cardFull}>
                  <View style={styles.invoiceHeaderRow}>
                    <View style={styles.invoiceTitleBlock}>
                      <Text style={styles.invoiceNumberText}>
                        {invoice.invoice_number}
                      </Text>
                      <Text style={styles.invoiceMetaText}>
                        {formatOrderTimestampLabel(invoice.created_at)}
                      </Text>
                    </View>
                    <StatusBadge
                      label={t(badgeMeta.key)}
                      tone={badgeMeta.tone}
                      size="sm"
                    />
                  </View>

                  <Divider spacing="sm" />

                  <View style={styles.pairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("customerPayments.list.invoiceTotalLabel")}
                    </Text>
                    <Text style={styles.fieldValue}>{totalInr}</Text>
                  </View>

                  <View style={styles.pairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("customerPayments.list.paidLabel")}
                    </Text>
                    <Text style={styles.fieldValue}>
                      {paidInr ?? t("customerPayments.list.balancePendingText")}
                    </Text>
                  </View>

                  {invoice.payment_summary_reliable &&
                  invoice.pending_payment_amount &&
                  invoice.pending_payment_amount !== "0.00" ? (
                    <View style={styles.pairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("customerPayments.list.pendingAmountLabel")}
                      </Text>
                      <Text style={styles.fieldValue}>
                        {formatCustomerInrCurrency(invoice.pending_payment_amount) ??
                          `₹${invoice.pending_payment_amount}`}
                      </Text>
                    </View>
                  ) : null}

                  <View style={styles.pairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("customerPayments.list.outstandingLabel")}
                    </Text>
                    <Text
                      style={
                        hasOutstanding
                          ? styles.outstandingValueText
                          : styles.settledValueText
                      }
                    >
                      {outstandingInr ?? t("customerPayments.list.balancePendingText")}
                    </Text>
                  </View>

                  <Text style={styles.itemCountText}>
                    {t("customerPayments.list.itemCountLabel", {
                      count: invoice.item_count,
                    })}
                  </Text>

                  <View style={styles.actionRow}>
                    <AppButton
                      label={
                        hasOutstanding
                          ? t("customerPayments.list.openPaymentButton")
                          : t("customerPayments.list.viewBillButton")
                      }
                      variant={hasOutstanding ? "primary" : "outline"}
                      accessibilityLabel={t("customerPayments.list.openPaymentA11y", {
                        invoiceNumber: invoice.invoice_number,
                      })}
                      onPress={() => handleOpenInvoicePayment(invoice)}
                    />
                  </View>
                </AppCard>
              );
            })}

            {loadMoreError ? (
              <AppCard style={styles.cardFull}>
                <ErrorState
                  title={t("customerPayments.list.errorTitle")}
                  message={loadMoreError}
                  retryLabel={t("common.retry")}
                  retrying={isLoadingMore}
                  onRetry={handleLoadMore}
                />
              </AppCard>
            ) : null}

            {listState.meta.has_next ? (
              <AppButton
                label={
                  isLoadingMore
                    ? t("customerPayments.list.loadingMoreMessage")
                    : t("customerPayments.list.loadMoreButton")
                }
                variant="secondary"
                loading={isLoadingMore}
                disabled={isLoading || isLoadingMore}
                onPress={handleLoadMore}
              />
            ) : null}
          </View>
        ) : (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("customerPayments.list.emptyBadge")}
              title={t("customerPayments.list.emptyTitle")}
              description={t("customerPayments.list.emptyDesc")}
              actionLabel={t("customerPayments.list.refreshButton")}
              onAction={handleRefresh}
            />
          </AppCard>
        )}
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
  summaryText: {
    ...theme.typography.caption,
    color: theme.colors.primary,
    fontWeight: "600",
    marginTop: theme.spacing.sm,
  },
  refreshRow: {
    marginTop: theme.spacing.md,
  },
  listStack: {
    width: "100%",
    gap: theme.spacing.md,
  },
  invoiceHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  invoiceTitleBlock: {
    flex: 1,
    minWidth: 150,
  },
  invoiceNumberText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  invoiceMetaText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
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
  },
  fieldValue: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "600",
  },
  outstandingValueText: {
    ...theme.typography.body,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  settledValueText: {
    ...theme.typography.body,
    color: theme.colors.success,
    fontWeight: "700",
  },
  itemCountText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xs,
  },
  actionRow: {
    marginTop: theme.spacing.md,
  },
});
