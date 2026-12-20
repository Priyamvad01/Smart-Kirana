import React, { useCallback } from "react";

import { NotificationCenterView } from "@/components";
import type { CustomerStackParamList, CustomerStackScreenProps } from "@/navigation/types";
import type { ResolvedNotificationNavigationTarget } from "@/utils/fcmNotifications";

export type CustomerNotificationRouteAction =
  | {
      readonly screen: "CustomerPayment";
      readonly params: CustomerStackParamList["CustomerPayment"];
      readonly usedFallback: false;
    }
  | {
      readonly screen: "CustomerPaymentHistory";
      readonly params: CustomerStackParamList["CustomerPaymentHistory"];
      readonly usedFallback: false;
    }
  | {
      readonly screen: "CustomerTabs";
      readonly params: { readonly screen: "CustomerOrdersPlaceholder" };
      readonly usedFallback: true;
    };

/**
 * Pure navigation mapper for Customer Notification Center tap handling.
 */
export function resolveCustomerNotificationRouteAction(
  target: ResolvedNotificationNavigationTarget,
): CustomerNotificationRouteAction {
  if (target.status === "navigate_customer_payment") {
    return {
      screen: "CustomerPayment",
      params: target.params,
      usedFallback: false,
    };
  }
  if (target.status === "navigate_customer_history") {
    return {
      screen: "CustomerPaymentHistory",
      params: target.params,
      usedFallback: false,
    };
  }
  return {
    screen: "CustomerTabs",
    params: { screen: "CustomerOrdersPlaceholder" },
    usedFallback: true,
  };
}

export interface CustomerNotificationCenterNavigator {
  readonly navigate: <RouteName extends keyof CustomerStackParamList>(
    ...args: undefined extends CustomerStackParamList[RouteName]
      ? [screen: RouteName] | [screen: RouteName, params: CustomerStackParamList[RouteName]]
      : [screen: RouteName, params: CustomerStackParamList[RouteName]]
  ) => void;
}

export type CustomerNotificationCenterScreenProps =
  CustomerStackScreenProps<"CustomerNotifications">;

export function CustomerNotificationCenterScreen({
  navigation,
  route,
}: CustomerNotificationCenterScreenProps): React.JSX.Element {
  const handleNavigateTarget = useCallback(
    (target: ResolvedNotificationNavigationTarget) => {
      const action = resolveCustomerNotificationRouteAction(target);
      if (action.screen === "CustomerPayment") {
        navigation.navigate("CustomerPayment", action.params);
        return;
      }
      if (action.screen === "CustomerPaymentHistory") {
        navigation.navigate("CustomerPaymentHistory", action.params);
        return;
      }
      navigation.navigate("CustomerTabs", action.params);
    },
    [navigation],
  );

  return (
    <NotificationCenterView
      role="CUSTOMER"
      expectedStoreId={route.params?.expectedStoreId}
      onNavigateTarget={handleNavigateTarget}
    />
  );
}
