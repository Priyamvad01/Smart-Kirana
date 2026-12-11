import { createNativeStackNavigator } from "@react-navigation/native-stack";
import React from "react";

import { useTranslation } from "@/hooks";
import { DEFAULT_STACK_SCREEN_OPTIONS } from "@/navigation/screenOptions";
import type { AuthStackParamList, AuthStackScreenProps } from "@/navigation/types";
import { PlaceholderRouteScreen } from "@/screens/PlaceholderRouteScreen";

const Stack = createNativeStackNavigator<AuthStackParamList>();

function AuthEntryPlaceholderScreen({
  navigation,
}: AuthStackScreenProps<"AuthEntry">): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <PlaceholderRouteScreen
      badge={t("placeholders.authBadge")}
      title={t("placeholders.authTitle")}
      description={t("placeholders.authDesc")}
      actions={[
        {
          label: t("placeholders.authPreviewStep"),
          onPress: () => navigation.navigate("AuthFlowDetail", { targetStep: "login" }),
        },
        {
          label: t("common.backToLaunch"),
          variant: "secondary",
          onPress: () => navigation.getParent()?.goBack(),
        },
      ]}
    />
  );
}

function AuthFlowDetailPlaceholderScreen({
  navigation,
  route,
}: AuthStackScreenProps<"AuthFlowDetail">): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <PlaceholderRouteScreen
      badge={t("placeholders.authDetailBadge")}
      title={t("placeholders.authDetailTitlePrefix", { step: route.params.targetStep })}
      description={t("placeholders.authDetailDesc")}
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

export function AuthNavigator(): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <Stack.Navigator
      initialRouteName="AuthEntry"
      screenOptions={DEFAULT_STACK_SCREEN_OPTIONS}
    >
      <Stack.Screen
        name="AuthEntry"
        component={AuthEntryPlaceholderScreen}
        options={{ title: t("navigation.headers.authEntry") }}
      />
      <Stack.Screen
        name="AuthFlowDetail"
        component={AuthFlowDetailPlaceholderScreen}
        options={{ title: t("navigation.headers.authDetail") }}
      />
    </Stack.Navigator>
  );
}
