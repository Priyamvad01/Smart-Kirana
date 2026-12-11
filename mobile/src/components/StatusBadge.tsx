import React from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { theme, type StatusColorSet } from "@/theme";

export type StatusTone = "neutral" | "success" | "warning" | "error" | "info";
export type StatusSize = "sm" | "md";

export interface StatusBadgeProps {
  readonly label: string;
  readonly tone?: StatusTone;
  readonly size?: StatusSize;
  readonly showDot?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

export interface LegacyStatusToneColors {
  readonly backgroundColor: string;
  readonly textColor: string;
  readonly dotColor: string;
}

export function getStatusToneColors(tone: StatusTone): LegacyStatusToneColors {
  const token: StatusColorSet = theme.colors.status[tone];
  return {
    backgroundColor: token.background,
    textColor: token.text,
    dotColor: token.dot,
  };
}

/**
 * Reusable status indicator pill powered by centralized semantic theme status tokens.
 */
export function StatusBadge({
  label,
  tone = "neutral",
  size = "md",
  showDot = false,
  style,
  testID,
}: StatusBadgeProps): React.JSX.Element {
  const token = theme.colors.status[tone];

  return (
    <View
      testID={testID}
      accessibilityRole="text"
      accessibilityLabel={label}
      style={[
        styles.badge,
        size === "sm" ? styles.badgeSm : styles.badgeMd,
        { backgroundColor: token.background, borderColor: token.border },
        style,
      ]}
    >
      {showDot ? <View style={[styles.dot, { backgroundColor: token.dot }]} /> : null}
      <Text
        style={[
          styles.label,
          size === "sm" ? styles.labelSm : styles.labelMd,
          { color: token.text },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    maxWidth: "100%",
  },
  badgeSm: {
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xxs + 1,
  },
  badgeMd: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs + 1,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: theme.spacing.xs + theme.spacing.xxs,
  },
  label: {
    ...theme.typography.badge,
    flexShrink: 1,
  },
  labelSm: {
    fontSize: 11,
    lineHeight: 15,
  },
  labelMd: {
    fontSize: 12,
    lineHeight: 16,
  },
});
