import React from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { AppButton, type AppButtonVariant } from "@/components/AppButton";
import { AppCard } from "@/components/AppCard";
import { StatusBadge, type StatusTone } from "@/components/StatusBadge";
import { theme } from "@/theme";

export interface FeedbackStateBoxProps {
  readonly badge?: string;
  readonly badgeTone: StatusTone;
  readonly title: string;
  readonly message?: string;
  readonly actionLabel?: string;
  readonly actionVariant?: AppButtonVariant;
  readonly onAction?: () => void;
  readonly actionLoading?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Shared state presentation card reused by EmptyState and ErrorState.
 */
export function FeedbackStateBox({
  badge,
  badgeTone,
  title,
  message,
  actionLabel,
  actionVariant = "primary",
  onAction,
  actionLoading = false,
  style,
  testID,
}: FeedbackStateBoxProps): React.JSX.Element {
  return (
    <AppCard testID={testID} style={[styles.card, style]}>
      {badge ? (
        <View style={styles.badgeWrapper}>
          <StatusBadge label={badge} tone={badgeTone} size="sm" />
        </View>
      ) : null}
      <Text style={styles.title}>{title}</Text>
      {message ? <Text style={styles.message}>{message}</Text> : null}
      {actionLabel && onAction ? (
        <View style={styles.actionWrapper}>
          <AppButton
            label={actionLabel}
            variant={actionVariant}
            onPress={onAction}
            loading={actionLoading}
          />
        </View>
      ) : null}
    </AppCard>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: "center",
    maxWidth: theme.layout.cardMaxWidthCompact,
    alignSelf: "center",
  },
  badgeWrapper: {
    marginBottom: theme.spacing.sm + theme.spacing.xxs,
  },
  title: {
    ...theme.typography.h2,
    fontSize: 18,
    lineHeight: 26,
    color: theme.colors.text,
    textAlign: "center",
    marginBottom: theme.spacing.xs + theme.spacing.xxs,
  },
  message: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    textAlign: "center",
  },
  actionWrapper: {
    width: "100%",
    marginTop: theme.spacing.lg + theme.spacing.xxs,
  },
});
