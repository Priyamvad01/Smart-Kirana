import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { AppButton } from "@/components/AppButton";
import { AppCard } from "@/components/AppCard";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { ScreenContainer } from "@/components/ScreenContainer";
import { StatusBadge, type StatusTone } from "@/components/StatusBadge";
import { useNotificationCenterOptional } from "@/contexts";
import { useTranslation } from "@/hooks";
import {
  DEFAULT_NOTIFICATION_CENTER_PAGE_SIZE,
  loadNotificationsList,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from "@/services/notificationsCenterService";
import type { TokenProvider } from "@/services/tokenProvider";
import { theme } from "@/theme";
import type { PaginationMeta, UserRole } from "@/types";
import type { ResolvedNotificationNavigationTarget } from "@/utils/fcmNotifications";
import {
  formatUnreadBadgeCount,
  mapNotificationCenterItemToTarget,
  mergePaginatedNotifications,
  resolveNotificationLocalizedCopy,
  type NotificationCenterItem,
  type NotificationReadFilter,
} from "@/utils/notificationCenter";

export interface NotificationCenterViewProps {
  readonly role: UserRole;
  readonly expectedStoreId?: string;
  readonly onNavigateTarget: (
    target: ResolvedNotificationNavigationTarget,
    item: NotificationCenterItem,
  ) => void;
  readonly loadListFn?: typeof loadNotificationsList;
  readonly markReadFn?: typeof markNotificationAsRead;
  readonly markAllReadFn?: typeof markAllNotificationsAsRead;
  readonly tokenProvider?: TokenProvider;
}

export function resolveNotificationEventBadgeTone(
  notificationType: NotificationCenterItem["notification_type"],
): StatusTone {
  switch (notificationType) {
    case "NEW_ORDER":
      return "warning";
    case "INVOICE_GENERATED":
      return "info";
    case "PAYMENT_RECORDED":
      return "success";
    default:
      return "neutral";
  }
}

export function resolveNotificationEventLabelKey(
  notificationType: NotificationCenterItem["notification_type"],
):
  | "notificationCenter.eventNewOrder"
  | "notificationCenter.eventInvoiceReady"
  | "notificationCenter.eventPaymentConfirmed"
  | "notificationCenter.eventGeneral" {
  switch (notificationType) {
    case "NEW_ORDER":
      return "notificationCenter.eventNewOrder";
    case "INVOICE_GENERATED":
      return "notificationCenter.eventInvoiceReady";
    case "PAYMENT_RECORDED":
      return "notificationCenter.eventPaymentConfirmed";
    default:
      return "notificationCenter.eventGeneral";
  }
}

export function formatNotificationTimestamp(
  isoString: string,
  language: "en" | "hi",
): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return isoString;
  }
  try {
    return new Intl.DateTimeFormat(language === "hi" ? "hi-IN" : "en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(parsed);
  } catch {
    return parsed.toISOString().slice(0, 16).replace("T", " ");
  }
}

export function NotificationCenterView({
  role,
  expectedStoreId,
  onNavigateTarget,
  loadListFn = loadNotificationsList,
  markReadFn = markNotificationAsRead,
  markAllReadFn = markAllNotificationsAsRead,
  tokenProvider,
}: NotificationCenterViewProps): React.JSX.Element {
  const { t, language } = useTranslation();
  const notificationContext = useNotificationCenterOptional();

  const [filter, setFilter] = useState<NotificationReadFilter>("ALL");
  const [items, setItems] = useState<ReadonlyArray<NotificationCenterItem>>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [resolvedStoreId, setResolvedStoreId] = useState<string | null>(
    expectedStoreId ?? null,
  );
  const [meta, setMeta] = useState<PaginationMeta>({
    page: 1,
    page_size: DEFAULT_NOTIFICATION_CENTER_PAGE_SIZE,
    total_items: 0,
    total_pages: 0,
    has_next: false,
    has_previous: false,
  });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [isMarkingAll, setIsMarkingAll] = useState<boolean>(false);
  const [markingIds, setMarkingIds] = useState<ReadonlyArray<string>>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{
    readonly text: string;
    readonly tone: "success" | "warning" | "error";
  } | null>(null);

  const markingIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncContextUnread = useCallback(
    (storeIdValue: string | null, nextUnread: number) => {
      if (!mountedRef.current) {
        return;
      }
      setUnreadCount(nextUnread);
      if (storeIdValue && notificationContext) {
        notificationContext.setUnreadCountFromServer({
          role,
          storeId: storeIdValue,
          unreadCount: nextUnread,
        });
      }
    },
    [notificationContext, role],
  );

  const fetchNotifications = useCallback(
    async (options: {
      readonly page: number;
      readonly readStatus: NotificationReadFilter;
      readonly append: boolean;
    }): Promise<void> => {
      if (options.append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
        setErrorMessage(null);
      }

      try {
        const result = await loadListFn({
          role,
          page: options.page,
          pageSize: DEFAULT_NOTIFICATION_CENTER_PAGE_SIZE,
          readStatus: options.readStatus,
          expectedStoreId,
          tokenProvider,
        });

        if (!mountedRef.current) {
          return;
        }

        if (result.status !== "ready") {
          if (!options.append) {
            setErrorMessage(result.message);
          } else {
            setBannerMessage({ text: result.message, tone: "error" });
          }
          return;
        }

        setResolvedStoreId(result.storeId);
        setMeta(result.meta);
        syncContextUnread(result.storeId, result.unreadCount);
        setItems((current) =>
          options.append
            ? mergePaginatedNotifications(current, result.notifications)
            : result.notifications,
        );
      } finally {
        if (mountedRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [expectedStoreId, loadListFn, role, syncContextUnread, tokenProvider],
  );

  useEffect(() => {
    void fetchNotifications({
      page: 1,
      readStatus: filter,
      append: false,
    });
  }, [fetchNotifications, filter]);

  const handleFilterChange = useCallback(
    (nextFilter: NotificationReadFilter) => {
      if (nextFilter === filter) {
        return;
      }
      setBannerMessage(null);
      setFilter(nextFilter);
    },
    [filter],
  );

  const handleRefresh = useCallback(() => {
    setBannerMessage(null);
    void fetchNotifications({
      page: 1,
      readStatus: filter,
      append: false,
    });
  }, [fetchNotifications, filter]);

  const handleLoadMore = useCallback(() => {
    if (isLoading || isLoadingMore || meta.page >= meta.total_pages) {
      return;
    }
    void fetchNotifications({
      page: meta.page + 1,
      readStatus: filter,
      append: true,
    });
  }, [fetchNotifications, filter, isLoading, isLoadingMore, meta.page, meta.total_pages]);

  const performMarkOneRead = useCallback(
    async (item: NotificationCenterItem, showFeedbackBanner: boolean): Promise<void> => {
      if (item.is_read || markingIdsRef.current.has(item.notification_id)) {
        return;
      }

      markingIdsRef.current.add(item.notification_id);
      setMarkingIds(Array.from(markingIdsRef.current));

      try {
        const result = await markReadFn({
          role,
          notificationId: item.notification_id,
          expectedStoreId: expectedStoreId ?? resolvedStoreId ?? undefined,
          tokenProvider,
        });

        if (!mountedRef.current) {
          return;
        }

        if (result.status !== "updated") {
          setBannerMessage({
            text: result.message || t("notificationCenter.actionErrorFallback"),
            tone: "error",
          });
          return;
        }

        syncContextUnread(result.storeId, result.unreadCount);
        setItems((current) => {
          const updatedList = current.map((entry) =>
            entry.notification_id === item.notification_id
              ? { ...entry, is_read: true, read_at: result.readAt }
              : entry,
          );
          if (filter === "UNREAD") {
            return updatedList.filter((entry) => !entry.is_read);
          }
          return updatedList;
        });

        if (showFeedbackBanner) {
          setBannerMessage({
            text: t("notificationCenter.actionFeedbackMarkedOne"),
            tone: "success",
          });
        }
      } finally {
        markingIdsRef.current.delete(item.notification_id);
        if (mountedRef.current) {
          setMarkingIds(Array.from(markingIdsRef.current));
        }
      }
    },
    [
      expectedStoreId,
      filter,
      markReadFn,
      resolvedStoreId,
      role,
      syncContextUnread,
      t,
      tokenProvider,
    ],
  );

  const handleMarkAllRead = useCallback(async () => {
    if (isMarkingAll || unreadCount <= 0) {
      return;
    }

    setIsMarkingAll(true);
    setBannerMessage(null);
    try {
      const result = await markAllReadFn({
        role,
        expectedStoreId: expectedStoreId ?? resolvedStoreId ?? undefined,
        tokenProvider,
      });

      if (!mountedRef.current) {
        return;
      }

      if (result.status !== "updated") {
        setBannerMessage({
          text: result.message || t("notificationCenter.actionErrorFallback"),
          tone: "error",
        });
        return;
      }

      const nowIso = new Date().toISOString();
      syncContextUnread(result.storeId, result.unreadCount);
      setItems((current) => {
        if (filter === "UNREAD") {
          return [];
        }
        return current.map((entry) =>
          entry.is_read ? entry : { ...entry, is_read: true, read_at: nowIso },
        );
      });
      setBannerMessage({
        text: t("notificationCenter.actionFeedbackMarkedAll", {
          count: String(result.markedCount),
        }),
        tone: "success",
      });
    } finally {
      if (mountedRef.current) {
        setIsMarkingAll(false);
      }
    }
  }, [
    expectedStoreId,
    filter,
    isMarkingAll,
    markAllReadFn,
    resolvedStoreId,
    role,
    syncContextUnread,
    t,
    tokenProvider,
    unreadCount,
  ]);

  const handleCardPress = useCallback(
    async (item: NotificationCenterItem) => {
      const target = mapNotificationCenterItemToTarget(
        item,
        role,
        expectedStoreId ?? resolvedStoreId ?? null,
      );

      if (!item.is_read) {
        await performMarkOneRead(item, false);
      }

      if (
        (target.status === "fallback_customer" ||
          target.status === "fallback_shopkeeper" ||
          target.status === "ignore") &&
        mountedRef.current
      ) {
        setBannerMessage({
          text: t("notificationCenter.fallbackNavigationNotice"),
          tone: "warning",
        });
      }

      onNavigateTarget(target, item);
    },
    [
      expectedStoreId,
      onNavigateTarget,
      performMarkOneRead,
      resolvedStoreId,
      role,
      t,
    ],
  );

  const badgeCountText = formatUnreadBadgeCount(unreadCount);
  const subtitle =
    role === "SHOPKEEPER"
      ? t("notificationCenter.shopkeeperSubtitle")
      : t("notificationCenter.customerSubtitle");

  const emptyStateCopy = useMemo(() => {
    if (filter === "UNREAD") {
      return {
        title: t("notificationCenter.emptyUnreadTitle"),
        description: t("notificationCenter.emptyUnreadSubtitle"),
      };
    }
    if (filter === "READ") {
      return {
        title: t("notificationCenter.emptyReadTitle"),
        description: t("notificationCenter.emptyReadSubtitle"),
      };
    }
    return {
      title: t("notificationCenter.emptyTitle"),
      description:
        role === "SHOPKEEPER"
          ? t("notificationCenter.emptySubtitleShopkeeper")
          : t("notificationCenter.emptySubtitleCustomer"),
    };
  }, [filter, role, t]);

  return (
    <ScreenContainer scrollable>
      <AppCard style={styles.headerCard}>
        <View style={styles.headerTopRow}>
          <View style={styles.headerTextGroup}>
            <Text style={styles.title}>{t("notificationCenter.title")}</Text>
            <Text style={styles.subtitle}>{subtitle}</Text>
          </View>
          <StatusBadge
            testID="notification-center-unread-pill"
            tone={badgeCountText ? "info" : "neutral"}
            label={
              badgeCountText
                ? t("notificationCenter.unreadSummary", { count: badgeCountText })
                : t("notificationCenter.allCaughtUp")
            }
          />
        </View>

        <View style={styles.headerActionsRow}>
          <AppButton
            testID="notification-center-refresh-button"
            variant="outline"
            label={t("notificationCenter.refreshButton")}
            onPress={handleRefresh}
            disabled={isLoading || isMarkingAll}
            style={styles.headerActionButton}
          />
          <AppButton
            testID="notification-center-mark-all-button"
            variant="secondary"
            label={
              isMarkingAll
                ? t("notificationCenter.markingAllLabel")
                : t("notificationCenter.markAllReadButton")
            }
            onPress={() => void handleMarkAllRead()}
            loading={isMarkingAll}
            disabled={isLoading || isMarkingAll || unreadCount <= 0}
            style={styles.headerActionButton}
          />
        </View>
      </AppCard>

      <View style={styles.filterRow}>
        {(["ALL", "UNREAD", "READ"] as const).map((filterOption) => {
          const isSelected = filter === filterOption;
          const label =
            filterOption === "ALL"
              ? t("notificationCenter.filterAll")
              : filterOption === "UNREAD"
                ? t("notificationCenter.filterUnread")
                : t("notificationCenter.filterRead");

          return (
            <Pressable
              key={filterOption}
              testID={`notification-filter-${filterOption.toLowerCase()}`}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              onPress={() => handleFilterChange(filterOption)}
              style={[
                styles.filterChip,
                isSelected ? styles.filterChipSelected : styles.filterChipUnselected,
              ]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  isSelected
                    ? styles.filterChipTextSelected
                    : styles.filterChipTextUnselected,
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {bannerMessage ? (
        <View
          testID="notification-center-banner"
          style={[
            styles.bannerBox,
            bannerMessage.tone === "error"
              ? styles.bannerError
              : bannerMessage.tone === "warning"
                ? styles.bannerWarning
                : styles.bannerSuccess,
          ]}
        >
          <Text
            style={[
              styles.bannerText,
              bannerMessage.tone === "error"
                ? styles.bannerTextError
                : bannerMessage.tone === "warning"
                  ? styles.bannerTextWarning
                  : styles.bannerTextSuccess,
            ]}
          >
            {bannerMessage.text}
          </Text>
        </View>
      ) : null}

      {isLoading ? (
        <LoadingIndicator
          testID="notification-center-loading"
          message={t("notificationCenter.loadingLabel")}
          style={styles.stateSpacing}
        />
      ) : errorMessage ? (
        <ErrorState
          testID="notification-center-error"
          title={t("notificationCenter.errorTitle")}
          message={errorMessage}
          retryLabel={t("notificationCenter.retryButton")}
          onRetry={handleRefresh}
          style={styles.stateSpacing}
        />
      ) : items.length === 0 ? (
        <EmptyState
          testID="notification-center-empty"
          title={emptyStateCopy.title}
          description={emptyStateCopy.description}
          style={styles.stateSpacing}
        />
      ) : (
        <View style={styles.listContainer}>
          {items.map((item) => {
            const copy = resolveNotificationLocalizedCopy(item, language);
            const eventTone = resolveNotificationEventBadgeTone(item.notification_type);
            const eventLabel = t(resolveNotificationEventLabelKey(item.notification_type));
            const isItemMarking = markingIds.includes(item.notification_id);
            const referenceChip = item.invoice_number ?? item.order_number;

            return (
              <AppCard
                key={item.notification_id}
                testID={`notification-card-${item.notification_id}`}
                style={[
                  styles.itemCard,
                  item.is_read ? styles.itemCardRead : styles.itemCardUnread,
                ]}
              >
                <Pressable
                  testID={`notification-card-press-${item.notification_id}`}
                  accessibilityRole="button"
                  onPress={() => void handleCardPress(item)}
                  style={styles.itemPressable}
                >
                  <View style={styles.itemMetaRow}>
                    <StatusBadge label={eventLabel} tone={eventTone} size="sm" />
                    <StatusBadge
                      label={
                        item.is_read
                          ? t("notificationCenter.statusRead")
                          : t("notificationCenter.statusUnread")
                      }
                      tone={item.is_read ? "neutral" : "info"}
                      showDot={!item.is_read}
                      size="sm"
                    />
                  </View>

                  <Text
                    style={[
                      styles.itemTitle,
                      item.is_read ? styles.itemTitleRead : styles.itemTitleUnread,
                    ]}
                  >
                    {copy.title}
                  </Text>
                  <Text style={styles.itemBody}>{copy.body}</Text>

                  <View style={styles.itemFooterRow}>
                    <Text style={styles.timestampText}>
                      {formatNotificationTimestamp(item.created_at, language)}
                    </Text>
                    {referenceChip ? (
                      <Text style={styles.referenceText}>{referenceChip}</Text>
                    ) : null}
                  </View>

                  <Text style={styles.tapHintText}>
                    {t("notificationCenter.tapHintActionable")}
                  </Text>
                </Pressable>

                {!item.is_read ? (
                  <View style={styles.itemActionRow}>
                    <AppButton
                      testID={`notification-mark-read-${item.notification_id}`}
                      variant="outline"
                      label={t("notificationCenter.markReadButton")}
                      loading={isItemMarking}
                      disabled={isItemMarking || isMarkingAll}
                      onPress={() => void performMarkOneRead(item, true)}
                      style={styles.markReadButton}
                    />
                  </View>
                ) : null}
              </AppCard>
            );
          })}

          {meta.page < meta.total_pages ? (
            <AppButton
              testID="notification-center-load-more"
              variant="secondary"
              label={
                isLoadingMore
                  ? t("notificationCenter.loadingMoreLabel")
                  : t("notificationCenter.loadMoreButton")
              }
              loading={isLoadingMore}
              disabled={isLoadingMore}
              onPress={handleLoadMore}
              fullWidth
            />
          ) : null}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerCard: {
    marginBottom: theme.spacing.md,
  },
  headerTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: theme.spacing.sm,
  },
  headerTextGroup: {
    flex: 1,
  },
  title: {
    ...theme.typography.h2,
    color: theme.colors.text,
  },
  subtitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    marginTop: theme.spacing.xxs,
  },
  headerActionsRow: {
    flexDirection: "row",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.md,
  },
  headerActionButton: {
    flex: 1,
  },
  filterRow: {
    flexDirection: "row",
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  filterChip: {
    flex: 1,
    minHeight: theme.layout.compactActionMinHeight,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  filterChipSelected: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary,
  },
  filterChipUnselected: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
  },
  filterChipText: {
    ...theme.typography.label,
  },
  filterChipTextSelected: {
    color: theme.colors.onPrimary,
  },
  filterChipTextUnselected: {
    color: theme.colors.textSecondary,
  },
  bannerBox: {
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    marginBottom: theme.spacing.md,
    borderWidth: 1,
  },
  bannerSuccess: {
    backgroundColor: theme.colors.successBackground,
    borderColor: theme.colors.primaryBorder,
  },
  bannerWarning: {
    backgroundColor: theme.colors.warningBackground,
    borderColor: theme.colors.warning,
  },
  bannerError: {
    backgroundColor: theme.colors.errorBackground,
    borderColor: theme.colors.error,
  },
  bannerText: {
    ...theme.typography.bodySmall,
  },
  bannerTextSuccess: {
    color: theme.colors.successText,
  },
  bannerTextWarning: {
    color: theme.colors.warningText,
  },
  bannerTextError: {
    color: theme.colors.errorText,
  },
  stateSpacing: {
    marginTop: theme.spacing.md,
  },
  listContainer: {
    gap: theme.spacing.md,
    paddingBottom: theme.spacing.lg,
  },
  itemCard: {
    borderLeftWidth: 4,
  },
  itemCardUnread: {
    backgroundColor: theme.colors.primarySoft,
    borderColor: theme.colors.primaryBorder,
    borderLeftColor: theme.colors.primary,
  },
  itemCardRead: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderLeftColor: theme.colors.borderStrong,
  },
  itemPressable: {
    gap: theme.spacing.xs,
  },
  itemMetaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: theme.spacing.sm,
  },
  itemTitle: {
    ...theme.typography.h3,
    marginTop: theme.spacing.xxs,
  },
  itemTitleUnread: {
    color: theme.colors.text,
    fontWeight: "700",
  },
  itemTitleRead: {
    color: theme.colors.textSecondary,
    fontWeight: "600",
  },
  itemBody: {
    ...theme.typography.body,
    color: theme.colors.textSecondary,
  },
  itemFooterRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  timestampText: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  referenceText: {
    ...theme.typography.caption,
    color: theme.colors.primary,
    fontWeight: "600",
  },
  tapHintText: {
    ...theme.typography.caption,
    color: theme.colors.primary,
    fontWeight: "600",
  },
  itemActionRow: {
    marginTop: theme.spacing.sm,
    paddingTop: theme.spacing.sm,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    alignItems: "flex-end",
  },
  markReadButton: {
    minWidth: 140,
  },
});
