import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import React from "react";

import { WalkinBillingProvider } from "@/contexts";
import { useTranslation } from "@/hooks";
import {
  DEFAULT_STACK_SCREEN_OPTIONS,
  DEFAULT_TAB_SCREEN_OPTIONS,
} from "@/navigation/screenOptions";
import type {
  ShopkeeperStackParamList,
  ShopkeeperStackScreenProps,
  ShopkeeperTabParamList,
  ShopkeeperTabScreenProps,
} from "@/navigation/types";
import { PlaceholderRouteScreen } from "@/screens/PlaceholderRouteScreen";
import { ShopkeeperCustomerUdhaarDetailScreen } from "@/screens/ShopkeeperCustomerUdhaarDetailScreen";
import { ShopkeeperNotificationCenterScreen } from "@/screens/ShopkeeperNotificationCenterScreen";
import { ShopkeeperOrderDashboardScreen } from "@/screens/ShopkeeperOrderDashboardScreen";
import { ShopkeeperOrderDetailsScreen } from "@/screens/ShopkeeperOrderDetailsScreen";
import { ShopkeeperPaymentHistoryScreen } from "@/screens/ShopkeeperPaymentHistoryScreen";
import { ShopkeeperProductManagementScreen } from "@/screens/ShopkeeperProductManagementScreen";
import { ShopkeeperUdhaarDashboardScreen } from "@/screens/ShopkeeperUdhaarDashboardScreen";
import { ShopkeeperWalkinBillEntryScreen } from "@/screens/ShopkeeperWalkinBillEntryScreen";
import { ShopkeeperWalkinBillReviewScreen } from "@/screens/ShopkeeperWalkinBillReviewScreen";
import { ShopkeeperWalkinBillingDashboardScreen } from "@/screens/ShopkeeperWalkinBillingDashboardScreen";
import { ShopkeeperWalkinCustomerRegisterScreen } from "@/screens/ShopkeeperWalkinCustomerRegisterScreen";
import { ShopkeeperWalkinQuickEntryScreen } from "@/screens/ShopkeeperWalkinQuickEntryScreen";

const Tab = createBottomTabNavigator<ShopkeeperTabParamList>();
const Stack = createNativeStackNavigator<ShopkeeperStackParamList>();

function ShopkeeperStoreTabPlaceholder({
  navigation,
}: ShopkeeperTabScreenProps<"ShopkeeperStorePlaceholder">): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <PlaceholderRouteScreen
      badge={t("placeholders.shopkeeperStoreBadge")}
      title={t("placeholders.shopkeeperStoreTitle")}
      description={t("placeholders.shopkeeperStoreDesc")}
      actions={[
        {
          label: t("shopkeeperProducts.navButton"),
          variant: "primary",
          onPress: () => navigation.navigate("ShopkeeperProducts"),
        },
        {
          label: t("walkinBilling.dashboard.navButton"),
          variant: "secondary",
          onPress: () => navigation.navigate("ShopkeeperBillingPlaceholder"),
        },
        {
          label: t("udhaar.shopkeeper.navButton"),
          variant: "secondary",
          onPress: () => navigation.navigate("ShopkeeperUdhaar"),
        },
        {
          label: t("paymentHistory.shopkeeper.navButton"),
          variant: "secondary",
          onPress: () => navigation.navigate("ShopkeeperPaymentHistory"),
        },
        {
          label: t("placeholders.returnOrdersTab"),
          variant: "secondary",
          onPress: () => navigation.navigate("ShopkeeperOrdersPlaceholder"),
        },
      ]}
    />
  );
}

function ShopkeeperTabsNavigator(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Tab.Navigator
      initialRouteName="ShopkeeperOrdersPlaceholder"
      screenOptions={DEFAULT_TAB_SCREEN_OPTIONS}
    >
      <Tab.Screen
        name="ShopkeeperOrdersPlaceholder"
        component={ShopkeeperOrderDashboardScreen}
        options={{
          title: t("navigation.tabs.orders"),
          headerTitle: t("shopkeeperOrders.title"),
        }}
      />
      <Tab.Screen
        name="ShopkeeperBillingPlaceholder"
        component={ShopkeeperWalkinBillingDashboardScreen}
        options={{
          title: t("navigation.tabs.billing"),
          headerTitle: t("walkinBilling.dashboard.title"),
        }}
      />
      <Tab.Screen
        name="ShopkeeperStorePlaceholder"
        component={ShopkeeperStoreTabPlaceholder}
        options={{ title: t("navigation.tabs.store") }}
      />
    </Tab.Navigator>
  );
}

function ShopkeeperDetailPlaceholderScreen({
  navigation,
  route,
}: ShopkeeperStackScreenProps<"ShopkeeperRoutePlaceholder">): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <PlaceholderRouteScreen
      badge={t("placeholders.shopkeeperDetailBadge")}
      title={route.params.sectionTitle}
      description={t("placeholders.shopkeeperDetailDesc")}
      actions={[
        {
          label: t("common.goBack"),
          variant: "secondary",
          onPress: () => navigation.goBack(),
        },
      ]}
    />
  );
}

export function ShopkeeperNavigator(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <WalkinBillingProvider>
      <Stack.Navigator
        initialRouteName="ShopkeeperTabs"
        screenOptions={DEFAULT_STACK_SCREEN_OPTIONS}
      >
        <Stack.Screen
          name="ShopkeeperTabs"
          component={ShopkeeperTabsNavigator}
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="ShopkeeperOrderDetails"
          component={ShopkeeperOrderDetailsScreen}
          options={{ title: t("navigation.headers.orderDetails") }}
        />
        <Stack.Screen
          name="ShopkeeperProducts"
          component={ShopkeeperProductManagementScreen}
          options={{ title: t("navigation.headers.shopkeeperProducts") }}
        />
        <Stack.Screen
          name="ShopkeeperUdhaar"
          component={ShopkeeperUdhaarDashboardScreen}
          options={{ title: t("navigation.headers.shopkeeperUdhaar") }}
        />
        <Stack.Screen
          name="ShopkeeperCustomerUdhaarDetail"
          component={ShopkeeperCustomerUdhaarDetailScreen}
          options={{ title: t("navigation.headers.shopkeeperCustomerUdhaarDetail") }}
        />
        <Stack.Screen
          name="ShopkeeperPaymentHistory"
          component={ShopkeeperPaymentHistoryScreen}
          options={{ title: t("navigation.headers.shopkeeperPaymentHistory") }}
        />
        <Stack.Screen
          name="ShopkeeperWalkinBillEntry"
          component={ShopkeeperWalkinBillEntryScreen}
          options={{ title: t("navigation.headers.shopkeeperWalkinBillEntry") }}
        />
        <Stack.Screen
          name="ShopkeeperWalkinCustomerRegister"
          component={ShopkeeperWalkinCustomerRegisterScreen}
          options={{ title: t("navigation.headers.shopkeeperWalkinCustomerRegister") }}
        />
        <Stack.Screen
          name="ShopkeeperWalkinQuickEntry"
          component={ShopkeeperWalkinQuickEntryScreen}
          options={{ title: t("navigation.headers.shopkeeperWalkinQuickEntry") }}
        />
        <Stack.Screen
          name="ShopkeeperWalkinBillReview"
          component={ShopkeeperWalkinBillReviewScreen}
          options={{ title: t("navigation.headers.shopkeeperWalkinBillReview") }}
        />
        <Stack.Screen
          name="ShopkeeperNotifications"
          component={ShopkeeperNotificationCenterScreen}
          options={{ title: t("navigation.headers.notifications") }}
        />
        <Stack.Screen
          name="ShopkeeperRoutePlaceholder"
          component={ShopkeeperDetailPlaceholderScreen}
          options={{ title: t("navigation.headers.shopkeeperRoute") }}
        />
      </Stack.Navigator>
    </WalkinBillingProvider>
  );
}
