import React from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { theme } from "@/theme";

export interface AppCardProps {
  readonly children: React.ReactNode;
  readonly padded?: boolean;
  readonly elevated?: boolean;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Reusable surface card container consuming centralized border, radius, and elevation tokens.
 */
export function AppCard({
  children,
  padded = true,
  elevated = false,
  onPress,
  disabled = false,
  accessibilityLabel,
  style,
  testID,
}: AppCardProps): React.JSX.Element {
  const cardStyles = [
    styles.card,
    padded ? styles.padded : null,
    elevated ? theme.shadows.sm : null,
    style,
  ];

  if (onPress) {
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={disabled ? undefined : onPress}
        style={({ pressed }) => [
          ...cardStyles,
          styles.pressableCard,
          pressed && !disabled ? styles.pressed : null,
        ]}
      >
        {children}
      </Pressable>
    );
  }

  return (
    <View testID={testID} style={cardStyles}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radii.xl,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  padded: {
    padding: theme.spacing.lg + theme.spacing.xs,
  },
  pressableCard: {
    minHeight: theme.layout.touchTargetMinHeight,
  },
  pressed: {
    opacity: 0.9,
  },
});
