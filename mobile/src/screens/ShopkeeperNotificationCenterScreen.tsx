import React, { useCallback } from "react";

import { NotificationCenterView } from "@/components";
import type {
  ShopkeeperStackParamList,
  ShopkeeperStackScreenProps,
} from "@/navigation/types";
import type { ResolvedNotificationNavigationTarget } from "@/utils/fcmNotifications";

export type ShopkeeperNotificationRouteAction =
  | {
      readonly screen: "ShopkeeperOrderDetails";
      readonly params: ShopkeeperStackParamList["ShopkeeperOrderDetails"];
      readonly usedFallback: false;
    }
  | {
      readonly screen: "ShopkeeperTabs";
      readonly params: { readonly screen: "ShopkeeperOrdersPlaceholder" };
      readonly usedFallback: true;
    };

/**
 * Pure navigation mapper for Shopkeeper Notification Center tap handling.
 */
export function resolveShopkeeperNotificationRouteAction(
  target: ResolvedNotificationNavigationTarget,
): ShopkeeperNotificationRouteAction {
  if (target.status === "navigate_shopkeeper") {
    return {
      screen: "ShopkeeperOrderDetails",
      params: target.params,
      usedFallback: false,
    };
  }
  return {
    screen: "ShopkeeperTabs",
    params: { screen: "ShopkeeperOrdersPlaceholder" },
    usedFallback: true,
  };
}

export interface ShopkeeperNotificationCenterNavigator {
  readonly navigate: <RouteName extends keyof ShopkeeperStackParamList>(
    ...args: undefined extends ShopkeeperStackParamList[RouteName]
      ? [screen: RouteName] | [screen: RouteName, params: ShopkeeperStackParamList[RouteName]]
      : [screen: RouteName, params: ShopkeeperStackParamList[RouteName]]
  ) => void;
}

export type ShopkeeperNotificationCenterScreenProps =
  ShopkeeperStackScreenProps<"ShopkeeperNotifications">;

export function ShopkeeperNotificationCenterScreen({
  navigation,
  route,
}: ShopkeeperNotificationCenterScreenProps): React.JSX.Element {
  const handleNavigateTarget = useCallback(
    (target: ResolvedNotificationNavigationTarget) => {
      const action = resolveShopkeeperNotificationRouteAction(target);
      if (action.screen === "ShopkeeperOrderDetails") {
        navigation.navigate("ShopkeeperOrderDetails", action.params);
        return;
      }
      navigation.navigate("ShopkeeperTabs", action.params);
    },
    [navigation],
  );

  return (
    <NotificationCenterView
      role="SHOPKEEPER"
      expectedStoreId={route.params?.expectedStoreId}
      onNavigateTarget={handleNavigateTarget}
    />
  );
}
