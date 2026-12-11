import React, { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  AppTextInput,
  Divider,
  EmptyState,
  ProductQuantityInput,
  ScreenContainer,
  StatusBadge,
} from "@/components";
import { useShoppingList, useTranslation } from "@/hooks";
import {
  getSavedListErrorKey,
  getShoppingListMutationErrorKey,
  type TranslationKey,
  type TranslationParams,
} from "@/localization";
import type { CustomerTabScreenProps } from "@/navigation";
import {
  resolveBilingualLabel,
  submitShoppingListOrder,
  type AuthenticatedCustomerContext,
  type OrderSubmissionResult,
  type TokenProvider,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";
import {
  MAX_SAVED_LIST_NAME_LENGTH,
  createInitialProductQuantityDraft,
  normalizeCustomerScope,
  normalizeStoreScope,
  removeKeyFromRecord,
  updateProductQuantityDraft,
  type ProductQuantityDraft,
  type ShoppingListItem,
} from "@/utils";

export type CustomerShoppingListNavigator = Pick<
  CustomerTabScreenProps<"CustomerShoppingList">["navigation"],
  "navigate"
>;

export interface CustomerShoppingListScreenProps {
  readonly navigation: CustomerShoppingListNavigator;
  readonly route?: CustomerTabScreenProps<"CustomerShoppingList">["route"];
  readonly expectedStoreId?: string;
  readonly customerId?: string | null;
  readonly authenticatedCustomer?: AuthenticatedCustomerContext;
  readonly tokenProvider?: TokenProvider;
  readonly onSubmitOrder?: (
    items: ReadonlyArray<ShoppingListItem>,
    options: {
      readonly expectedStoreId?: string;
      readonly authenticatedCustomer?: AuthenticatedCustomerContext;
      readonly tokenProvider?: TokenProvider;
      readonly idempotencyKey?: string;
    },
  ) => Promise<OrderSubmissionResult>;
  readonly initialReviewOpen?: boolean;
}

interface ItemFeedbackMessage {
  readonly key: TranslationKey;
  readonly params?: TranslationParams;
}

interface SendOrderFeedbackState {
  readonly kind: "submitted" | "api_pending" | "error";
  readonly titleKey?: TranslationKey;
  readonly messageKey: TranslationKey;
  readonly params?: TranslationParams;
}

/**
 * Phases 33–37 Customer Shopping List / Cart screen reading from ShoppingListContext.
 * Displays catalog items and custom product requests side by side, supports validated
 * quantity/unit editing, confirmed removal, saving/viewing wishlists, and the Phase 37
 * review-before-sending + confirmation workflow for sending lists to the shopkeeper.
 */
export function CustomerShoppingListScreen({
  navigation,
  expectedStoreId,
  customerId,
  authenticatedCustomer,
  tokenProvider,
  onSubmitOrder,
  initialReviewOpen = false,
}: CustomerShoppingListScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { language, t } = useTranslation();
  const shoppingList = useShoppingList();

  const [editingItemKey, setEditingItemKey] = useState<string | null>(null);
  const [confirmingRemoveKey, setConfirmingRemoveKey] = useState<string | null>(null);
  const [editDrafts, setEditDrafts] = useState<Readonly<Record<string, ProductQuantityDraft>>>({});
  const [editErrorByKey, setEditErrorByKey] = useState<Readonly<Record<string, TranslationKey>>>({});
  const [itemSuccessByKey, setItemSuccessByKey] = useState<
    Readonly<Record<string, ItemFeedbackMessage>>
  >({});
  const [listBanner, setListBanner] = useState<ItemFeedbackMessage | null>(null);
  const [savedListNameDraft, setSavedListNameDraft] = useState<string>("");
  const [saveListErrorKey, setSaveListErrorKey] = useState<TranslationKey | null>(null);
  const [saveListSuccessBanner, setSaveListSuccessBanner] =
    useState<ItemFeedbackMessage | null>(null);
  const [isSendReviewOpen, setIsSendReviewOpen] = useState<boolean>(initialReviewOpen);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState<boolean>(false);
  const [sendOrderFeedback, setSendOrderFeedback] =
    useState<SendOrderFeedbackState | null>(null);
  const isSubmittingOrderRef = useRef<boolean>(false);
  const activeIdempotencyKeyRef = useRef<string | null>(null);

  const scopedStoreId = expectedStoreId?.trim() || undefined;
  const scopedItems = shoppingList.getStoreItems(scopedStoreId, customerId);
  const distinctCount = scopedItems.length;
  const effectiveSaveStoreId =
    scopedStoreId || scopedItems[0]?.storeId || normalizeStoreScope(undefined);
  const scopedSavedCount =
    shoppingList.getSavedListCount?.(
      scopedStoreId,
      normalizeCustomerScope(customerId),
    ) ?? 0;

  const clearTemporaryItemState = (itemKey: string): void => {
    setEditDrafts((prev) => removeKeyFromRecord(prev, itemKey));
    setEditErrorByKey((prev) => removeKeyFromRecord(prev, itemKey));
    setEditingItemKey((current) => (current === itemKey ? null : current));
    setConfirmingRemoveKey((current) => (current === itemKey ? null : current));
  };

  const handleStartEdit = (item: ShoppingListItem): void => {
    setConfirmingRemoveKey(null);
    setListBanner(null);
    setEditingItemKey(item.key);
    setEditErrorByKey((prev) => removeKeyFromRecord(prev, item.key));
    setItemSuccessByKey((prev) => removeKeyFromRecord(prev, item.key));
    setEditDrafts((prev) => ({
      ...prev,
      [item.key]: {
        quantityText: item.quantityText ?? "",
        unitText: item.unitLabel ?? "",
        quantityTouched: false,
        unitTouched: false,
      },
    }));
  };

  const handleCancelEdit = (itemKey: string): void => {
    clearTemporaryItemState(itemKey);
  };

  const handleSaveEdit = (item: ShoppingListItem, displayProductName: string): void => {
    const draft = editDrafts[item.key] ?? createInitialProductQuantityDraft(item.unitLabel ?? "");
    const result = shoppingList.updateItemQuantity({
      key: item.key,
      expectedStoreId,
      quantityText: draft.quantityText,
      unitText: draft.unitText,
    });

    if (!result.ok) {
      setEditDrafts((prev) =>
        updateProductQuantityDraft(
          prev,
          item.key,
          { quantityTouched: true, unitTouched: true },
          item.unitLabel ?? "",
        ),
      );
      setEditErrorByKey((prev) => ({
        ...prev,
        [item.key]: getShoppingListMutationErrorKey(result.errorCode),
      }));
      return;
    }

    clearTemporaryItemState(item.key);
    const updatedQty = result.item.quantityText?.trim() ?? "";
    const updatedUnit = result.item.unitLabel?.trim() ?? "";
    const nextSuccessMessage: ItemFeedbackMessage =
      updatedQty && updatedUnit
        ? {
            key: "shoppingList.editRemove.updatedSuccess",
            params: {
              product: displayProductName,
              quantity: updatedQty,
              unit: updatedUnit,
            },
          }
        : {
            key: "customRequest.clearedOptionalSuccess",
            params: {
              product: displayProductName,
            },
          };
    setItemSuccessByKey((prev) => ({
      ...prev,
      [item.key]: nextSuccessMessage,
    }));
  };

  const handleRequestRemove = (itemKey: string): void => {
    setEditingItemKey(null);
    setListBanner(null);
    setConfirmingRemoveKey(itemKey);
  };

  const handleCancelRemove = (): void => {
    setConfirmingRemoveKey(null);
  };

  const handleConfirmRemove = (
    item: ShoppingListItem,
    displayProductName: string,
  ): void => {
    const result = shoppingList.removeItem({
      key: item.key,
      expectedStoreId,
    });

    clearTemporaryItemState(item.key);
    setItemSuccessByKey((prev) => removeKeyFromRecord(prev, item.key));

    if (result.ok) {
      setListBanner({
        key: "shoppingList.editRemove.removedSuccess",
        params: { product: displayProductName },
      });
    }
  };

  const handleSaveShoppingList = (): void => {
    if (!shoppingList.saveCurrentShoppingList) {
      return;
    }
    setSaveListErrorKey(null);
    setSaveListSuccessBanner(null);

    const result = shoppingList.saveCurrentShoppingList({
      name: savedListNameDraft,
      storeId: effectiveSaveStoreId,
      customerId: normalizeCustomerScope(customerId),
      language,
    });

    if (!result.ok) {
      setSaveListErrorKey(getSavedListErrorKey(result.errorCode));
      return;
    }

    setSavedListNameDraft("");
    setSaveListSuccessBanner({
      key: "savedLists.savedSuccess",
      params: {
        name: result.savedList.name,
        count: result.savedList.distinctItemCount,
      },
    });
  };

  const handleOpenSendReview = (): void => {
    setSendOrderFeedback(null);
    if (distinctCount === 0) {
      setSendOrderFeedback({
        kind: "error",
        messageKey: "sendOrder.emptyListError",
      });
      return;
    }
    setEditingItemKey(null);
    setConfirmingRemoveKey(null);
    activeIdempotencyKeyRef.current = `sk-ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setIsSendReviewOpen(true);
  };

  const handleCancelSendReview = (): void => {
    if (isSubmittingOrderRef.current) {
      return;
    }
    activeIdempotencyKeyRef.current = null;
    setIsSendReviewOpen(false);
  };

  const handleConfirmSendOrder = async (): Promise<void> => {
    if (isSubmittingOrderRef.current) {
      return;
    }
    if (distinctCount === 0) {
      setIsSendReviewOpen(false);
      setSendOrderFeedback({
        kind: "error",
        messageKey: "sendOrder.emptyListError",
      });
      return;
    }

    isSubmittingOrderRef.current = true;
    setIsSubmittingOrder(true);
    setSendOrderFeedback(null);

    try {
      const effectiveAuthContext: AuthenticatedCustomerContext | undefined =
        authenticatedCustomer ??
        (customerId !== undefined
          ? {
              isAuthenticated: Boolean(normalizeCustomerScope(customerId)),
              verifiedCustomerId: normalizeCustomerScope(customerId),
              verifiedStoreId: scopedStoreId ?? null,
            }
          : undefined);

      const submitRunner =
        onSubmitOrder ??
        ((submitItems, submitOpts) =>
          submitShoppingListOrder(submitItems, submitOpts));

      if (!activeIdempotencyKeyRef.current) {
        activeIdempotencyKeyRef.current = `sk-ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      }
      const result = await submitRunner(scopedItems, {
        expectedStoreId: effectiveSaveStoreId,
        authenticatedCustomer: effectiveAuthContext,
        tokenProvider,
        idempotencyKey: activeIdempotencyKeyRef.current,
      });

      if (result.status === "submitted") {
        activeIdempotencyKeyRef.current = null;
        setIsSendReviewOpen(false);
        setSendOrderFeedback({
          kind: "submitted",
          messageKey: "sendOrder.submittedSuccess",
          params: {
            orderNumber: result.orderNumber,
            count: result.submittedItemCount,
          },
        });
        return;
      }

      if (result.status === "unavailable" && result.reason === "api_not_implemented") {
        setSendOrderFeedback({
          kind: "api_pending",
          titleKey: "sendOrder.apiPendingTitle",
          messageKey: "sendOrder.apiPendingDesc",
        });
        return;
      }

      if (result.status === "unauthenticated") {
        setSendOrderFeedback({
          kind: "error",
          messageKey: "sendOrder.unauthenticatedError",
        });
        return;
      }

      if (result.status === "validation_error" && result.reason === "empty_list") {
        setIsSendReviewOpen(false);
        setSendOrderFeedback({
          kind: "error",
          messageKey: "sendOrder.emptyListError",
        });
        return;
      }

      if (
        result.status === "unavailable" &&
        (result.reason === "network" || result.reason === "timeout" || result.reason === "server")
      ) {
        setSendOrderFeedback({
          kind: "error",
          messageKey: "sendOrder.networkUnavailableError",
        });
        return;
      }

      setSendOrderFeedback({
        kind: "error",
        messageKey: "sendOrder.submissionFailedError",
        params: {
          reason: result.message,
        },
      });
    } catch (error) {
      setSendOrderFeedback({
        kind: "error",
        messageKey: "sendOrder.submissionFailedError",
        params: {
          reason: error instanceof Error ? error.message : "Unknown error",
        },
      });
    } finally {
      isSubmittingOrderRef.current = false;
      setIsSubmittingOrder(false);
    }
  };

  return (
    <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
      <View
        style={[
          styles.innerContainer,
          responsive.isTablet ? styles.innerContainerTablet : null,
        ]}
      >
        {/* Shopping List Header & Distinct Item Count */}
        <AppCard elevated style={styles.cardFull}>
          <View style={styles.badgeRow}>
            <StatusBadge label={t("shoppingList.headerBadge")} tone="info" size="sm" />
            <StatusBadge
              label={t("shoppingList.distinctCountBadge", { count: distinctCount })}
              tone={distinctCount > 0 ? "success" : "neutral"}
              size="sm"
            />
          </View>

          <Text style={styles.screenTitle}>{t("shoppingList.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("shoppingList.subtitle")}</Text>
          <Text style={styles.distinctCountText}>
            {t("shoppingList.distinctCountLabel", { count: distinctCount })}
          </Text>

          <Divider spacing="md" />

          <Text style={styles.policyNote}>{t("shoppingList.noPriceNotice")}</Text>

          <View style={styles.savedListsNavRow}>
            <AppButton
              label={
                scopedSavedCount > 0
                  ? t("savedLists.viewSavedListsButton", { count: scopedSavedCount })
                  : t("savedLists.viewSavedListsEmptyButton")
              }
              variant="outline"
              onPress={() => navigation.navigate("CustomerSavedLists")}
            />
          </View>
        </AppCard>

        {distinctCount > 0 ? (
          <AppCard style={styles.cardFull}>
            <Text style={styles.saveCardTitle}>{t("savedLists.saveSectionTitle")}</Text>
            <Text style={styles.saveCardSubtitle}>{t("savedLists.saveSectionDesc")}</Text>

            <View style={styles.saveInputGroup}>
              <AppTextInput
                label={t("savedLists.listNameLabel")}
                placeholder={t("savedLists.listNamePlaceholder")}
                accessibilityLabel={t("savedLists.listNameLabel")}
                maxLength={MAX_SAVED_LIST_NAME_LENGTH + 20}
                value={savedListNameDraft}
                onChangeText={(text) => {
                  setSaveListErrorKey(null);
                  setSaveListSuccessBanner(null);
                  setSavedListNameDraft(text);
                }}
              />
            </View>

            {saveListErrorKey ? (
              <View accessibilityLiveRegion="polite" style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{t(saveListErrorKey)}</Text>
              </View>
            ) : null}

            {saveListSuccessBanner ? (
              <View accessibilityLiveRegion="polite" style={styles.successBanner}>
                <Text style={styles.successBannerText}>
                  {t(saveListSuccessBanner.key, saveListSuccessBanner.params)}
                </Text>
              </View>
            ) : null}

            <View style={styles.saveButtonRow}>
              <AppButton
                label={t("savedLists.saveButton")}
                variant="primary"
                accessibilityLabel={t("savedLists.saveButtonA11y")}
                onPress={handleSaveShoppingList}
              />
            </View>
          </AppCard>
        ) : null}

        {listBanner ? (
          <View accessibilityLiveRegion="polite" style={styles.screenSuccessBanner}>
            <Text style={styles.screenSuccessBannerText}>
              {t(listBanner.key, listBanner.params)}
            </Text>
          </View>
        ) : null}

        {distinctCount === 0 ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("shoppingList.emptyBadge")}
              title={t("shoppingList.emptyTitle")}
              description={t("shoppingList.emptyDesc")}
              actionLabel={t("shoppingList.browseCatalogButton")}
              onAction={() => navigation.navigate("CustomerCatalogPlaceholder")}
            />
          </AppCard>
        ) : (
          <View style={styles.itemsSection}>
            <View
              style={[
                styles.itemsGrid,
                responsive.isTablet ? styles.itemsGridTablet : null,
              ]}
            >
              {scopedItems.map((item) => {
                const isCustomRequest = item.itemType === "CUSTOM_REQUEST";
                const displayName = isCustomRequest
                  ? { primary: item.customProductName, secondary: null }
                  : resolveBilingualLabel(item.nameEn, item.nameHi, language);
                const isEditing = editingItemKey === item.key;
                const isConfirmingRemove = confirmingRemoveKey === item.key;
                const editDraft =
                  editDrafts[item.key] ??
                  createInitialProductQuantityDraft(item.unitLabel ?? "");
                const editErrorKey = editErrorByKey[item.key];
                const itemSuccess = itemSuccessByKey[item.key];
                const hasQtyAndUnit =
                  Boolean(item.quantityText?.trim()) && Boolean(item.unitLabel?.trim());

                return (
                  <AppCard
                    key={item.key}
                    style={[
                      styles.itemCard,
                      responsive.isTablet ? styles.itemCardTablet : null,
                    ]}
                  >
                    <View style={styles.itemHeaderRow}>
                      <View style={styles.itemNameGroup}>
                        <View style={styles.itemTypeBadgeRow}>
                          <StatusBadge
                            label={
                              isCustomRequest
                                ? t("customRequest.itemBadge")
                                : t("customRequest.catalogBadge")
                            }
                            tone={isCustomRequest ? "warning" : "info"}
                            size="sm"
                          />
                        </View>
                        <Text style={styles.itemNamePrimary}>{displayName.primary}</Text>
                        {displayName.secondary ? (
                          <Text style={styles.itemNameSecondary}>
                            {displayName.secondary}
                          </Text>
                        ) : null}
                      </View>
                      <StatusBadge
                        label={
                          hasQtyAndUnit
                            ? `${item.quantityText!.trim()} ${item.unitLabel!.trim()}`
                            : t("customRequest.quantityNotSpecified")
                        }
                        tone={hasQtyAndUnit ? "success" : "neutral"}
                        size="sm"
                      />
                    </View>

                    <Divider spacing="sm" />

                    {isEditing ? (
                      <View style={styles.editPanel}>
                        <ProductQuantityInput
                          productName={displayName.primary}
                          quantityText={editDraft.quantityText}
                          unitText={editDraft.unitText}
                          quantityTouched={editDraft.quantityTouched}
                          unitTouched={editDraft.unitTouched}
                          onChangeQuantity={(quantityText) => {
                            setEditErrorByKey((prev) => removeKeyFromRecord(prev, item.key));
                            setEditDrafts((prev) =>
                              updateProductQuantityDraft(
                                prev,
                                item.key,
                                { quantityText },
                                item.unitLabel ?? "",
                              ),
                            );
                          }}
                          onChangeUnit={(unitText) => {
                            setEditErrorByKey((prev) => removeKeyFromRecord(prev, item.key));
                            setEditDrafts((prev) =>
                              updateProductQuantityDraft(
                                prev,
                                item.key,
                                { unitText },
                                item.unitLabel ?? "",
                              ),
                            );
                          }}
                        />

                        {editErrorKey ? (
                          <View accessibilityLiveRegion="polite" style={styles.errorBanner}>
                            <Text style={styles.errorBannerText}>{t(editErrorKey)}</Text>
                          </View>
                        ) : null}

                        <View style={styles.actionButtonsRow}>
                          <AppButton
                            label={t("shoppingList.editRemove.saveButton")}
                            variant="primary"
                            fullWidth={false}
                            style={styles.flexActionButton}
                            accessibilityLabel={t("shoppingList.editRemove.saveButtonA11y", {
                              product: displayName.primary,
                            })}
                            onPress={() => handleSaveEdit(item, displayName.primary)}
                          />
                          <AppButton
                            label={t("shoppingList.editRemove.cancelButton")}
                            variant="secondary"
                            fullWidth={false}
                            style={styles.flexActionButton}
                            accessibilityLabel={t("shoppingList.editRemove.cancelEditA11y", {
                              product: displayName.primary,
                            })}
                            onPress={() => handleCancelEdit(item.key)}
                          />
                        </View>
                      </View>
                    ) : (
                      <>
                        {hasQtyAndUnit ? (
                          <View style={styles.detailsRow}>
                            <View style={styles.detailField}>
                              <Text style={styles.detailLabel}>
                                {t("shoppingList.quantityFieldLabel")}
                              </Text>
                              <Text style={styles.detailValue}>{item.quantityText}</Text>
                            </View>
                            <View style={styles.detailField}>
                              <Text style={styles.detailLabel}>
                                {t("shoppingList.unitFieldLabel")}
                              </Text>
                              <Text style={styles.detailValue}>{item.unitLabel}</Text>
                            </View>
                          </View>
                        ) : (
                          <Text style={styles.notSpecifiedText}>
                            {t("customRequest.quantityNotSpecified")}
                          </Text>
                        )}

                        {isCustomRequest && item.notes ? (
                          <Text style={styles.customNoteText}>
                            {t("customRequest.noteDisplayLabel", { note: item.notes })}
                          </Text>
                        ) : null}

                        {itemSuccess ? (
                          <View accessibilityLiveRegion="polite" style={styles.successBanner}>
                            <Text style={styles.successBannerText}>
                              {t(itemSuccess.key, itemSuccess.params)}
                            </Text>
                          </View>
                        ) : null}

                        {isConfirmingRemove ? (
                          <View style={styles.confirmRemoveBox}>
                            <Text style={styles.confirmRemovePrompt}>
                              {t("shoppingList.editRemove.confirmRemovePrompt", {
                                product: displayName.primary,
                              })}
                            </Text>
                            <View style={styles.actionButtonsRow}>
                              <AppButton
                                label={t("shoppingList.editRemove.confirmRemoveButton")}
                                variant="danger"
                                fullWidth={false}
                                style={styles.flexActionButton}
                                accessibilityLabel={t("shoppingList.editRemove.confirmRemoveA11y", {
                                  product: displayName.primary,
                                })}
                                onPress={() => handleConfirmRemove(item, displayName.primary)}
                              />
                              <AppButton
                                label={t("shoppingList.editRemove.cancelButton")}
                                variant="secondary"
                                fullWidth={false}
                                style={styles.flexActionButton}
                                accessibilityLabel={t("shoppingList.editRemove.cancelRemoveA11y", {
                                  product: displayName.primary,
                                })}
                                onPress={handleCancelRemove}
                              />
                            </View>
                          </View>
                        ) : (
                          <View style={styles.actionButtonsRow}>
                            <AppButton
                              label={t("shoppingList.editRemove.editButton")}
                              variant="outline"
                              fullWidth={false}
                              style={styles.flexActionButton}
                              accessibilityLabel={t("shoppingList.editRemove.editButtonA11y", {
                                product: displayName.primary,
                              })}
                              onPress={() => handleStartEdit(item)}
                            />
                            <AppButton
                              label={t("shoppingList.editRemove.removeButton")}
                              variant="danger"
                              fullWidth={false}
                              style={styles.flexActionButton}
                              accessibilityLabel={t("shoppingList.editRemove.removeButtonA11y", {
                                product: displayName.primary,
                              })}
                              onPress={() => handleRequestRemove(item.key)}
                            />
                          </View>
                        )}
                      </>
                    )}
                  </AppCard>
                );
              })}
            </View>

            <AppCard style={styles.cardFull}>
              <Text style={styles.saveCardTitle}>{t("sendOrder.sectionTitle")}</Text>
              <Text style={styles.saveCardSubtitle}>{t("sendOrder.sectionSubtitle")}</Text>

              {sendOrderFeedback ? (
                <View
                  accessibilityLiveRegion="polite"
                  style={
                    sendOrderFeedback.kind === "submitted"
                      ? styles.successBanner
                      : sendOrderFeedback.kind === "api_pending"
                        ? styles.apiPendingBanner
                        : styles.errorBanner
                  }
                >
                  {sendOrderFeedback.kind === "api_pending" ? (
                    <View style={styles.apiPendingHeader}>
                      <StatusBadge
                        label={t("sendOrder.apiPendingBadge")}
                        tone="warning"
                        size="sm"
                      />
                      {sendOrderFeedback.titleKey ? (
                        <Text style={styles.apiPendingTitleText}>
                          {t(sendOrderFeedback.titleKey)}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                  <Text
                    style={
                      sendOrderFeedback.kind === "submitted"
                        ? styles.successBannerText
                        : sendOrderFeedback.kind === "api_pending"
                          ? styles.apiPendingBodyText
                          : styles.errorBannerText
                    }
                  >
                    {t(sendOrderFeedback.messageKey, sendOrderFeedback.params)}
                  </Text>
                </View>
              ) : null}

              {isSendReviewOpen ? (
                <View style={styles.reviewPanel}>
                  <Divider spacing="sm" />
                  <View style={styles.badgeRow}>
                    <StatusBadge label={t("sendOrder.reviewBadge")} tone="info" size="sm" />
                    <StatusBadge
                      label={t("shoppingList.distinctCountBadge", { count: distinctCount })}
                      tone="success"
                      size="sm"
                    />
                  </View>

                  <Text style={styles.reviewTitleText}>{t("sendOrder.reviewTitle")}</Text>
                  <Text style={styles.reviewDescText}>{t("sendOrder.reviewDesc")}</Text>
                  <Text style={styles.reviewTotalText}>
                    {t("sendOrder.reviewTotalItems", { count: distinctCount })}
                  </Text>

                  <View style={styles.reviewItemsList}>
                    {scopedItems.map((reviewItem) => {
                      const isCustom = reviewItem.itemType === "CUSTOM_REQUEST";
                      const reviewDisplay = isCustom
                        ? { primary: reviewItem.customProductName, secondary: null }
                        : resolveBilingualLabel(reviewItem.nameEn, reviewItem.nameHi, language);
                      const hasQty =
                        Boolean(reviewItem.quantityText?.trim()) &&
                        Boolean(reviewItem.unitLabel?.trim());

                      return (
                        <View key={`review-${reviewItem.key}`} style={styles.reviewItemRow}>
                          <View style={styles.reviewItemHeader}>
                            <StatusBadge
                              label={
                                isCustom
                                  ? t("customRequest.itemBadge")
                                  : t("customRequest.catalogBadge")
                              }
                              tone={isCustom ? "warning" : "info"}
                              size="sm"
                            />
                            <Text style={styles.reviewItemQtyText}>
                              {hasQty
                                ? `${reviewItem.quantityText!.trim()} ${reviewItem.unitLabel!.trim()}`
                                : t("customRequest.quantityNotSpecified")}
                            </Text>
                          </View>
                          <Text style={styles.reviewItemName}>{reviewDisplay.primary}</Text>
                          {reviewDisplay.secondary ? (
                            <Text style={styles.reviewItemSecondary}>
                              {reviewDisplay.secondary}
                            </Text>
                          ) : null}
                          {isCustom && reviewItem.notes ? (
                            <Text style={styles.reviewItemNote}>
                              {t("customRequest.noteDisplayLabel", { note: reviewItem.notes })}
                            </Text>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>

                  <Text style={styles.reviewNoPriceNotice}>
                    {t("sendOrder.reviewNoPriceNotice")}
                  </Text>

                  <View style={styles.actionButtonsRow}>
                    <AppButton
                      label={
                        isSubmittingOrder
                          ? t("sendOrder.sendingButton")
                          : t("sendOrder.confirmSendButton")
                      }
                      variant="primary"
                      fullWidth={false}
                      style={styles.flexActionButton}
                      loading={isSubmittingOrder}
                      disabled={isSubmittingOrder || distinctCount === 0}
                      accessibilityLabel={t("sendOrder.confirmSendA11y")}
                      onPress={() => {
                        void handleConfirmSendOrder();
                      }}
                    />
                    <AppButton
                      label={t("sendOrder.cancelReviewButton")}
                      variant="secondary"
                      fullWidth={false}
                      style={styles.flexActionButton}
                      disabled={isSubmittingOrder}
                      accessibilityLabel={t("sendOrder.cancelReviewA11y")}
                      onPress={handleCancelSendReview}
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.saveButtonRow}>
                  <AppButton
                    label={t("sendOrder.sendButton")}
                    variant="primary"
                    disabled={distinctCount === 0 || isSubmittingOrder}
                    accessibilityLabel={t("sendOrder.sendButtonA11y")}
                    onPress={handleOpenSendReview}
                  />
                </View>
              )}
            </AppCard>

            <AppCard style={styles.cardFull}>
              <Text style={styles.phaseNoteText}>{t("shoppingList.phaseNote")}</Text>
            </AppCard>

            <AppButton
              label={t("shoppingList.addMoreButton")}
              variant="outline"
              onPress={() => navigation.navigate("CustomerCatalogPlaceholder")}
            />
          </View>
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
  distinctCountText: {
    ...theme.typography.label,
    color: theme.colors.primary,
    marginTop: theme.spacing.sm,
  },
  policyNote: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  screenSuccessBanner: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.successBackground,
    borderWidth: 1,
    borderColor: theme.colors.primaryBorder,
  },
  screenSuccessBannerText: {
    ...theme.typography.bodySmall,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  itemsSection: {
    width: "100%",
    gap: theme.spacing.md,
  },
  itemsGrid: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  itemsGridTablet: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  itemCard: {
    width: "100%",
  },
  itemCardTablet: {
    width: "48%",
  },
  itemHeaderRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  itemNameGroup: {
    flex: 1,
    minWidth: 160,
    gap: theme.spacing.xxs,
  },
  itemNamePrimary: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  itemNameSecondary: {
    ...theme.typography.bodySmall,
    color: theme.colors.secondary,
  },
  detailsRow: {
    flexDirection: "row",
    gap: theme.spacing.lg,
    flexWrap: "wrap",
  },
  detailField: {
    minWidth: 96,
    gap: theme.spacing.xxs,
  },
  detailLabel: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  detailValue: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "600",
  },
  editPanel: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  actionButtonsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.md,
  },
  flexActionButton: {
    flex: 1,
    minWidth: 120,
  },
  confirmRemoveBox: {
    marginTop: theme.spacing.md,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.errorBackground,
    gap: theme.spacing.xs,
  },
  confirmRemovePrompt: {
    ...theme.typography.bodySmall,
    color: theme.colors.errorText,
    fontWeight: "600",
  },
  successBanner: {
    marginTop: theme.spacing.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.successBackground,
  },
  successBannerText: {
    ...theme.typography.caption,
    color: theme.colors.successText,
    fontWeight: "600",
  },
  errorBanner: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.errorBackground,
  },
  errorBannerText: {
    ...theme.typography.caption,
    color: theme.colors.errorText,
    fontWeight: "600",
  },
  phaseNoteText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  itemTypeBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: theme.spacing.xxs,
  },
  notSpecifiedText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textMuted,
    fontStyle: "italic",
  },
  customNoteText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xs,
  },
  savedListsNavRow: {
    marginTop: theme.spacing.md,
  },
  saveCardTitle: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  saveCardSubtitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  saveInputGroup: {
    marginTop: theme.spacing.sm,
  },
  saveButtonRow: {
    marginTop: theme.spacing.sm,
  },
  apiPendingBanner: {
    marginTop: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.warningBackground,
    gap: theme.spacing.xxs,
  },
  apiPendingHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.xs,
    flexWrap: "wrap",
  },
  apiPendingTitleText: {
    ...theme.typography.label,
    color: theme.colors.warningText,
    fontWeight: "700",
  },
  apiPendingBodyText: {
    ...theme.typography.caption,
    color: theme.colors.warningText,
  },
  reviewPanel: {
    width: "100%",
    marginTop: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  reviewTitleText: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  reviewDescText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
  },
  reviewTotalText: {
    ...theme.typography.label,
    color: theme.colors.primary,
    marginTop: theme.spacing.xxs,
  },
  reviewItemsList: {
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  reviewItemRow: {
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    gap: theme.spacing.xxs,
  },
  reviewItemHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  reviewItemQtyText: {
    ...theme.typography.bodySmall,
    color: theme.colors.secondary,
    fontWeight: "600",
  },
  reviewItemName: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "600",
  },
  reviewItemSecondary: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  reviewItemNote: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
    fontStyle: "italic",
  },
  reviewNoPriceNotice: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
    marginTop: theme.spacing.xs,
  },
  footerActions: {
    marginTop: theme.spacing.xs,
  },
});
