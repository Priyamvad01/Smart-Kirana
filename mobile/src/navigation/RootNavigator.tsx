import {
  NavigationContainer,
  createNavigationContainerRef,
  type NavigationContainerRefWithCurrent,
  type NavigationState,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useNotificationCenterOptional } from "@/contexts";
import { useTranslation } from "@/hooks";
import { AuthNavigator } from "@/navigation/AuthNavigator";
import { CustomerNavigator } from "@/navigation/CustomerNavigator";
import { ShopkeeperNavigator } from "@/navigation/ShopkeeperNavigator";
import type { RootStackParamList } from "@/navigation/types";
import { LaunchScreen } from "@/screens";
import {
  configureAndroidNotificationsRuntime,
  loadStoredFcmSyncState,
  syncFcmDeviceTokenForSession,
  type ExpoNotificationResponseLike,
  type ExpoNotificationsAdapter,
} from "@/services/fcmNotificationService";
import { theme } from "@/theme";
import type { UserRole } from "@/types";
import { resolveNotificationNavigationTarget } from "@/utils";

const RootStack = createNativeStackNavigator<RootStackParamList>();

export interface ForegroundNotificationToast {
  readonly title: string;
  readonly body: string;
  readonly rawData: unknown;
}

function getActiveRootRouteName(
  state: NavigationState | undefined,
): keyof RootStackParamList | null {
  if (!state || !Array.isArray(state.routes) || typeof state.index !== "number") {
    return null;
  }
  const route = state.routes[state.index];
  return (route?.name as keyof RootStackParamList) ?? null;
}

function inferRoleFromRootRoute(
  routeName: keyof RootStackParamList | null,
): UserRole | null {
  if (routeName === "CustomerFlow") {
    return "CUSTOMER";
  }
  if (routeName === "ShopkeeperFlow") {
    return "SHOPKEEPER";
  }
  return null;
}

/**
 * Validate notification payload strictly against active role & store_id, then navigate safely
 * (falling back cleanly to Orders overview if the target reference is missing or unavailable).
 */
export function dispatchNotificationNavigation(options: {
  readonly rawData: unknown;
  readonly currentRole: UserRole | null;
  readonly expectedStoreId: string | null;
  readonly navigation: Pick<
    NavigationContainerRefWithCurrent<RootStackParamList>,
    "isReady" | "navigate"
  >;
  readonly onFallbackNotice?: () => void;
}): boolean {
  if (!options.navigation.isReady()) {
    return false;
  }

  const target = resolveNotificationNavigationTarget({
    rawData: options.rawData,
    currentRole: options.currentRole,
    expectedStoreId: options.expectedStoreId,
  });

  switch (target.status) {
    case "navigate_shopkeeper":
      options.navigation.navigate("ShopkeeperFlow", {
        screen: target.screen,
        params: target.params,
      });
      return true;
    case "fallback_shopkeeper":
      options.onFallbackNotice?.();
      options.navigation.navigate("ShopkeeperFlow", {
        screen: "ShopkeeperTabs",
        params: { screen: target.tab },
      });
      return true;
    case "navigate_customer_payment":
      options.navigation.navigate("CustomerFlow", {
        screen: target.screen,
        params: target.params,
      });
      return true;
    case "navigate_customer_history":
      options.navigation.navigate("CustomerFlow", {
        screen: target.screen,
        params: target.params,
      });
      return true;
    case "fallback_customer":
      options.onFallbackNotice?.();
      options.navigation.navigate("CustomerFlow", {
        screen: "CustomerTabs",
        params: { screen: target.tab },
      });
      return true;
    case "ignore":
    default:
      return false;
  }
}

export function RootNavigator(): React.JSX.Element {
  const { t } = useTranslation();
  const notificationCenter = useNotificationCenterOptional();
  const navigationRef = useRef(createNavigationContainerRef<RootStackParamList>()).current;
  const activeRouteRef = useRef<keyof RootStackParamList | null>("Launch");

  const [foregroundBanner, setForegroundBanner] =
    useState<ForegroundNotificationToast | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  const handleNotificationPayloadTap = useCallback(
    async (rawData: unknown): Promise<void> => {
      const stored = await loadStoredFcmSyncState();
      const activeRole = inferRoleFromRootRoute(activeRouteRef.current);
      const expectedStoreId =
        stored?.storeId && stored.storeId.trim().length > 0
          ? stored.storeId.trim()
          : null;

      dispatchNotificationNavigation({
        rawData,
        currentRole: activeRole,
        expectedStoreId,
        navigation: navigationRef,
        onFallbackNotice: () => {
          setFallbackNotice(t("notifications.fallbackMissingReference"));
        },
      });
    },
    [navigationRef, t],
  );

  useEffect(() => {
    let mounted = true;
    let receivedSub: { remove(): void } | undefined;
    let responseSub: { remove(): void } | undefined;
    let tokenSub: { remove(): void } | undefined;

    void (async () => {
      let notificationsMod: ExpoNotificationsAdapter | null = null;
      try {
        notificationsMod = (await import(
          "expo-notifications"
        )) as unknown as ExpoNotificationsAdapter;
      } catch {
        return;
      }

      if (!mounted) {
        return;
      }

      await configureAndroidNotificationsRuntime(notificationsMod);

      receivedSub = notificationsMod.addNotificationReceivedListener?.((notif) => {
        if (!mounted) {
          return;
        }
        const content = notif.request?.content;
        const title =
          typeof content?.title === "string" && content.title.trim().length > 0
            ? content.title.trim()
            : t("common.appName");
        const body = typeof content?.body === "string" ? content.body.trim() : "";
        setForegroundBanner({
          title,
          body,
          rawData: content?.data,
        });
        const currentRole = inferRoleFromRootRoute(activeRouteRef.current);
        if (currentRole) {
          void (async () => {
            const stored = await loadStoredFcmSyncState();
            const storeId =
              stored?.storeId && stored.storeId.trim().length > 0
                ? stored.storeId.trim()
                : undefined;
            if (storeId) {
              await notificationCenter?.refreshUnreadCount({
                role: currentRole,
                storeId,
              });
            } else {
              await notificationCenter?.refreshUnreadCount({ role: currentRole });
            }
          })();
        }
      });

      responseSub = notificationsMod.addNotificationResponseReceivedListener?.(
        (response: ExpoNotificationResponseLike) => {
          void handleNotificationPayloadTap(
            response.notification?.request?.content?.data,
          );
        },
      );

      tokenSub = notificationsMod.addPushTokenListener?.(() => {
        void (async () => {
          const stored = await loadStoredFcmSyncState();
          if (stored?.userId && stored?.storeId) {
            await syncFcmDeviceTokenForSession({
              userId: stored.userId,
              storeId: stored.storeId,
              requestPermissionIfUndetermined: false,
              forceRefresh: true,
              adapter: notificationsMod,
            });
          }
        })();
      });

      // Cold-start launch from a notification tap
      const initialResponse =
        await notificationsMod.getLastNotificationResponseAsync?.();
      if (mounted && initialResponse) {
        void handleNotificationPayloadTap(
          initialResponse.notification?.request?.content?.data,
        );
      }
    })();

    return () => {
      mounted = false;
      receivedSub?.remove();
      responseSub?.remove();
      tokenSub?.remove();
    };
  }, [handleNotificationPayloadTap, notificationCenter, t]);

  return (
    <View style={styles.rootShell}>
      {foregroundBanner ? (
        <View style={styles.bannerCard} accessibilityRole="alert">
          <View style={styles.bannerTextWrap}>
            <Text style={styles.bannerTitle} numberOfLines={1}>
              {foregroundBanner.title}
            </Text>
            {foregroundBanner.body ? (
              <Text style={styles.bannerBody} numberOfLines={2}>
                {foregroundBanner.body}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              const data = foregroundBanner.rawData;
              setForegroundBanner(null);
              void handleNotificationPayloadTap(data);
            }}
            style={styles.bannerAction}
          >
            <Text style={styles.bannerActionText}>
              {t("notifications.foregroundBannerAction")}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss notification"
            onPress={() => setForegroundBanner(null)}
            style={styles.bannerClose}
          >
            <Text style={styles.bannerCloseText}>✕</Text>
          </Pressable>
        </View>
      ) : null}

      {fallbackNotice ? (
        <View style={styles.fallbackCard} accessibilityRole="alert">
          <Text style={styles.fallbackText}>{fallbackNotice}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setFallbackNotice(null)}
            style={styles.bannerClose}
          >
            <Text style={styles.fallbackText}>✕</Text>
          </Pressable>
        </View>
      ) : null}

      <NavigationContainer
        ref={navigationRef}
        onStateChange={(state) => {
          const nextName = getActiveRootRouteName(state);
          if (nextName) {
            activeRouteRef.current = nextName;
            if (nextName === "Launch" || nextName === "AuthFlow") {
              notificationCenter?.resetNotificationCount();
            }
          }
        }}
      >
        <RootStack.Navigator
          initialRouteName="Launch"
          screenOptions={{
            headerShown: false,
          }}
        >
          <RootStack.Screen name="Launch" component={LaunchScreen} />
          <RootStack.Screen name="AuthFlow" component={AuthNavigator} />
          <RootStack.Screen name="CustomerFlow" component={CustomerNavigator} />
          <RootStack.Screen name="ShopkeeperFlow" component={ShopkeeperNavigator} />
        </RootStack.Navigator>
      </NavigationContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  rootShell: {
    flex: 1,
  },
  bannerCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.colors.primary,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.sm,
  },
  bannerTextWrap: {
    flex: 1,
  },
  bannerTitle: {
    ...theme.typography.bodySmall,
    color: theme.colors.onPrimary,
    fontWeight: "700",
  },
  bannerBody: {
    ...theme.typography.caption,
    color: theme.colors.onPrimary,
  },
  bannerAction: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.surface,
  },
  bannerActionText: {
    ...theme.typography.caption,
    color: theme.colors.primary,
    fontWeight: "700",
  },
  bannerClose: {
    padding: theme.spacing.xs,
  },
  bannerCloseText: {
    ...theme.typography.bodySmall,
    color: theme.colors.onPrimary,
    fontWeight: "700",
  },
  fallbackCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: theme.colors.warningBackground,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  fallbackText: {
    ...theme.typography.caption,
    color: theme.colors.warningText,
    fontWeight: "600",
    flex: 1,
  },
});
