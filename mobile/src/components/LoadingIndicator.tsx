import React from "react";
import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { useTranslation } from "@/hooks";
import { theme } from "@/theme";

export interface LoadingIndicatorProps {
  readonly message?: string;
  readonly size?: "small" | "large";
  readonly fullScreen?: boolean;
  readonly color?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Accessible loading spinner consuming centralized color, typography, and localization tokens.
 */
export function LoadingIndicator({
  message,
  size = "large",
  fullScreen = false,
  color = theme.colors.primary,
  style,
  testID,
}: LoadingIndicatorProps): React.JSX.Element {
  const { t } = useTranslation();
  const resolvedMessage = message !== undefined ? message : t("states.loadingMessage");

  return (
    <View
      testID={testID}
      accessibilityRole="progressbar"
      accessibilityLabel={resolvedMessage || t("a11y.loadingProgress")}
      accessibilityLiveRegion="polite"
      style={[styles.container, fullScreen ? styles.fullScreen : null, style]}
    >
      <ActivityIndicator size={size} color={color} />
      {resolvedMessage ? <Text style={styles.message}>{resolvedMessage}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: theme.spacing.xl,
    paddingHorizontal: theme.spacing.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  fullScreen: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  message: {
    ...theme.typography.bodySmall,
    marginTop: theme.spacing.md,
    color: theme.colors.textSecondary,
    textAlign: "center",
  },
});
