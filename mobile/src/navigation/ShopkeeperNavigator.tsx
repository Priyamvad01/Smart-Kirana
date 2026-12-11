import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import React from "react";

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
import { ShopkeeperOrderDashboardScreen } from "@/screens/ShopkeeperOrderDashboardScreen";
import { ShopkeeperOrderDetailsScreen } from "@/screens/ShopkeeperOrderDetailsScreen";
import { ShopkeeperProductManagementScreen } from "@/screens/ShopkeeperProductManagementScreen";

const Tab = createBottomTabNavigator<ShopkeeperTabParamList>();
const Stack = createNativeStackNavigator<ShopkeeperStackParamList>();

function ShopkeeperBillingTabPlaceholder({
  navigation,
}: ShopkeeperTabScreenProps<"ShopkeeperBillingPlaceholder">): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <PlaceholderRouteScreen
      badge={t("placeholders.shopkeeperBillingBadge")}
      title={t("placeholders.shopkeeperBillingTitle")}
      description={t("placeholders.shopkeeperBillingDesc")}
      actions={[
        {
          label: t("placeholders.returnOrdersTab"),
          variant: "secondary",
          onPress: () => navigation.navigate("ShopkeeperOrdersPlaceholder"),
        },
      ]}
    />
  );
}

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
        component={ShopkeeperBillingTabPlaceholder}
        options={{ title: t("navigation.tabs.billing") }}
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
        name="ShopkeeperRoutePlaceholder"
        component={ShopkeeperDetailPlaceholderScreen}
        options={{ title: t("navigation.headers.shopkeeperRoute") }}
      />
    </Stack.Navigator>
  );
}
