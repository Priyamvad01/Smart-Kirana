import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  AppTextInput,
  CustomProductRequestForm,
  Divider,
  EmptyState,
  ErrorState,
  LoadingIndicator,
  ProductQuantityInput,
  ScreenContainer,
  SectionHeading,
  StatusBadge,
} from "@/components";
import { useShoppingList, useTranslation } from "@/hooks";
import {
  getShoppingListMutationErrorKey,
  type TranslationKey,
  type TranslationParams,
} from "@/localization";
import type { CustomerTabScreenProps } from "@/navigation";
import {
  filterAndGroupCatalogProducts,
  getLocalizedCatalogFilterOptions,
  loadCustomerCatalog,
  type CatalogCategoryFilter,
  type CatalogProductDisplayItem,
  type CustomerCatalogLoadResult,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import {
  getProductQuantityDraft,
  removeKeyFromRecord,
  updateProductQuantityDraft,
  type AddCatalogProductInput,
  type AddCustomProductRequestInput,
  type AddCustomRequestResult,
  type AddShoppingListItemResult,
  type ProductQuantityDraft,
  type ShoppingListCustomRequestItem,
} from "@/utils";

interface AddProductFeedback {
  readonly kind: "success" | "error";
  readonly key: TranslationKey;
  readonly params?: TranslationParams;
}

export type CustomerCatalogNavigator = Pick<
  CustomerTabScreenProps<"CustomerCatalogPlaceholder">["navigation"],
  "navigate"
>;

export interface CustomerCatalogScreenProps {
  readonly navigation: CustomerCatalogNavigator;
  readonly route?: CustomerTabScreenProps<"CustomerCatalogPlaceholder">["route"];
  readonly expectedStoreId?: string;
  readonly customerId?: string | null;
  readonly loadCatalog?: (signal?: AbortSignal) => Promise<CustomerCatalogLoadResult>;
  readonly onAddProduct?: (input: AddCatalogProductInput) => AddShoppingListItemResult;
  readonly onAddCustomRequest?: (input: AddCustomProductRequestInput) => AddCustomRequestResult;
  readonly initialState?: CustomerCatalogLoadResult;
  readonly initialSearchQuery?: string;
  readonly initialSelectedCategory?: CatalogCategoryFilter;
  readonly initialQuantityDrafts?: Readonly<Record<string, ProductQuantityDraft>>;
  readonly initialRequestFormOpen?: boolean;
}

/**
 * Phases 29–35 bilingual Customer Product Catalog screen with search, category filtering,
 * per-product manual quantity & unit entry, validated `+ Add` shopping-list updates,
 * and a clearly separated Custom Product Request workflow.
 */
export function CustomerCatalogScreen({
  navigation,
  expectedStoreId,
  customerId,
  loadCatalog,
  onAddProduct,
  onAddCustomRequest,
  initialState,
  initialSearchQuery = "",
  initialSelectedCategory = "ALL",
  initialQuantityDrafts = {},
  initialRequestFormOpen = false,
}: CustomerCatalogScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { language, t } = useTranslation();
  const shoppingList = useShoppingList();
  const [catalogState, setCatalogState] = useState<CustomerCatalogLoadResult | null>(
    initialState ?? null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery);
  const [selectedCategory, setSelectedCategory] = useState<CatalogCategoryFilter>(
    initialSelectedCategory,
  );
  const [quantityDrafts, setQuantityDrafts] = useState<
    Readonly<Record<string, ProductQuantityDraft>>
  >(initialQuantityDrafts);
  const [addFeedbackByProduct, setAddFeedbackByProduct] = useState<
    Readonly<Record<string, AddProductFeedback>>
  >({});
  const [isRequestFormOpen, setIsRequestFormOpen] = useState<boolean>(initialRequestFormOpen);
  const [customRequestBanner, setCustomRequestBanner] = useState<string | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const activeControllerRef = useRef<AbortController | null>(null);
  const prevRemovedRef = useRef<Readonly<Record<string, number>>>(
    shoppingList.removedRevisionByProduct ?? {},
  );

  useEffect(() => {
    const currentRemoved = shoppingList.removedRevisionByProduct ?? {};
    const removedIds: string[] = [];
    for (const [productId, rev] of Object.entries(currentRemoved)) {
      if (rev > (prevRemovedRef.current[productId] ?? 0)) {
        removedIds.push(productId);
      }
    }
    prevRemovedRef.current = currentRemoved;

    if (removedIds.length === 0) {
      return;
    }
    setQuantityDrafts((prev) => {
      let next = { ...prev };
      for (const productId of removedIds) {
        next = removeKeyFromRecord(next, productId);
      }
      return next;
    });
    setAddFeedbackByProduct((prev) => {
      let next = { ...prev };
      for (const productId of removedIds) {
        next = removeKeyFromRecord(next, productId);
      }
      return next;
    });
  }, [shoppingList.removedRevisionByProduct]);

  const runLoad = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setIsLoading(true);
      try {
        const result = loadCatalog
          ? await loadCatalog(signal)
          : await loadCustomerCatalog({ expectedStoreId, signal });
        if (!signal?.aborted) {
          setCatalogState(result);
        }
      } finally {
        inFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [expectedStoreId, loadCatalog],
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

  const handleClearSearch = (): void => {
    setSearchQuery("");
  };

  const handleResetFilters = (): void => {
    setSearchQuery("");
    setSelectedCategory("ALL");
  };

  const handleAddProduct = (item: CatalogProductDisplayItem): void => {
    const draft = getProductQuantityDraft(quantityDrafts, item.id, item.defaultUnit);
    const addRunner = onAddProduct ?? shoppingList.addCatalogProduct;
    const result = addRunner({
      productId: item.id,
      storeId: item.storeId,
      customerId,
      nameEn: item.nameEn,
      nameHi: item.nameHi,
      quantityText: draft.quantityText,
      unitText: draft.unitText,
      isAvailable: item.isAvailable,
    });

    if (!result.ok) {
      setQuantityDrafts((prev) =>
        updateProductQuantityDraft(
          prev,
          item.id,
          { quantityTouched: true, unitTouched: true },
          item.defaultUnit,
        ),
      );
      setAddFeedbackByProduct((prev) => ({
        ...prev,
        [item.id]: {
          kind: "error",
          key: getShoppingListMutationErrorKey(result.errorCode),
        },
      }));
      return;
    }

    setAddFeedbackByProduct((prev) => ({
      ...prev,
      [item.id]: {
        kind: "success",
        key:
          result.outcome === "updated"
            ? "addProduct.updatedSuccess"
            : "addProduct.addedSuccess",
        params: {
          quantity: result.item.quantityText.trim(),
          unit: result.item.unitLabel.trim(),
        },
      },
    }));
  };

  const handleCustomRequestSuccess = (item: ShoppingListCustomRequestItem): void => {
    setCustomRequestBanner(item.customProductName);
    setIsRequestFormOpen(false);
  };

  const isCatalogReady = catalogState?.status === "ready";
  const scopedListCount = shoppingList.getStoreItemCount(expectedStoreId, customerId);
  const categoryFilterOptions = getLocalizedCatalogFilterOptions(language);
  const activeCategoryOption =
    categoryFilterOptions.find((option) => option.key === selectedCategory) ??
    categoryFilterOptions[0];

  const filteredCatalog = isCatalogReady
    ? filterAndGroupCatalogProducts(catalogState.categories, catalogState.products, {
        searchQuery,
        selectedCategory,
        language,
        expectedStoreId,
      })
    : null;
  const groupedSections = filteredCatalog?.sections ?? [];

  return (
    <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
      <View
        style={[
          styles.innerContainer,
          responsive.isTablet ? styles.innerContainerTablet : null,
        ]}
      >
        {/* Bilingual Catalog Intro Card */}
        <AppCard elevated style={styles.cardFull}>
          <View style={styles.badgeRow}>
            <StatusBadge label={t("catalog.headerBadge")} tone="info" size="sm" />
            {scopedListCount > 0 ? (
              <StatusBadge
                label={t("addProduct.headerListCount", {
                  count: scopedListCount,
                })}
                tone="success"
                size="sm"
              />
            ) : null}
          </View>
          <Text style={styles.screenTitle}>{t("catalog.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("catalog.subtitle")}</Text>
          <Divider spacing="md" />
          <Text style={styles.policyNote}>{t("catalog.noPriceNotice")}</Text>
          <View style={styles.openListButtonRow}>
            <AppButton
              label={
                scopedListCount > 0
                  ? t("shoppingList.openListButton", { count: scopedListCount })
                  : t("shoppingList.openListEmptyButton")
              }
              variant="secondary"
              onPress={() => navigation.navigate("CustomerShoppingList")}
            />
          </View>
        </AppCard>

        {/* Phase 35 — Request a Product (Always accessible even while catalog API is pending) */}
        <AppCard style={styles.cardFull}>
          <View style={styles.filterHeaderRow}>
            <Text style={styles.filterSectionTitle}>{t("customRequest.cardTitle")}</Text>
            <StatusBadge label={t("customRequest.sectionBadge")} tone="warning" size="sm" />
          </View>
          <Text style={styles.customRequestSubtitle}>{t("customRequest.cardSubtitle")}</Text>

          {customRequestBanner ? (
            <View
              accessibilityLiveRegion="polite"
              style={[styles.feedbackBanner, styles.feedbackBannerSuccess]}
            >
              <Text style={styles.feedbackBannerSuccessText}>
                {t("customRequest.addedSuccess", { product: customRequestBanner })}
              </Text>
            </View>
          ) : null}

          <View style={styles.customRequestActionRow}>
            <AppButton
              label={
                isRequestFormOpen
                  ? t("customRequest.closeFormButton")
                  : t("customRequest.toggleButton")
              }
              variant="outline"
              accessibilityLabel={t("customRequest.toggleButtonA11y")}
              onPress={() => {
                setCustomRequestBanner(null);
                setIsRequestFormOpen((prev) => !prev);
              }}
            />
          </View>

          {isRequestFormOpen ? (
            <View style={styles.customRequestFormWrapper}>
              <Divider spacing="md" />
              <CustomProductRequestForm
                storeId={expectedStoreId}
                customerId={customerId}
                onSubmitRequest={onAddCustomRequest ?? shoppingList.addCustomRequest}
                onCancel={() => setIsRequestFormOpen(false)}
                onSuccess={handleCustomRequestSuccess}
              />
            </View>
          ) : null}
        </AppCard>

        {/* Local Product Search & Category Filtering Card */}
        <AppCard style={styles.cardFull}>
          <View style={styles.filterHeaderRow}>
            <Text style={styles.filterSectionTitle}>
              {t("catalog.searchFilter.filterTitle")}
            </Text>
            {!isCatalogReady ? (
              <StatusBadge
                label={
                  catalogState?.status === "unauthenticated"
                    ? t("catalog.signInRequiredBadge")
                    : catalogState?.status === "unavailable" &&
                        catalogState.reason !== "api_not_implemented"
                      ? t("states.errorBadge")
                      : t("catalog.apiUnavailableBadge")
                }
                tone="neutral"
                size="sm"
              />
            ) : null}
          </View>

          <AppTextInput
            label={t("catalog.searchFilter.searchLabel")}
            placeholder={t("catalog.searchFilter.searchPlaceholder")}
            accessibilityLabel={t("catalog.searchFilter.searchA11y")}
            value={searchQuery}
            onChangeText={setSearchQuery}
            editable={isCatalogReady}
            autoCorrect={false}
            returnKeyType="search"
          />

          {isCatalogReady && searchQuery.length > 0 ? (
            <View style={styles.clearSearchRow}>
              <AppButton
                label={t("catalog.searchFilter.clearSearch")}
                variant="outline"
                fullWidth={false}
                accessibilityLabel={t("catalog.searchFilter.clearSearchA11y")}
                onPress={handleClearSearch}
              />
            </View>
          ) : null}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.categoryChipsRow}
            accessibilityRole="radiogroup"
            accessibilityLabel={t("catalog.searchFilter.filterTitle")}
          >
            {categoryFilterOptions.map((option) => {
              const isSelected = option.key === selectedCategory;
              return (
                <Pressable
                  key={option.key}
                  disabled={!isCatalogReady}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected, disabled: !isCatalogReady }}
                  accessibilityLabel={t("catalog.searchFilter.selectCategoryA11y", {
                    category: option.label,
                  })}
                  onPress={() => setSelectedCategory(option.key)}
                  style={({ pressed }) => [
                    styles.categoryChip,
                    isSelected ? styles.categoryChipSelected : styles.categoryChipUnselected,
                    !isCatalogReady ? styles.categoryChipDisabled : null,
                    pressed && isCatalogReady ? styles.categoryChipPressed : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.categoryChipText,
                      isSelected
                        ? styles.categoryChipTextSelected
                        : styles.categoryChipTextUnselected,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.filterMetaRow}>
            <Text style={styles.selectedCategoryText}>
              {t("catalog.searchFilter.selectedCategoryIndicator", {
                category: activeCategoryOption?.label ?? t("catalog.searchFilter.allCategories"),
              })}
            </Text>

            {isCatalogReady && filteredCatalog?.hasActiveFilters ? (
              <AppButton
                label={t("catalog.searchFilter.resetFilters")}
                variant="secondary"
                fullWidth={false}
                onPress={handleResetFilters}
              />
            ) : null}
          </View>

          {isCatalogReady && filteredCatalog ? (
            <Text style={styles.resultsSummaryText}>
              {t("catalog.searchFilter.resultsCountLabel", {
                count: filteredCatalog.totalMatchingItems,
              })}
            </Text>
          ) : (
            <Text style={styles.controlsPendingText}>
              {t("catalog.searchFilter.controlsPendingNote")}
            </Text>
          )}
        </AppCard>

        {/* Catalog State Body */}
        {isLoading && catalogState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator size="small" message={t("catalog.loadingMessage")} />
          </AppCard>
        ) : catalogState?.status === "ready" ? (
          groupedSections.length === 0 ? (
            <AppCard style={styles.cardFull}>
              {filteredCatalog?.hasActiveFilters ? (
                <EmptyState
                  badge={t("catalog.emptyBadge")}
                  title={t("catalog.searchFilter.emptyFilterTitle")}
                  description={t("catalog.searchFilter.emptyFilterDesc")}
                  actionLabel={t("catalog.searchFilter.resetFilters")}
                  onAction={handleResetFilters}
                />
              ) : (
                <EmptyState
                  badge={t("catalog.emptyBadge")}
                  title={t("catalog.emptyTitle")}
                  description={t("catalog.emptyDesc")}
                  actionLabel={t("catalog.refreshAction")}
                  onAction={handleRefresh}
                />
              )}
            </AppCard>
          ) : (
            <View style={styles.sectionsList}>
              {groupedSections.map((section) => (
                <View key={section.categoryId} style={styles.categoryBlock}>
                  <SectionHeading
                    title={section.title}
                    subtitle={
                      section.secondaryTitle
                        ? `${section.secondaryTitle} • ${t("catalog.itemCountLabel", {
                            count: section.products.length,
                          })}`
                        : t("catalog.itemCountLabel", {
                            count: section.products.length,
                          })
                    }
                  />

                  <View
                    style={[
                      styles.productGrid,
                      responsive.isTablet ? styles.productGridTablet : null,
                    ]}
                  >
                    {section.products.map((item) => {
                      const draft = getProductQuantityDraft(
                        quantityDrafts,
                        item.id,
                        item.defaultUnit,
                      );
                      const isOutOfStock = item.isAvailable === false;
                      const addedItem = shoppingList.getCatalogItem(item.id, item.storeId);
                      const addFeedback = addFeedbackByProduct[item.id];

                      return (
                        <AppCard
                          key={item.id}
                          style={[
                            styles.productCard,
                            responsive.isTablet ? styles.productCardTablet : null,
                          ]}
                        >
                          <View style={styles.productHeaderRow}>
                            <View style={styles.productNameGroup}>
                              <Text style={styles.productNamePrimary}>
                                {item.displayName.primary}
                              </Text>
                              {item.displayName.secondary ? (
                                <Text style={styles.productNameSecondary}>
                                  {item.displayName.secondary}
                                </Text>
                              ) : null}
                            </View>

                            {item.isAvailable !== null ? (
                              <StatusBadge
                                label={
                                  item.isAvailable
                                    ? t("catalog.availableBadge")
                                    : t("catalog.unavailableBadge")
                                }
                                tone={item.isAvailable ? "success" : "warning"}
                                size="sm"
                              />
                            ) : null}
                          </View>

                          {item.defaultUnit ? (
                            <Text style={styles.unitText}>
                              {t("catalog.unitLabel", { unit: item.defaultUnit })}
                            </Text>
                          ) : null}

                          {addedItem ? (
                            <View style={styles.inListBadgeRow}>
                              <StatusBadge
                                label={t("addProduct.inListBadge", {
                                  quantity: addedItem.quantityText.trim(),
                                  unit: addedItem.unitLabel.trim(),
                                })}
                                tone="info"
                                size="sm"
                              />
                            </View>
                          ) : null}

                          <Divider spacing="sm" />

                          <ProductQuantityInput
                            productName={item.displayName.primary}
                            quantityText={draft.quantityText}
                            unitText={draft.unitText}
                            quantityTouched={draft.quantityTouched}
                            unitTouched={draft.unitTouched}
                            disabled={isOutOfStock}
                            onChangeQuantity={(quantityText) =>
                              setQuantityDrafts((prev) =>
                                updateProductQuantityDraft(
                                  prev,
                                  item.id,
                                  { quantityText },
                                  item.defaultUnit,
                                ),
                              )
                            }
                            onChangeUnit={(unitText) =>
                              setQuantityDrafts((prev) =>
                                updateProductQuantityDraft(
                                  prev,
                                  item.id,
                                  { unitText },
                                  item.defaultUnit,
                                ),
                              )
                            }
                          />

                          {!isOutOfStock ? (
                            <View style={styles.addProductSection}>
                              {addFeedback ? (
                                <View
                                  accessibilityLiveRegion="polite"
                                  style={[
                                    styles.feedbackBanner,
                                    addFeedback.kind === "success"
                                      ? styles.feedbackBannerSuccess
                                      : styles.feedbackBannerError,
                                  ]}
                                >
                                  <Text
                                    style={
                                      addFeedback.kind === "success"
                                        ? styles.feedbackBannerSuccessText
                                        : styles.feedbackBannerErrorText
                                    }
                                  >
                                    {t(addFeedback.key, addFeedback.params)}
                                  </Text>
                                </View>
                              ) : null}

                              <AppButton
                                label={t("addProduct.addButton")}
                                variant="primary"
                                accessibilityLabel={t("addProduct.addButtonA11y", {
                                  product: item.displayName.primary,
                                })}
                                onPress={() => handleAddProduct(item)}
                              />
                            </View>
                          ) : null}
                        </AppCard>
                      );
                    })}
                  </View>
                </View>
              ))}

              <AppButton
                label={t("catalog.refreshAction")}
                variant="outline"
                loading={isLoading}
                disabled={isLoading}
                accessibilityLabel={t("catalog.refreshA11y")}
                onPress={handleRefresh}
              />
            </View>
          )
        ) : catalogState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("catalog.signInRequiredBadge")}
              title={t("catalog.signInRequiredTitle")}
              description={t("catalog.signInRequiredDesc")}
              actionLabel={t("common.checkAgain")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : catalogState?.status === "unavailable" &&
          catalogState.reason === "api_not_implemented" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("catalog.apiUnavailableBadge")}
              title={t("catalog.apiUnavailableTitle")}
              description={t("catalog.apiUnavailableDesc")}
              actionLabel={t("common.checkAgain")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : catalogState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("catalog.errorTitle")}
              message={catalogState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          </AppCard>
        ) : (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("catalog.emptyBadge")}
              title={t("catalog.emptyTitle")}
              description={t("catalog.emptyDesc")}
              actionLabel={t("catalog.refreshAction")}
              onAction={handleRefresh}
            />
          </AppCard>
        )}

        <View style={styles.footerActions}>
          <AppButton
            label={t("placeholders.returnHomeTab")}
            variant="secondary"
            onPress={() => navigation.navigate("CustomerHomePlaceholder")}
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
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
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
  policyNote: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  openListButtonRow: {
    marginTop: theme.spacing.md,
  },
  sectionsList: {
    width: "100%",
    gap: theme.spacing.lg,
  },
  categoryBlock: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  productGrid: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  productGridTablet: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  productCard: {
    width: "100%",
    gap: theme.spacing.xs,
  },
  productCardTablet: {
    width: "48%",
  },
  productHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  productNameGroup: {
    flex: 1,
    minWidth: 160,
    gap: theme.spacing.xxs,
  },
  productNamePrimary: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  productNameSecondary: {
    ...theme.typography.bodySmall,
    color: theme.colors.secondary,
  },
  unitText: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  filterHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
    flexWrap: "wrap",
  },
  filterSectionTitle: {
    ...theme.typography.label,
    color: theme.colors.text,
  },
  clearSearchRow: {
    marginTop: theme.spacing.sm,
    alignItems: "flex-start",
  },
  categoryChipsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
  },
  categoryChip: {
    minHeight: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  categoryChipSelected: {
    backgroundColor: theme.colors.primarySoft,
    borderColor: theme.colors.primary,
  },
  categoryChipUnselected: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.borderStrong,
  },
  categoryChipDisabled: {
    opacity: 0.65,
  },
  categoryChipPressed: {
    opacity: 0.85,
  },
  categoryChipText: {
    ...theme.typography.label,
  },
  categoryChipTextSelected: {
    color: theme.colors.primary,
  },
  categoryChipTextUnselected: {
    color: theme.colors.textSecondary,
  },
  filterMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
    marginTop: theme.spacing.xs,
  },
  selectedCategoryText: {
    ...theme.typography.bodySmall,
    color: theme.colors.secondary,
    fontWeight: "600",
  },
  resultsSummaryText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xs,
  },
  controlsPendingText: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
    marginTop: theme.spacing.xs,
  },
  inListBadgeRow: {
    flexDirection: "row",
    marginTop: theme.spacing.xs,
  },
  addProductSection: {
    width: "100%",
    gap: theme.spacing.xs,
    marginTop: theme.spacing.sm,
  },
  feedbackBanner: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
  },
  feedbackBannerSuccess: {
    backgroundColor: theme.colors.successBackground,
  },
  feedbackBannerError: {
    backgroundColor: theme.colors.errorBackground,
  },
  feedbackBannerSuccessText: {
    ...theme.typography.caption,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  feedbackBannerErrorText: {
    ...theme.typography.caption,
    color: theme.colors.errorText,
    fontWeight: "600",
  },
  footerActions: {
    marginTop: theme.spacing.xs,
  },
  customRequestSubtitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
  },
  customRequestActionRow: {
    marginTop: theme.spacing.xs,
  },
  customRequestFormWrapper: {
    width: "100%",
  },
});
