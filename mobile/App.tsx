import { StatusBar } from "expo-status-bar";
import React from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { LanguageProvider, ShoppingListProvider } from "@/contexts";
import { RootNavigator } from "@/navigation";

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <ShoppingListProvider>
          <RootNavigator />
        </ShoppingListProvider>
        <StatusBar style="dark" />
      </LanguageProvider>
    </SafeAreaProvider>
  );
}
