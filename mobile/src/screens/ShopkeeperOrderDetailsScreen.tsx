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
import { useTranslation } from "@/hooks";
import type { ShopkeeperStackScreenProps } from "@/navigation";
import {
  countManualPriceProgress,
  formatInrCurrency,
  formatOrderTimestampLabel,
  generateShopkeeperOrderInvoice,
  isOrderItemEligibleForManualPrice,
  loadShopkeeperOrderBillSummary,
  loadShopkeeperOrderDetails,
  loadShopkeeperOrderInvoice,
  saveShopkeeperOrderItemReviews,
  saveShopkeeperOrderManualPrices,
  validateManualLineAmountInput,
  validateOrderItemReviewInput,
  type LoadShopkeeperOrderBillSummaryOptions,
  type SaveShopkeeperOrderManualPricesOptions,
  type SaveShopkeeperOrderReviewOptions,
  type ShopkeeperOrderBillSummaryLoadResult,
  type ShopkeeperOrderDetailLoadResult,
  type ShopkeeperOrderDetailSaveResult,
  type ShopkeeperOrderInvoiceGenerateResult,
  type ShopkeeperOrderInvoiceLoadResult,
  type ShopkeeperOrderInvoiceOptions,
  type ShopkeeperOrderItemDetail,
  type ShopkeeperOrderPricingStatus,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import { APPROVED_STANDARD_UNITS } from "@/utils";

export type ShopkeeperOrderDetailsNavigator = Pick<
  ShopkeeperStackScreenProps<"ShopkeeperOrderDetails">["navigation"],
  "goBack" | "canGoBack"
>;

export interface ShopkeeperOrderDetailsScreenProps {
  readonly navigation: ShopkeeperOrderDetailsNavigator;
  readonly route: ShopkeeperStackScreenProps<"ShopkeeperOrderDetails">["route"];
  readonly loadOrderDetails?: (options: {
    readonly orderId: string;
    readonly expectedStoreId?: string;
    readonly signal?: AbortSignal;
  }) => Promise<ShopkeeperOrderDetailLoadResult>;
  readonly saveOrderReview?: (
    options: SaveShopkeeperOrderReviewOptions,
  ) => Promise<ShopkeeperOrderDetailSaveResult>;
  readonly saveManualPrices?: (
    options: SaveShopkeeperOrderManualPricesOptions,
  ) => Promise<ShopkeeperOrderDetailSaveResult>;
  readonly loadBillSummary?: (
    options: LoadShopkeeperOrderBillSummaryOptions,
  ) => Promise<ShopkeeperOrderBillSummaryLoadResult>;
  readonly loadOrderInvoice?: (
    options: ShopkeeperOrderInvoiceOptions,
  ) => Promise<ShopkeeperOrderInvoiceLoadResult>;
  readonly generateOrderInvoice?: (
    options: ShopkeeperOrderInvoiceOptions,
  ) => Promise<ShopkeeperOrderInvoiceGenerateResult>;
  readonly initialState?: ShopkeeperOrderDetailLoadResult;
  readonly initialBillSummary?: ShopkeeperOrderBillSummaryLoadResult;
  readonly initialInvoice?: ShopkeeperOrderInvoiceLoadResult;
}

interface ReviewBannerState {
  readonly tone: "success" | "error";
  readonly message: string;
}

function resolvePrimaryItemName(
  item: {
    readonly item_type: "CATALOG" | "CUSTOM_REQUEST";
    readonly item_name_en: string;
    readonly item_name_hi: string | null;
  },
  language: "en" | "hi",
): { readonly primary: string; readonly secondary: string | null } {
  if (item.item_type === "CATALOG") {
    const hiName = item.item_name_hi?.trim() || null;
    if (language === "hi" && hiName) {
      return {
        primary: hiName,
        secondary: hiName !== item.item_name_en ? item.item_name_en : null,
      };
    }
    return {
      primary: item.item_name_en,
      secondary: hiName && hiName !== item.item_name_en ? hiName : null,
    };
  }
  return {
    primary: item.item_name_en,
    secondary: null,
  };
}

function resolvePricingStatusBadgeMeta(status: ShopkeeperOrderPricingStatus): {
  readonly key:
    | "shopkeeperOrderDetails.billSummary.statusCompleteBadge"
    | "shopkeeperOrderDetails.billSummary.statusIncompleteBadge"
    | "shopkeeperOrderDetails.billSummary.statusReviewPendingBadge"
    | "shopkeeperOrderDetails.billSummary.statusNoBillableBadge"
    | "shopkeeperOrderDetails.billSummary.statusCancelledBadge";
  readonly tone: "success" | "warning" | "neutral";
} {
  switch (status) {
    case "COMPLETE":
      return {
        key: "shopkeeperOrderDetails.billSummary.statusCompleteBadge",
        tone: "success",
      };
    case "INCOMPLETE_PRICES":
      return {
        key: "shopkeeperOrderDetails.billSummary.statusIncompleteBadge",
        tone: "warning",
      };
    case "PENDING_QUANTITY_REVIEW":
      return {
        key: "shopkeeperOrderDetails.billSummary.statusReviewPendingBadge",
        tone: "warning",
      };
    case "CANCELLED":
      return {
        key: "shopkeeperOrderDetails.billSummary.statusCancelledBadge",
        tone: "warning",
      };
    case "NO_BILLABLE_ITEMS":
    default:
      return {
        key: "shopkeeperOrderDetails.billSummary.statusNoBillableBadge",
        tone: "neutral",
      };
  }
}

/**
 * Phase 42, Phase 45, Phase 46 & Phase 47 Shopkeeper Order Details, Customer Info,
 * Order Quantity/Availability Review, Manual Price Entry, and Automatic Bill Summary screen.
 * Preserves customer requested quantities verbatim alongside Phase 45 fulfilled quantities,
 * lets the shopkeeper manually enter final line amounts, displays server-computed Decimal bill
 * subtotals & pending-pricing items, and leaves invoice generation (Phase 48) strictly separate.
 */
export function ShopkeeperOrderDetailsScreen({
  navigation,
  route,
  loadOrderDetails,
  saveOrderReview,
  saveManualPrices,
  loadBillSummary,
  loadOrderInvoice,
  generateOrderInvoice,
  initialState,
  initialBillSummary,
  initialInvoice,
}: ShopkeeperOrderDetailsScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { language, t } = useTranslation();

  const { orderId, orderNumber, expectedStoreId } = route.params;
  const [detailState, setDetailState] =
    useState<ShopkeeperOrderDetailLoadResult | null>(initialState ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);
  const [billSummaryState, setBillSummaryState] =
    useState<ShopkeeperOrderBillSummaryLoadResult | null>(initialBillSummary ?? null);
  const [isLoadingBillSummary, setIsLoadingBillSummary] = useState<boolean>(false);
  const [invoiceState, setInvoiceState] =
    useState<ShopkeeperOrderInvoiceLoadResult | null>(initialInvoice ?? null);
  const [isLoadingInvoice, setIsLoadingInvoice] = useState<boolean>(false);
  const [isConfirmingInvoice, setIsConfirmingInvoice] = useState<boolean>(false);
  const [isGeneratingInvoice, setIsGeneratingInvoice] = useState<boolean>(false);
  const [invoiceActionError, setInvoiceActionError] = useState<string | null>(null);

  const [reviewingItemId, setReviewingItemId] = useState<string | null>(null);
  const [reviewAvailable, setReviewAvailable] = useState<boolean>(true);
  const [reviewQtyText, setReviewQtyText] = useState<string>("");
  const [reviewUnitText, setReviewUnitText] = useState<string>("");
  const [reviewFormError, setReviewFormError] = useState<string | null>(null);
  const [isSavingReview, setIsSavingReview] = useState<boolean>(false);
  const [pricingItemId, setPricingItemId] = useState<string | null>(null);
  const [manualAmountText, setManualAmountText] = useState<string>("");
  const [manualPriceFormError, setManualPriceFormError] = useState<string | null>(null);
  const [isSavingManualPrice, setIsSavingManualPrice] = useState<boolean>(false);
  const [reviewBanner, setReviewBanner] = useState<ReviewBannerState | null>(null);

  const inFlightRef = useRef<boolean>(false);
  const billSummaryInFlightRef = useRef<boolean>(false);
  const invoiceInFlightRef = useRef<boolean>(false);
  const isSavingReviewRef = useRef<boolean>(false);
  const isSavingManualPriceRef = useRef<boolean>(false);
  const isGeneratingInvoiceRef = useRef<boolean>(false);
  const activeControllerRef = useRef<AbortController | null>(null);

  const runLoadInvoice = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (invoiceInFlightRef.current) {
        return;
      }
      invoiceInFlightRef.current = true;
      setIsLoadingInvoice(true);

      try {
        const result = loadOrderInvoice
          ? await loadOrderInvoice({ orderId, expectedStoreId, signal })
          : await loadShopkeeperOrderInvoice({ orderId, expectedStoreId, signal });
        if (!signal?.aborted) {
          setInvoiceState(result);
        }
      } finally {
        invoiceInFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoadingInvoice(false);
        }
      }
    },
    [expectedStoreId, loadOrderInvoice, orderId],
  );

  const runLoadBillSummary = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (billSummaryInFlightRef.current) {
        return;
      }
      billSummaryInFlightRef.current = true;
      setIsLoadingBillSummary(true);

      try {
        const result = loadBillSummary
          ? await loadBillSummary({ orderId, expectedStoreId, signal })
          : await loadShopkeeperOrderBillSummary({ orderId, expectedStoreId, signal });
        if (!signal?.aborted) {
          setBillSummaryState(result);
        }
      } finally {
        billSummaryInFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoadingBillSummary(false);
        }
      }
    },
    [expectedStoreId, loadBillSummary, orderId],
  );

  const runLoad = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setIsLoading(true);

      try {
        const result = loadOrderDetails
          ? await loadOrderDetails({ orderId, expectedStoreId, signal })
          : await loadShopkeeperOrderDetails({ orderId, expectedStoreId, signal });

        if (!signal?.aborted) {
          setDetailState(result);
          if (result.status === "ready") {
            void runLoadBillSummary(signal);
            if (result.order.has_invoice) {
              void runLoadInvoice(signal);
            }
          }
        }
      } finally {
        inFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [expectedStoreId, loadOrderDetails, orderId, runLoadBillSummary, runLoadInvoice],
  );

  useEffect(() => {
    if (initialState !== undefined) {
      if (initialState.status === "ready") {
        const controller = new AbortController();
        if (initialBillSummary === undefined) {
          void runLoadBillSummary(controller.signal);
        }
        if (initialState.order.has_invoice && initialInvoice === undefined) {
          void runLoadInvoice(controller.signal);
        }
        return () => {
          controller.abort();
          billSummaryInFlightRef.current = false;
          invoiceInFlightRef.current = false;
        };
      }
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
      billSummaryInFlightRef.current = false;
      invoiceInFlightRef.current = false;
    };
  }, [
    initialBillSummary,
    initialInvoice,
    initialState,
    runLoad,
    runLoadBillSummary,
    runLoadInvoice,
  ]);

  const handleRetry = (): void => {
    if (
      inFlightRef.current ||
      isLoading ||
      isSavingReviewRef.current ||
      isSavingManualPriceRef.current ||
      isGeneratingInvoiceRef.current
    ) {
      return;
    }
    setReviewBanner(null);
    setInvoiceActionError(null);
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(controller.signal);
  };

  const openItemReview = (item: ShopkeeperOrderItemDetail): void => {
    setPricingItemId(null);
    setManualPriceFormError(null);
    setReviewingItemId(item.order_item_id);
    setReviewAvailable(item.is_available);
    setReviewQtyText(
      item.fulfilled_qty ?? (item.is_quantity_specified ? item.requested_qty : ""),
    );
    setReviewUnitText(
      item.fulfilled_unit ?? (item.is_quantity_specified ? item.requested_unit : ""),
    );
    setReviewFormError(null);
    setReviewBanner(null);
  };

  const closeItemReview = (): void => {
    setReviewingItemId(null);
    setReviewFormError(null);
  };

  const openItemManualPrice = (item: ShopkeeperOrderItemDetail): void => {
    setReviewingItemId(null);
    setReviewFormError(null);
    setPricingItemId(item.order_item_id);
    setManualAmountText(item.manual_line_amount ?? "");
    setManualPriceFormError(null);
    setReviewBanner(null);
  };

  const closeItemManualPrice = (): void => {
    setPricingItemId(null);
    setManualPriceFormError(null);
  };

  const submitManualLineAmount = async (
    item: ShopkeeperOrderItemDetail,
    nextAmount: string | null,
  ): Promise<void> => {
    if (isSavingManualPriceRef.current || isSavingReviewRef.current) {
      return;
    }
    isSavingManualPriceRef.current = true;
    setIsSavingManualPrice(true);
    setManualPriceFormError(null);
    setReviewBanner(null);

    try {
      const payloadItems = [
        {
          order_item_id: item.order_item_id,
          manual_line_amount: nextAmount,
        },
      ];
      const result = saveManualPrices
        ? await saveManualPrices({
            orderId,
            items: payloadItems,
            expectedStoreId,
          })
        : await saveShopkeeperOrderManualPrices({
            orderId,
            items: payloadItems,
            expectedStoreId,
          });

      if (result.status === "saved") {
        setDetailState({
          status: "ready",
          order: result.order,
          requestId: result.requestId,
        });
        setPricingItemId(null);
        const itemName = resolvePrimaryItemName(item, language).primary;
        setReviewBanner({
          tone: "success",
          message:
            nextAmount === null
              ? t("shopkeeperOrderDetails.manualPrice.clearedSuccess", { item: itemName })
              : t("shopkeeperOrderDetails.manualPrice.savedSuccess", {
                  item: itemName,
                  amount: nextAmount,
                }),
        });
        await runLoadBillSummary();
      } else {
        setManualPriceFormError(result.message);
      }
    } finally {
      isSavingManualPriceRef.current = false;
      setIsSavingManualPrice(false);
    }
  };

  const handleSaveManualPrice = async (
    item: ShopkeeperOrderItemDetail,
  ): Promise<void> => {
    const validation = validateManualLineAmountInput(manualAmountText);
    if (!validation.valid) {
      setManualPriceFormError(t(validation.errorKey));
      return;
    }
    await submitManualLineAmount(item, validation.value);
  };

  const handleClearManualPrice = async (
    item: ShopkeeperOrderItemDetail,
  ): Promise<void> => {
    await submitManualLineAmount(item, null);
  };

  const handleSaveItemReview = async (
    item: ShopkeeperOrderItemDetail,
  ): Promise<void> => {
    if (isSavingReviewRef.current) {
      return;
    }
    const validation = validateOrderItemReviewInput({
      isAvailable: reviewAvailable,
      fulfilledQtyText: reviewQtyText,
      fulfilledUnitText: reviewUnitText,
    });
    if (!validation.valid) {
      setReviewFormError(t(validation.errorKey));
      return;
    }

    isSavingReviewRef.current = true;
    setIsSavingReview(true);
    setReviewFormError(null);
    setReviewBanner(null);

    try {
      const payloadItems = [
        {
          order_item_id: item.order_item_id,
          is_available: validation.value.is_available,
          fulfilled_qty: validation.value.fulfilled_qty,
          fulfilled_unit: validation.value.fulfilled_unit,
        },
      ];
      const result = saveOrderReview
        ? await saveOrderReview({
            orderId,
            items: payloadItems,
            expectedStoreId,
          })
        : await saveShopkeeperOrderItemReviews({
            orderId,
            items: payloadItems,
            expectedStoreId,
          });

      if (result.status === "saved") {
        setDetailState({
          status: "ready",
          order: result.order,
          requestId: result.requestId,
        });
        setReviewingItemId(null);
        const itemName = resolvePrimaryItemName(item, language).primary;
        setReviewBanner({
          tone: "success",
          message: t("shopkeeperOrderDetails.review.savedSuccess", { item: itemName }),
        });
        await runLoadBillSummary();
      } else {
        setReviewFormError(result.message);
      }
    } finally {
      isSavingReviewRef.current = false;
      setIsSavingReview(false);
    }
  };

  const handleConfirmGenerateInvoice = async (): Promise<void> => {
    if (
      isGeneratingInvoiceRef.current ||
      isSavingReviewRef.current ||
      isSavingManualPriceRef.current
    ) {
      return;
    }
    isGeneratingInvoiceRef.current = true;
    setIsGeneratingInvoice(true);
    setInvoiceActionError(null);
    setReviewBanner(null);

    try {
      const result = generateOrderInvoice
        ? await generateOrderInvoice({ orderId, expectedStoreId })
        : await generateShopkeeperOrderInvoice({ orderId, expectedStoreId });

      if (result.status === "generated") {
        setInvoiceState({
          status: "ready",
          invoice: result.invoice,
          requestId: result.requestId,
        });
        setDetailState((prev) =>
          prev?.status === "ready"
            ? {
                ...prev,
                order: { ...prev.order, has_invoice: true },
              }
            : prev,
        );
        setIsConfirmingInvoice(false);
        setReviewingItemId(null);
        setPricingItemId(null);
        setReviewBanner({
          tone: "success",
          message: t("shopkeeperOrderDetails.invoice.generatedSuccess", {
            invoiceNumber: result.invoice.invoice_number,
            total:
              formatInrCurrency(result.invoice.original_total) ??
              `₹${result.invoice.original_total}`,
          }),
        });
        await runLoadBillSummary();
      } else {
        setInvoiceActionError(result.message);
        if (result.status === "rejected" && result.errorCode === "ORDER_ALREADY_INVOICED") {
          setIsConfirmingInvoice(false);
          setDetailState((prev) =>
            prev?.status === "ready"
              ? { ...prev, order: { ...prev.order, has_invoice: true } }
              : prev,
          );
          await Promise.all([runLoadBillSummary(), runLoadInvoice()]);
        }
      }
    } finally {
      isGeneratingInvoiceRef.current = false;
      setIsGeneratingInvoice(false);
    }
  };

  const isActionBusy = isSavingReview || isSavingManualPrice || isGeneratingInvoice;
  const activeOrder = detailState?.status === "ready" ? detailState.order : null;
  const headerOrderTitle =
    activeOrder?.order_number ?? orderNumber ?? t("shopkeeperOrderDetails.titleFallback");
  const isReviewLocked = Boolean(
    activeOrder && (activeOrder.is_cancelled || activeOrder.has_invoice),
  );
  const manualPriceProgress = activeOrder
    ? countManualPriceProgress(activeOrder.items)
    : null;

  return (
    <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
      <View
        style={[
          styles.innerContainer,
          responsive.isTablet ? styles.innerContainerTablet : null,
        ]}
      >
        {/* Header Summary Card */}
        <AppCard elevated style={styles.cardFull}>
          <View style={styles.badgeRow}>
            <StatusBadge
              label={t("shopkeeperOrderDetails.headerBadge")}
              tone="info"
              size="sm"
            />
            {activeOrder ? (
              <StatusBadge
                label={t("shopkeeperOrderDetails.itemCountBadge", {
                  count: activeOrder.item_count,
                })}
                tone={activeOrder.item_count > 0 ? "success" : "neutral"}
                size="sm"
              />
            ) : null}
          </View>

          <Text style={styles.screenTitle}>{headerOrderTitle}</Text>
          <Text style={styles.screenSubtitle}>
            {t("shopkeeperOrderDetails.subtitle")}
          </Text>

          {activeOrder ? (
            <Text style={styles.placedAtText}>
              {t("shopkeeperOrderDetails.placedAtLabel", {
                date: formatOrderTimestampLabel(activeOrder.created_at),
              })}
            </Text>
          ) : null}

          {activeOrder?.is_cancelled ? (
            <Text style={styles.lockedWarningText}>
              {t("shopkeeperOrderDetails.review.lockedCancelledNotice")}
            </Text>
          ) : activeOrder?.has_invoice ? (
            <Text style={styles.lockedWarningText}>
              {t("shopkeeperOrderDetails.review.lockedInvoicedNotice")}
            </Text>
          ) : null}

          {reviewBanner ? (
            <View
              style={[
                styles.bannerBox,
                reviewBanner.tone === "success"
                  ? styles.bannerSuccess
                  : styles.bannerError,
              ]}
            >
              <Text
                style={
                  reviewBanner.tone === "success"
                    ? styles.bannerSuccessText
                    : styles.bannerErrorText
                }
              >
                {reviewBanner.message}
              </Text>
            </View>
          ) : null}

          <Divider spacing="md" />

          <AppButton
            label={t("shopkeeperOrderDetails.refreshAction")}
            variant="outline"
            loading={isLoading}
            disabled={isLoading || isActionBusy}
            accessibilityLabel={t("shopkeeperOrderDetails.refreshA11y")}
            onPress={handleRetry}
          />
        </AppCard>

        {/* Body State */}
        {isLoading && detailState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator
              size="small"
              message={t("shopkeeperOrderDetails.loadingMessage")}
            />
          </AppCard>
        ) : detailState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("shopkeeperOrderDetails.signInRequiredBadge")}
              title={t("shopkeeperOrderDetails.signInRequiredTitle")}
              description={t("shopkeeperOrderDetails.signInRequiredDesc")}
              actionLabel={t("common.checkAgain")}
              onAction={handleRetry}
            />
          </AppCard>
        ) : detailState?.status === "not_found" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("shopkeeperOrderDetails.notFoundBadge")}
              title={t("shopkeeperOrderDetails.notFoundTitle")}
              description={t("shopkeeperOrderDetails.notFoundDesc")}
              actionLabel={
                navigation.canGoBack()
                  ? t("shopkeeperOrderDetails.backToDashboard")
                  : t("common.retry")
              }
              onAction={() => {
                if (navigation.canGoBack()) {
                  navigation.goBack();
                } else {
                  handleRetry();
                }
              }}
            />
          </AppCard>
        ) : detailState?.status === "unavailable" || detailState === null ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("shopkeeperOrderDetails.errorTitle")}
              message={
                detailState?.status === "unavailable"
                  ? detailState.message
                  : t("shopkeeperOrderDetails.errorTitle")
              }
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRetry}
            />
          </AppCard>
        ) : (
          <View style={styles.detailsBody}>
            {/* Customer Information Card */}
            <AppCard style={styles.cardFull}>
              <View style={styles.sectionHeaderRow}>
                <SectionHeading title={t("shopkeeperOrderDetails.customerSectionTitle")} />
                {detailState.order.customer.is_walkin_cash_generic ? (
                  <StatusBadge
                    label={t("shopkeeperOrderDetails.customerWalkinBadge")}
                    tone="warning"
                    size="sm"
                  />
                ) : null}
              </View>

              <Divider spacing="sm" />

              {!detailState.order.customer.is_customer_available ? (
                <Text style={styles.noticeText}>
                  {t("shopkeeperOrderDetails.customerMissingNotice")}
                </Text>
              ) : null}

              <View style={styles.detailPairRow}>
                <Text style={styles.fieldLabel}>
                  {t("shopkeeperOrderDetails.customerNameLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {detailState.order.customer.display_name}
                </Text>
              </View>

              <View style={styles.detailPairRow}>
                <Text style={styles.fieldLabel}>
                  {t("shopkeeperOrderDetails.customerMobileLabel")}
                </Text>
                <Text style={styles.fieldValue}>
                  {detailState.order.customer.mobile_number ??
                    t("shopkeeperOrderDetails.customerMobileUnavailable")}
                </Text>
              </View>
            </AppCard>

            {/* Ordered Items List */}
            <AppCard style={styles.cardFull}>
              <View style={styles.sectionHeaderRow}>
                <SectionHeading
                  title={t("shopkeeperOrderDetails.itemsSectionTitle", {
                    count: detailState.order.items.length,
                  })}
                />
                {manualPriceProgress && manualPriceProgress.eligibleCount > 0 ? (
                  <StatusBadge
                    label={t("shopkeeperOrderDetails.manualPrice.progressBadge", {
                      priced: manualPriceProgress.pricedCount,
                      eligible: manualPriceProgress.eligibleCount,
                    })}
                    tone={manualPriceProgress.pendingCount === 0 ? "success" : "warning"}
                    size="sm"
                  />
                ) : null}
              </View>
            </AppCard>

            {detailState.order.items.length === 0 ? (
              <AppCard style={styles.cardFull}>
                <EmptyState
                  badge={t("shopkeeperOrderDetails.emptyItemsBadge")}
                  title={t("shopkeeperOrderDetails.emptyItemsTitle")}
                  description={t("shopkeeperOrderDetails.emptyItemsDesc")}
                />
              </AppCard>
            ) : (
              <View style={styles.itemsList}>
                {detailState.order.items.map((item) => {
                  const isCatalog = item.item_type === "CATALOG";
                  const itemNames = resolvePrimaryItemName(item, language);
                  const qtyText = item.is_quantity_specified
                    ? t("shopkeeperOrderDetails.quantityUnitPair", {
                        qty: item.requested_qty,
                        unit: item.requested_unit,
                      })
                    : t("customRequest.quantityNotSpecified");

                  const fulfilledDisplayText = !item.is_available
                    ? t("shopkeeperOrderDetails.review.fulfilledUnavailableText")
                    : item.fulfilled_qty !== null && item.fulfilled_unit !== null
                      ? t("shopkeeperOrderDetails.quantityUnitPair", {
                          qty: item.fulfilled_qty,
                          unit: item.fulfilled_unit,
                        })
                      : t("shopkeeperOrderDetails.review.fulfilledPending");

                  const isReviewingThis = reviewingItemId === item.order_item_id;
                  const isPricingThis = pricingItemId === item.order_item_id;
                  const isPriceEligible = isOrderItemEligibleForManualPrice(item);
                  const hasSavedManualPrice =
                    item.is_available && item.manual_line_amount !== null;

                  const manualPriceDisplayText = !item.is_available
                    ? t("shopkeeperOrderDetails.manualPrice.unavailableText")
                    : hasSavedManualPrice && item.manual_line_amount !== null
                      ? t("shopkeeperOrderDetails.manualPrice.savedAmountDisplay", {
                          amount: item.manual_line_amount,
                        })
                      : t("shopkeeperOrderDetails.manualPrice.pendingText");

                  return (
                    <AppCard key={item.order_item_id} style={styles.cardFull}>
                      <View style={styles.itemHeaderRow}>
                        <View style={styles.itemNameBlock}>
                          <Text style={styles.itemNameText}>{itemNames.primary}</Text>
                          {itemNames.secondary ? (
                            <Text style={styles.itemSecondaryNameText}>
                              {itemNames.secondary}
                            </Text>
                          ) : null}
                        </View>
                        <View style={styles.itemBadgesGroup}>
                          <StatusBadge
                            label={
                              isCatalog
                                ? t("shopkeeperOrderDetails.catalogBadge")
                                : t("shopkeeperOrderDetails.customRequestBadge")
                            }
                            tone={isCatalog ? "info" : "warning"}
                            size="sm"
                          />
                          <StatusBadge
                            label={
                              item.is_available
                                ? t("shopkeeperOrderDetails.review.availableBadge")
                                : t("shopkeeperOrderDetails.review.unavailableBadge")
                            }
                            tone={item.is_available ? "success" : "warning"}
                            size="sm"
                          />
                          <StatusBadge
                            label={
                              !item.is_available
                                ? t("shopkeeperOrderDetails.manualPrice.notBillableBadge")
                                : hasSavedManualPrice
                                  ? t("shopkeeperOrderDetails.manualPrice.savedBadge")
                                  : t("shopkeeperOrderDetails.manualPrice.pendingBadge")
                            }
                            tone={
                              !item.is_available
                                ? "neutral"
                                : hasSavedManualPrice
                                  ? "success"
                                  : "warning"
                            }
                            size="sm"
                          />
                        </View>
                      </View>

                      <Divider spacing="sm" />

                      <View style={styles.detailPairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("shopkeeperOrderDetails.quantityLabel")}
                        </Text>
                        <Text style={styles.quantityValueText}>{qtyText}</Text>
                      </View>

                      <View style={styles.detailPairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("shopkeeperOrderDetails.review.fulfilledLabel")}
                        </Text>
                        <Text
                          style={
                            !item.is_available
                              ? styles.unavailableValueText
                              : item.fulfilled_qty !== null
                                ? styles.quantityValueText
                                : styles.pendingValueText
                          }
                        >
                          {fulfilledDisplayText}
                        </Text>
                      </View>

                      <View style={styles.detailPairRow}>
                        <Text style={styles.fieldLabel}>
                          {t("shopkeeperOrderDetails.manualPrice.fieldLabel")}
                        </Text>
                        <Text
                          style={
                            !item.is_available
                              ? styles.unavailableValueText
                              : hasSavedManualPrice
                                ? styles.savedAmountValueText
                                : styles.pendingPriceValueText
                          }
                        >
                          {manualPriceDisplayText}
                        </Text>
                      </View>

                      {item.notes ? (
                        <View style={styles.notesBlock}>
                          <Text style={styles.fieldLabel}>
                            {t("shopkeeperOrderDetails.notesLabel")}
                          </Text>
                          <Text style={styles.notesValueText}>{item.notes}</Text>
                        </View>
                      ) : null}

                      {!isReviewLocked ? (
                        <View style={styles.reviewActionRow}>
                          {!isReviewingThis ? (
                            <AppButton
                              label={t("shopkeeperOrderDetails.review.reviewItemButton")}
                              variant="outline"
                              disabled={isActionBusy}
                              accessibilityLabel={t(
                                "shopkeeperOrderDetails.review.reviewItemA11y",
                                { item: itemNames.primary },
                              )}
                              onPress={() => openItemReview(item)}
                            />
                          ) : (
                            <View style={styles.reviewFormBox}>
                              <View style={styles.availabilityToggleRow}>
                                <View style={styles.availabilityToggleSlot}>
                                  <AppButton
                                    label={t(
                                      "shopkeeperOrderDetails.review.availableOption",
                                    )}
                                    variant={reviewAvailable ? "primary" : "outline"}
                                    disabled={isSavingReview}
                                    onPress={() => {
                                      setReviewAvailable(true);
                                      setReviewFormError(null);
                                    }}
                                  />
                                </View>
                                <View style={styles.availabilityToggleSlot}>
                                  <AppButton
                                    label={t(
                                      "shopkeeperOrderDetails.review.unavailableOption",
                                    )}
                                    variant={!reviewAvailable ? "primary" : "outline"}
                                    disabled={isSavingReview}
                                    onPress={() => {
                                      setReviewAvailable(false);
                                      setReviewFormError(null);
                                    }}
                                  />
                                </View>
                              </View>

                              {reviewAvailable ? (
                                <View style={styles.reviewQtyFields}>
                                  <AppTextInput
                                    label={t("shopkeeperOrderDetails.review.qtyLabel")}
                                    placeholder={t(
                                      "shopkeeperOrderDetails.review.qtyPlaceholder",
                                    )}
                                    keyboardType="decimal-pad"
                                    value={reviewQtyText}
                                    onChangeText={(value) => {
                                      setReviewQtyText(value);
                                      setReviewFormError(null);
                                    }}
                                  />

                                  <AppTextInput
                                    label={t("shopkeeperOrderDetails.review.unitLabel")}
                                    placeholder={t(
                                      "shopkeeperOrderDetails.review.unitPlaceholder",
                                    )}
                                    value={reviewUnitText}
                                    maxLength={30}
                                    onChangeText={(value) => {
                                      setReviewUnitText(value);
                                      setReviewFormError(null);
                                    }}
                                  />

                                  <Text style={styles.unitHelperText}>
                                    {t(
                                      "shopkeeperOrderDetails.review.unitSuggestionsLabel",
                                    )}
                                  </Text>
                                  <ScrollView
                                    horizontal
                                    showsHorizontalScrollIndicator={false}
                                    contentContainerStyle={styles.unitChipsRow}
                                  >
                                    {APPROVED_STANDARD_UNITS.map((unit) => {
                                      const selected =
                                        reviewUnitText.trim().toLowerCase() === unit;
                                      return (
                                        <Pressable
                                          key={unit}
                                          accessibilityRole="button"
                                          accessibilityState={{ selected }}
                                          onPress={() => {
                                            setReviewUnitText(unit);
                                            setReviewFormError(null);
                                          }}
                                          style={[
                                            styles.unitChip,
                                            selected ? styles.unitChipSelected : null,
                                          ]}
                                        >
                                          <Text
                                            style={[
                                              styles.unitChipText,
                                              selected
                                                ? styles.unitChipTextSelected
                                                : null,
                                            ]}
                                          >
                                            {unit}
                                          </Text>
                                        </Pressable>
                                      );
                                    })}
                                  </ScrollView>
                                </View>
                              ) : null}

                              {reviewFormError ? (
                                <View style={[styles.bannerBox, styles.bannerError]}>
                                  <Text style={styles.bannerErrorText}>
                                    {reviewFormError}
                                  </Text>
                                </View>
                              ) : null}

                              <View style={styles.reviewButtonsGroup}>
                                <AppButton
                                  label={
                                    isSavingReview
                                      ? t("shopkeeperOrderDetails.review.savingButton")
                                      : t("shopkeeperOrderDetails.review.saveButton")
                                  }
                                  variant="primary"
                                  loading={isSavingReview}
                                  disabled={isActionBusy}
                                  onPress={() => handleSaveItemReview(item)}
                                />
                                <AppButton
                                  label={t("shopkeeperOrderDetails.review.cancelButton")}
                                  variant="outline"
                                  disabled={isActionBusy}
                                  onPress={closeItemReview}
                                />
                              </View>
                            </View>
                          )}

                          {item.is_available ? (
                            <View style={styles.manualPriceActionBlock}>
                              {!isPriceEligible ? (
                                <Text style={styles.reviewRequiredNoteText}>
                                  {t("shopkeeperOrderDetails.manualPrice.reviewRequiredNote")}
                                </Text>
                              ) : !isPricingThis ? (
                                <AppButton
                                  label={
                                    hasSavedManualPrice
                                      ? t("shopkeeperOrderDetails.manualPrice.editButton")
                                      : t("shopkeeperOrderDetails.manualPrice.enterButton")
                                  }
                                  variant={hasSavedManualPrice ? "outline" : "secondary"}
                                  disabled={isActionBusy}
                                  accessibilityLabel={t(
                                    "shopkeeperOrderDetails.manualPrice.actionA11y",
                                    { item: itemNames.primary },
                                  )}
                                  onPress={() => openItemManualPrice(item)}
                                />
                              ) : (
                                <View style={styles.reviewFormBox}>
                                  <AppTextInput
                                    label={t("shopkeeperOrderDetails.manualPrice.inputLabel")}
                                    placeholder={t(
                                      "shopkeeperOrderDetails.manualPrice.inputPlaceholder",
                                    )}
                                    helperText={t(
                                      "shopkeeperOrderDetails.manualPrice.inputHelper",
                                    )}
                                    keyboardType="decimal-pad"
                                    value={manualAmountText}
                                    onChangeText={(value) => {
                                      setManualAmountText(value);
                                      setManualPriceFormError(null);
                                    }}
                                  />

                                  {manualPriceFormError ? (
                                    <View style={[styles.bannerBox, styles.bannerError]}>
                                      <Text style={styles.bannerErrorText}>
                                        {manualPriceFormError}
                                      </Text>
                                    </View>
                                  ) : null}

                                  <View style={styles.reviewButtonsGroup}>
                                    <AppButton
                                      label={
                                        isSavingManualPrice
                                          ? t("shopkeeperOrderDetails.manualPrice.savingButton")
                                          : t("shopkeeperOrderDetails.manualPrice.saveButton")
                                      }
                                      variant="primary"
                                      loading={isSavingManualPrice}
                                      disabled={isActionBusy}
                                      onPress={() => handleSaveManualPrice(item)}
                                    />
                                    {hasSavedManualPrice ? (
                                      <AppButton
                                        label={t("shopkeeperOrderDetails.manualPrice.clearButton")}
                                        variant="outline"
                                        disabled={isActionBusy}
                                        onPress={() => handleClearManualPrice(item)}
                                      />
                                    ) : null}
                                    <AppButton
                                      label={t("shopkeeperOrderDetails.manualPrice.cancelButton")}
                                      variant="outline"
                                      disabled={isActionBusy}
                                      onPress={closeItemManualPrice}
                                    />
                                  </View>
                                </View>
                              )}
                            </View>
                          ) : null}
                        </View>
                      ) : null}
                    </AppCard>
                  );
                })}
              </View>
            )}

            {/* Phase 47 Automatic Bill Total Calculation Card */}
            <AppCard elevated style={styles.cardFull}>
              <View style={styles.sectionHeaderRow}>
                <SectionHeading title={t("shopkeeperOrderDetails.billSummary.sectionTitle")} />
                {billSummaryState?.status === "ready" ? (
                  <StatusBadge
                    label={t(
                      resolvePricingStatusBadgeMeta(billSummaryState.summary.pricing_status).key,
                    )}
                    tone={
                      resolvePricingStatusBadgeMeta(billSummaryState.summary.pricing_status).tone
                    }
                    size="sm"
                  />
                ) : null}
              </View>

              <Divider spacing="sm" />

              {isLoadingBillSummary && billSummaryState === null ? (
                <LoadingIndicator
                  size="small"
                  message={t("shopkeeperOrderDetails.billSummary.loadingMessage")}
                />
              ) : billSummaryState?.status === "unavailable" ? (
                <ErrorState
                  title={t("shopkeeperOrderDetails.billSummary.errorTitle")}
                  message={billSummaryState.message}
                  retryLabel={t("common.retry")}
                  retrying={isLoadingBillSummary}
                  onRetry={() => runLoadBillSummary()}
                />
              ) : billSummaryState?.status === "unauthenticated" ? (
                <Text style={styles.pendingValueText}>{billSummaryState.message}</Text>
              ) : billSummaryState?.status === "not_found" ? (
                <Text style={styles.pendingValueText}>{billSummaryState.message}</Text>
              ) : billSummaryState?.status === "ready" ? (
                <View style={styles.billSummaryBody}>
                  <View style={styles.detailPairRow}>
                    <Text style={styles.fieldLabel}>
                      {t("shopkeeperOrderDetails.billSummary.subtotalLabel")}
                    </Text>
                    <Text
                      style={
                        billSummaryState.summary.subtotal !== null
                          ? styles.billSubtotalText
                          : styles.pendingPriceValueText
                      }
                    >
                      {formatInrCurrency(billSummaryState.summary.subtotal) ??
                        t("shopkeeperOrderDetails.billSummary.subtotalPendingText")}
                    </Text>
                  </View>

                  <Text style={styles.billProgressText}>
                    {t("shopkeeperOrderDetails.billSummary.progressSummary", {
                      eligible: billSummaryState.summary.eligible_item_count,
                      priced: billSummaryState.summary.priced_item_count,
                      pending: billSummaryState.summary.pending_price_item_count,
                    })}
                  </Text>

                  {billSummaryState.summary.unavailable_item_count > 0 ? (
                    <Text style={styles.pendingValueText}>
                      {t("shopkeeperOrderDetails.billSummary.unavailableCountLine", {
                        count: billSummaryState.summary.unavailable_item_count,
                      })}
                    </Text>
                  ) : null}

                  {billSummaryState.summary.missing_price_items.length > 0 ? (
                    <View style={styles.billAttentionBox}>
                      <Text style={styles.billAttentionHeading}>
                        {t("shopkeeperOrderDetails.billSummary.missingPricesHeading")}
                      </Text>
                      {billSummaryState.summary.missing_price_items.map((pendingItem) => {
                        const pendingName = resolvePrimaryItemName(pendingItem, language).primary;
                        return (
                          <Text key={pendingItem.order_item_id} style={styles.billAttentionRow}>
                            {`• ${pendingName} (${pendingItem.fulfilled_qty} ${pendingItem.fulfilled_unit})`}
                          </Text>
                        );
                      })}
                    </View>
                  ) : null}

                  {billSummaryState.summary.unfulfilled_items.length > 0 ? (
                    <View style={styles.billAttentionBox}>
                      <Text style={styles.billAttentionHeading}>
                        {t("shopkeeperOrderDetails.billSummary.unfulfilledHeading")}
                      </Text>
                      {billSummaryState.summary.unfulfilled_items.map((unfulfilledItem) => {
                        const unfulfilledName = resolvePrimaryItemName(
                          unfulfilledItem,
                          language,
                        ).primary;
                        return (
                          <Text
                            key={unfulfilledItem.order_item_id}
                            style={styles.billAttentionRow}
                          >
                            {`• ${unfulfilledName}`}
                          </Text>
                        );
                      })}
                    </View>
                  ) : null}

                  <Text style={styles.readOnlyNoticeText}>
                    {t("shopkeeperOrderDetails.billSummary.boundaryNotice")}
                  </Text>

                  <AppButton
                    label={t("shopkeeperOrderDetails.billSummary.refreshButton")}
                    variant="outline"
                    loading={isLoadingBillSummary}
                    disabled={isActionBusy || isLoadingBillSummary}
                    accessibilityLabel={t("shopkeeperOrderDetails.billSummary.refreshA11y")}
                    onPress={() => runLoadBillSummary()}
                  />

                  {billSummaryState.summary.is_ready_for_billing &&
                  !detailState.order.has_invoice &&
                  !detailState.order.is_cancelled ? (
                    <View style={styles.invoiceActionBlock}>
                      {!isConfirmingInvoice ? (
                        <AppButton
                          label={t("shopkeeperOrderDetails.invoice.generateButton")}
                          variant="primary"
                          disabled={isActionBusy || isLoadingBillSummary}
                          accessibilityLabel={t("shopkeeperOrderDetails.invoice.generateA11y")}
                          onPress={() => {
                            setInvoiceActionError(null);
                            setIsConfirmingInvoice(true);
                          }}
                        />
                      ) : (
                        <View style={styles.invoiceConfirmBox}>
                          <Text style={styles.invoiceConfirmTitle}>
                            {t("shopkeeperOrderDetails.invoice.confirmTitle")}
                          </Text>
                          <Text style={styles.billProgressText}>
                            {t("shopkeeperOrderDetails.invoice.confirmSummary", {
                              total:
                                formatInrCurrency(billSummaryState.summary.subtotal) ?? "—",
                              count: billSummaryState.summary.eligible_item_count,
                            })}
                          </Text>
                          <Text style={styles.readOnlyNoticeText}>
                            {t("shopkeeperOrderDetails.invoice.confirmWarning")}
                          </Text>

                          {invoiceActionError ? (
                            <View style={[styles.bannerBox, styles.bannerError]}>
                              <Text style={styles.bannerErrorText}>
                                {invoiceActionError}
                              </Text>
                            </View>
                          ) : null}

                          <View style={styles.reviewButtonsGroup}>
                            <AppButton
                              label={
                                isGeneratingInvoice
                                  ? t("shopkeeperOrderDetails.invoice.generatingButton")
                                  : t("shopkeeperOrderDetails.invoice.confirmButton")
                              }
                              variant="primary"
                              loading={isGeneratingInvoice}
                              disabled={isActionBusy}
                              onPress={() => handleConfirmGenerateInvoice()}
                            />
                            <AppButton
                              label={t("shopkeeperOrderDetails.invoice.cancelButton")}
                              variant="outline"
                              disabled={isGeneratingInvoice}
                              onPress={() => {
                                setIsConfirmingInvoice(false);
                                setInvoiceActionError(null);
                              }}
                            />
                          </View>
                        </View>
                      )}
                    </View>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.pendingValueText}>
                  {t("shopkeeperOrderDetails.billSummary.loadingMessage")}
                </Text>
              )}
            </AppCard>

            {/* Phase 48 Issued Final Invoice Snapshot Card */}
            {detailState.order.has_invoice ||
            invoiceState !== null ||
            isLoadingInvoice ? (
              <AppCard elevated style={styles.cardFull}>
                <View style={styles.sectionHeaderRow}>
                  <SectionHeading title={t("shopkeeperOrderDetails.invoice.issuedCardTitle")} />
                  {invoiceState?.status === "ready" ? (
                    <StatusBadge
                      label={t("shopkeeperOrderDetails.invoice.issuedBadge")}
                      tone="success"
                      size="sm"
                    />
                  ) : null}
                </View>

                <Divider spacing="sm" />

                {isLoadingInvoice && invoiceState === null ? (
                  <LoadingIndicator
                    size="small"
                    message={t("shopkeeperOrderDetails.invoice.loadingMessage")}
                  />
                ) : invoiceState?.status === "unavailable" ? (
                  <ErrorState
                    title={t("shopkeeperOrderDetails.invoice.errorTitle")}
                    message={invoiceState.message}
                    retryLabel={t("common.retry")}
                    retrying={isLoadingInvoice}
                    onRetry={() => runLoadInvoice()}
                  />
                ) : invoiceState?.status === "unauthenticated" ||
                  invoiceState?.status === "not_found" ? (
                  <Text style={styles.pendingValueText}>{invoiceState.message}</Text>
                ) : invoiceState?.status === "ready" ? (
                  <View style={styles.billSummaryBody}>
                    <View style={styles.detailPairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("shopkeeperOrderDetails.invoice.invoiceNumberLabel")}
                      </Text>
                      <Text style={styles.quantityValueText}>
                        {invoiceState.invoice.invoice_number}
                      </Text>
                    </View>

                    <View style={styles.detailPairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("shopkeeperOrderDetails.invoice.issuedAtLabel")}
                      </Text>
                      <Text style={styles.fieldValue}>
                        {formatOrderTimestampLabel(invoiceState.invoice.created_at)}
                      </Text>
                    </View>

                    <View style={styles.detailPairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("shopkeeperOrderDetails.invoice.customerLabel")}
                      </Text>
                      <Text style={styles.fieldValue}>
                        {invoiceState.invoice.customer.display_name}
                      </Text>
                    </View>

                    <Divider spacing="sm" />

                    <Text style={styles.fieldLabel}>
                      {t("shopkeeperOrderDetails.invoice.itemsHeading", {
                        count: invoiceState.invoice.item_count,
                      })}
                    </Text>

                    {invoiceState.invoice.items.map((invItem) => {
                      const invNames = resolvePrimaryItemName(
                        {
                          item_type:
                            invItem.item_type === "CATALOG"
                              ? "CATALOG"
                              : "CUSTOM_REQUEST",
                          item_name_en: invItem.description_en,
                          item_name_hi: invItem.description_hi,
                        },
                        language,
                      );
                      return (
                        <View key={invItem.invoice_item_id} style={styles.invoiceLineRow}>
                          <View style={styles.invoiceLineLeft}>
                            <Text style={styles.fieldValue}>{invNames.primary}</Text>
                            <Text style={styles.unitHelperText}>
                              {`${invItem.fulfilled_qty} ${invItem.unit_label}`}
                            </Text>
                          </View>
                          <Text style={styles.savedAmountValueText}>
                            {formatInrCurrency(invItem.line_amount) ??
                              `₹${invItem.line_amount}`}
                          </Text>
                        </View>
                      );
                    })}

                    <Divider spacing="sm" />

                    <View style={styles.detailPairRow}>
                      <Text style={styles.fieldLabel}>
                        {t("shopkeeperOrderDetails.invoice.finalTotalLabel")}
                      </Text>
                      <Text style={styles.billSubtotalText}>
                        {formatInrCurrency(invoiceState.invoice.original_total) ??
                          `₹${invoiceState.invoice.original_total}`}
                      </Text>
                    </View>

                    <Text style={styles.readOnlyNoticeText}>
                      {t("shopkeeperOrderDetails.invoice.immutableNotice")}
                    </Text>
                  </View>
                ) : null}
              </AppCard>
            ) : null}

            <AppCard style={styles.cardFull}>
              <Text style={styles.readOnlyNoticeText}>
                {t("shopkeeperOrderDetails.readOnlyNotice")}
              </Text>
            </AppCard>
          </View>
        )}

        {navigation.canGoBack() ? (
          <AppButton
            label={t("shopkeeperOrderDetails.backToDashboard")}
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
  placedAtText: {
    ...theme.typography.caption,
    color: theme.colors.primary,
    fontWeight: "600",
    marginTop: theme.spacing.sm,
  },
  lockedWarningText: {
    ...theme.typography.caption,
    color: theme.colors.warning,
    fontWeight: "600",
    marginTop: theme.spacing.xs,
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
  detailsBody: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
  },
  noticeText: {
    ...theme.typography.caption,
    color: theme.colors.warning,
    marginBottom: theme.spacing.sm,
  },
  detailPairRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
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
  quantityValueText: {
    ...theme.typography.body,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  pendingValueText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    fontWeight: "600",
  },
  savedAmountValueText: {
    ...theme.typography.body,
    color: theme.colors.success,
    fontWeight: "700",
  },
  pendingPriceValueText: {
    ...theme.typography.bodySmall,
    color: theme.colors.warning,
    fontWeight: "700",
  },
  unavailableValueText: {
    ...theme.typography.bodySmall,
    color: theme.colors.error,
    fontWeight: "700",
  },
  manualPriceActionBlock: {
    marginTop: theme.spacing.sm,
  },
  reviewRequiredNoteText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  itemsList: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  itemHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  itemNameBlock: {
    flex: 1,
    minWidth: 160,
  },
  itemBadgesGroup: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
  },
  itemNameText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  itemSecondaryNameText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  notesBlock: {
    marginTop: theme.spacing.sm,
    gap: theme.spacing.xxs,
  },
  notesValueText: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
  },
  reviewActionRow: {
    marginTop: theme.spacing.md,
  },
  reviewFormBox: {
    gap: theme.spacing.sm,
  },
  availabilityToggleRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
  },
  availabilityToggleSlot: {
    flex: 1,
    minWidth: 130,
  },
  reviewQtyFields: {
    gap: theme.spacing.xs,
  },
  unitHelperText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  unitChipsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
  },
  unitChip: {
    minHeight: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  unitChipSelected: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  unitChipText: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
    fontWeight: "600",
  },
  unitChipTextSelected: {
    color: theme.colors.onPrimary,
  },
  reviewButtonsGroup: {
    gap: theme.spacing.xs,
  },
  billSummaryBody: {
    gap: theme.spacing.xs,
  },
  billSubtotalText: {
    ...theme.typography.h2,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  billProgressText: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
    fontWeight: "600",
  },
  billAttentionBox: {
    marginTop: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.warning,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.xxs,
  },
  billAttentionHeading: {
    ...theme.typography.caption,
    color: theme.colors.warning,
    fontWeight: "700",
  },
  billAttentionRow: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
  },
  invoiceActionBlock: {
    marginTop: theme.spacing.sm,
  },
  invoiceConfirmBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.xs,
  },
  invoiceConfirmTitle: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  invoiceLineRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xxs,
  },
  invoiceLineLeft: {
    flex: 1,
    minWidth: 140,
  },
  readOnlyNoticeText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
});
