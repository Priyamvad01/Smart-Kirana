import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import React from "react";

import { AuthNavigator } from "@/navigation/AuthNavigator";
import { CustomerNavigator } from "@/navigation/CustomerNavigator";
import { ShopkeeperNavigator } from "@/navigation/ShopkeeperNavigator";
import type { RootStackParamList } from "@/navigation/types";
import { LaunchScreen } from "@/screens";

const RootStack = createNativeStackNavigator<RootStackParamList>();

export function RootNavigator(): React.JSX.Element {
  return (
    <NavigationContainer>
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
  );
}
