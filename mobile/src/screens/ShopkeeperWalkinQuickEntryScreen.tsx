import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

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
  DEFAULT_SHOPKEEPER_PRODUCTS_PAGE_SIZE,
  filterShopkeeperProducts,
  loadShopkeeperProducts,
  mergePaginatedShopkeeperProducts,
  resolveBilingualLabel,
  type CatalogCategory,
  type LoadShopkeeperProductsOptions,
  type ShopkeeperProductSummary,
  type ShopkeeperProductsLoadResult,
  type WalkinCustomerSelection,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import {
  APPROVED_STANDARD_UNITS,
  MAX_CUSTOM_PRODUCT_NAME_LENGTH,
  MAX_CUSTOM_REQUEST_NOTES_LENGTH,
  MAX_WALKIN_QUANTITY_TEXT_LENGTH,
  addCatalogProductToWalkinBill,
  addCustomItemToWalkinBill,
  applyStandardUnitToQuantityText,
  getWalkinBillItemsForStore,
  removeWalkinBillItem,
  updateWalkinBillItemQuantity,
  type WalkinBillItemErrorCode,
  type WalkinBillLineItem,
} from "@/utils";

export type ShopkeeperWalkinQuickEntryNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperWalkinQuickEntry">["navigation"],
  "navigate" | "goBack"
>;

export interface ShopkeeperWalkinQuickEntryScreenProps {
  readonly navigation: ShopkeeperWalkinQuickEntryNavigator;
  readonly route?: ShopkeeperStackScreenProps<"ShopkeeperWalkinQuickEntry">["route"];
  readonly expectedStoreId?: string;
  readonly selectedCustomer?: WalkinCustomerSelection | null;
  readonly loadProducts?: (
    options?: LoadShopkeeperProductsOptions,
  ) => Promise<ShopkeeperProductsLoadResult>;
  readonly initialCatalogState?: ShopkeeperProductsLoadResult;
  readonly initialBillItems?: ReadonlyArray<WalkinBillLineItem>;
  readonly debounceMs?: number;
}

const DEFAULT_SEARCH_DEBOUNCE_MS = 250;

function mapErrorCodeToMessage(
  code: WalkinBillItemErrorCode,
  t: ReturnType<typeof useTranslation>["t"],
): string {
  switch (code) {
    case "EMPTY_QUANTITY":
      return t("walkinBilling.quickEntry.emptyQuantityError");
    case "QUANTITY_TOO_LONG":
      return t("walkinBilling.quickEntry.quantityTooLongError");
    case "EMPTY_CUSTOM_NAME":
      return t("walkinBilling.quickEntry.emptyCustomNameError");
    case "CUSTOM_NAME_TOO_LONG":
      return t("walkinBilling.quickEntry.customNameTooLongError");
    case "NOTES_TOO_LONG":
      return t("walkinBilling.quickEntry.notesTooLongError");
    case "INVALID_QUANTITY":
    case "PRODUCT_INACTIVE":
    case "INVALID_PRODUCT":
    case "ITEM_NOT_FOUND":
    default:
      return t("walkinBilling.quickEntry.invalidQuantityError");
  }
}

export function ShopkeeperWalkinQuickEntryScreen({
  navigation,
  route,
  expectedStoreId,
  selectedCustomer: selectedCustomerProp,
  loadProducts,
  initialCatalogState,
  initialBillItems = [],
  debounceMs = DEFAULT_SEARCH_DEBOUNCE_MS,
}: ShopkeeperWalkinQuickEntryScreenProps): React.JSX.Element {
  const { t, language } = useTranslation();
  const responsive = useResponsiveLayout();
  const walkinCtx = useWalkinBillingOptional();

  const routeStoreId = expectedStoreId ?? route?.params?.expectedStoreId;

  const [catalogState, setCatalogState] = useState<ShopkeeperProductsLoadResult | null>(
    initialCatalogState ?? null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(initialCatalogState === undefined);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | "ALL">("ALL");

  const [draftQtyByProduct, setDraftQtyByProduct] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const [draftErrorByProduct, setDraftErrorByProduct] = useState<
    Readonly<Record<string, string>>
  >({});
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  // Custom walk-in item form state
  const [customName, setCustomName] = useState<string>("");
  const [customQty, setCustomQty] = useState<string>("");
  const [customNotes, setCustomNotes] = useState<string>("");
  const [customError, setCustomError] = useState<string | null>(null);

  // Inline bill-item editing & clear confirmation state
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingQty, setEditingQty] = useState<string>("");
  const [editingError, setEditingError] = useState<string | null>(null);
  const [confirmingClearAll, setConfirmingClearAll] = useState<boolean>(false);

  // Fallback local bill items when rendered standalone without WalkinBillingProvider
  const [localBillItems, setLocalBillItems] =
    useState<ReadonlyArray<WalkinBillLineItem>>(initialBillItems);
  const localBillItemsRef = useRef<ReadonlyArray<WalkinBillLineItem>>(initialBillItems);

  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);
  const controllerRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stateStoreId =
    catalogState?.status === "ready" || catalogState?.status === "empty"
      ? catalogState.storeId
      : undefined;
  const activeCustomer =
    selectedCustomerProp !== undefined
      ? selectedCustomerProp
      : (walkinCtx?.selectedCustomer ?? null);
  const scopedStoreId = routeStoreId ?? stateStoreId ?? activeCustomer?.storeId;

  const currentBillItems = walkinCtx
    ? scopedStoreId
      ? walkinCtx.getBillItemsForStore(scopedStoreId)
      : walkinCtx.billItems
    : scopedStoreId
      ? getWalkinBillItemsForStore(localBillItems, scopedStoreId)
      : localBillItems;

  const runLoad = useCallback(
    async (options: {
      readonly page: number;
      readonly append: boolean;
      readonly search: string;
      readonly categoryId: string | "ALL";
      readonly signal?: AbortSignal;
    }): Promise<void> => {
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
        const res = await (loadProducts ?? loadShopkeeperProducts)({
          page: options.page,
          pageSize: DEFAULT_SHOPKEEPER_PRODUCTS_PAGE_SIZE,
          search: options.search.trim() || undefined,
          categoryId: options.categoryId === "ALL" ? null : options.categoryId,
          includeInactive: false,
          expectedStoreId: routeStoreId,
          signal: options.signal,
        });
        if (!mountedRef.current || options.signal?.aborted) {
          return;
        }
        if (
          options.append &&
          (res.status === "ready" || res.status === "empty")
        ) {
          setCatalogState((prev) => {
            if (prev?.status === "ready" || prev?.status === "empty") {
              const merged = mergePaginatedShopkeeperProducts(
                prev.products,
                res.products,
              );
              return {
                ...res,
                status: merged.length > 0 ? "ready" : "empty",
                products: merged,
              };
            }
            return res;
          });
        } else {
          setCatalogState(res);
        }
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current && !options.signal?.aborted) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [loadProducts, routeStoreId],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (initialCatalogState !== undefined) {
      return () => {
        mountedRef.current = false;
        if (debounceTimerRef.current !== null) {
          clearTimeout(debounceTimerRef.current);
        }
      };
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad({
      page: 1,
      append: false,
      search: "",
      categoryId: "ALL",
      signal: controller.signal,
    });
    return () => {
      mountedRef.current = false;
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
      controller.abort();
    };
  }, [initialCatalogState, runLoad]);

  const scheduleQuery = (nextSearch: string, nextCategory: string | "ALL"): void => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (initialCatalogState !== undefined && !loadProducts) {
      return;
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      void runLoad({
        page: 1,
        append: false,
        search: nextSearch,
        categoryId: nextCategory,
        signal: controller.signal,
      });
    }, debounceMs);
  };

  const handleSearchChange = (text: string): void => {
    setSearchQuery(text);
    scheduleQuery(text, selectedCategoryId);
  };

  const handleSelectCategory = (categoryId: string | "ALL"): void => {
    setSelectedCategoryId(categoryId);
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (initialCatalogState !== undefined && !loadProducts) {
      return;
    }
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    void runLoad({
      page: 1,
      append: false,
      search: searchQuery,
      categoryId,
      signal: controller.signal,
    });
  };

  const handleAddCatalogProduct = (product: ShopkeeperProductSummary): void => {
    const targetStoreId = scopedStoreId ?? product.store_id;
    if (product.store_id !== targetStoreId) {
      return;
    }
    const rawQty = draftQtyByProduct[product.id] ?? "";
    const input = {
      storeId: targetStoreId,
      productId: product.id,
      nameEn: product.name_en,
      nameHi: product.name_hi,
      categoryId: product.category_id,
      categoryNameEn: product.category_name_en,
      categoryNameHi: product.category_name_hi,
      defaultUnit: product.default_unit,
      isActive: product.is_active,
      quantityText: rawQty,
    };

    const result = walkinCtx
      ? walkinCtx.addCatalogItem(input)
      : addCatalogProductToWalkinBill(localBillItemsRef.current, input);

    if (!result.ok) {
      setDraftErrorByProduct((prev) => ({
        ...prev,
        [product.id]: mapErrorCodeToMessage(result.errorCode, t),
      }));
      return;
    }

    if (!walkinCtx) {
      localBillItemsRef.current = result.items;
      setLocalBillItems(result.items);
    }

    setDraftErrorByProduct((prev) => {
      const next = { ...prev };
      delete next[product.id];
      return next;
    });
    const displayName = resolveBilingualLabel(
      product.name_en,
      product.name_hi,
      language,
    ).primary;
    setFeedbackBanner(
      t(
        result.outcome === "updated"
          ? "walkinBilling.quickEntry.updatedBanner"
          : "walkinBilling.quickEntry.addedBanner",
        { name: displayName, qty: result.item.quantityText },
      ),
    );
  };

  const handleAddCustomProduct = (): void => {
    if (!scopedStoreId) {
      return;
    }
    const input = {
      storeId: scopedStoreId,
      customProductName: customName,
      quantityText: customQty,
      notes: customNotes,
    };
    const result = walkinCtx
      ? walkinCtx.addCustomItem(input)
      : addCustomItemToWalkinBill(localBillItemsRef.current, input);

    if (!result.ok) {
      setCustomError(mapErrorCodeToMessage(result.errorCode, t));
      return;
    }
    if (!walkinCtx) {
      localBillItemsRef.current = result.items;
      setLocalBillItems(result.items);
    }
    setCustomError(null);
    setCustomName("");
    setCustomQty("");
    setCustomNotes("");
    setFeedbackBanner(
      t("walkinBilling.quickEntry.customAddedBanner", {
        name: result.item.customProductName,
        qty: result.item.quantityText,
      }),
    );
  };

  const handleSaveEditQty = (item: WalkinBillLineItem): void => {
    const res = walkinCtx
      ? walkinCtx.updateBillItemQuantity({
          key: item.key,
          expectedStoreId: scopedStoreId,
          quantityText: editingQty,
        })
      : updateWalkinBillItemQuantity(localBillItemsRef.current, {
          key: item.key,
          expectedStoreId: scopedStoreId,
          quantityText: editingQty,
        });

    if (!res.ok) {
      setEditingError(mapErrorCodeToMessage(res.errorCode, t));
      return;
    }
    if (!walkinCtx) {
      localBillItemsRef.current = res.items;
      setLocalBillItems(res.items);
    }
    setEditingKey(null);
    setEditingQty("");
    setEditingError(null);
  };

  const handleRemoveItem = (item: WalkinBillLineItem): void => {
    if (walkinCtx) {
      walkinCtx.removeBillItem({ key: item.key, expectedStoreId: scopedStoreId });
    } else {
      const next = removeWalkinBillItem(localBillItemsRef.current, {
        key: item.key,
        expectedStoreId: scopedStoreId,
      });
      localBillItemsRef.current = next;
      setLocalBillItems(next);
    }
    if (editingKey === item.key) {
      setEditingKey(null);
      setEditingError(null);
    }
  };

  const handleClearAll = (): void => {
    if (walkinCtx) {
      walkinCtx.clearBillItems(scopedStoreId);
    } else {
      localBillItemsRef.current = [];
      setLocalBillItems([]);
    }
    setConfirmingClearAll(false);
    setEditingKey(null);
  };

  const rawCategories: ReadonlyArray<CatalogCategory> =
    catalogState?.status === "ready" || catalogState?.status === "empty"
      ? catalogState.categories
      : [];
  const rawProducts: ReadonlyArray<ShopkeeperProductSummary> =
    catalogState?.status === "ready" || catalogState?.status === "empty"
      ? catalogState.products.filter(
          (p) => p.is_active && (!scopedStoreId || p.store_id === scopedStoreId),
        )
      : [];
  const visibleProducts = filterShopkeeperProducts(rawProducts, {
    searchQuery,
    categoryId: selectedCategoryId,
    statusFilter: "ACTIVE",
  });
  const catalogItemsInBill = new Map(
    currentBillItems
      .filter((item) => item.itemType === "CATALOG")
      .map((item) => [item.productId, item]),
  );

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
              label={t("walkinBilling.quickEntry.headerBadge")}
              tone="info"
              size="sm"
            />
            <StatusBadge
              label={t("walkinBilling.entry.noDraftCreatedBadge")}
              tone="success"
              size="sm"
            />
          </View>
          <Text style={styles.screenTitle}>{t("walkinBilling.quickEntry.title")}</Text>
          <Text style={styles.screenSubtitle}>
            {t("walkinBilling.quickEntry.subtitle")}
          </Text>

          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>
              {t("walkinBilling.quickEntry.zeroFinancialsNotice")}
            </Text>
          </View>
          <View style={styles.infoNoteBox}>
            <Text style={styles.infoNoteText}>
              {t("walkinBilling.quickEntry.noPricingNotice")}
            </Text>
          </View>

          <View style={styles.customerSummaryBar}>
            <Text style={styles.customerSummaryTitle}>
              {t("walkinBilling.quickEntry.selectedCustomerLabel")}
            </Text>
            {activeCustomer?.mode === "REGISTERED" ? (
              <Text style={styles.customerSummaryValue}>
                {activeCustomer.customer.customer_name} •{" "}
                {activeCustomer.customer.mobile_number}
              </Text>
            ) : activeCustomer?.mode === "ANONYMOUS_WALKIN" ? (
              <Text style={styles.customerSummaryValue}>
                {t("walkinBilling.entry.selectedAnonymousTitle")}
              </Text>
            ) : (
              <Text style={styles.customerSummaryHint}>
                {t("walkinBilling.quickEntry.noCustomerSelectedNote")}
              </Text>
            )}
          </View>

          <View style={styles.buttonRow}>
            <AppButton
              label={
                activeCustomer
                  ? t("walkinBilling.quickEntry.changeCustomerLinkButton")
                  : t("walkinBilling.quickEntry.backToCustomerStepButton")
              }
              variant="secondary"
              onPress={() => navigation.goBack()}
            />
          </View>
        </AppCard>

        {feedbackBanner ? (
          <AppCard style={styles.feedbackCard}>
            <Text style={styles.feedbackText}>{feedbackBanner}</Text>
          </AppCard>
        ) : null}

        {/* Current Walk-in Bill Line Items List */}
        <AppCard elevated style={styles.cardFull}>
          <SectionHeading
            title={t("walkinBilling.quickEntry.billListTitle", {
              count: String(currentBillItems.length),
            })}
          />
          <Divider spacing="sm" />

          {currentBillItems.length === 0 ? (
            <EmptyState
              badge={t("walkinBilling.quickEntry.billListEmptyBadge")}
              title={t("walkinBilling.quickEntry.billListEmptyTitle")}
              description={t("walkinBilling.quickEntry.billListEmptyDesc")}
            />
          ) : (
            <View style={styles.billListStack}>
              {currentBillItems.map((item) => {
                const displayTitle =
                  item.itemType === "CATALOG"
                    ? resolveBilingualLabel(item.nameEn, item.nameHi, language).primary
                    : item.customProductName;
                const isEditing = editingKey === item.key;
                return (
                  <AppCard key={item.key} style={styles.billItemCard}>
                    <View style={styles.itemHeaderRow}>
                      <Text style={styles.itemTitleText}>{displayTitle}</Text>
                      <StatusBadge
                        label={
                          item.itemType === "CATALOG"
                            ? t("walkinBilling.quickEntry.catalogItemBadge")
                            : t("walkinBilling.quickEntry.customItemBadge")
                        }
                        tone={item.itemType === "CATALOG" ? "info" : "warning"}
                        size="sm"
                      />
                    </View>
                    <Text style={styles.itemMetaText}>
                      {t("walkinBilling.quickEntry.quantityRowLabel")}: {item.quantityText}
                    </Text>
                    {item.itemType === "CUSTOM_REQUEST" && item.notes ? (
                      <Text style={styles.itemMetaText}>
                        {t("walkinBilling.quickEntry.notesRowLabel")}: {item.notes}
                      </Text>
                    ) : null}

                    {isEditing ? (
                      <View style={styles.editBlock}>
                        <AppTextInput
                          label={t("walkinBilling.quickEntry.quantityInputLabel")}
                          value={editingQty}
                          placeholder={t("walkinBilling.quickEntry.quantityPlaceholder")}
                          maxLength={MAX_WALKIN_QUANTITY_TEXT_LENGTH + 15}
                          errorText={editingError}
                          onChangeText={(txt) => {
                            setEditingError(null);
                            setEditingQty(txt);
                          }}
                        />
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={styles.unitChipsRow}
                        >
                          {APPROVED_STANDARD_UNITS.map((unit) => (
                            <Pressable
                              key={unit}
                              accessibilityRole="button"
                              onPress={() => {
                                setEditingError(null);
                                setEditingQty(applyStandardUnitToQuantityText(editingQty, unit));
                              }}
                              style={({ pressed }) => [
                                styles.unitChip,
                                pressed ? styles.chipPressed : null,
                              ]}
                            >
                              <Text style={styles.unitChipText}>{unit}</Text>
                            </Pressable>
                          ))}
                        </ScrollView>
                        <View style={styles.actionRow}>
                          <View style={styles.actionFlex}>
                            <AppButton
                              label={t("walkinBilling.quickEntry.saveQtyButton")}
                              variant="primary"
                              onPress={() => handleSaveEditQty(item)}
                            />
                          </View>
                          <View style={styles.actionFlex}>
                            <AppButton
                              label={t("walkinBilling.quickEntry.cancelEditButton")}
                              variant="outline"
                              onPress={() => {
                                setEditingKey(null);
                                setEditingError(null);
                              }}
                            />
                          </View>
                        </View>
                      </View>
                    ) : (
                      <View style={styles.actionRow}>
                        <View style={styles.actionFlex}>
                          <AppButton
                            label={t("walkinBilling.quickEntry.editQtyButton")}
                            variant="outline"
                            onPress={() => {
                              setEditingKey(item.key);
                              setEditingQty(item.quantityText);
                              setEditingError(null);
                            }}
                          />
                        </View>
                        <View style={styles.actionFlex}>
                          <AppButton
                            label={t("walkinBilling.quickEntry.removeItemButton")}
                            variant="danger"
                            onPress={() => handleRemoveItem(item)}
                          />
                        </View>
                      </View>
                    )}
                  </AppCard>
                );
              })}

              {confirmingClearAll ? (
                <View style={styles.actionRow}>
                  <View style={styles.actionFlex}>
                    <AppButton
                      label={t("walkinBilling.quickEntry.confirmClearListButton")}
                      variant="danger"
                      onPress={handleClearAll}
                    />
                  </View>
                  <View style={styles.actionFlex}>
                    <AppButton
                      label={t("walkinBilling.quickEntry.cancelEditButton")}
                      variant="outline"
                      onPress={() => setConfirmingClearAll(false)}
                    />
                  </View>
                </View>
              ) : (
                <AppButton
                  label={t("walkinBilling.quickEntry.clearListButton")}
                  variant="outline"
                  onPress={() => setConfirmingClearAll(true)}
                />
              )}
              <AppButton
                label={t("walkinBilling.quickEntry.proceedToReviewButton", {
                  count: String(currentBillItems.length),
                })}
                variant="primary"
                onPress={() =>
                  navigation.navigate("ShopkeeperWalkinBillReview", {
                    expectedStoreId: scopedStoreId,
                  })
                }
              />
            </View>
          )}
        </AppCard>

        {/* Active Store Catalog Search, Category Filters & Quick Quantity Entry */}
        <AppCard elevated style={styles.cardFull}>
          <SectionHeading title={t("walkinBilling.quickEntry.catalogSectionTitle")} />
          <Divider spacing="sm" />

          <AppTextInput
            label={t("walkinBilling.quickEntry.searchLabel")}
            value={searchQuery}
            placeholder={t("walkinBilling.quickEntry.searchPlaceholder")}
            onChangeText={handleSearchChange}
            returnKeyType="search"
          />

          {searchQuery.length > 0 ? (
            <View style={styles.clearRow}>
              <AppButton
                label={t("walkinBilling.quickEntry.clearSearchButton")}
                variant="outline"
                onPress={() => handleSearchChange("")}
              />
            </View>
          ) : null}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.categoryChipsRow}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: selectedCategoryId === "ALL" }}
              onPress={() => handleSelectCategory("ALL")}
              style={({ pressed }) => [
                styles.categoryChip,
                selectedCategoryId === "ALL" ? styles.categoryChipSelected : null,
                pressed ? styles.chipPressed : null,
              ]}
            >
              <Text
                style={[
                  styles.categoryChipText,
                  selectedCategoryId === "ALL" ? styles.categoryChipTextSelected : null,
                ]}
              >
                {t("walkinBilling.quickEntry.allCategoriesChip")}
              </Text>
            </Pressable>
            {rawCategories.map((cat) => {
              const isSelected = selectedCategoryId === cat.id;
              return (
                <Pressable
                  key={cat.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => handleSelectCategory(cat.id)}
                  style={({ pressed }) => [
                    styles.categoryChip,
                    isSelected ? styles.categoryChipSelected : null,
                    pressed ? styles.chipPressed : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.categoryChipText,
                      isSelected ? styles.categoryChipTextSelected : null,
                    ]}
                  >
                    {resolveBilingualLabel(cat.name_en, cat.name_hi, language).primary}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {isLoading && catalogState === null ? (
            <View style={styles.stateBlock}>
              <LoadingIndicator
                message={t("walkinBilling.quickEntry.loadingMessage")}
              />
            </View>
          ) : catalogState?.status === "unauthenticated" ? (
            <View style={styles.stateBlock}>
              <EmptyState
                badge={t("walkinBilling.quickEntry.signInRequiredBadge")}
                title={t("walkinBilling.quickEntry.signInRequiredTitle")}
                description={t("walkinBilling.quickEntry.signInRequiredDesc")}
                actionLabel={t("common.retry")}
                onAction={() =>
                  void runLoad({
                    page: 1,
                    append: false,
                    search: searchQuery,
                    categoryId: selectedCategoryId,
                  })
                }
              />
            </View>
          ) : catalogState?.status === "unavailable" ? (
            <View style={styles.stateBlock}>
              <ErrorState
                title={t("walkinBilling.quickEntry.errorTitle")}
                message={catalogState.message}
                retryLabel={t("common.retry")}
                retrying={isLoading}
                onRetry={() =>
                  void runLoad({
                    page: 1,
                    append: false,
                    search: searchQuery,
                    categoryId: selectedCategoryId,
                  })
                }
              />
            </View>
          ) : visibleProducts.length === 0 ? (
            <View style={styles.stateBlock}>
              <EmptyState
                badge={t("walkinBilling.quickEntry.emptyBadge")}
                title={t("walkinBilling.quickEntry.emptyTitle")}
                description={t("walkinBilling.quickEntry.emptyDesc")}
                actionLabel={
                  searchQuery.length > 0 || selectedCategoryId !== "ALL"
                    ? t("walkinBilling.quickEntry.clearSearchButton")
                    : t("common.retry")
                }
                onAction={() => {
                  setSearchQuery("");
                  setSelectedCategoryId("ALL");
                  void runLoad({
                    page: 1,
                    append: false,
                    search: "",
                    categoryId: "ALL",
                  });
                }}
              />
            </View>
          ) : (
            <View style={styles.productStack}>
              {visibleProducts.map((product) => {
                const primaryName = resolveBilingualLabel(
                  product.name_en,
                  product.name_hi,
                  language,
                ).primary;
                const secondaryName =
                  language === "hi"
                    ? product.name_en
                    : product.name_hi && product.name_hi !== product.name_en
                      ? product.name_hi
                      : null;
                const categoryLabel = resolveBilingualLabel(
                  product.category_name_en,
                  product.category_name_hi,
                  language,
                ).primary;
                const inBill = catalogItemsInBill.get(product.id);
                const qtyDraft = draftQtyByProduct[product.id] ?? "";
                const qtyError = draftErrorByProduct[product.id] ?? null;

                return (
                  <AppCard key={product.id} style={styles.productCard}>
                    <View style={styles.itemHeaderRow}>
                      <View style={styles.productTextCol}>
                        <Text style={styles.productNameText}>{primaryName}</Text>
                        {secondaryName ? (
                          <Text style={styles.secondaryNameText}>{secondaryName}</Text>
                        ) : null}
                        <Text style={styles.itemMetaText}>
                          {categoryLabel} •{" "}
                          {t("walkinBilling.quickEntry.standardUnitLabel")}:{" "}
                          {product.default_unit}
                        </Text>
                      </View>
                      {inBill ? (
                        <StatusBadge
                          label={`${t("walkinBilling.quickEntry.inBillBadge")}: ${inBill.quantityText}`}
                          tone="success"
                          size="sm"
                        />
                      ) : null}
                    </View>

                    <View style={styles.productInputBlock}>
                      <AppTextInput
                        label={t("walkinBilling.quickEntry.quantityInputLabel")}
                        value={qtyDraft}
                        placeholder={t("walkinBilling.quickEntry.quantityPlaceholder")}
                        maxLength={MAX_WALKIN_QUANTITY_TEXT_LENGTH + 15}
                        errorText={qtyError}
                        onChangeText={(txt) => {
                          setDraftErrorByProduct((prev) => {
                            const next = { ...prev };
                            delete next[product.id];
                            return next;
                          });
                          setDraftQtyByProduct((prev) => ({
                            ...prev,
                            [product.id]: txt,
                          }));
                        }}
                      />

                      <Text style={styles.suggestionsLabel}>
                        {t("walkinBilling.quickEntry.unitSuggestionsLabel")}
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.unitChipsRow}
                      >
                        {APPROVED_STANDARD_UNITS.map((unit) => (
                          <Pressable
                            key={unit}
                            accessibilityRole="button"
                            onPress={() => {
                              setDraftErrorByProduct((prev) => {
                                const next = { ...prev };
                                delete next[product.id];
                                return next;
                              });
                              setDraftQtyByProduct((prev) => ({
                                ...prev,
                                [product.id]: applyStandardUnitToQuantityText(
                                  prev[product.id] ?? "",
                                  unit,
                                ),
                              }));
                            }}
                            style={({ pressed }) => [
                              styles.unitChip,
                              pressed ? styles.chipPressed : null,
                            ]}
                          >
                            <Text style={styles.unitChipText}>{unit}</Text>
                          </Pressable>
                        ))}
                      </ScrollView>

                      <AppButton
                        label={
                          inBill
                            ? t("walkinBilling.quickEntry.updateButton")
                            : t("walkinBilling.quickEntry.addButton")
                        }
                        variant="primary"
                        onPress={() => handleAddCatalogProduct(product)}
                      />
                    </View>
                  </AppCard>
                );
              })}

              {(catalogState?.status === "ready" || catalogState?.status === "empty") &&
              catalogState.meta.has_next ? (
                <AppButton
                  label={
                    isLoadingMore
                      ? t("walkinBilling.quickEntry.loadingMore")
                      : t("walkinBilling.quickEntry.loadMoreButton")
                  }
                  variant="outline"
                  loading={isLoadingMore}
                  disabled={isLoading || isLoadingMore}
                  onPress={() =>
                    void runLoad({
                      page: catalogState.meta.page + 1,
                      append: true,
                      search: searchQuery,
                      categoryId: selectedCategoryId,
                    })
                  }
                />
              ) : null}
            </View>
          )}
        </AppCard>

        {/* Custom Product Request Entry */}
        <AppCard style={styles.cardFull}>
          <View style={styles.badgeRow}>
            <StatusBadge
              label={t("walkinBilling.quickEntry.customSectionBadge")}
              tone="warning"
              size="sm"
            />
          </View>
          <SectionHeading title={t("walkinBilling.quickEntry.customSectionTitle")} />
          <Divider spacing="sm" />
          <Text style={styles.itemMetaText}>
            {t("walkinBilling.quickEntry.customSectionDesc")}
          </Text>

          <View style={styles.customFormStack}>
            <AppTextInput
              label={t("walkinBilling.quickEntry.customNameLabel")}
              required
              value={customName}
              placeholder={t("walkinBilling.quickEntry.customNamePlaceholder")}
              maxLength={MAX_CUSTOM_PRODUCT_NAME_LENGTH + 15}
              onChangeText={(txt) => {
                setCustomError(null);
                setCustomName(txt);
              }}
            />
            <AppTextInput
              label={t("walkinBilling.quickEntry.customQuantityLabel")}
              required
              value={customQty}
              placeholder={t("walkinBilling.quickEntry.customQuantityPlaceholder")}
              maxLength={MAX_WALKIN_QUANTITY_TEXT_LENGTH + 15}
              onChangeText={(txt) => {
                setCustomError(null);
                setCustomQty(txt);
              }}
            />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.unitChipsRow}
            >
              {APPROVED_STANDARD_UNITS.map((unit) => (
                <Pressable
                  key={unit}
                  accessibilityRole="button"
                  onPress={() => {
                    setCustomError(null);
                    setCustomQty((prev) => applyStandardUnitToQuantityText(prev, unit));
                  }}
                  style={({ pressed }) => [
                    styles.unitChip,
                    pressed ? styles.chipPressed : null,
                  ]}
                >
                  <Text style={styles.unitChipText}>{unit}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <AppTextInput
              label={t("walkinBilling.quickEntry.customNotesLabel")}
              value={customNotes}
              placeholder={t("walkinBilling.quickEntry.customNotesPlaceholder")}
              maxLength={MAX_CUSTOM_REQUEST_NOTES_LENGTH + 15}
              onChangeText={(txt) => {
                setCustomError(null);
                setCustomNotes(txt);
              }}
            />
            {customError ? <Text style={styles.errorText}>{customError}</Text> : null}
            <AppButton
              label={t("walkinBilling.quickEntry.addCustomButton")}
              variant="secondary"
              disabled={!scopedStoreId}
              onPress={handleAddCustomProduct}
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
  infoNoteBox: {
    marginTop: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.infoBackground,
  },
  infoNoteText: {
    ...theme.typography.caption,
    color: theme.colors.infoText,
    fontWeight: "600",
  },
  customerSummaryBar: {
    marginTop: theme.spacing.md,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceMuted,
    gap: theme.spacing.xxs,
  },
  customerSummaryTitle: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    fontWeight: "600",
  },
  customerSummaryValue: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  customerSummaryHint: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  buttonRow: {
    marginTop: theme.spacing.md,
  },
  feedbackCard: {
    width: "100%",
    backgroundColor: theme.colors.successBackground,
  },
  feedbackText: {
    ...theme.typography.bodySmall,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  billListStack: {
    gap: theme.spacing.sm,
  },
  billItemCard: {
    width: "100%",
    backgroundColor: theme.colors.surfaceMuted,
  },
  itemHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
  },
  itemTitleText: {
    ...theme.typography.h3,
    color: theme.colors.text,
    flex: 1,
    minWidth: 150,
  },
  itemMetaText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  editBlock: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.sm,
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
  clearRow: {
    marginTop: theme.spacing.sm,
  },
  categoryChipsRow: {
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  categoryChip: {
    minHeight: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.md,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: theme.radii.md,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    backgroundColor: theme.colors.surface,
  },
  categoryChipSelected: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  categoryChipText: {
    ...theme.typography.caption,
    color: theme.colors.text,
    fontWeight: "600",
  },
  categoryChipTextSelected: {
    color: theme.colors.onPrimary,
  },
  chipPressed: {
    opacity: 0.78,
  },
  stateBlock: {
    marginTop: theme.spacing.md,
  },
  productStack: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  productCard: {
    width: "100%",
    backgroundColor: theme.colors.surfaceMuted,
  },
  productTextCol: {
    flex: 1,
    minWidth: 160,
  },
  productNameText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  secondaryNameText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  productInputBlock: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  suggestionsLabel: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  unitChipsRow: {
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xxs,
  },
  unitChip: {
    minHeight: theme.layout.touchTargetMinHeight,
    minWidth: 64,
    paddingHorizontal: theme.spacing.sm,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    backgroundColor: theme.colors.surface,
  },
  unitChipText: {
    ...theme.typography.caption,
    color: theme.colors.text,
    fontWeight: "600",
  },
  customFormStack: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  errorText: {
    ...theme.typography.caption,
    color: theme.colors.error,
    fontWeight: "600",
  },
});
