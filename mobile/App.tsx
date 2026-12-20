import { StatusBar } from "expo-status-bar";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import {
  LanguageProvider,
  NotificationCenterProvider,
  ShoppingListProvider,
} from "@/contexts";
import { RootNavigator } from "@/navigation";

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <ShoppingListProvider>
          <NotificationCenterProvider>
            <RootNavigator />
          </NotificationCenterProvider>
        </ShoppingListProvider>
        <StatusBar style="dark" />
      </LanguageProvider>
    </SafeAreaProvider>
  );
}
