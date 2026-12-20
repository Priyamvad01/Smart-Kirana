import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  Divider,
  EmptyState,
  ErrorState,
  LanguageSelector,
  LoadingIndicator,
  NotificationPermissionBanner,
  ScreenContainer,
  SectionHeading,
  StatusBadge,
  UnreadNotificationBadge,
} from "@/components";
import { useNotificationCenterOptional } from "@/contexts";
import { useShoppingList, useTranslation } from "@/hooks";
import type { TranslateFn } from "@/localization";
import type { CustomerTabScreenProps } from "@/navigation";
import {
  buildStoreInformationDisplay,
  loadCustomerDashboardProfile,
  loadUnreadNotificationCount,
  type CustomerDashboardLoadResult,
  type CustomerDashboardProfile,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";

export type CustomerFeatureTarget =
  | {
      readonly kind: "tab";
      readonly screen:
        | "CustomerCatalogPlaceholder"
        | "CustomerShoppingList"
        | "CustomerOrdersPlaceholder";
    }
  | {
      readonly kind: "stack";
      readonly screen: "CustomerSavedLists" | "CustomerUdhaar";
    }
  | { readonly kind: "stack"; readonly screen: "CustomerRoutePlaceholder"; readonly sectionTitle: string };

export type CustomerHomeSectionId = "shopping" | "orders-account";

export interface CustomerDashboardFeatureItem {
  readonly id: "catalog" | "shopping-list" | "wishlists" | "orders" | "udhaar";
  readonly section: CustomerHomeSectionId;
  readonly titleEn: string;
  readonly titleHi: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly actionLabel: string;
  readonly target: CustomerFeatureTarget;
}

export interface CustomerHomeSectionGroup {
  readonly id: CustomerHomeSectionId;
  readonly title: string;
  readonly subtitle: string;
}

export const CUSTOMER_HOME_SECTIONS: ReadonlyArray<CustomerHomeSectionGroup> = [
  {
    id: "shopping",
    title: "Start Shopping",
    subtitle: "खरीदारी शुरू करें • Browse & build your kirana list",
  },
  {
    id: "orders-account",
    title: "Orders & Account",
    subtitle: "ऑर्डर और खाता • Track orders, bills & Udhaar",
  },
];

/**
 * Customer-only roadmap entry points strictly scoped to CustomerNavigator routes.
 */
export const CUSTOMER_DASHBOARD_FEATURES: ReadonlyArray<CustomerDashboardFeatureItem> = [
  {
    id: "catalog",
    section: "shopping",
    titleEn: "Browse Product Catalog",
    titleHi: "उत्पाद सूची देखें",
    description: "Explore Hindi & English kirana categories and items.",
    statusLabel: "Phase 29+",
    actionLabel: "Open Catalog",
    target: { kind: "tab", screen: "CustomerCatalogPlaceholder" },
  },
  {
    id: "shopping-list",
    section: "shopping",
    titleEn: "Shopping List / Cart",
    titleHi: "खरीदारी सूची",
    description: "Add quantities, units, or custom grocery requests before sending an order.",
    statusLabel: "Phase 33+",
    actionLabel: "Open List",
    target: { kind: "tab", screen: "CustomerShoppingList" },
  },
  {
    id: "wishlists",
    section: "shopping",
    titleEn: "Wishlists & Past Lists",
    titleHi: "पसंदीदा और पुरानी सूचियाँ",
    description: "Reuse saved lists and repeat regular monthly or weekly groceries.",
    statusLabel: "Phase 36",
    actionLabel: "View Lists",
    target: {
      kind: "stack",
      screen: "CustomerSavedLists",
    },
  },
  {
    id: "orders",
    section: "orders-account",
    titleEn: "My Orders",
    titleHi: "मेरे ऑर्डर",
    description: "Review grocery orders submitted to your store.",
    statusLabel: "Phase 37+",
    actionLabel: "View Orders",
    target: { kind: "tab", screen: "CustomerOrdersPlaceholder" },
  },
  {
    id: "udhaar",
    section: "orders-account",
    titleEn: "Bills, Payments & Udhaar",
    titleHi: "बिल, भुगतान और उधार खाता",
    description: "Track generated invoices, Cash/UPI/Razorpay payments, and balance.",
    statusLabel: "Phase 54+",
    actionLabel: "View Ledger",
    target: {
      kind: "stack",
      screen: "CustomerUdhaar",
    },
  },
];

export type CustomerDashboardNavigator = Pick<
  CustomerTabScreenProps<"CustomerHomePlaceholder">["navigation"],
  "navigate" | "getParent"
>;

export interface CustomerDashboardScreenProps {
  readonly navigation: CustomerDashboardNavigator;
  readonly route?: CustomerTabScreenProps<"CustomerHomePlaceholder">["route"];
  readonly loadProfile?: (signal?: AbortSignal) => Promise<CustomerDashboardLoadResult>;
  readonly initialState?: CustomerDashboardLoadResult;
}

/**
 * Pure helper executing typed navigation within CustomerNavigator only.
 */
export function navigateToCustomerFeature(
  navigation: CustomerDashboardNavigator,
  target: CustomerFeatureTarget,
): void {
  if (target.kind === "tab") {
    navigation.navigate(target.screen);
    return;
  }
  if (target.screen === "CustomerSavedLists") {
    navigation.navigate("CustomerSavedLists");
    return;
  }
  if (target.screen === "CustomerUdhaar") {
    navigation.navigate("CustomerUdhaar");
    return;
  }
  if (target.screen === "CustomerRoutePlaceholder") {
    navigation.navigate("CustomerRoutePlaceholder", { sectionTitle: target.sectionTitle });
  }
}

function formatLanguageLabel(
  lang: CustomerDashboardProfile["preferred_language"],
  t: TranslateFn,
): string {
  return lang === "hi"
    ? t("customerDashboard.languageNames.hi")
    : t("customerDashboard.languageNames.en");
}

function getLocalizedHomeSections(t: TranslateFn): ReadonlyArray<CustomerHomeSectionGroup> {
  return [
    {
      id: "shopping",
      title: t("customerDashboard.sections.shoppingTitle"),
      subtitle: t("customerDashboard.sections.shoppingSubtitle"),
    },
    {
      id: "orders-account",
      title: t("customerDashboard.sections.ordersAccountTitle"),
      subtitle: t("customerDashboard.sections.ordersAccountSubtitle"),
    },
  ];
}

export interface LocalizedCustomerFeatureItem {
  readonly id: CustomerDashboardFeatureItem["id"];
  readonly section: CustomerHomeSectionId;
  readonly title: string;
  readonly description: string;
  readonly statusLabel: string;
  readonly actionLabel: string;
  readonly target: CustomerFeatureTarget;
}

function getLocalizedCustomerFeatures(
  t: TranslateFn,
): ReadonlyArray<LocalizedCustomerFeatureItem> {
  return [
    {
      id: "catalog",
      section: "shopping",
      title: t("customerDashboard.features.catalog.title"),
      description: t("customerDashboard.features.catalog.description"),
      statusLabel: t("customerDashboard.features.catalog.statusLabel"),
      actionLabel: t("customerDashboard.features.catalog.actionLabel"),
      target: { kind: "tab", screen: "CustomerCatalogPlaceholder" },
    },
    {
      id: "shopping-list",
      section: "shopping",
      title: t("customerDashboard.features.shoppingList.title"),
      description: t("customerDashboard.features.shoppingList.description"),
      statusLabel: t("customerDashboard.features.shoppingList.statusLabel"),
      actionLabel: t("customerDashboard.features.shoppingList.actionLabel"),
      target: { kind: "tab", screen: "CustomerShoppingList" },
    },
    {
      id: "wishlists",
      section: "shopping",
      title: t("customerDashboard.features.wishlists.title"),
      description: t("customerDashboard.features.wishlists.description"),
      statusLabel: t("customerDashboard.features.wishlists.statusLabel"),
      actionLabel: t("customerDashboard.features.wishlists.actionLabel"),
      target: {
        kind: "stack",
        screen: "CustomerSavedLists",
      },
    },
    {
      id: "orders",
      section: "orders-account",
      title: t("customerDashboard.features.orders.title"),
      description: t("customerDashboard.features.orders.description"),
      statusLabel: t("customerDashboard.features.orders.statusLabel"),
      actionLabel: t("customerDashboard.features.orders.actionLabel"),
      target: { kind: "tab", screen: "CustomerOrdersPlaceholder" },
    },
    {
      id: "udhaar",
      section: "orders-account",
      title: t("customerDashboard.features.udhaar.title"),
      description: t("customerDashboard.features.udhaar.description"),
      statusLabel: t("customerDashboard.features.udhaar.statusLabel"),
      actionLabel: t("customerDashboard.features.udhaar.actionLabel"),
      target: {
        kind: "stack",
        screen: "CustomerUdhaar",
      },
    },
  ];
}

/**
 * Phases 26–28 unified Customer Home & Dashboard screen.
 * Integrates live English/Hindi switching without altering verified user or store data.
 */
export function CustomerDashboardScreen({
  navigation,
  loadProfile,
  initialState,
}: CustomerDashboardScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { language, t } = useTranslation();
  const shoppingList = useShoppingList();
  const notificationCenter = useNotificationCenterOptional();
  const [dashboardState, setDashboardState] = useState<CustomerDashboardLoadResult | null>(
    initialState ?? null,
  );
  const [localUnreadCount, setLocalUnreadCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);
  const inFlightRef = useRef<boolean>(false);
  const activeControllerRef = useRef<AbortController | null>(null);

  const runLoad = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setIsLoading(true);
      try {
        const result = loadProfile
          ? await loadProfile(signal)
          : await loadCustomerDashboardProfile({ signal });
        if (!signal?.aborted) {
          setDashboardState(result);
        }
      } finally {
        inFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [loadProfile],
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
    if (inFlightRef.current || isLoading) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(controller.signal);
  };

  const handleOpenFeature = (feature: LocalizedCustomerFeatureItem): void => {
    navigateToCustomerFeature(navigation, feature.target);
  };

  const activeProfile =
    dashboardState?.status === "ready" ? dashboardState.profile : null;

  useEffect(() => {
    if (!activeProfile || initialState !== undefined) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      const countResult = await loadUnreadNotificationCount({
        role: "CUSTOMER",
        expectedStoreId: activeProfile.store_id,
        signal: controller.signal,
      });
      if (!controller.signal.aborted && countResult.status === "ready") {
        setLocalUnreadCount(countResult.unreadCount);
        notificationCenter?.setUnreadCountFromServer({
          role: "CUSTOMER",
          storeId: countResult.storeId,
          unreadCount: countResult.unreadCount,
        });
      }
    })();

    return () => {
      controller.abort();
    };
  }, [activeProfile, initialState, notificationCenter]);

  const effectiveUnreadCount =
    activeProfile &&
    notificationCenter?.activeRole === "CUSTOMER" &&
    notificationCenter.activeStoreId === activeProfile.store_id
      ? notificationCenter.unreadCount
      : localUnreadCount;
  const scopedListCount = shoppingList.getStoreItemCount(
    activeProfile?.store_id,
    activeProfile?.customer_id,
  );
  const scopedSavedCount =
    shoppingList.getSavedListCount?.(
      activeProfile?.store_id,
      activeProfile?.customer_id,
    ) ?? 0;
  const storeDisplay = activeProfile
    ? buildStoreInformationDisplay(activeProfile.store, language)
    : null;
  const localizedSections = getLocalizedHomeSections(t);
  const localizedFeatures = getLocalizedCustomerFeatures(t);

  const canGoBackToLaunch = Boolean(navigation.getParent()?.canGoBack());

  return (
    <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
      <View
        style={[
          styles.innerContainer,
          responsive.isTablet ? styles.innerContainerTablet : null,
        ]}
      >
        {/* Welcoming Customer Home Header */}
        <AppCard elevated style={styles.heroCard}>
          <View style={styles.badgeRow}>
            <StatusBadge label={t("customerDashboard.portalBadge")} tone="info" size="sm" />
            {activeProfile ? (
              <StatusBadge
                label={
                  activeProfile.is_active
                    ? t("customerDashboard.accountActiveBadge")
                    : t("customerDashboard.accountInactiveBadge")
                }
                tone={activeProfile.is_active ? "success" : "warning"}
                size="sm"
              />
            ) : (
              <StatusBadge
                label={t("customerDashboard.signInRequiredBadge")}
                tone="neutral"
                size="sm"
              />
            )}
          </View>

          <Text style={styles.brandTitle}>{t("common.appName")}</Text>

          {activeProfile ? (
            <View style={styles.greetingBlock}>
              <Text style={styles.greetingPrimary}>
                {t("customerDashboard.welcomeCustomer", { name: activeProfile.full_name })}
              </Text>
              <Text style={styles.metaText}>
                {t("customerDashboard.preferredLanguageLabel", {
                  language: formatLanguageLabel(activeProfile.preferred_language, t),
                })}
              </Text>
            </View>
          ) : (
            <View style={styles.greetingBlock}>
              <Text style={styles.greetingPrimary}>
                {t("customerDashboard.welcomeGuest")}
              </Text>
              <Text style={styles.metaText}>
                {dashboardState?.status === "unauthenticated"
                  ? t("customerDashboard.guestHintSignIn")
                  : t("customerDashboard.guestHintDefault")}
              </Text>
            </View>
          )}
        </AppCard>

        {/* App Language Preference Card */}
        <AppCard style={styles.sectionCard}>
          <LanguageSelector compact />
        </AppCard>

        {activeProfile ? (
          <View style={styles.sectionBlock}>
            <AppCard style={styles.sectionCard}>
              <View style={styles.badgeRow}>
                <StatusBadge
                  label={t("notificationCenter.title")}
                  tone={effectiveUnreadCount > 0 ? "info" : "neutral"}
                  size="sm"
                />
                <UnreadNotificationBadge
                  testID="customer-notifications-badge"
                  unreadCount={effectiveUnreadCount}
                  compact
                  onPress={() =>
                    navigation.navigate("CustomerNotifications", {
                      expectedStoreId: activeProfile.store_id,
                    })
                  }
                />
              </View>
            </AppCard>

            <NotificationPermissionBanner
              role="CUSTOMER"
              userId={activeProfile.user_id}
              storeId={activeProfile.store_id}
            />
          </View>
        ) : null}

        {/* Verified Store Information Section */}
        <SectionHeading
          title={t("customerDashboard.storeSectionTitle")}
          subtitle={t("customerDashboard.storeSectionSubtitle")}
          style={styles.sectionHeading}
        />

        <AppCard style={styles.sectionCard}>
          {isLoading && dashboardState === null ? (
            <LoadingIndicator
              size="small"
              message={t("customerDashboard.loadingStore")}
            />
          ) : dashboardState?.status === "ready" && storeDisplay ? (
            <View style={styles.storeContent}>
              <View style={styles.storeHeaderRow}>
                <View style={styles.storeNameGroup}>
                  <Text style={styles.storeNameEn}>{storeDisplay.nameEn}</Text>
                  <Text
                    style={
                      storeDisplay.hasNameHi ? styles.storeNameHi : styles.storeDetailMuted
                    }
                  >
                    {storeDisplay.nameHi}
                  </Text>
                </View>
                <StatusBadge
                  label={storeDisplay.statusLabel}
                  tone={storeDisplay.statusTone}
                  size="sm"
                />
              </View>

              {dashboardState.profile.store.is_active === false ? (
                <View style={styles.storeWarningBox}>
                  <Text style={styles.storeWarningText}>
                    {t("customerDashboard.inactiveWarning")}
                  </Text>
                </View>
              ) : null}

              <Divider spacing="md" />

              <View style={styles.storeDetailRow}>
                <Text style={styles.storeDetailLabel}>
                  {t("customerDashboard.addressLabel")}
                </Text>
                <Text
                  style={
                    storeDisplay.hasAddress ? styles.storeDetailValue : styles.storeDetailMuted
                  }
                >
                  {storeDisplay.addressLine}
                </Text>
              </View>

              <View style={styles.storeDetailRow}>
                <Text style={styles.storeDetailLabel}>
                  {t("customerDashboard.phoneLabel")}
                </Text>
                <Text
                  style={
                    storeDisplay.hasPhoneNumber
                      ? styles.storeDetailValue
                      : styles.storeDetailMuted
                  }
                >
                  {storeDisplay.phoneNumber}
                </Text>
              </View>

              <View style={styles.storeDetailRow}>
                <Text style={styles.storeDetailLabel}>
                  {t("customerDashboard.hoursLabel")}
                </Text>
                <Text
                  style={
                    storeDisplay.hasOpeningHours
                      ? styles.storeDetailValue
                      : styles.storeDetailMuted
                  }
                >
                  {storeDisplay.openingHours}
                </Text>
              </View>

              <View style={styles.storeRefreshRow}>
                <AppButton
                  label={t("customerDashboard.refreshStoreInfo")}
                  variant="outline"
                  loading={isLoading}
                  disabled={isLoading}
                  accessibilityLabel={t("a11y.refreshStoreInfo")}
                  onPress={handleRefresh}
                />
              </View>
            </View>
          ) : dashboardState?.status === "unavailable" ? (
            <ErrorState
              title={t("customerDashboard.storeErrorTitle")}
              message={dashboardState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          ) : (
            <EmptyState
              badge={t("customerDashboard.storeSignInBadge")}
              title={t("customerDashboard.storeSignInTitle")}
              description={t("customerDashboard.storeSignInDesc")}
              actionLabel={t("common.checkAgain")}
              onAction={handleRefresh}
            />
          )}
        </AppCard>

        {/* Logically Organized Customer Home Actions */}
        {localizedSections.map((sectionGroup) => {
          const sectionItems = localizedFeatures.filter(
            (item) => item.section === sectionGroup.id,
          );
          return (
            <View key={sectionGroup.id} style={styles.sectionBlock}>
              <SectionHeading
                title={sectionGroup.title}
                subtitle={sectionGroup.subtitle}
                style={styles.sectionHeading}
              />

              <View
                style={[
                  styles.featureGrid,
                  responsive.isTablet ? styles.featureGridTablet : null,
                ]}
              >
                {sectionItems.map((feature) => (
                  <AppCard
                    key={feature.id}
                    style={[
                      styles.featureCard,
                      responsive.isTablet ? styles.featureCardTablet : null,
                    ]}
                  >
                    <View style={styles.featureHeaderRow}>
                      <View style={styles.featureTitles}>
                        <Text style={styles.featureTitleEn}>{feature.title}</Text>
                      </View>
                      <StatusBadge
                        label={
                          feature.id === "shopping-list" && scopedListCount > 0
                            ? t("addProduct.headerListCount", { count: scopedListCount })
                            : feature.id === "wishlists" && scopedSavedCount > 0
                              ? t("savedLists.countBadge", { count: scopedSavedCount })
                              : feature.statusLabel
                        }
                        tone={
                          (feature.id === "shopping-list" && scopedListCount > 0) ||
                          (feature.id === "wishlists" && scopedSavedCount > 0)
                            ? "success"
                            : "neutral"
                        }
                        size="sm"
                      />
                    </View>

                    <Text style={styles.featureDescription}>{feature.description}</Text>

                    <View style={styles.featureActionRow}>
                      <AppButton
                        label={feature.actionLabel}
                        variant="outline"
                        accessibilityLabel={`${feature.title} - ${feature.actionLabel}`}
                        onPress={() => handleOpenFeature(feature)}
                      />
                    </View>
                  </AppCard>
                ))}
              </View>
              {sectionGroup.id === "orders-account" ? (
                <View style={styles.featureActionRow}>
                  <AppButton
                    label={t("paymentHistory.customer.navButton")}
                    variant="secondary"
                    accessibilityLabel={t("paymentHistory.customer.navA11y")}
                    onPress={() =>
                      navigation.navigate("CustomerPaymentHistory", {
                        expectedStoreId:
                          dashboardState?.status === "ready"
                            ? dashboardState.profile.store.store_id
                            : undefined,
                      })
                    }
                  />
                </View>
              ) : null}
            </View>
          );
        })}

        {canGoBackToLaunch ? (
          <View style={styles.footerActions}>
            <AppButton
              label={t("customerDashboard.backToLaunchPreview")}
              variant="secondary"
              onPress={() => navigation.getParent()?.goBack()}
            />
          </View>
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
  heroCard: {
    width: "100%",
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
  },
  brandTitle: {
    ...theme.typography.subtitle,
    color: theme.colors.primary,
    marginBottom: theme.spacing.xs,
  },
  greetingBlock: {
    gap: theme.spacing.xxs,
  },
  greetingPrimary: {
    ...theme.typography.h1,
    color: theme.colors.text,
  },
  greetingHindi: {
    ...theme.typography.h3,
    color: theme.colors.secondary,
  },
  metaText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xs,
  },
  sectionHeading: {
    marginTop: theme.spacing.xs,
  },
  sectionCard: {
    width: "100%",
  },
  storeContent: {
    gap: theme.spacing.xs,
  },
  storeHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  storeNameGroup: {
    flex: 1,
    minWidth: 180,
    gap: theme.spacing.xxs,
  },
  storeNameEn: {
    ...theme.typography.h2,
    color: theme.colors.text,
  },
  storeNameHi: {
    ...theme.typography.subtitle,
    color: theme.colors.primary,
  },
  storeDetailRow: {
    gap: theme.spacing.xxs,
    marginTop: theme.spacing.xs,
  },
  storeDetailLabel: {
    ...theme.typography.label,
    color: theme.colors.textMuted,
  },
  storeDetailValue: {
    ...theme.typography.body,
    color: theme.colors.text,
  },
  storeDetailMuted: {
    ...theme.typography.bodySmall,
    color: theme.colors.textMuted,
  },
  storeWarningBox: {
    marginTop: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.warningBackground,
  },
  storeWarningText: {
    ...theme.typography.bodySmall,
    color: theme.colors.warningText,
  },
  storeRefreshRow: {
    marginTop: theme.spacing.md,
  },
  sectionBlock: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  featureGrid: {
    width: "100%",
    gap: theme.spacing.md,
  },
  featureGridTablet: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  featureCard: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  featureCardTablet: {
    width: "48%",
  },
  featureHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  featureTitles: {
    flex: 1,
    minWidth: 160,
    gap: theme.spacing.xxs,
  },
  featureTitleEn: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  featureTitleHi: {
    ...theme.typography.bodySmall,
    color: theme.colors.secondary,
    fontWeight: "600",
  },
  featureDescription: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
  },
  featureActionRow: {
    marginTop: theme.spacing.xs,
  },
  footerActions: {
    marginTop: theme.spacing.sm,
  },
});
