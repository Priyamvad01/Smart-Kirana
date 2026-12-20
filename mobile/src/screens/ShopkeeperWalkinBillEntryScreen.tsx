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
import { useWalkinBillingOptional } from "@/contexts";
import { useTranslation } from "@/hooks";
import type { ShopkeeperStackScreenProps } from "@/navigation";
import {
  DEFAULT_WALKIN_CUSTOMER_SEARCH_PAGE_SIZE,
  WALKIN_CUSTOMER_SEARCH_DEBOUNCE_MS,
  buildAnonymousWalkinSelection,
  buildRegisteredCustomerSelection,
  mergePaginatedShopkeeperCustomers,
  sanitizeWalkinCustomerSelection,
  searchShopkeeperCustomers,
  validateCustomerSearchInput,
  type CustomerSearchValidationFailureReason,
  type SearchShopkeeperCustomersOptions,
  type ShopkeeperCustomerSearchResult,
  type ShopkeeperRegisteredCustomerItem,
  type WalkinCustomerSelection,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { formatCustomerInrCurrency } from "@/utils";

export type ShopkeeperWalkinBillEntryNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperWalkinBillEntry">["navigation"],
  "navigate" | "goBack"
>;

export interface ShopkeeperWalkinBillEntryScreenProps {
  readonly navigation: ShopkeeperWalkinBillEntryNavigator;
  readonly route?: ShopkeeperStackScreenProps<"ShopkeeperWalkinBillEntry">["route"];
  readonly expectedStoreId?: string;
  readonly searchCustomers?: (
    options?: SearchShopkeeperCustomersOptions,
  ) => Promise<ShopkeeperCustomerSearchResult>;
  readonly initialSearchState?: ShopkeeperCustomerSearchResult;
  readonly initialSelection?: WalkinCustomerSelection | null;
  readonly debounceMs?: number;
  readonly onSelectionChange?: (selection: WalkinCustomerSelection | null) => void;
}

function formatMoney(value: string): string {
  return formatCustomerInrCurrency(value) ?? `₹${value}`;
}

export function ShopkeeperWalkinBillEntryScreen({
  navigation,
  route,
  expectedStoreId,
  searchCustomers,
  initialSearchState,
  initialSelection,
  debounceMs = WALKIN_CUSTOMER_SEARCH_DEBOUNCE_MS,
  onSelectionChange,
}: ShopkeeperWalkinBillEntryScreenProps): React.JSX.Element {
  const { t } = useTranslation();
  const responsive = useResponsiveLayout();
  const walkinCtx = useWalkinBillingOptional();

  const routeExpectedStoreId = expectedStoreId ?? route?.params?.expectedStoreId;

  const [searchText, setSearchText] = useState<string>("");
  const [validationError, setValidationError] =
    useState<CustomerSearchValidationFailureReason | null>(null);
  const [searchState, setSearchState] =
    useState<ShopkeeperCustomerSearchResult | null>(initialSearchState ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(
    initialSearchState === undefined,
  );
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  const initialResolvedSelection = sanitizeWalkinCustomerSelection(
    initialSelection !== undefined
      ? initialSelection
      : (route?.params?.selectedCustomer ?? walkinCtx?.selectedCustomer),
    routeExpectedStoreId,
  );
  const [localSelection, setLocalSelection] = useState<WalkinCustomerSelection | null>(
    initialResolvedSelection,
  );

  const selection =
    initialSelection === undefined && walkinCtx
      ? sanitizeWalkinCustomerSelection(
          walkinCtx.selectedCustomer ?? route?.params?.selectedCustomer,
          routeExpectedStoreId,
        )
      : localSelection;

  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);
  const controllerRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scopedStoreId =
    routeExpectedStoreId ??
    (searchState?.status === "ready" ? searchState.storeId : undefined) ??
    selection?.storeId;
  const currentBillItemCount = walkinCtx
    ? (scopedStoreId && typeof walkinCtx.getBillItemsForStore === "function"
        ? walkinCtx.getBillItemsForStore(scopedStoreId)
        : (walkinCtx.billItems ?? [])
      ).length
    : 0;

  const validationErrorMessage =
    validationError === "invalid_mobile"
      ? t("walkinBilling.entry.validationInvalidMobile")
      : validationError === "invalid_characters"
        ? t("walkinBilling.entry.validationInvalidCharacters")
        : validationError === "too_short"
          ? t("walkinBilling.entry.validationTooShort")
          : undefined;

  const runSearch = useCallback(
    async (options: {
      readonly query: string;
      readonly page: number;
      readonly append: boolean;
      readonly signal?: AbortSignal;
    }): Promise<void> => {
      const check = validateCustomerSearchInput(options.query);
      if (!check.valid) {
        setValidationError(check.reason);
        setIsLoading(false);
        setIsLoadingMore(false);
        return;
      }
      setValidationError(null);

      if (inFlightRef.current && options.append) {
        return;
      }
      inFlightRef.current = true;
      if (options.append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }

      try {
        const res = await (searchCustomers ?? searchShopkeeperCustomers)({
          search: check.query,
          page: options.page,
          pageSize: DEFAULT_WALKIN_CUSTOMER_SEARCH_PAGE_SIZE,
          expectedStoreId: routeExpectedStoreId,
          signal: options.signal,
        });
        if (!mountedRef.current || options.signal?.aborted) {
          return;
        }
        if (res.status === "invalid_input") {
          setValidationError(res.reason);
          return;
        }
        if (options.append && res.status === "ready") {
          setSearchState((prev) =>
            prev?.status === "ready"
              ? {
                  ...res,
                  customers: mergePaginatedShopkeeperCustomers(
                    prev.customers,
                    res.customers,
                  ),
                }
              : res,
          );
        } else {
          setSearchState(res);
        }
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && !options.signal?.aborted) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [routeExpectedStoreId, searchCustomers],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (initialSearchState !== undefined) {
      return () => {
        mountedRef.current = false;
        if (debounceTimerRef.current !== null) {
          clearTimeout(debounceTimerRef.current);
        }
      };
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runSearch({
      query: "",
      page: 1,
      append: false,
      signal: controller.signal,
    });
    return () => {
      mountedRef.current = false;
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
      controller.abort();
    };
  }, [initialSearchState, runSearch]);

  const executeImmediateSearch = (query: string): void => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    controllerRef.current?.abort();
    const check = validateCustomerSearchInput(query);
    if (!check.valid) {
      setValidationError(check.reason);
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runSearch({
      query: check.query,
      page: 1,
      append: false,
      signal: controller.signal,
    });
  };

  const handleSearchTextChange = (nextText: string): void => {
    setSearchText(nextText);
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const check = validateCustomerSearchInput(nextText);
    if (!check.valid) {
      controllerRef.current?.abort();
      setValidationError(check.reason);
      setIsLoading(false);
      return;
    }
    setValidationError(null);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      void runSearch({
        query: check.query,
        page: 1,
        append: false,
        signal: controller.signal,
      });
    }, debounceMs);
  };

  const handleLoadMore = (): void => {
    if (
      inFlightRef.current ||
      isLoading ||
      isLoadingMore ||
      searchState?.status !== "ready" ||
      !searchState.meta.has_next
    ) {
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runSearch({
      query: searchText,
      page: searchState.meta.page + 1,
      append: true,
      signal: controller.signal,
    });
  };

  const commitSelection = (next: WalkinCustomerSelection | null): void => {
    if (next && routeExpectedStoreId && next.storeId !== routeExpectedStoreId) {
      return;
    }
    setLocalSelection(next);
    if (next) {
      walkinCtx?.selectCustomer(next, routeExpectedStoreId);
    } else {
      walkinCtx?.clearSelectedCustomer();
    }
    onSelectionChange?.(next);
  };

  const navigateToRegisterCustomer = (): void => {
    const trimmedSearch = searchText.trim();
    const prefillMobile = /^[\d+\s\-()]{2,}$/.test(trimmedSearch)
      ? trimmedSearch
      : undefined;
    navigation.navigate("ShopkeeperWalkinCustomerRegister", {
      expectedStoreId: scopedStoreId,
      ...(prefillMobile ? { prefillMobile } : {}),
    });
  };

  const handleSelectRegisteredCustomer = (
    item: ShopkeeperRegisteredCustomerItem,
  ): void => {
    const built = buildRegisteredCustomerSelection(item, scopedStoreId);
    if (!built) {
      return;
    }
    commitSelection(built);
  };

  const handleSelectAnonymousWalkin = (): void => {
    if (!scopedStoreId) {
      return;
    }
    const built = buildAnonymousWalkinSelection(scopedStoreId);
    if (!built) {
      return;
    }
    commitSelection(built);
  };

  const handleChangeCustomer = (): void => {
    commitSelection(null);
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
              label={t("walkinBilling.entry.headerBadge")}
              tone="info"
              size="sm"
            />
            <StatusBadge
              label={t("walkinBilling.entry.noDraftCreatedBadge")}
              tone="success"
              size="sm"
            />
          </View>
          <Text style={styles.screenTitle}>{t("walkinBilling.entry.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("walkinBilling.entry.subtitle")}</Text>

          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>
              {t("walkinBilling.entry.noDraftCreatedNotice")}
            </Text>
          </View>

          <View style={styles.buttonRow}>
            <AppButton
              label={t("walkinBilling.entry.backToWalkinDashboardButton")}
              variant="secondary"
              onPress={() => navigation.goBack()}
            />
          </View>
          {!selection ? (
            <View style={styles.buttonRow}>
              <AppButton
                label={t("walkinBilling.entry.openQuickEntryButton", {
                  count: String(currentBillItemCount),
                })}
                variant="outline"
                onPress={() =>
                  navigation.navigate("ShopkeeperWalkinQuickEntry", {
                    expectedStoreId: scopedStoreId,
                  })
                }
              />
            </View>
          ) : null}
        </AppCard>

        {selection ? (
          <AppCard elevated style={styles.cardFull}>
            <SectionHeading
              title={t("walkinBilling.entry.selectedCustomerSectionTitle")}
            />
            <Divider spacing="sm" />
            <View style={styles.badgeRow}>
              <StatusBadge
                label={
                  selection.mode === "REGISTERED"
                    ? t("walkinBilling.entry.selectedRegisteredBadge")
                    : t("walkinBilling.entry.selectedAnonymousBadge")
                }
                tone={selection.mode === "REGISTERED" ? "success" : "warning"}
                size="sm"
              />
            </View>

            {selection.mode === "REGISTERED" ? (
              <View style={styles.summaryBlock}>
                <Text style={styles.selectedNameText}>
                  {selection.customer.customer_name}
                </Text>

                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("walkinBilling.entry.registeredMobileLabel")}
                  </Text>
                  <Text style={styles.fieldValue}>
                    {selection.customer.mobile_number}
                  </Text>
                </View>

                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("walkinBilling.entry.maskedMobileLabel")}
                  </Text>
                  <Text style={styles.fieldValue}>
                    {selection.customer.mobile_number_masked}
                  </Text>
                </View>

                <View style={styles.pairRow}>
                  <Text style={styles.fieldLabel}>
                    {t("walkinBilling.entry.outstandingUdhaarLabel")}
                  </Text>
                  <Text
                    style={
                      selection.customer.total_outstanding_udhaar === "0.00"
                        ? styles.settledValueText
                        : styles.dueValueText
                    }
                  >
                    {selection.customer.total_outstanding_udhaar === "0.00"
                      ? t("walkinBilling.entry.noDueValue")
                      : formatMoney(selection.customer.total_outstanding_udhaar)}
                  </Text>
                </View>

                {selection.customer.outstanding_invoice_count > 0 ? (
                  <View style={styles.pairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("walkinBilling.entry.openDueInvoicesLabel")}
                    </Text>
                    <Text style={styles.fieldValue}>
                      {String(selection.customer.outstanding_invoice_count)}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.ruleSummaryBox}>
                  <Text style={styles.ruleSummaryText}>
                    {t("walkinBilling.entry.registeredRulesSummary")}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.summaryBlock}>
                <Text style={styles.selectedNameText}>
                  {t("walkinBilling.entry.selectedAnonymousTitle")}
                </Text>
                <View style={styles.anonymousRuleBox}>
                  <Text style={styles.anonymousRuleText}>
                    {t("walkinBilling.entry.anonymousRulesSummary")}
                  </Text>
                </View>
              </View>
            )}

            <Text style={styles.helperText}>
              {t("walkinBilling.entry.continueFuturePhaseHint")}
            </Text>

            <View style={styles.buttonRow}>
              <AppButton
                label={t("walkinBilling.entry.openQuickEntryButton", {
                  count: String(currentBillItemCount),
                })}
                variant="primary"
                onPress={() =>
                  navigation.navigate("ShopkeeperWalkinQuickEntry", {
                    expectedStoreId: scopedStoreId,
                  })
                }
              />
            </View>
            {currentBillItemCount > 0 ? (
              <View style={styles.buttonRow}>
                <AppButton
                  label={t("walkinBilling.quickEntry.proceedToReviewButton", {
                    count: String(currentBillItemCount),
                  })}
                  variant="secondary"
                  onPress={() =>
                    navigation.navigate("ShopkeeperWalkinBillReview", {
                      expectedStoreId: scopedStoreId,
                    })
                  }
                />
              </View>
            ) : null}
            <View style={styles.buttonRow}>
              <AppButton
                label={t("walkinBilling.entry.changeCustomerButton")}
                variant="outline"
                onPress={handleChangeCustomer}
              />
            </View>
          </AppCard>
        ) : (
          <>
            <AppCard elevated style={styles.cardFull}>
              <SectionHeading title={t("walkinBilling.entry.searchSectionTitle")} />
              <Divider spacing="sm" />

              <AppTextInput
                label={t("walkinBilling.entry.searchLabel")}
                value={searchText}
                placeholder={t("walkinBilling.entry.searchPlaceholder")}
                errorText={validationErrorMessage}
                onChangeText={handleSearchTextChange}
                returnKeyType="search"
                onSubmitEditing={() => executeImmediateSearch(searchText)}
              />

              <View style={styles.actionRow}>
                <View style={styles.actionFlex}>
                  <AppButton
                    label={t("walkinBilling.entry.searchButton")}
                    variant="primary"
                    loading={isLoading && searchState !== null}
                    disabled={isLoading || isLoadingMore}
                    onPress={() => executeImmediateSearch(searchText)}
                  />
                </View>
                {searchText.length > 0 ? (
                  <View style={styles.actionFlex}>
                    <AppButton
                      label={t("walkinBilling.entry.clearSearchButton")}
                      variant="outline"
                      disabled={isLoading || isLoadingMore}
                      onPress={() => {
                        setSearchText("");
                        executeImmediateSearch("");
                      }}
                    />
                  </View>
                ) : null}
              </View>

              {isLoading && searchState === null ? (
                <View style={styles.stateBlock}>
                  <LoadingIndicator
                    message={t("walkinBilling.entry.searchingMessage")}
                  />
                </View>
              ) : searchState?.status === "unauthenticated" ? (
                <View style={styles.stateBlock}>
                  <EmptyState
                    badge={t("walkinBilling.entry.signInRequiredBadge")}
                    title={t("walkinBilling.entry.signInRequiredTitle")}
                    description={t("walkinBilling.entry.signInRequiredDesc")}
                    actionLabel={t("common.retry")}
                    onAction={() => executeImmediateSearch(searchText)}
                  />
                </View>
              ) : searchState?.status === "unavailable" ? (
                <View style={styles.stateBlock}>
                  <ErrorState
                    title={t("walkinBilling.entry.searchErrorTitle")}
                    message={searchState.message}
                    retryLabel={t("common.retry")}
                    retrying={isLoading}
                    onRetry={() => executeImmediateSearch(searchText)}
                  />
                </View>
              ) : searchState?.status === "ready" ? (
                searchState.customers.length === 0 ? (
                  <View style={styles.stateBlock}>
                    <EmptyState
                      badge={t("walkinBilling.entry.emptyBadge")}
                      title={t("walkinBilling.entry.emptyTitle")}
                      description={t("walkinBilling.entry.emptyDesc")}
                      actionLabel={
                        searchText.length > 0
                          ? t("walkinBilling.entry.clearSearchButton")
                          : t("common.retry")
                      }
                      onAction={() => {
                        if (searchText.length > 0) {
                          setSearchText("");
                          executeImmediateSearch("");
                        } else {
                          executeImmediateSearch(searchText);
                        }
                      }}
                    />
                    <View style={styles.buttonRow}>
                      <AppButton
                        label={t("walkinBilling.entry.registerNewCustomerButton")}
                        variant="primary"
                        onPress={navigateToRegisterCustomer}
                      />
                    </View>
                  </View>
                ) : (
                  <View style={styles.resultsStack}>
                    <Text style={styles.resultsCountText}>
                      {t("walkinBilling.entry.resultsCountLabel", {
                        shown: String(searchState.customers.length),
                        total: String(searchState.meta.total_items),
                      })}
                    </Text>

                    {searchState.customers.map((item) => {
                      const hasDue = item.total_outstanding_udhaar !== "0.00";
                      return (
                        <AppCard key={item.customer_id} style={styles.customerCard}>
                          <View style={styles.customerHeader}>
                            <View style={styles.customerIdentity}>
                              <Text style={styles.customerNameText}>
                                {item.customer_name}
                              </Text>
                              <Text style={styles.customerPhoneText}>
                                {item.mobile_number_masked}
                              </Text>
                            </View>
                            <StatusBadge
                              label={
                                hasDue
                                  ? t("walkinBilling.entry.dueBadge", {
                                      amount: formatMoney(
                                        item.total_outstanding_udhaar,
                                      ),
                                    })
                                  : t("walkinBilling.entry.settledBadge")
                              }
                              tone={hasDue ? "warning" : "success"}
                              size="sm"
                            />
                          </View>

                          <View style={styles.buttonRow}>
                            <AppButton
                              label={t("walkinBilling.entry.selectCustomerButton")}
                              variant="secondary"
                              onPress={() => handleSelectRegisteredCustomer(item)}
                            />
                          </View>
                        </AppCard>
                      );
                    })}

                    {searchState.meta.has_next ? (
                      <AppButton
                        label={
                          isLoadingMore
                            ? t("walkinBilling.entry.loadingMore")
                            : t("walkinBilling.entry.loadMoreButton")
                        }
                        variant="outline"
                        loading={isLoadingMore}
                        disabled={isLoading || isLoadingMore}
                        onPress={handleLoadMore}
                      />
                    ) : null}
                  </View>
                )
              ) : null}
            </AppCard>

            <AppCard style={styles.cardFull}>
              <SectionHeading
                title={t("walkinBilling.entry.registerCustomerOptionTitle")}
              />
              <Divider spacing="sm" />
              <Text style={styles.stageDesc}>
                {t("walkinBilling.entry.registerCustomerOptionDesc")}
              </Text>
              <View style={styles.buttonRow}>
                <AppButton
                  label={t("walkinBilling.entry.registerNewCustomerButton")}
                  variant="primary"
                  onPress={navigateToRegisterCustomer}
                />
              </View>
            </AppCard>

            <AppCard style={styles.cardFull}>
              <SectionHeading
                title={t("walkinBilling.entry.anonymousOptionTitle")}
              />
              <Divider spacing="sm" />
              <Text style={styles.stageDesc}>
                {t("walkinBilling.entry.anonymousOptionDesc")}
              </Text>
              <View style={styles.buttonRow}>
                <AppButton
                  label={t("walkinBilling.entry.useAnonymousButton")}
                  variant="outline"
                  disabled={!scopedStoreId}
                  onPress={handleSelectAnonymousWalkin}
                />
              </View>
            </AppCard>
          </>
        )}

        <AppCard style={styles.cardFull}>
          <SectionHeading title={t("walkinBilling.entry.upcomingWorkflowTitle")} />
          <Divider spacing="sm" />

          <View style={styles.stageBox}>
            <Text style={styles.stageTitle}>
              {t("walkinBilling.entry.stageCustomerSelectTitle")}
            </Text>
            <Text style={styles.stageDesc}>
              {t("walkinBilling.entry.stageCustomerSelectDesc")}
            </Text>
          </View>

          <View style={styles.stageBox}>
            <Text style={styles.stageTitle}>
              {t("walkinBilling.entry.stageCustomerRegTitle")}
            </Text>
            <Text style={styles.stageDesc}>
              {t("walkinBilling.entry.stageCustomerRegDesc")}
            </Text>
          </View>

          <View style={styles.stageBox}>
            <Text style={styles.stageTitle}>
              {t("walkinBilling.entry.stageQuickEntryTitle")}
            </Text>
            <Text style={styles.stageDesc}>
              {t("walkinBilling.entry.stageQuickEntryDesc")}
            </Text>
          </View>

          <View style={styles.stageBox}>
            <Text style={styles.stageTitle}>
              {t("walkinBilling.entry.stageInvoicePayTitle")}
            </Text>
            <Text style={styles.stageDesc}>
              {t("walkinBilling.entry.stageInvoicePayDesc")}
            </Text>
          </View>
        </AppCard>

        <AppCard style={styles.cardFull}>
          <Text style={styles.ruleNote}>
            • {t("walkinBilling.entry.anonymousCashNote")}
          </Text>
          <Text style={styles.ruleNote}>
            • {t("walkinBilling.entry.registeredCreditNote")}
          </Text>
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
  noticeBox: {
    marginTop: theme.spacing.md,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.successBackground,
  },
  noticeText: {
    ...theme.typography.caption,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  buttonRow: {
    marginTop: theme.spacing.md,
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
  stateBlock: {
    marginTop: theme.spacing.md,
  },
  resultsStack: {
    marginTop: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  resultsCountText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    fontWeight: "600",
  },
  customerCard: {
    width: "100%",
    backgroundColor: theme.colors.surfaceMuted,
  },
  customerHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
  },
  customerIdentity: {
    flex: 1,
    minWidth: 160,
  },
  customerNameText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  customerPhoneText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  summaryBlock: {
    marginTop: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  selectedNameText: {
    ...theme.typography.h2,
    color: theme.colors.text,
    marginBottom: theme.spacing.xxs,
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
    fontWeight: "600",
  },
  dueValueText: {
    ...theme.typography.bodySmall,
    color: theme.colors.warningText,
    fontWeight: "700",
  },
  settledValueText: {
    ...theme.typography.bodySmall,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  ruleSummaryBox: {
    marginTop: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.successBackground,
  },
  ruleSummaryText: {
    ...theme.typography.caption,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  anonymousRuleBox: {
    marginTop: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.infoBackground,
  },
  anonymousRuleText: {
    ...theme.typography.caption,
    color: theme.colors.infoText,
    fontWeight: "600",
  },
  helperText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.sm,
  },
  stageBox: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceMuted,
  },
  stageTitle: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  stageDesc: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  ruleNote: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xs,
  },
});
