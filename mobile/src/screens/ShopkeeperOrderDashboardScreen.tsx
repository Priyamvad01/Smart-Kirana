import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  Divider,
  EmptyState,
  ErrorState,
  LoadingIndicator,
  NotificationPermissionBanner,
  ScreenContainer,
  StatusBadge,
  UnreadNotificationBadge,
} from "@/components";
import { useNotificationCenterOptional } from "@/contexts";
import { useTranslation } from "@/hooks";
import type { ShopkeeperTabScreenProps } from "@/navigation";
import {
  formatOrderTimestampLabel,
  indexUnreadOrderNotifications,
  loadShopkeeperNotifications,
  loadShopkeeperOrders,
  markAllShopkeeperNotificationsRead,
  markShopkeeperNotificationRead,
  mergePaginatedShopkeeperOrders,
  type MarkAllShopkeeperNotificationsReadResult,
  type MarkShopkeeperNotificationReadResult,
  type ShopkeeperNotificationsLoadResult,
  type ShopkeeperOrdersLoadResult,
} from "@/services";
import { theme, useResponsiveLayout } from "@/theme";

export type ShopkeeperOrdersNavigator = Pick<
  ShopkeeperTabScreenProps<"ShopkeeperOrdersPlaceholder">["navigation"],
  "navigate" | "getParent"
>;

export type ShopkeeperOrderFilterMode = "all" | "unread";

export interface ShopkeeperOrderDashboardScreenProps {
  readonly navigation: ShopkeeperOrdersNavigator;
  readonly route?: ShopkeeperTabScreenProps<"ShopkeeperOrdersPlaceholder">["route"];
  readonly expectedStoreId?: string;
  readonly loadOrders?: (options: {
    readonly page: number;
    readonly signal?: AbortSignal;
  }) => Promise<ShopkeeperOrdersLoadResult>;
  readonly loadNotifications?: (options: {
    readonly page: number;
    readonly unreadOnly: boolean;
    readonly signal?: AbortSignal;
  }) => Promise<ShopkeeperNotificationsLoadResult>;
  readonly markNotificationRead?: (options: {
    readonly notificationId: string;
    readonly signal?: AbortSignal;
  }) => Promise<MarkShopkeeperNotificationReadResult>;
  readonly markAllNotificationsRead?: (options: {
    readonly signal?: AbortSignal;
  }) => Promise<MarkAllShopkeeperNotificationsReadResult>;
  readonly initialState?: ShopkeeperOrdersLoadResult;
  readonly initialNotificationsState?: ShopkeeperNotificationsLoadResult;
}

interface NotificationActionBanner {
  readonly tone: "success" | "error";
  readonly message: string;
}

/**
 * Phase 40 & Phase 41 Shopkeeper Order Dashboard screen.
 * Displays store-scoped customer orders newest-first alongside backend NEW_ORDER
 * notification unread indicators, unread filter, per-order Mark as Read, and Mark All as Read.
 */
export function ShopkeeperOrderDashboardScreen({
  navigation,
  expectedStoreId,
  loadOrders,
  loadNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  initialState,
  initialNotificationsState,
}: ShopkeeperOrderDashboardScreenProps): React.JSX.Element {
  const responsive = useResponsiveLayout();
  const { t } = useTranslation();
  const notificationCenter = useNotificationCenterOptional();

  const [ordersState, setOrdersState] = useState<ShopkeeperOrdersLoadResult | null>(
    initialState ?? null,
  );
  const [notificationsState, setNotificationsState] =
    useState<ShopkeeperNotificationsLoadResult | null>(initialNotificationsState ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(initialState === undefined);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [orderFilterMode, setOrderFilterMode] =
    useState<ShopkeeperOrderFilterMode>("all");
  const [markingIds, setMarkingIds] = useState<Readonly<Record<string, boolean>>>({});
  const [isMarkingAllRead, setIsMarkingAllRead] = useState<boolean>(false);
  const [actionBanner, setActionBanner] = useState<NotificationActionBanner | null>(null);

  const inFlightRef = useRef<boolean>(false);
  const markingIdsRef = useRef<Set<string>>(new Set());
  const markingAllRef = useRef<boolean>(false);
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
        setActionBanner(null);
      }

      try {
        const ordersPromise = loadOrders
          ? loadOrders({ page, signal })
          : loadShopkeeperOrders({
              page,
              expectedStoreId,
              signal,
            });

        const notificationsPromise = append
          ? null
          : loadNotifications
            ? loadNotifications({ page: 1, unreadOnly: true, signal })
            : loadShopkeeperNotifications({
                page: 1,
                unreadOnly: true,
                expectedStoreId,
                signal,
              });

        const [ordersResult, notificationsResult] = await Promise.all([
          ordersPromise,
          notificationsPromise ?? Promise.resolve(null),
        ]);

        if (signal?.aborted) {
          return;
        }

        if (append && ordersResult.status === "ready") {
          setOrdersState((prev) => {
            if (prev?.status === "ready") {
              return {
                ...ordersResult,
                orders: mergePaginatedShopkeeperOrders(prev.orders, ordersResult.orders),
              };
            }
            return ordersResult;
          });
        } else {
          setOrdersState(ordersResult);
        }

        if (notificationsResult !== null) {
          setNotificationsState(notificationsResult);
          if (notificationsResult.status === "ready") {
            notificationCenter?.setUnreadCountFromServer({
              role: "SHOPKEEPER",
              storeId: notificationsResult.storeId,
              unreadCount: notificationsResult.unreadCount,
            });
          }
        }
      } finally {
        inFlightRef.current = false;
        if (!signal?.aborted) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [expectedStoreId, loadNotifications, loadOrders, notificationCenter],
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

  const handleRefresh = (): void => {
    if (inFlightRef.current || isLoading || isLoadingMore) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(1, false, controller.signal);
  };

  const handleLoadMore = (): void => {
    if (
      inFlightRef.current ||
      isLoading ||
      isLoadingMore ||
      ordersState?.status !== "ready" ||
      !ordersState.meta.has_next
    ) {
      return;
    }
    const controller = new AbortController();
    activeControllerRef.current = controller;
    void runLoad(ordersState.meta.page + 1, true, controller.signal);
  };

  const handleMarkOrderNotificationRead = async (
    notificationId: string,
    orderNumber: string,
  ): Promise<void> => {
    if (markingIdsRef.current.has(notificationId) || markingAllRef.current) {
      return;
    }
    markingIdsRef.current.add(notificationId);
    setMarkingIds((prev) => ({ ...prev, [notificationId]: true }));
    setActionBanner(null);

    try {
      const result = markNotificationRead
        ? await markNotificationRead({ notificationId })
        : await markShopkeeperNotificationRead({
            notificationId,
            expectedStoreId,
          });

      if (result.status === "updated") {
        if (activeStoreId) {
          notificationCenter?.setUnreadCountFromServer({
            role: "SHOPKEEPER",
            storeId: activeStoreId,
            unreadCount: result.unreadCount,
          });
        }
        setNotificationsState((prev) => {
          if (prev?.status !== "ready") {
            return prev;
          }
          const updatedList = prev.notifications.map((entry) =>
            entry.notification_id === result.notificationId
              ? { ...entry, is_read: result.isRead, read_at: result.readAt }
              : entry,
          );
          return {
            ...prev,
            unreadCount: result.unreadCount,
            notifications: updatedList,
          };
        });
        setActionBanner({
          tone: "success",
          message: t("shopkeeperOrders.unread.markOneSuccess", { orderNumber }),
        });
      } else {
        setActionBanner({
          tone: "error",
          message: result.message || t("shopkeeperOrders.unread.markReadError"),
        });
      }
    } finally {
      markingIdsRef.current.delete(notificationId);
      setMarkingIds((prev) => {
        const next = { ...prev };
        delete next[notificationId];
        return next;
      });
    }
  };

  const handleMarkAllRead = async (): Promise<void> => {
    if (markingAllRef.current || isLoading) {
      return;
    }
    markingAllRef.current = true;
    setIsMarkingAllRead(true);
    setActionBanner(null);

    try {
      const result = markAllNotificationsRead
        ? await markAllNotificationsRead({})
        : await markAllShopkeeperNotificationsRead({ expectedStoreId });

      if (result.status === "updated") {
        if (activeStoreId) {
          notificationCenter?.setUnreadCountFromServer({
            role: "SHOPKEEPER",
            storeId: activeStoreId,
            unreadCount: result.unreadCount,
          });
        }
        setNotificationsState((prev) => {
          if (prev?.status !== "ready") {
            return prev;
          }
          return {
            ...prev,
            unreadCount: result.unreadCount,
            notifications: prev.notifications.map((entry) => ({
              ...entry,
              is_read: true,
            })),
          };
        });
        setActionBanner({
          tone: "success",
          message: t("shopkeeperOrders.unread.markAllSuccess", {
            count: result.markedCount,
          }),
        });
      } else {
        setActionBanner({
          tone: "error",
          message: result.message || t("shopkeeperOrders.unread.markReadError"),
        });
      }
    } finally {
      markingAllRef.current = false;
      setIsMarkingAllRead(false);
    }
  };

  const totalCount =
    ordersState?.status === "ready" || ordersState?.status === "empty"
      ? ordersState.meta.total_items
      : 0;
  const loadedOrders = ordersState?.status === "ready" ? ordersState.orders : [];
  const activeStoreId =
    expectedStoreId ?? (ordersState?.status === "ready" ? ordersState.storeId : null);

  const unreadNotificationByOrderId = useMemo(
    () =>
      notificationsState?.status === "ready"
        ? indexUnreadOrderNotifications(notificationsState.notifications, activeStoreId)
        : new Map(),
    [activeStoreId, notificationsState],
  );

  const rawUnreadCount =
    notificationsState?.status === "ready" ? notificationsState.unreadCount : null;
  const unreadCount =
    activeStoreId &&
    notificationCenter?.activeRole === "SHOPKEEPER" &&
    notificationCenter.activeStoreId === activeStoreId
      ? notificationCenter.unreadCount
      : rawUnreadCount;

  const shownOrders = useMemo(
    () =>
      orderFilterMode === "unread"
        ? loadedOrders.filter((order) => unreadNotificationByOrderId.has(order.order_id))
        : loadedOrders,
    [loadedOrders, orderFilterMode, unreadNotificationByOrderId],
  );

  const hasMore =
    ordersState?.status === "ready" &&
    ordersState.meta.has_next &&
    orderFilterMode === "all";
  const canGoBackToLaunch = Boolean(navigation.getParent()?.canGoBack());
  const showNotificationControls =
    notificationsState !== null &&
    (ordersState?.status === "ready" || ordersState?.status === "empty");

  return (
    <ScreenContainer scrollable edges={[]} contentContainerStyle={styles.screenContent}>
      <View
        style={[
          styles.innerContainer,
          responsive.isTablet ? styles.innerContainerTablet : null,
        ]}
      >
        {/* Shopkeeper Dashboard Header */}
        <AppCard elevated style={styles.cardFull}>
          <View style={styles.badgeRow}>
            <StatusBadge label={t("shopkeeperOrders.headerBadge")} tone="info" size="sm" />
            <View style={styles.headerBadgesRight}>
              {unreadCount !== null ? (
                <StatusBadge
                  label={
                    unreadCount > 0
                      ? t("shopkeeperOrders.unread.unreadCountBadge", {
                          count: unreadCount,
                        })
                      : t("shopkeeperOrders.unread.allReadBadge")
                  }
                  tone={unreadCount > 0 ? "warning" : "success"}
                  size="sm"
                />
              ) : null}
              {ordersState?.status === "ready" || ordersState?.status === "empty" ? (
                <StatusBadge
                  label={t("shopkeeperOrders.totalOrdersBadge", { count: totalCount })}
                  tone={totalCount > 0 ? "success" : "neutral"}
                  size="sm"
                />
              ) : null}
            </View>
          </View>

          <Text style={styles.screenTitle}>{t("shopkeeperOrders.title")}</Text>
          <Text style={styles.screenSubtitle}>{t("shopkeeperOrders.subtitle")}</Text>

          {ordersState?.status === "ready" ? (
            <Text style={styles.summaryCountText}>
              {t("shopkeeperOrders.showingSummary", {
                shown: shownOrders.length,
                total: totalCount,
              })}
            </Text>
          ) : null}

          {showNotificationControls && notificationsState?.status === "unavailable" ? (
            <Text style={styles.notificationWarningText}>
              {t("shopkeeperOrders.unread.notificationsSyncWarning")}
            </Text>
          ) : null}

          {actionBanner ? (
            <View
              style={[
                styles.actionBanner,
                actionBanner.tone === "success"
                  ? styles.actionBannerSuccess
                  : styles.actionBannerError,
              ]}
            >
              <Text
                style={
                  actionBanner.tone === "success"
                    ? styles.actionBannerSuccessText
                    : styles.actionBannerErrorText
                }
              >
                {actionBanner.message}
              </Text>
            </View>
          ) : null}

          <Divider spacing="md" />

          <View style={styles.headerActionsGroup}>
            <UnreadNotificationBadge
              testID="shopkeeper-notifications-badge"
              unreadCount={unreadCount ?? 0}
              onPress={() =>
                navigation.navigate("ShopkeeperNotifications", {
                  expectedStoreId: activeStoreId ?? expectedStoreId,
                })
              }
            />

            <AppButton
              label={t("shopkeeperOrders.refreshAction")}
              variant="outline"
              loading={isLoading}
              disabled={isLoading || isLoadingMore || isMarkingAllRead}
              accessibilityLabel={t("shopkeeperOrders.refreshA11y")}
              onPress={handleRefresh}
            />

            <AppButton
              label={t("udhaar.shopkeeper.navButton")}
              variant="secondary"
              accessibilityLabel={t("udhaar.shopkeeper.navA11y")}
              onPress={() =>
                navigation.navigate("ShopkeeperUdhaar", {
                  expectedStoreId: activeStoreId ?? expectedStoreId,
                })
              }
            />

            <AppButton
              label={t("paymentHistory.shopkeeper.navButton")}
              variant="outline"
              accessibilityLabel={t("paymentHistory.shopkeeper.navA11y")}
              onPress={() =>
                navigation.navigate("ShopkeeperPaymentHistory", {
                  expectedStoreId: activeStoreId ?? expectedStoreId,
                })
              }
            />

            <AppButton
              label={t("walkinBilling.dashboard.navButton")}
              variant="secondary"
              accessibilityLabel={t("walkinBilling.dashboard.navA11y")}
              onPress={() => navigation.navigate("ShopkeeperBillingPlaceholder")}
            />

            {(ordersState?.status === "ready" || ordersState?.status === "empty") &&
            activeStoreId ? (
              <NotificationPermissionBanner
                role="SHOPKEEPER"
                userId={
                  (notificationsState?.status === "ready"
                    ? notificationsState.notifications[0]?.recipient_user_id
                    : undefined) ?? `shopkeeper:${activeStoreId}`
                }
                storeId={activeStoreId}
              />
            ) : null}

            {unreadCount !== null && unreadCount > 0 ? (
              <AppButton
                label={
                  isMarkingAllRead
                    ? t("shopkeeperOrders.unread.markingAllReadButton")
                    : t("shopkeeperOrders.unread.markAllReadButton")
                }
                variant="secondary"
                loading={isMarkingAllRead}
                disabled={isLoading || isLoadingMore || isMarkingAllRead}
                accessibilityLabel={t("shopkeeperOrders.unread.markAllReadA11y")}
                onPress={() => {
                  void handleMarkAllRead();
                }}
              />
            ) : null}

            {unreadCount !== null && ordersState?.status === "ready" ? (
              <View style={styles.filterRow}>
                <View style={styles.filterButtonSlot}>
                  <AppButton
                    label={t("shopkeeperOrders.unread.filterAllButton", {
                      count: totalCount,
                    })}
                    variant={orderFilterMode === "all" ? "primary" : "outline"}
                    onPress={() => setOrderFilterMode("all")}
                  />
                </View>
                <View style={styles.filterButtonSlot}>
                  <AppButton
                    label={t("shopkeeperOrders.unread.filterUnreadButton", {
                      count: unreadCount,
                    })}
                    variant={orderFilterMode === "unread" ? "primary" : "outline"}
                    onPress={() => setOrderFilterMode("unread")}
                  />
                </View>
              </View>
            ) : null}
          </View>
        </AppCard>

        {/* Dashboard State Body */}
        {isLoading && ordersState === null ? (
          <AppCard style={styles.cardFull}>
            <LoadingIndicator size="small" message={t("shopkeeperOrders.loadingMessage")} />
          </AppCard>
        ) : ordersState?.status === "unauthenticated" ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("shopkeeperOrders.signInRequiredBadge")}
              title={t("shopkeeperOrders.signInRequiredTitle")}
              description={t("shopkeeperOrders.signInRequiredDesc")}
              actionLabel={t("common.checkAgain")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : ordersState?.status === "unavailable" ? (
          <AppCard style={styles.cardFull}>
            <ErrorState
              title={t("shopkeeperOrders.errorTitle")}
              message={ordersState.message}
              retryLabel={t("common.retry")}
              retrying={isLoading}
              onRetry={handleRefresh}
            />
          </AppCard>
        ) : ordersState?.status === "empty" || loadedOrders.length === 0 ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("shopkeeperOrders.emptyBadge")}
              title={t("shopkeeperOrders.emptyTitle")}
              description={t("shopkeeperOrders.emptyDesc")}
              actionLabel={t("shopkeeperOrders.refreshAction")}
              onAction={handleRefresh}
            />
          </AppCard>
        ) : orderFilterMode === "unread" && shownOrders.length === 0 ? (
          <AppCard style={styles.cardFull}>
            <EmptyState
              badge={t("shopkeeperOrders.unread.unreadEmptyBadge")}
              title={t("shopkeeperOrders.unread.unreadEmptyTitle")}
              description={t("shopkeeperOrders.unread.unreadEmptyDesc")}
              actionLabel={t("shopkeeperOrders.unread.showAllOrdersButton")}
              onAction={() => setOrderFilterMode("all")}
            />
          </AppCard>
        ) : (
          <View style={styles.ordersSection}>
            <View
              style={[
                styles.ordersGrid,
                responsive.isTablet ? styles.ordersGridTablet : null,
              ]}
            >
              {shownOrders.map((order) => {
                const unreadNotification = unreadNotificationByOrderId.get(order.order_id);
                const isUnread = unreadNotification !== undefined;
                const isMarkingThis = unreadNotification
                  ? Boolean(markingIds[unreadNotification.notification_id])
                  : false;

                return (
                  <AppCard
                    key={order.order_id}
                    style={[
                      styles.orderCard,
                      isUnread ? styles.orderCardUnread : null,
                      responsive.isTablet ? styles.orderCardTablet : null,
                    ]}
                  >
                    <View style={styles.orderHeaderRow}>
                      <View style={styles.orderTitleGroup}>
                        <Text style={styles.orderNumberText}>{order.order_number}</Text>
                        {isUnread ? (
                          <StatusBadge
                            label={t("shopkeeperOrders.unread.newOrderBadge")}
                            tone="warning"
                            size="sm"
                          />
                        ) : null}
                      </View>
                      <StatusBadge
                        label={t("shopkeeperOrders.itemCountLabel", {
                          count: order.item_count,
                        })}
                        tone="info"
                        size="sm"
                      />
                    </View>

                    <Divider spacing="sm" />

                    <Text style={styles.customerNameText}>
                      {t("shopkeeperOrders.customerLabel", {
                        name: order.customer_display_name,
                      })}
                    </Text>
                    <Text style={styles.timestampText}>
                      {t("shopkeeperOrders.placedAtLabel", {
                        date: formatOrderTimestampLabel(order.created_at),
                      })}
                    </Text>

                    <View style={styles.orderActionsGroup}>
                      {unreadNotification ? (
                        <AppButton
                          label={
                            isMarkingThis
                              ? t("shopkeeperOrders.unread.markingAsReadButton")
                              : t("shopkeeperOrders.unread.markAsReadButton")
                          }
                          variant="outline"
                          loading={isMarkingThis}
                          disabled={isMarkingThis || isMarkingAllRead}
                          accessibilityLabel={t("shopkeeperOrders.unread.markAsReadA11y", {
                            orderNumber: order.order_number,
                          })}
                          onPress={() => {
                            void handleMarkOrderNotificationRead(
                              unreadNotification.notification_id,
                              order.order_number,
                            );
                          }}
                        />
                      ) : null}

                      <AppButton
                        label={t("shopkeeperOrders.openOrderButton")}
                        variant="primary"
                        accessibilityLabel={t("shopkeeperOrders.openOrderA11y", {
                          orderNumber: order.order_number,
                        })}
                        onPress={() =>
                          navigation.navigate("ShopkeeperOrderDetails", {
                            orderId: order.order_id,
                            orderNumber: order.order_number,
                            expectedStoreId: order.store_id,
                          })
                        }
                      />
                    </View>
                  </AppCard>
                );
              })}
            </View>

            {isLoadingMore ? (
              <AppCard style={styles.cardFull}>
                <LoadingIndicator
                  size="small"
                  message={t("shopkeeperOrders.loadingMoreMessage")}
                />
              </AppCard>
            ) : null}

            {hasMore ? (
              <AppButton
                label={t("shopkeeperOrders.loadMoreButton")}
                variant="secondary"
                loading={isLoadingMore}
                disabled={isLoading || isLoadingMore}
                onPress={handleLoadMore}
              />
            ) : null}

            <AppCard style={styles.cardFull}>
              <Text style={styles.phaseNoteText}>{t("shopkeeperOrders.phaseNote")}</Text>
            </AppCard>
          </View>
        )}

        <View style={styles.footerActions}>
          <AppButton
            label={t("shopkeeperProducts.navButton")}
            variant="primary"
            accessibilityLabel={t("shopkeeperProducts.navButtonA11y")}
            onPress={() =>
              navigation.navigate("ShopkeeperProducts", {
                expectedStoreId: expectedStoreId ?? (activeStoreId || undefined),
              })
            }
          />
          <AppButton
            label={t("placeholders.shopkeeperSwitchBilling")}
            variant="secondary"
            onPress={() => navigation.navigate("ShopkeeperBillingPlaceholder")}
          />
          {canGoBackToLaunch ? (
            <AppButton
              label={t("common.backToLaunch")}
              variant="outline"
              onPress={() => navigation.getParent()?.goBack()}
            />
          ) : null}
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
  headerBadgesRight: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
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
  summaryCountText: {
    ...theme.typography.caption,
    color: theme.colors.primary,
    fontWeight: "600",
    marginTop: theme.spacing.sm,
  },
  notificationWarningText: {
    ...theme.typography.caption,
    color: theme.colors.warning,
    marginTop: theme.spacing.xs,
  },
  actionBanner: {
    marginTop: theme.spacing.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    borderWidth: 1,
  },
  actionBannerSuccess: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.success,
  },
  actionBannerError: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.error,
  },
  actionBannerSuccessText: {
    ...theme.typography.caption,
    color: theme.colors.success,
    fontWeight: "600",
  },
  actionBannerErrorText: {
    ...theme.typography.caption,
    color: theme.colors.error,
    fontWeight: "600",
  },
  headerActionsGroup: {
    gap: theme.spacing.sm,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
  },
  filterButtonSlot: {
    flex: 1,
    minWidth: 132,
  },
  ordersSection: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  ordersGrid: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  ordersGridTablet: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.md,
  },
  orderCard: {
    width: "100%",
  },
  orderCardUnread: {
    borderColor: theme.colors.warning,
    borderWidth: 1.5,
  },
  orderCardTablet: {
    width: "48%",
  },
  orderHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  orderTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing.xs,
  },
  orderNumberText: {
    ...theme.typography.h3,
    color: theme.colors.primary,
  },
  customerNameText: {
    ...theme.typography.body,
    color: theme.colors.text,
    fontWeight: "600",
  },
  timestampText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  orderActionsGroup: {
    marginTop: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  phaseNoteText: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  footerActions: {
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
});
