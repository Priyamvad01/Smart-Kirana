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
import { useWalkinBillingOptional } from "@/contexts";
import { useTranslation } from "@/hooks";
import type { ShopkeeperTabScreenProps } from "@/navigation";
import {
  loadShopkeeperStoreContext,
  sanitizeWalkinCustomerSelection,
  type LoadShopkeeperStoreOptions,
  type ShopkeeperStoreLoadResult,
  type WalkinCustomerSelection,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { formatCustomerInrCurrency } from "@/utils";

export type ShopkeeperWalkinBillingDashboardNavigator = Pick<
  ShopkeeperTabScreenProps<"ShopkeeperBillingPlaceholder">["navigation"],
  "navigate" | "goBack"
>;

export interface ShopkeeperWalkinBillingDashboardScreenProps {
  readonly navigation: ShopkeeperWalkinBillingDashboardNavigator;
  readonly route?: ShopkeeperTabScreenProps<"ShopkeeperBillingPlaceholder">["route"];
  readonly expectedStoreId?: string;
  readonly selectedCustomer?: WalkinCustomerSelection | null;
  readonly loadStore?: (
    options?: LoadShopkeeperStoreOptions,
  ) => Promise<ShopkeeperStoreLoadResult>;
  readonly initialState?: ShopkeeperStoreLoadResult;
}

export function ShopkeeperWalkinBillingDashboardScreen({
  navigation,
  expectedStoreId,
  selectedCustomer: selectedCustomerProp,
  loadStore,
  initialState,
}: ShopkeeperWalkinBillingDashboardScreenProps): React.JSX.Element {
  const { t, language } = useTranslation();
  const responsive = useResponsiveLayout();
  const walkinCtx = useWalkinBillingOptional();

  const [storeState, setStoreState] = useState<ShopkeeperStoreLoadResult | null>(
    initialState ?? null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);

  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);
  const controllerRef = useRef<AbortController | null>(null);

  const runLoad = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setIsLoading(true);
      try {
        const res = await (loadStore ?? loadShopkeeperStoreContext)({
          expectedStoreId,
          signal,
        });
        if (!mountedRef.current || signal?.aborted) return;
        setStoreState(res);
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && !signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [expectedStoreId, loadStore],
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
    void runLoad(controller.signal);
    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [initialState, runLoad]);

  const handleRefresh = (): void => {
    if (inFlightRef.current || isLoading) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad(controller.signal);
  };

  const store = storeState?.status === "ready" ? storeState.store : null;
  const resolvedStoreId = expectedStoreId ?? store?.store_id;
  const activeSelection = sanitizeWalkinCustomerSelection(
    selectedCustomerProp !== undefined ? selectedCustomerProp : walkinCtx?.selectedCustomer,
    resolvedStoreId,
  );
  const currentBillItemCount = walkinCtx
    ? (resolvedStoreId && typeof walkinCtx.getBillItemsForStore === "function"
        ? walkinCtx.getBillItemsForStore(resolvedStoreId)
        : (walkinCtx.billItems ?? [])
      ).length
    : 0;
  const storeDisplayName = store
    ? language === "hi" && store.name_hi
      ? store.name_hi
      : store.name_en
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
              label={t("walkinBilling.dashboard.headerBadge")}
              tone="info"
              size="sm"
            />
            {store ? (
              <StatusBadge
                label={
                  store.is_active
                    ? t("walkinBilling.dashboard.storeActiveBadge")
                    : t("walkinBilling.dashboard.storeInactiveBadge")
                }
                tone={store.is_active ? "success" : "warning"}
                size="sm"
              />
            ) : null}
          </View>
          <Text style={styles.screenTitle}>{t("walkinBilling.dashboard.title")}</Text>
          <Text style={styles.screenSubtitle}>
            {t("walkinBilling.dashboard.subtitle")}
          </Text>

          {store ? (
            <View style={styles.storeContextBox}>
              <Text style={styles.storeNameText}>{storeDisplayName}</Text>
              {store.address_line ? (
                <Text style={styles.metaText}>{store.address_line}</Text>
              ) : null}
              {store.opening_hours ? (
                <Text style={styles.metaText}>{store.opening_hours}</Text>
              ) : null}
              <Text style={styles.metaText}>
                {store.upi_id
                  ? `${t("walkinBilling.dashboard.upiConfiguredLabel")}: ${store.upi_id}`
                  : t("walkinBilling.dashboard.upiMissingLabel")}
              </Text>
              {!store.is_active ? (
                <Text style={styles.warningText}>
                  {t("walkinBilling.dashboard.storeInactiveNotice")}
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.primaryActionBlock}>
            <AppButton
              label={
                activeSelection
                  ? t("walkinBilling.dashboard.continueSelectedBillButton")
                  : t("walkinBilling.dashboard.startNewBillButton")
              }
              variant="primary"
              accessibilityLabel={t("walkinBilling.dashboard.startNewBillA11y")}
              onPress={() =>
                navigation.navigate("ShopkeeperWalkinBillEntry", {
                  expectedStoreId: resolvedStoreId,
                  ...(activeSelection ? { selectedCustomer: activeSelection } : {}),
                })
              }
            />
            <Text style={styles.helperText}>
              {t("walkinBilling.dashboard.startNewBillHelper")}
            </Text>
            <AppButton
              label={t("walkinBilling.dashboard.refreshStoreButton")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading}
              onPress={handleRefresh}
            />
          </View>
        </AppCard>

        {activeSelection ? (
          <AppCard elevated style={styles.cardFull}>
            <View style={styles.badgeRow}>
              <StatusBadge
                label={t("walkinBilling.dashboard.activeSelectionBadge")}
                tone={activeSelection.mode === "REGISTERED" ? "success" : "warning"}
                size="sm"
              />
            </View>
            {activeSelection.mode === "REGISTERED" ? (
              <>
                <Text style={styles.storeNameText}>
                  {activeSelection.customer.customer_name}
                </Text>
                <Text style={styles.metaText}>
                  {t("walkinBilling.entry.registeredMobileLabel")}:{" "}
                  {activeSelection.customer.mobile_number}
                </Text>
                <Text style={styles.metaText}>
                  {t("walkinBilling.entry.outstandingUdhaarLabel")}:{" "}
                  {activeSelection.customer.total_outstanding_udhaar === "0.00"
                    ? t("walkinBilling.entry.noDueValue")
                    : formatCustomerInrCurrency(
                        activeSelection.customer.total_outstanding_udhaar,
                      ) ?? `₹${activeSelection.customer.total_outstanding_udhaar}`}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.storeNameText}>
                  {t("walkinBilling.dashboard.activeAnonymousTitle")}
                </Text>
                <Text style={styles.metaText}>
                  {t("walkinBilling.entry.anonymousRulesSummary")}
                </Text>
              </>
            )}
            <View style={styles.primaryActionBlock}>
              <AppButton
                label={t("walkinBilling.entry.openQuickEntryButton", {
                  count: String(currentBillItemCount),
                })}
                variant="primary"
                onPress={() =>
                  navigation.navigate("ShopkeeperWalkinQuickEntry", {
                    expectedStoreId: resolvedStoreId,
                  })
                }
              />
              <AppButton
                label={t("walkinBilling.dashboard.changeCustomerButton")}
                variant="outline"
                onPress={() => {
                  walkinCtx?.clearSelectedCustomer();
                  navigation.navigate("ShopkeeperWalkinBillEntry", {
                    expectedStoreId: resolvedStoreId,
                  });
                }}
              />
            </View>
          </AppCard>
        ) : null}

        {isLoading && storeState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator message={t("walkinBilling.dashboard.loadingStoreMessage")} />
          </AppCard>
        ) : storeState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("walkinBilling.dashboard.signInRequiredBadge")}
              title={t("walkinBilling.dashboard.signInRequiredTitle")}
              description={t("walkinBilling.dashboard.signInRequiredDesc")}
              actionLabel={t("common.retry")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : storeState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("walkinBilling.dashboard.storeErrorTitle")}
              message={storeState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          </AppCard>
        ) : storeState === null ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("walkinBilling.dashboard.emptyStoreBadge")}
              title={t("walkinBilling.dashboard.emptyStoreTitle")}
              description={t("walkinBilling.dashboard.emptyStoreDesc")}
              actionLabel={t("common.retry")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : null}

        <AppCard style={styles.cardFull}>
          <SectionHeading title={t("walkinBilling.dashboard.instructionsTitle")} />
          <Divider spacing="sm" />
          <Text style={styles.bodyLine}>
            {t("walkinBilling.dashboard.instructionStep1")}
          </Text>
          <Text style={styles.bodyLine}>
            {t("walkinBilling.dashboard.instructionStep2")}
          </Text>
          <Text style={styles.bodyLine}>
            {t("walkinBilling.dashboard.instructionStep3")}
          </Text>
          <Text style={styles.bodyLine}>
            {t("walkinBilling.dashboard.instructionStep4")}
          </Text>
        </AppCard>

        <AppCard style={styles.cardFull}>
          <SectionHeading title={t("walkinBilling.dashboard.rulesTitle")} />
          <Divider spacing="sm" />
          <View style={styles.ruleBox}>
            <Text style={styles.ruleTitle}>
              {t("walkinBilling.dashboard.ruleAnonymousTitle")}
            </Text>
            <Text style={styles.ruleDesc}>
              {t("walkinBilling.dashboard.ruleAnonymousDesc")}
            </Text>
          </View>
          <View style={styles.ruleBox}>
            <Text style={styles.ruleTitle}>
              {t("walkinBilling.dashboard.ruleRegisteredTitle")}
            </Text>
            <Text style={styles.ruleDesc}>
              {t("walkinBilling.dashboard.ruleRegisteredDesc")}
            </Text>
          </View>
        </AppCard>

        <AppCard style={styles.cardFull}>
          <SectionHeading title={t("walkinBilling.dashboard.shortcutsTitle")} />
          <Divider spacing="sm" />
          <View style={styles.shortcutStack}>
            <AppButton
              label={t("udhaar.shopkeeper.navButton")}
              variant="secondary"
              accessibilityLabel={t("udhaar.shopkeeper.navA11y")}
              onPress={() =>
                navigation.navigate("ShopkeeperUdhaar", {
                  expectedStoreId: resolvedStoreId,
                })
              }
            />
            <AppButton
              label={t("paymentHistory.shopkeeper.navButton")}
              variant="outline"
              accessibilityLabel={t("paymentHistory.shopkeeper.navA11y")}
              onPress={() =>
                navigation.navigate("ShopkeeperPaymentHistory", {
                  expectedStoreId: resolvedStoreId,
                })
              }
            />
            <AppButton
              label={t("shopkeeperProducts.navButton")}
              variant="outline"
              onPress={() =>
                navigation.navigate("ShopkeeperProducts", {
                  expectedStoreId: resolvedStoreId,
                })
              }
            />
            <AppButton
              label={t("walkinBilling.dashboard.backToDashboardButton")}
              variant="secondary"
              onPress={() => navigation.navigate("ShopkeeperOrdersPlaceholder")}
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
  storeContextBox: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceMuted,
  },
  storeNameText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  metaText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  warningText: {
    ...theme.typography.caption,
    color: theme.colors.warningText,
    fontWeight: "600",
    marginTop: theme.spacing.xs,
  },
  primaryActionBlock: {
    marginTop: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  helperText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  bodyLine: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
    marginTop: theme.spacing.xs,
  },
  ruleBox: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.infoBackground,
  },
  ruleTitle: {
    ...theme.typography.h3,
    color: theme.colors.infoText,
  },
  ruleDesc: {
    ...theme.typography.caption,
    color: theme.colors.text,
    marginTop: theme.spacing.xxs,
  },
  shortcutStack: {
    gap: theme.spacing.sm,
  },
});
