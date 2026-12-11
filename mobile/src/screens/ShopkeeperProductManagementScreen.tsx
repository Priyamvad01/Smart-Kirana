import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { useTranslation } from "@/hooks";
import type { ShopkeeperStackScreenProps } from "@/navigation";
import {
  APPROVED_CATALOG_CATEGORIES,
  createShopkeeperProduct,
  filterShopkeeperProducts,
  loadShopkeeperProducts,
  matchApprovedCategoryKey,
  mergePaginatedShopkeeperProducts,
  resolveBilingualLabel,
  toggleShopkeeperProductActiveState,
  updateShopkeeperProduct,
  updateShopkeeperProductPrice,
  validateProductPriceInput,
  validateShopkeeperProductForm,
  type CatalogCategory,
  type CreateShopkeeperProductOptions,
  type ShopkeeperProductMutationResult,
  type ShopkeeperProductStatusFilter,
  type ShopkeeperProductSummary,
  type ShopkeeperProductsLoadResult,
  type ToggleShopkeeperProductActiveOptions,
  type UpdateShopkeeperProductOptions,
  type UpdateShopkeeperProductPriceOptions,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { APPROVED_STANDARD_UNITS } from "@/utils";

export type ShopkeeperProductsNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperProducts">["navigation"],
  "goBack" | "canGoBack"
>;

export interface ShopkeeperProductManagementScreenProps {
  readonly navigation: ShopkeeperProductsNavigator;
  readonly route?: ShopkeeperStackScreenProps<"ShopkeeperProducts">["route"];
  readonly expectedStoreId?: string;
  readonly loadProducts?: (options: {
    readonly page: number;
    readonly signal?: AbortSignal;
  }) => Promise<ShopkeeperProductsLoadResult>;
  readonly createProduct?: (
    options: CreateShopkeeperProductOptions,
  ) => Promise<ShopkeeperProductMutationResult>;
  readonly updateProduct?: (
    options: UpdateShopkeeperProductOptions,
  ) => Promise<ShopkeeperProductMutationResult>;
  readonly toggleProductActive?: (
    options: ToggleShopkeeperProductActiveOptions,
  ) => Promise<ShopkeeperProductMutationResult>;
  readonly updateProductPrice?: (
    options: UpdateShopkeeperProductPriceOptions,
  ) => Promise<ShopkeeperProductMutationResult>;
  readonly initialState?: ShopkeeperProductsLoadResult;
  readonly initialFormOpen?: boolean;
}

interface ProductBannerState {
  readonly tone: "success" | "error";
  readonly message: string;
}

function getLocalizedCategoryTitle(
  category: CatalogCategory,
  language: "en" | "hi",
  t: ReturnType<typeof useTranslation>["t"],
): string {
  const approvedKey = matchApprovedCategoryKey(category.name_en);
  if (approvedKey) {
    const spec = APPROVED_CATALOG_CATEGORIES.find((entry) => entry.key === approvedKey);
    if (spec) {
      return t(spec.translationKey);
    }
  }
  return resolveBilingualLabel(category.name_en, category.name_hi, language).primary;
}

/**
 * Phase 43 & Phase 44 Shopkeeper Product & Price Management screen.
 * Allows authenticated shopkeepers to view, search, filter, add, edit, activate,
 * deactivate, and manage shopkeeper-only internal reference prices across the
 * 9 approved Q-07 categories (never exposed to customers or auto-billed).
 */
export function ShopkeeperProductManagementScreen({
  navigation,
  route,
  expectedStoreId,
  loadProducts,
  createProduct,
  updateProduct,
  toggleProductActive,
  updateProductPrice,
  initialState,
  initialFormOpen = false,
}: ShopkeeperProductManagementScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { language, t } = useTranslation();

  const resolvedExpectedStoreId = expectedStoreId ?? route?.params?.expectedStoreId;
  const [productsState, setProductsState] = useState<ShopkeeperProductsLoadResult | null>(
    initialState ?? null,
  );
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<ShopkeeperProductStatusFilter>("ALL");

  const [isFormOpen, setIsFormOpen] = useState<boolean>(initialFormOpen);
  const [editingProduct, setEditingProduct] =
    useState<ShopkeeperProductSummary | null>(null);
  const [formCategoryId, setFormCategoryId] = useState<string>("");
  const [formNameEn, setFormNameEn] = useState<string>("");
  const [formNameHi, setFormNameHi] = useState<string>("");
  const [formDefaultUnit, setFormDefaultUnit] = useState<string>("");
  const [formReferencePrice, setFormReferencePrice] = useState<string>("");
  const [formIsActive, setFormIsActive] = useState<boolean>(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const [editingPriceProductId, setEditingPriceProductId] = useState<string | null>(null);
  const [priceDraftByProduct, setPriceDraftByProduct] = useState<
    Readonly<Record<string, string>>
  >({});
  const [priceErrorByProduct, setPriceErrorByProduct] = useState<
    Readonly<Record<string, string>>
  >({});
  const [savingPriceIds, setSavingPriceIds] = useState<Readonly<Record<string, boolean>>>(
    {},
  );

  const [togglingIds, setTogglingIds] = useState<Readonly<Record<string, boolean>>>({});
  const [banner, setBanner] = useState<ProductBannerState | null>(null);

  const inFlightRef = useRef<boolean>(false);
  const isSavingRef = useRef<boolean>(false);
  const togglingIdsRef = useRef<Set<string>>(new Set());
  const savingPriceIdsRef = useRef<Set<string>>(new Set());
  const activeControllerRef = useRef<AbortController | null>(null);

  const runLoad = useCallback(
    async (page: number, append: boolean, signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }

      try {
        const result = loadProducts
          ? await loadProducts({ page, signal })
          : await loadShopkeeperProducts({
              page,
              expectedStoreId: resolvedExpectedStoreId,
              signal,
            });

        if (signal?.aborted) {
          return;
        }

        if (append && result.status === "ready") {
          setProductsState((prev) => {
            if (prev?.status === "ready") {
              return {
                ...result,
                products: mergePaginatedShopkeeperProducts(
                  prev.products,
                  result.products,
                ),
              };
            }
            return result;
          });
        } else {
          setProductsState(result);
        }
      } finally {
        inFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [loadProducts, resolvedExpectedStoreId],
  );

  useEffect(() => {
    if (initialState !== undefined) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(1, false, controller.signal);

    return () => {
      controller.abort();
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      inFlightRef.current = false;
    };
  }, [initialState, runLoad]);

  const categories = useMemo(
    () =>
      productsState?.status === "ready" || productsState?.status === "empty"
        ? productsState.categories
        : [],
    [productsState],
  );
  const loadedProducts = useMemo(
    () => (productsState?.status === "ready" ? productsState.products : []),
    [productsState],
  );

  const filteredProducts = useMemo(
    () =>
      filterShopkeeperProducts(loadedProducts, {
        searchQuery,
        categoryId: selectedCategoryId,
        statusFilter,
      }),
    [loadedProducts, searchQuery, selectedCategoryId, statusFilter],
  );

  const openCreateForm = (): void => {
    setEditingProduct(null);
    setFormCategoryId(categories[0]?.id ?? "");
    setFormNameEn("");
    setFormNameHi("");
    setFormDefaultUnit("");
    setFormReferencePrice("");
    setFormIsActive(true);
    setFormError(null);
    setBanner(null);
    setIsFormOpen(true);
  };

  const openEditForm = (product: ShopkeeperProductSummary): void => {
    setEditingProduct(product);
    setFormCategoryId(product.category_id);
    setFormNameEn(product.name_en);
    setFormNameHi(product.name_hi);
    setFormDefaultUnit(product.default_unit);
    setFormReferencePrice(product.internal_reference_price ?? "");
    setFormIsActive(product.is_active);
    setFormError(null);
    setBanner(null);
    setIsFormOpen(true);
  };

  const closeForm = (): void => {
    setIsFormOpen(false);
    setEditingProduct(null);
    setFormError(null);
  };

  const handleSaveForm = async (): Promise<void> => {
    if (isSavingRef.current) {
      return;
    }
    const validation = validateShopkeeperProductForm({
      categoryId: formCategoryId,
      nameEn: formNameEn,
      nameHi: formNameHi,
      defaultUnit: formDefaultUnit,
      isActive: formIsActive,
      internalReferencePrice: formReferencePrice,
    });
    if (!validation.valid) {
      setFormError(t(validation.errorKey));
      return;
    }

    isSavingRef.current = true;
    setIsSaving(true);
    setFormError(null);
    setBanner(null);

    try {
      const result = editingProduct
        ? updateProduct
          ? await updateProduct({
              productId: editingProduct.id,
              input: {
                categoryId: validation.value.categoryId,
                nameEn: validation.value.nameEn,
                nameHi: validation.value.nameHi,
                defaultUnit: validation.value.defaultUnit,
                isActive: validation.value.isActive,
                internalReferencePrice:
                  validation.value.internalReferencePrice ?? "",
              },
              expectedStoreId: resolvedExpectedStoreId,
            })
          : await updateShopkeeperProduct({
              productId: editingProduct.id,
              input: {
                categoryId: validation.value.categoryId,
                nameEn: validation.value.nameEn,
                nameHi: validation.value.nameHi,
                defaultUnit: validation.value.defaultUnit,
                isActive: validation.value.isActive,
                internalReferencePrice:
                  validation.value.internalReferencePrice ?? "",
              },
              expectedStoreId: resolvedExpectedStoreId,
            })
        : createProduct
          ? await createProduct({
              input: {
                categoryId: validation.value.categoryId,
                nameEn: validation.value.nameEn,
                nameHi: validation.value.nameHi,
                defaultUnit: validation.value.defaultUnit,
                isActive: validation.value.isActive,
                internalReferencePrice:
                  validation.value.internalReferencePrice ?? "",
              },
              expectedStoreId: resolvedExpectedStoreId,
            })
          : await createShopkeeperProduct({
              input: {
                categoryId: validation.value.categoryId,
                nameEn: validation.value.nameEn,
                nameHi: validation.value.nameHi,
                defaultUnit: validation.value.defaultUnit,
                isActive: validation.value.isActive,
                internalReferencePrice:
                  validation.value.internalReferencePrice ?? "",
              },
              expectedStoreId: resolvedExpectedStoreId,
            });

      if (result.status === "saved") {
        const saved = result.product;
        setProductsState((prev) => {
          if (prev?.status === "ready") {
            const exists = prev.products.some((p) => p.id === saved.id);
            const nextProducts = exists
              ? prev.products.map((p) => (p.id === saved.id ? saved : p))
              : [saved, ...prev.products];
            return {
              ...prev,
              products: nextProducts,
              meta: {
                ...prev.meta,
                total_items: exists ? prev.meta.total_items : prev.meta.total_items + 1,
              },
            };
          }
          if (prev?.status === "empty") {
            return {
              status: "ready",
              storeId: prev.storeId,
              categories: prev.categories,
              products: [saved],
              meta: {
                page: 1,
                page_size: prev.meta.page_size,
                total_items: 1,
                total_pages: 1,
                has_next: false,
                has_previous: false,
              },
              requestId: result.requestId,
            };
          }
          return prev;
        });

        const localizedName = resolveBilingualLabel(
          saved.name_en,
          saved.name_hi,
          language,
        ).primary;
        setBanner({
          tone: "success",
          message: editingProduct
            ? t("shopkeeperProducts.updatedSuccess", { product: localizedName })
            : t("shopkeeperProducts.createdSuccess", { product: localizedName }),
        });
        setIsFormOpen(false);
        setEditingProduct(null);
      } else if (result.status === "rejected" && result.reason === "duplicate") {
        setFormError(t("shopkeeperProducts.duplicateError"));
      } else {
        setFormError(result.message);
      }
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (product: ShopkeeperProductSummary): Promise<void> => {
    if (togglingIdsRef.current.has(product.id)) {
      return;
    }
    const nextActive = !product.is_active;
    togglingIdsRef.current.add(product.id);
    setTogglingIds((prev) => ({ ...prev, [product.id]: true }));
    setBanner(null);

    try {
      const result = toggleProductActive
        ? await toggleProductActive({
            productId: product.id,
            isActive: nextActive,
            expectedStoreId: resolvedExpectedStoreId,
          })
        : await toggleShopkeeperProductActiveState({
            productId: product.id,
            isActive: nextActive,
            expectedStoreId: resolvedExpectedStoreId,
          });

      if (result.status === "saved") {
        const updated = result.product;
        setProductsState((prev) => {
          if (prev?.status !== "ready") {
            return prev;
          }
          return {
            ...prev,
            products: prev.products.map((p) => (p.id === updated.id ? updated : p)),
          };
        });
        const localizedName = resolveBilingualLabel(
          updated.name_en,
          updated.name_hi,
          language,
        ).primary;
        setBanner({
          tone: "success",
          message: updated.is_active
            ? t("shopkeeperProducts.activatedSuccess", { product: localizedName })
            : t("shopkeeperProducts.deactivatedSuccess", { product: localizedName }),
        });
      } else {
        setBanner({
          tone: "error",
          message: result.message,
        });
      }
    } finally {
      togglingIdsRef.current.delete(product.id);
      setTogglingIds((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
    }
  };

  const openPriceEditor = (product: ShopkeeperProductSummary): void => {
    setEditingPriceProductId(product.id);
    setPriceDraftByProduct((prev) => ({
      ...prev,
      [product.id]: product.internal_reference_price ?? "",
    }));
    setPriceErrorByProduct((prev) => {
      const next = { ...prev };
      delete next[product.id];
      return next;
    });
    setBanner(null);
  };

  const cancelPriceEditor = (productId: string): void => {
    setEditingPriceProductId((current) => (current === productId ? null : current));
    setPriceErrorByProduct((prev) => {
      const next = { ...prev };
      delete next[productId];
      return next;
    });
  };

  const handleSaveInlinePrice = async (
    product: ShopkeeperProductSummary,
    overrideClear = false,
  ): Promise<void> => {
    if (savingPriceIdsRef.current.has(product.id)) {
      return;
    }

    let nextPrice: string | null = null;
    if (!overrideClear) {
      const rawDraft = priceDraftByProduct[product.id] ?? "";
      const priceValidation = validateProductPriceInput(rawDraft);
      if (!priceValidation.valid) {
        setPriceErrorByProduct((prev) => ({
          ...prev,
          [product.id]: t(priceValidation.errorKey),
        }));
        return;
      }
      nextPrice = priceValidation.value;
    }

    savingPriceIdsRef.current.add(product.id);
    setSavingPriceIds((prev) => ({ ...prev, [product.id]: true }));
    setPriceErrorByProduct((prev) => {
      const next = { ...prev };
      delete next[product.id];
      return next;
    });
    setBanner(null);

    try {
      const result = updateProductPrice
        ? await updateProductPrice({
            productId: product.id,
            price: nextPrice,
            expectedStoreId: resolvedExpectedStoreId,
          })
        : await updateShopkeeperProductPrice({
            productId: product.id,
            price: nextPrice,
            expectedStoreId: resolvedExpectedStoreId,
          });

      if (result.status === "saved") {
        const updated = result.product;
        setProductsState((prev) => {
          if (prev?.status !== "ready") {
            return prev;
          }
          return {
            ...prev,
            products: prev.products.map((p) => (p.id === updated.id ? updated : p)),
          };
        });
        setEditingPriceProductId((current) => (current === product.id ? null : current));
        const localizedName = resolveBilingualLabel(
          updated.name_en,
          updated.name_hi,
          language,
        ).primary;
        setBanner({
          tone: "success",
          message:
            updated.internal_reference_price != null &&
            updated.internal_reference_price.trim().length > 0
              ? t("shopkeeperProducts.price.savedSuccess", {
                  price: updated.internal_reference_price,
                  product: localizedName,
                })
              : t("shopkeeperProducts.price.clearedSuccess", {
                  product: localizedName,
                }),
        });
      } else {
        setPriceErrorByProduct((prev) => ({
          ...prev,
          [product.id]: result.message,
        }));
      }
    } finally {
      savingPriceIdsRef.current.delete(product.id);
      setSavingPriceIds((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
    }
  };

  const handleRefresh = (): void => {
    if (inFlightRef.current || isLoading || isLoadingMore) {
      return;
    }
    setBanner(null);
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(1, false, controller.signal);
  };

  const handleLoadMore = (): void => {
    if (
      inFlightRef.current ||
      isLoading ||
      isLoadingMore ||
      productsState?.status !== "ready" ||
      !productsState.meta.has_next
    ) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(productsState.meta.page + 1, true, controller.signal);
  };

  const handleResetFilters = (): void => {
    setSearchQuery("");
    setSelectedCategoryId("ALL");
    setStatusFilter("ALL");
  };

  const totalCount =
    productsState?.status === "ready" || productsState?.status === "empty"
      ? productsState.meta.total_items
      : 0;
  const canManageCatalog =
    productsState?.status === "ready" || productsState?.status === "empty";
  const hasMore = productsState?.status === "ready" && productsState.meta.has_next;

  return (
    <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
      <View
        style={[
          styles.innerContainer,
          responsive.isTablet ? styles.innerContainerTablet : null,
        ]}
      >
        {/* Header Card */}
        <AppCard elevated style={styles.cardFull}>
          <View style={styles.badgeRow}>
            <StatusBadge
              label={t("shopkeeperProducts.headerBadge")}
              tone="info"
              size="sm"
            />
            {canManageCatalog ? (
              <StatusBadge
                label={t("shopkeeperProducts.totalProductsBadge", { count: totalCount })}
                tone={totalCount > 0 ? "success" : "neutral"}
                size="sm"
              />
            ) : null}
          </View>

          <Text style={styles.screenTitle}>{t("shopkeeperProducts.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("shopkeeperProducts.subtitle")}</Text>

          {banner ? (
            <View
              style={[
                styles.bannerBox,
                banner.tone === "success" ? styles.bannerSuccess : styles.bannerError,
              ]}
            >
              <Text
                style={
                  banner.tone === "success"
                    ? styles.bannerSuccessText
                    : styles.bannerErrorText
                }
              >
                {banner.message}
              </Text>
            </View>
          ) : null}

          <Divider spacing="md" />

          <View style={styles.headerActions}>
            {canManageCatalog ? (
              <AppButton
                label={t("shopkeeperProducts.addProductButton")}
                variant="primary"
                disabled={isSaving}
                onPress={openCreateForm}
              />
            ) : null}
            <AppButton
              label={t("shopkeeperProducts.refreshButton")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading || isLoadingMore || isSaving}
              accessibilityLabel={t("shopkeeperProducts.refreshA11y")}
              onPress={handleRefresh}
            />
          </View>
        </AppCard>

        {/* Add / Edit Product Form */}
        {isFormOpen && canManageCatalog ? (
          <AppCard elevated style={styles.cardFull}>
            <SectionHeading
              title={
                editingProduct
                  ? t("shopkeeperProducts.formTitleEdit", {
                      product: resolveBilingualLabel(
                        editingProduct.name_en,
                        editingProduct.name_hi,
                        language,
                      ).primary,
                    })
                  : t("shopkeeperProducts.formTitleCreate")
              }
            />

            <Divider spacing="sm" />

            <Text style={styles.fieldLabel}>{t("shopkeeperProducts.categoryLabel")}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {categories.map((cat) => {
                const selected = formCategoryId === cat.id;
                return (
                  <Pressable
                    key={cat.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      setFormCategoryId(cat.id);
                      setFormError(null);
                    }}
                    style={[
                      styles.touchChip,
                      selected ? styles.touchChipSelected : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.touchChipText,
                        selected ? styles.touchChipTextSelected : null,
                      ]}
                    >
                      {getLocalizedCategoryTitle(cat, language, t)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.formFieldGap}>
              <AppTextInput
                label={t("shopkeeperProducts.nameEnLabel")}
                placeholder={t("shopkeeperProducts.nameEnPlaceholder")}
                required
                value={formNameEn}
                onChangeText={(value) => {
                  setFormNameEn(value);
                  setFormError(null);
                }}
                maxLength={150}
              />

              <AppTextInput
                label={t("shopkeeperProducts.nameHiLabel")}
                placeholder={t("shopkeeperProducts.nameHiPlaceholder")}
                required
                value={formNameHi}
                onChangeText={(value) => {
                  setFormNameHi(value);
                  setFormError(null);
                }}
                maxLength={150}
              />

              <AppTextInput
                label={t("shopkeeperProducts.defaultUnitLabel")}
                placeholder={t("shopkeeperProducts.defaultUnitPlaceholder")}
                required
                value={formDefaultUnit}
                onChangeText={(value) => {
                  setFormDefaultUnit(value);
                  setFormError(null);
                }}
                maxLength={30}
              />

              <Text style={styles.helperCaption}>
                {t("shopkeeperProducts.unitSuggestionsLabel")}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {APPROVED_STANDARD_UNITS.map((unit) => {
                  const selected = formDefaultUnit.trim().toLowerCase() === unit;
                  return (
                    <Pressable
                      key={unit}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => {
                        setFormDefaultUnit(unit);
                        setFormError(null);
                      }}
                      style={[
                        styles.touchChip,
                        selected ? styles.touchChipSelected : null,
                      ]}
                    >
                      <Text
                        style={[
                          styles.touchChipText,
                          selected ? styles.touchChipTextSelected : null,
                        ]}
                      >
                        {unit}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <AppTextInput
                label={t("shopkeeperProducts.price.fieldLabel")}
                placeholder={t("shopkeeperProducts.price.fieldPlaceholder")}
                helperText={t("shopkeeperProducts.price.fieldHelper")}
                keyboardType="decimal-pad"
                value={formReferencePrice}
                onChangeText={(value) => {
                  setFormReferencePrice(value);
                  setFormError(null);
                }}
              />

              <Text style={styles.fieldLabel}>
                {t("shopkeeperProducts.activeToggleLabel")}
              </Text>
              <View style={styles.activeChoiceRow}>
                <View style={styles.activeChoiceSlot}>
                  <AppButton
                    label={t("shopkeeperProducts.activeToggleActive")}
                    variant={formIsActive ? "primary" : "outline"}
                    onPress={() => setFormIsActive(true)}
                  />
                </View>
                <View style={styles.activeChoiceSlot}>
                  <AppButton
                    label={t("shopkeeperProducts.activeToggleInactive")}
                    variant={!formIsActive ? "primary" : "outline"}
                    onPress={() => setFormIsActive(false)}
                  />
                </View>
              </View>
            </View>

            {formError ? (
              <View style={[styles.bannerBox, styles.bannerError]}>
                <Text style={styles.bannerErrorText}>{formError}</Text>
              </View>
            ) : null}

            <View style={styles.formActionButtons}>
              <AppButton
                label={
                  isSaving
                    ? t("shopkeeperProducts.savingButton")
                    : editingProduct
                      ? t("shopkeeperProducts.saveEditButton")
                      : t("shopkeeperProducts.saveCreateButton")
                }
                variant="primary"
                loading={isSaving}
                disabled={isSaving}
                onPress={() => {
                  void handleSaveForm();
                }}
              />
              <AppButton
                label={t("shopkeeperProducts.cancelButton")}
                variant="outline"
                disabled={isSaving}
                onPress={closeForm}
              />
            </View>
          </AppCard>
        ) : null}

        {/* State Body */}
        {isLoading && productsState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator
              size="small"
              message={t("shopkeeperProducts.loadingMessage")}
            />
          </AppCard>
        ) : productsState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("shopkeeperProducts.signInRequiredBadge")}
              title={t("shopkeeperProducts.signInRequiredTitle")}
              description={t("shopkeeperProducts.signInRequiredDesc")}
              actionLabel={t("common.checkAgain")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : productsState?.status === "unavailable" || productsState === null ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("shopkeeperProducts.errorTitle")}
              message={
                productsState?.status === "unavailable"
                  ? productsState.message
                  : t("shopkeeperProducts.errorTitle")
              }
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          </AppCard>
        ) : productsState.status === "empty" || loadedProducts.length === 0 ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("shopkeeperProducts.emptyBadge")}
              title={t("shopkeeperProducts.emptyTitle")}
              description={t("shopkeeperProducts.emptyDesc")}
              actionLabel={t("shopkeeperProducts.addProductButton")}
              onAction={openCreateForm}
            />
          </AppCard>
        ) : (
          <View style={styles.catalogSection}>
            {/* Search & Filters */}
            <AppCard style={styles.cardFull}>
              <AppTextInput
                label={t("shopkeeperProducts.searchLabel")}
                placeholder={t("shopkeeperProducts.searchPlaceholder")}
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
              {searchQuery.trim().length > 0 ? (
                <View style={styles.clearBtnWrap}>
                  <AppButton
                    label={t("shopkeeperProducts.clearSearch")}
                    variant="outline"
                    onPress={() => setSearchQuery("")}
                  />
                </View>
              ) : null}

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: selectedCategoryId === "ALL" }}
                  onPress={() => setSelectedCategoryId("ALL")}
                  style={[
                    styles.touchChip,
                    selectedCategoryId === "ALL" ? styles.touchChipSelected : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.touchChipText,
                      selectedCategoryId === "ALL" ? styles.touchChipTextSelected : null,
                    ]}
                  >
                    {t("shopkeeperProducts.filterAllCategories")}
                  </Text>
                </Pressable>
                {categories.map((cat) => {
                  const selected = selectedCategoryId === cat.id;
                  return (
                    <Pressable
                      key={cat.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => setSelectedCategoryId(cat.id)}
                      style={[
                        styles.touchChip,
                        selected ? styles.touchChipSelected : null,
                      ]}
                    >
                      <Text
                        style={[
                          styles.touchChipText,
                          selected ? styles.touchChipTextSelected : null,
                        ]}
                      >
                        {getLocalizedCategoryTitle(cat, language, t)}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <View style={styles.statusFilterRow}>
                {(["ALL", "ACTIVE", "INACTIVE"] as const).map((statusKey) => (
                  <View key={statusKey} style={styles.statusFilterSlot}>
                    <AppButton
                      label={
                        statusKey === "ALL"
                          ? t("shopkeeperProducts.filterStatusAll")
                          : statusKey === "ACTIVE"
                            ? t("shopkeeperProducts.filterStatusActive")
                            : t("shopkeeperProducts.filterStatusInactive")
                      }
                      variant={statusFilter === statusKey ? "primary" : "outline"}
                      onPress={() => setStatusFilter(statusKey)}
                    />
                  </View>
                ))}
              </View>
            </AppCard>

            {filteredProducts.length === 0 ? (
              <AppCard style={styles.cardFull}>
                <EmptyState
                  badge={t("shopkeeperProducts.emptyBadge")}
                  title={t("shopkeeperProducts.filteredEmptyTitle")}
                  description={t("shopkeeperProducts.filteredEmptyDesc")}
                  actionLabel={t("shopkeeperProducts.resetFiltersButton")}
                  onAction={handleResetFilters}
                />
              </AppCard>
            ) : (
              <View
                style={[
                  styles.productsGrid,
                  responsive.isTablet ? styles.productsGridTablet : null,
                ]}
              >
                {filteredProducts.map((product) => {
                  const displayName = resolveBilingualLabel(
                    product.name_en,
                    product.name_hi,
                    language,
                  );
                  const categoryLabel = resolveBilingualLabel(
                    product.category_name_en,
                    product.category_name_hi,
                    language,
                  ).primary;
                  const isToggling = Boolean(togglingIds[product.id]);
                  const hasSavedPrice =
                    typeof product.internal_reference_price === "string" &&
                    product.internal_reference_price.trim().length > 0;

                  return (
                    <AppCard
                      key={product.id}
                      style={[
                        styles.productCard,
                        responsive.isTablet ? styles.productCardTablet : null,
                      ]}
                    >
                      <View style={styles.productTopRow}>
                        <View style={styles.productTitleBlock}>
                          <Text style={styles.productNameText}>{displayName.primary}</Text>
                          {displayName.secondary ? (
                            <Text style={styles.productSecondaryText}>
                              {displayName.secondary}
                            </Text>
                          ) : null}
                        </View>
                        <StatusBadge
                          label={
                            product.is_active
                              ? t("shopkeeperProducts.activeBadge")
                              : t("shopkeeperProducts.inactiveBadge")
                          }
                          tone={product.is_active ? "success" : "warning"}
                          size="sm"
                        />
                      </View>

                      <View style={styles.productMetaRow}>
                        <StatusBadge label={categoryLabel} tone="info" size="sm" />
                        <StatusBadge
                          label={t("shopkeeperProducts.defaultUnitBadge", {
                            unit: product.default_unit,
                          })}
                          tone="neutral"
                          size="sm"
                        />
                      </View>

                      <View style={styles.priceDisplayBox}>
                        <Text
                          style={
                            hasSavedPrice
                              ? styles.priceValueText
                              : styles.priceUnsetText
                          }
                        >
                          {hasSavedPrice
                            ? t("shopkeeperProducts.price.savedLabel", {
                                price: product.internal_reference_price as string,
                                unit: product.default_unit,
                              })
                            : t("shopkeeperProducts.price.unsetLabel")}
                        </Text>
                        <Text style={styles.priceSubNoteText}>
                          {t("shopkeeperProducts.price.manualBillingNote")}
                        </Text>
                      </View>

                      {editingPriceProductId === product.id ? (
                        <View style={styles.inlinePriceEditor}>
                          <AppTextInput
                            label={t("shopkeeperProducts.price.fieldLabel")}
                            placeholder={t("shopkeeperProducts.price.fieldPlaceholder")}
                            keyboardType="decimal-pad"
                            value={priceDraftByProduct[product.id] ?? ""}
                            onChangeText={(value) => {
                              setPriceDraftByProduct((prev) => ({
                                ...prev,
                                [product.id]: value,
                              }));
                              setPriceErrorByProduct((prev) => {
                                const next = { ...prev };
                                delete next[product.id];
                                return next;
                              });
                            }}
                            errorText={priceErrorByProduct[product.id]}
                          />
                          <View style={styles.inlinePriceButtons}>
                            <AppButton
                              label={
                                savingPriceIds[product.id]
                                  ? t("shopkeeperProducts.price.savingPriceButton")
                                  : t("shopkeeperProducts.price.savePriceButton")
                              }
                              variant="primary"
                              loading={Boolean(savingPriceIds[product.id])}
                              disabled={Boolean(savingPriceIds[product.id])}
                              onPress={() => {
                                void handleSaveInlinePrice(product, false);
                              }}
                            />
                            {hasSavedPrice ? (
                              <AppButton
                                label={t("shopkeeperProducts.price.clearPriceButton")}
                                variant="secondary"
                                disabled={Boolean(savingPriceIds[product.id])}
                                onPress={() => {
                                  void handleSaveInlinePrice(product, true);
                                }}
                              />
                            ) : null}
                            <AppButton
                              label={t("shopkeeperProducts.price.cancelPriceButton")}
                              variant="outline"
                              disabled={Boolean(savingPriceIds[product.id])}
                              onPress={() => cancelPriceEditor(product.id)}
                            />
                          </View>
                        </View>
                      ) : null}

                      <Divider spacing="sm" />

                      <View style={styles.productActions}>
                        <AppButton
                          label={
                            hasSavedPrice
                              ? t("shopkeeperProducts.price.editPriceButton")
                              : t("shopkeeperProducts.price.setPriceButton")
                          }
                          variant="outline"
                          disabled={
                            isToggling || isSaving || Boolean(savingPriceIds[product.id])
                          }
                          accessibilityLabel={t("shopkeeperProducts.price.editPriceA11y", {
                            product: displayName.primary,
                          })}
                          onPress={() => openPriceEditor(product)}
                        />
                        <AppButton
                          label={t("shopkeeperProducts.editProductButton")}
                          variant="outline"
                          disabled={isToggling || isSaving}
                          accessibilityLabel={t("shopkeeperProducts.editProductA11y", {
                            product: displayName.primary,
                          })}
                          onPress={() => openEditForm(product)}
                        />
                        <AppButton
                          label={
                            isToggling
                              ? t("shopkeeperProducts.updatingStatusButton")
                              : product.is_active
                                ? t("shopkeeperProducts.deactivateButton")
                                : t("shopkeeperProducts.activateButton")
                          }
                          variant={product.is_active ? "secondary" : "primary"}
                          loading={isToggling}
                          disabled={isToggling || isSaving}
                          accessibilityLabel={
                            product.is_active
                              ? t("shopkeeperProducts.deactivateA11y", {
                                  product: displayName.primary,
                                })
                              : t("shopkeeperProducts.activateA11y", {
                                  product: displayName.primary,
                                })
                          }
                          onPress={() => {
                            void handleToggleActive(product);
                          }}
                        />
                      </View>
                    </AppCard>
                  );
                })}
              </View>
            )}

            {isLoadingMore ? (
              <AppCard style={styles.cardFull}>
                <LoadingIndicator
                  size="small"
                  message={t("shopkeeperProducts.loadingMoreMessage")}
                />
              </AppCard>
            ) : null}

            {hasMore ? (
              <AppButton
                label={t("shopkeeperProducts.loadMoreButton")}
                variant="secondary"
                loading={isLoadingMore}
                disabled={isLoading || isLoadingMore}
                onPress={handleLoadMore}
              />
            ) : null}
          </View>
        )}

        <AppCard style={styles.cardFull}>
          <Text style={styles.boundaryNoteText}>
            {t("shopkeeperProducts.noPriceBoundaryNotice")}
          </Text>
        </AppCard>

        {navigation.canGoBack() ? (
          <AppButton
            label={t("common.goBack")}
            variant="secondary"
            onPress={() => navigation.goBack()}
          />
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
  bannerBox: {
    marginTop: theme.spacing.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
  },
  bannerSuccess: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.success,
  },
  bannerError: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.error,
  },
  bannerSuccessText: {
    ...theme.typography.caption,
    color: theme.colors.success,
    fontWeight: "600",
  },
  bannerErrorText: {
    ...theme.typography.caption,
    color: theme.colors.error,
    fontWeight: "600",
  },
  headerActions: {
    gap: theme.spacing.sm,
  },
  fieldLabel: {
    ...theme.typography.caption,
    color: theme.colors.text,
    fontWeight: "600",
    marginBottom: theme.spacing.xs,
  },
  helperCaption: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  chipRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
  },
  touchChip: {
    minHeight: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  touchChipSelected: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  touchChipText: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
    fontWeight: "600",
  },
  touchChipTextSelected: {
    color: theme.colors.onPrimary,
  },
  formFieldGap: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  activeChoiceRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
  },
  activeChoiceSlot: {
    flex: 1,
    minWidth: 140,
  },
  formActionButtons: {
    marginTop: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  catalogSection: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  clearBtnWrap: {
    marginTop: theme.spacing.xs,
  },
  statusFilterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  statusFilterSlot: {
    flex: 1,
    minWidth: 96,
  },
  productsGrid: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  productsGridTablet: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.md,
  },
  productCard: {
    width: "100%",
  },
  productCardTablet: {
    width: "48%",
  },
  productTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  productTitleBlock: {
    flex: 1,
    minWidth: 160,
  },
  productNameText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  productSecondaryText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  productMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
    marginTop: theme.spacing.sm,
  },
  priceDisplayBox: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surfaceMuted,
  },
  priceValueText: {
    ...theme.typography.bodySmall,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  priceUnsetText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    fontWeight: "600",
  },
  priceSubNoteText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  inlinePriceEditor: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  inlinePriceButtons: {
    gap: theme.spacing.xs,
  },
  productActions: {
    gap: theme.spacing.xs,
  },
  boundaryNoteText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
});
