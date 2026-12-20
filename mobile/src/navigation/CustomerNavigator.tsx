import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import React from "react";

import { useShoppingList, useTranslation } from "@/hooks";
import {
  DEFAULT_STACK_SCREEN_OPTIONS,
  DEFAULT_TAB_SCREEN_OPTIONS,
} from "@/navigation/screenOptions";
import type {
  CustomerStackParamList,
  CustomerStackScreenProps,
  CustomerTabParamList,
} from "@/navigation/types";
import { CustomerCatalogScreen } from "@/screens/CustomerCatalogScreen";
import { CustomerDashboardScreen } from "@/screens/CustomerDashboardScreen";
import { CustomerNotificationCenterScreen } from "@/screens/CustomerNotificationCenterScreen";
import { CustomerOrdersInvoicesScreen } from "@/screens/CustomerOrdersInvoicesScreen";
import { CustomerPaymentHistoryScreen } from "@/screens/CustomerPaymentHistoryScreen";
import { CustomerPaymentScreen } from "@/screens/CustomerPaymentScreen";
import { CustomerSavedListsScreen } from "@/screens/CustomerSavedListsScreen";
import { CustomerShoppingListScreen } from "@/screens/CustomerShoppingListScreen";
import { CustomerUdhaarScreen } from "@/screens/CustomerUdhaarScreen";
import { PlaceholderRouteScreen } from "@/screens/PlaceholderRouteScreen";

const Tab = createBottomTabNavigator<CustomerTabParamList>();
const Stack = createNativeStackNavigator<CustomerStackParamList>();

function CustomerTabsNavigator(): React.JSX.Element {
  const { t } = useTranslation();
  const shoppingList = useShoppingList();
  const listCount = shoppingList.itemCount;

  return (
    <Tab.Navigator
      initialRouteName="CustomerHomePlaceholder"
      screenOptions={DEFAULT_TAB_SCREEN_OPTIONS}
    >
      <Tab.Screen
        name="CustomerHomePlaceholder"
        component={CustomerDashboardScreen}
        options={{
          title: t("navigation.tabs.home"),
          headerTitle: t("navigation.headers.smartKirana"),
          tabBarAccessibilityLabel: t("a11y.customerHomeTab"),
        }}
      />
      <Tab.Screen
        name="CustomerCatalogPlaceholder"
        component={CustomerCatalogScreen}
        options={{
          title: t("navigation.tabs.catalog"),
          headerTitle: t("catalog.title"),
          tabBarAccessibilityLabel: t("a11y.catalogTab"),
        }}
      />
      <Tab.Screen
        name="CustomerShoppingList"
        component={CustomerShoppingListScreen}
        options={{
          title: t("navigation.tabs.shoppingList"),
          headerTitle: t("navigation.headers.shoppingList"),
          tabBarBadge: listCount > 0 ? listCount : undefined,
          tabBarAccessibilityLabel:
            listCount > 0
              ? t("a11y.shoppingListTabWithCount", { count: listCount })
              : t("a11y.shoppingListTab"),
        }}
      />
      <Tab.Screen
        name="CustomerOrdersPlaceholder"
        component={CustomerOrdersInvoicesScreen}
        options={{
          title: t("navigation.tabs.orders"),
          headerTitle: t("customerPayments.list.title"),
          tabBarAccessibilityLabel: t("a11y.ordersTab"),
        }}
      />
    </Tab.Navigator>
  );
}

function CustomerDetailPlaceholderScreen({
  navigation,
  route,
}: CustomerStackScreenProps<"CustomerRoutePlaceholder">): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <PlaceholderRouteScreen
      badge={t("placeholders.customerDetailBadge")}
      title={route.params.sectionTitle}
      description={t("placeholders.customerDetailDesc")}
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

export function CustomerNavigator(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Stack.Navigator
      initialRouteName="CustomerTabs"
      screenOptions={DEFAULT_STACK_SCREEN_OPTIONS}
    >
      <Stack.Screen
        name="CustomerTabs"
        component={CustomerTabsNavigator}
        options={{ headerShown: false }}
      />
      <Stack.Screen
        name="CustomerSavedLists"
        component={CustomerSavedListsScreen}
        options={{ title: t("savedLists.screenTitle") }}
      />
      <Stack.Screen
        name="CustomerPayment"
        component={CustomerPaymentScreen}
        options={{ title: t("navigation.headers.customerPayment") }}
      />
      <Stack.Screen
        name="CustomerUdhaar"
        component={CustomerUdhaarScreen}
        options={{ title: t("navigation.headers.customerUdhaar") }}
      />
      <Stack.Screen
        name="CustomerPaymentHistory"
        component={CustomerPaymentHistoryScreen}
        options={{ title: t("navigation.headers.customerPaymentHistory") }}
      />
      <Stack.Screen
        name="CustomerNotifications"
        component={CustomerNotificationCenterScreen}
        options={{ title: t("navigation.headers.notifications") }}
      />
      <Stack.Screen
        name="CustomerRoutePlaceholder"
        component={CustomerDetailPlaceholderScreen}
        options={{ title: t("navigation.headers.customerRoute") }}
      />
    </Stack.Navigator>
  );
}
