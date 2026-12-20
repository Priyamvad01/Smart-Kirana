import React from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useTranslation } from "@/hooks";
import { theme } from "@/theme";
import { formatUnreadBadgeCount } from "@/utils/notificationCenter";

export interface UnreadNotificationBadgeProps {
  readonly unreadCount: number;
  readonly onPress: () => void;
  readonly label?: string;
  readonly compact?: boolean;
  readonly disabled?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Reusable accessible notification entry trigger displaying an unread count badge
 * (hidden when 0, exact integer for 1..99, capped "99+" above 99).
 */
export function UnreadNotificationBadge({
  unreadCount,
  onPress,
  label,
  compact = false,
  disabled = false,
  style,
  testID,
}: UnreadNotificationBadgeProps): React.JSX.Element {
  const { t } = useTranslation();
  const badgeText = formatUnreadBadgeCount(unreadCount);
  const normalizedLabel = label ?? t("notificationCenter.openCenterButton");
  const accessibilityLabel =
    badgeText !== null
      ? t("notificationCenter.badgeA11yLabel", { count: badgeText })
      : t("notificationCenter.badgeNoUnreadA11yLabel");

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        compact ? styles.buttonCompact : styles.buttonRegular,
        badgeText !== null ? styles.buttonUnread : styles.buttonQuiet,
        pressed && !disabled ? styles.buttonPressed : null,
        disabled ? styles.buttonDisabled : null,
        style,
      ]}
    >
      <View style={styles.contentRow}>
        <Text
          style={[
            styles.iconText,
            badgeText !== null ? styles.iconUnread : styles.iconQuiet,
          ]}
          importantForAccessibility="no"
        >
          {"\u25CF"}
        </Text>
        <Text
          numberOfLines={1}
          style={[
            styles.labelText,
            compact ? styles.labelCompact : styles.labelRegular,
            badgeText !== null ? styles.labelUnread : styles.labelQuiet,
          ]}
        >
          {normalizedLabel}
        </Text>
        {badgeText !== null ? (
          <View
            testID={testID ? `${testID}-count` : undefined}
            style={styles.countPill}
          >
            <Text style={styles.countText}>{badgeText}</Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  buttonRegular: {
    minHeight: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  buttonCompact: {
    minHeight: theme.layout.compactActionMinHeight,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xxs,
  },
  buttonUnread: {
    backgroundColor: theme.colors.primarySoft,
    borderColor: theme.colors.primaryBorder,
  },
  buttonQuiet: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
  },
  buttonPressed: {
    backgroundColor: theme.colors.secondarySoft,
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  contentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.xs,
  },
  iconText: {
    fontSize: 10,
    lineHeight: 14,
  },
  iconUnread: {
    color: theme.colors.primary,
  },
  iconQuiet: {
    color: theme.colors.textMuted,
  },
  labelText: {
    color: theme.colors.text,
  },
  labelRegular: {
    ...theme.typography.label,
  },
  labelCompact: {
    ...theme.typography.bodySmall,
    fontWeight: "600",
  },
  labelUnread: {
    color: theme.colors.primary,
  },
  labelQuiet: {
    color: theme.colors.textSecondary,
  },
  countPill: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: theme.spacing.xs,
    borderRadius: theme.radii.pill,
    backgroundColor: theme.colors.error,
    alignItems: "center",
    justifyContent: "center",
  },
  countText: {
    ...theme.typography.caption,
    color: theme.colors.onError,
    fontWeight: "700",
    fontSize: 12,
    lineHeight: 16,
  },
});
