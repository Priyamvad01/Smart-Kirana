import React from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { theme } from "@/theme";

export interface SectionHeadingProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly actionLabel?: string;
  readonly onActionPress?: () => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Accessible bilingual-safe section heading with wrapping text and inline action link.
 */
export function SectionHeading({
  title,
  subtitle,
  actionLabel,
  onActionPress,
  style,
  testID,
}: SectionHeadingProps): React.JSX.Element {
  return (
    <View testID={testID} style={[styles.container, style]}>
      <View style={styles.textColumn}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>

      {actionLabel && onActionPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onActionPress}
          style={({ pressed }) => [styles.actionBtn, pressed ? styles.pressed : null]}
        >
          <Text style={styles.actionText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.md,
  },
  textColumn: {
    flex: 1,
    flexShrink: 1,
  },
  title: {
    ...theme.typography.h3,
    color: theme.colors.text,
  },
  subtitle: {
    ...theme.typography.caption,
    marginTop: theme.spacing.xxs,
    color: theme.colors.textSecondary,
  },
  actionBtn: {
    minHeight: theme.layout.compactActionMinHeight,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs + theme.spacing.xxs,
    justifyContent: "center",
    flexShrink: 0,
  },
  actionText: {
    ...theme.typography.label,
    color: theme.colors.primary,
  },
  pressed: {
    opacity: 0.7,
  },
});
