import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  Divider,
  EmptyState,
  LoadingIndicator,
  ScreenContainer,
  StatusBadge,
} from "@/components";
import { useShoppingList, useTranslation } from "@/hooks";
import {
  getSavedListErrorKey,
  type TranslationKey,
  type TranslationParams,
} from "@/localization";
import type { CustomerStackScreenProps } from "@/navigation";
import { resolveBilingualLabel } from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import {
  formatSavedListDateLabel,
  normalizeCustomerScope,
  type SavedShoppingList,
} from "@/utils";

export type CustomerSavedListsNavigator = Pick<
  CustomerStackScreenProps<"CustomerSavedLists">["navigation"],
  "navigate" | "goBack"
>;

export interface CustomerSavedListsScreenProps {
  readonly navigation: CustomerSavedListsNavigator;
  readonly route?: CustomerStackScreenProps<"CustomerSavedLists">["route"];
  readonly expectedStoreId?: string;
  readonly customerId?: string | null;
  readonly initialExpandedListId?: string | null;
}

interface SavedListBannerMessage {
  readonly kind: "success" | "error";
  readonly key: TranslationKey;
  readonly params?: TranslationParams;
}

/**
 * Phase 36 Saved Shopping Lists / Wishlists screen.
 * Lists store/customer-scoped saved lists, allows inspecting catalog & custom items cleanly,
 * and supports non-destructive "Use This List" merging into the active shopping list
 * without sending any order or creating duplicates.
 */
export function CustomerSavedListsScreen({
  navigation,
  expectedStoreId,
  customerId,
  initialExpandedListId = null,
}: CustomerSavedListsScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { language, t } = useTranslation();
  const shoppingList = useShoppingList();

  const [expandedListId, setExpandedListId] = useState<string | null>(initialExpandedListId);
  const [banner, setBanner] = useState<SavedListBannerMessage | null>(null);

  const scopedStoreId = expectedStoreId?.trim() || undefined;
  const scopedCustomerId = normalizeCustomerScope(customerId);
  const scopedSavedLists = shoppingList.getSavedLists(scopedStoreId, scopedCustomerId);
  const activeCartCount = shoppingList.getStoreItemCount(scopedStoreId, scopedCustomerId);

  const handleToggleInspect = (listId: string): void => {
    setExpandedListId((current) => (current === listId ? null : listId));
  };

  const handleUseList = (savedList: SavedShoppingList): void => {
    const result = shoppingList.useSavedList({
      savedListId: savedList.id,
      expectedStoreId: scopedStoreId,
      expectedCustomerId: scopedCustomerId,
    });

    if (!result.ok) {
      setBanner({
        kind: "error",
        key: getSavedListErrorKey(result.errorCode),
      });
      return;
    }

    if (result.addedCount > 0 && result.skippedExistingCount > 0) {
      setBanner({
        kind: "success",
        key: "savedLists.reuseMergedBanner",
        params: {
          name: savedList.name,
          added: result.addedCount,
          kept: result.skippedExistingCount,
        },
      });
      return;
    }

    if (result.addedCount > 0) {
      setBanner({
        kind: "success",
        key: "savedLists.reuseAddedOnlyBanner",
        params: {
          name: savedList.name,
          added: result.addedCount,
        },
      });
      return;
    }

    setBanner({
      kind: "success",
      key: "savedLists.reuseAllExistingBanner",
      params: {
        name: savedList.name,
        kept: result.skippedExistingCount,
      },
    });
  };

  const navigateToShoppingList = (): void => {
    navigation.navigate("CustomerTabs", { screen: "CustomerShoppingList" });
  };

  const navigateToCatalog = (): void => {
    navigation.navigate("CustomerTabs", { screen: "CustomerCatalogPlaceholder" });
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
            <StatusBadge label={t("savedLists.headerBadge")} tone="info" size="sm" />
            <StatusBadge
              label={t("savedLists.countBadge", { count: scopedSavedLists.length })}
              tone={scopedSavedLists.length > 0 ? "success" : "neutral"}
              size="sm"
            />
          </View>

          <Text style={styles.screenTitle}>{t("savedLists.screenTitle")}</Text>
          <Text style={styles.screenSubtitle}>{t("savedLists.screenSubtitle")}</Text>

          <Divider spacing="md" />

          <Text style={styles.policyNote}>{t("savedLists.noOrderNote")}</Text>

          {activeCartCount > 0 ? (
            <View style={styles.headerActionRow}>
              <AppButton
                label={t("savedLists.openShoppingListButton", { count: activeCartCount })}
                variant="secondary"
                onPress={navigateToShoppingList}
              />
            </View>
          ) : null}
        </AppCard>

        {banner ? (
          <AppCard
            style={[
              styles.bannerCard,
              banner.kind === "error" ? styles.bannerCardError : styles.bannerCardSuccess,
            ]}
          >
            <View accessibilityLiveRegion="polite" style={styles.bannerInner}>
              <Text
                style={
                  banner.kind === "error" ? styles.bannerErrorText : styles.bannerSuccessText
                }
              >
                {t(banner.key, banner.params)}
              </Text>
              {banner.kind === "success" ? (
                <AppButton
                  label={t("savedLists.openShoppingListButton", {
                    count: activeCartCount,
                  })}
                  variant="primary"
                  onPress={navigateToShoppingList}
                />
              ) : null}
            </View>
          </AppCard>
        ) : null}

        {!shoppingList.isSavedListsLoaded && scopedSavedLists.length === 0 ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator size="small" message={t("savedLists.loadingMessage")} />
          </AppCard>
        ) : scopedSavedLists.length === 0 ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("savedLists.emptyBadge")}
              title={t("savedLists.emptyTitle")}
              description={t("savedLists.emptyDesc")}
              actionLabel={t("shoppingList.browseCatalogButton")}
              onAction={navigateToCatalog}
            />
          </AppCard>
        ) : (
          <View
            style={[
              styles.listsGrid,
              responsive.isTablet ? styles.listsGridTablet : null,
            ]}
          >
            {scopedSavedLists.map((savedList) => {
              const isExpanded = expandedListId === savedList.id;
              return (
                <AppCard
                  key={savedList.id}
                  style={[
                    styles.listCard,
                    responsive.isTablet ? styles.listCardTablet : null,
                  ]}
                >
                  <View style={styles.cardHeaderRow}>
                    <View style={styles.listTitleGroup}>
                      <Text style={styles.listNameText}>{savedList.name}</Text>
                      <Text style={styles.listDateText}>
                        {t("savedLists.createdOnLabel", {
                          date: formatSavedListDateLabel(savedList.createdAt),
                        })}
                      </Text>
                    </View>
                    <StatusBadge
                      label={t("savedLists.itemCountBadge", {
                        count: savedList.distinctItemCount,
                      })}
                      tone="info"
                      size="sm"
                    />
                  </View>

                  <View style={styles.actionButtonsRow}>
                    <AppButton
                      label={t("savedLists.useListButton")}
                      variant="primary"
                      fullWidth={false}
                      style={styles.flexActionButton}
                      accessibilityLabel={t("savedLists.useListButtonA11y", {
                        name: savedList.name,
                      })}
                      onPress={() => handleUseList(savedList)}
                    />
                    <AppButton
                      label={
                        isExpanded
                          ? t("savedLists.hideItemsButton")
                          : t("savedLists.inspectButton")
                      }
                      variant="outline"
                      fullWidth={false}
                      style={styles.flexActionButton}
                      accessibilityLabel={t("savedLists.inspectButtonA11y", {
                        name: savedList.name,
                      })}
                      onPress={() => handleToggleInspect(savedList.id)}
                    />
                  </View>

                  {isExpanded ? (
                    <View style={styles.snapshotPanel}>
                      <Divider spacing="sm" />
                      {savedList.items.map((item) => {
                        const isCustomRequest = item.itemType === "CUSTOM_REQUEST";
                        const displayName = isCustomRequest
                          ? { primary: item.customProductName, secondary: null }
                          : resolveBilingualLabel(item.nameEn, item.nameHi, language);
                        const hasQtyAndUnit =
                          Boolean(item.quantityText?.trim()) && Boolean(item.unitLabel?.trim());

                        return (
                          <View key={item.key} style={styles.snapshotItemRow}>
                            <View style={styles.snapshotItemHeader}>
                              <StatusBadge
                                label={
                                  isCustomRequest
                                    ? t("customRequest.itemBadge")
                                    : t("customRequest.catalogBadge")
                                }
                                tone={isCustomRequest ? "warning" : "info"}
                                size="sm"
                              />
                              <Text style={styles.snapshotQtyText}>
                                {hasQtyAndUnit
                                  ? `${item.quantityText!.trim()} ${item.unitLabel!.trim()}`
                                  : t("customRequest.quantityNotSpecified")}
                              </Text>
                            </View>
                            <Text style={styles.snapshotNamePrimary}>{displayName.primary}</Text>
                            {displayName.secondary ? (
                              <Text style={styles.snapshotNameSecondary}>
                                {displayName.secondary}
                              </Text>
                            ) : null}
                            {isCustomRequest && item.notes ? (
                              <Text style={styles.snapshotNotesText}>
                                {t("customRequest.noteDisplayLabel", { note: item.notes })}
                              </Text>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                </AppCard>
              );
            })}
          </View>
        )}

        <View style={styles.footerActions}>
          <AppButton
            label={t("common.goBack")}
            variant="secondary"
            onPress={() => navigation.goBack()}
          />
        </View>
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
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
    marginBottom: theme.spacing.sm,
  },
  screenTitle: {
    ...theme.typography.h1,
    color: theme.colors.text,
  },
  screenSubtitle: {
    ...theme.typography.body,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xs,
  },
  policyNote: {
    ...theme.typography.caption,
    color: theme.colors.secondary,
  },
  headerActionRow: {
    marginTop: theme.spacing.md,
  },
  bannerCard: {
    width: "100%",
  },
  bannerCardSuccess: {
    backgroundColor: theme.colors.successBackground,
  },
  bannerCardError: {
    backgroundColor: theme.colors.errorBackground,
  },
  bannerInner: {
    gap: theme.spacing.sm,
  },
  bannerSuccessText: {
    ...theme.typography.bodySmall,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  bannerErrorText: {
    ...theme.typography.bodySmall,
    color: theme.colors.errorText,
    fontWeight: "600",
  },
  listsGrid: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  listsGridTablet: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.md,
  },
  listCard: {
    width: "100%",
  },
  listCardTablet: {
    width: "48%",
  },
  cardHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  listTitleGroup: {
    flex: 1,
    minWidth: 160,
    gap: theme.spacing.xxs,
  },
  listNameText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  listDateText: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  actionButtonsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.md,
  },
  flexActionButton: {
    flex: 1,
    minWidth: 130,
  },
  snapshotPanel: {
    width: "100%",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  snapshotItemRow: {
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    gap: theme.spacing.xxs,
  },
  snapshotItemHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  snapshotQtyText: {
    ...theme.typography.bodySmall,
    color: theme.colors.secondary,
    fontWeight: "600",
  },
  snapshotNamePrimary: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "600",
    marginTop: theme.spacing.xxs,
  },
  snapshotNameSecondary: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  snapshotNotesText: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
    fontStyle: "italic",
  },
  footerActions: {
    marginTop: theme.spacing.xs,
  },
});
