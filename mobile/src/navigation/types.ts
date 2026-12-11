import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import type { CompositeScreenProps, NavigatorScreenParams } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";

import type { UserRole } from "@/types";

export type AuthStepPlaceholder =
  | "login"
  | "customer-register"
  | "shopkeeper-activate"
  | "pin-recovery";

export type AuthStackParamList = {
  AuthEntry: undefined;
  AuthFlowDetail: { readonly targetStep: AuthStepPlaceholder };
};

export type CustomerTabParamList = {
  CustomerHomePlaceholder: undefined;
  CustomerCatalogPlaceholder: undefined;
  CustomerShoppingList: undefined;
  CustomerOrdersPlaceholder: undefined;
};

export type CustomerStackParamList = {
  CustomerTabs: NavigatorScreenParams<CustomerTabParamList> | undefined;
  CustomerSavedLists: undefined;
  CustomerRoutePlaceholder: { readonly sectionTitle: string };
};

export type ShopkeeperTabParamList = {
  ShopkeeperOrdersPlaceholder: undefined;
  ShopkeeperBillingPlaceholder: undefined;
  ShopkeeperStorePlaceholder: undefined;
};

export type ShopkeeperStackParamList = {
  ShopkeeperTabs: NavigatorScreenParams<ShopkeeperTabParamList> | undefined;
  ShopkeeperOrderDetails: {
    readonly orderId: string;
    readonly orderNumber?: string;
    readonly expectedStoreId?: string;
  };
  ShopkeeperProducts: { readonly expectedStoreId?: string } | undefined;
  ShopkeeperRoutePlaceholder: { readonly sectionTitle: string };
};

export type RootStackParamList = {
  Launch: undefined;
  AuthFlow: NavigatorScreenParams<AuthStackParamList> | undefined;
  CustomerFlow: NavigatorScreenParams<CustomerStackParamList> | undefined;
  ShopkeeperFlow: NavigatorScreenParams<ShopkeeperStackParamList> | undefined;
};

export type RootFlowRouteName = Exclude<keyof RootStackParamList, "Launch">;

export type RootStackScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  T
>;

export type AuthStackScreenProps<T extends keyof AuthStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<AuthStackParamList, T>,
  NativeStackScreenProps<RootStackParamList>
>;

export type CustomerStackScreenProps<T extends keyof CustomerStackParamList> =
  CompositeScreenProps<
    NativeStackScreenProps<CustomerStackParamList, T>,
    NativeStackScreenProps<RootStackParamList>
  >;

export type CustomerTabScreenProps<T extends keyof CustomerTabParamList> = CompositeScreenProps<
  BottomTabScreenProps<CustomerTabParamList, T>,
  CustomerStackScreenProps<"CustomerTabs">
>;

export type ShopkeeperStackScreenProps<T extends keyof ShopkeeperStackParamList> =
  CompositeScreenProps<
    NativeStackScreenProps<ShopkeeperStackParamList, T>,
    NativeStackScreenProps<RootStackParamList>
  >;

export type ShopkeeperTabScreenProps<T extends keyof ShopkeeperTabParamList> =
  CompositeScreenProps<
    BottomTabScreenProps<ShopkeeperTabParamList, T>,
    ShopkeeperStackScreenProps<"ShopkeeperTabs">
  >;

/**
 * Pure navigation boundary helper mapping verified backend role to its top-level navigator.
 */
export function resolveInitialRoleFlow(role: UserRole | null): RootFlowRouteName {
  if (role === "CUSTOMER") {
    return "CustomerFlow";
  }
  if (role === "SHOPKEEPER") {
    return "ShopkeeperFlow";
  }
  return "AuthFlow";
}
