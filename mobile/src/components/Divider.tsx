import React from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { theme } from "@/theme";

export type DividerOrientation = "horizontal" | "vertical";
export type DividerSpacing = "none" | "sm" | "md" | "lg";

export interface DividerProps {
  readonly orientation?: DividerOrientation;
  readonly spacing?: DividerSpacing;
  readonly label?: string;
  readonly color?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

const SPACING_VALUE_MAP: Record<DividerSpacing, number> = {
  none: theme.spacing.none,
  sm: theme.spacing.sm,
  md: theme.spacing.md,
  lg: theme.spacing.lg,
};

export function resolveDividerMargin(spacing: DividerSpacing): number {
  return SPACING_VALUE_MAP[spacing];
}

/**
 * Horizontal or vertical visual separator consuming centralized theme spacing and border tokens.
 */
export function Divider({
  orientation = "horizontal",
  spacing = "md",
  label,
  color = theme.colors.border,
  style,
  testID,
}: DividerProps): React.JSX.Element {
  const margin = resolveDividerMargin(spacing);

  if (orientation === "vertical") {
    return (
      <View
        testID={testID}
        style={[
          styles.verticalLine,
          { backgroundColor: color, marginHorizontal: margin },
          style,
        ]}
      />
    );
  }

  const trimmedLabel = label?.trim();
  if (trimmedLabel) {
    return (
      <View testID={testID} style={[styles.labeledRow, { marginVertical: margin }, style]}>
        <View style={[styles.horizontalFlexLine, { backgroundColor: color }]} />
        <Text style={styles.label}>{trimmedLabel}</Text>
        <View style={[styles.horizontalFlexLine, { backgroundColor: color }]} />
      </View>
    );
  }

  return (
    <View
      testID={testID}
      style={[
        styles.horizontalLine,
        { backgroundColor: color, marginVertical: margin },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  horizontalLine: {
    width: "100%",
    height: 1,
  },
  horizontalFlexLine: {
    flex: 1,
    height: 1,
  },
  verticalLine: {
    width: 1,
    alignSelf: "stretch",
  },
  labeledRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
  },
  label: {
    ...theme.typography.caption,
    marginHorizontal: theme.spacing.sm + theme.spacing.xxs,
    color: theme.colors.textMuted,
  },
});
