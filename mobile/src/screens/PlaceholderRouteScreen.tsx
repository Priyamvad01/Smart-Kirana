import React from "react";
import { StyleSheet, Text, View } from "react-native";

import { AppButton, AppCard, ScreenContainer, StatusBadge } from "@/components";
import { theme } from "@/theme";

export interface PlaceholderAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly variant?: "primary" | "secondary";
}

export interface PlaceholderRouteScreenProps {
  readonly badge: string;
  readonly title: string;
  readonly description: string;
  readonly actions?: ReadonlyArray<PlaceholderAction>;
}

/**
 * Minimal parameterized placeholder screen consuming Phase 25 theme & responsive layout tokens.
 */
export function PlaceholderRouteScreen({
  badge,
  title,
  description,
  actions = [],
}: PlaceholderRouteScreenProps): React.JSX.Element {
  return (
    <ScreenContainer scrollable centered edges={["bottom"]}>
      <AppCard elevated style={styles.card}>
        <View style={styles.badgeWrapper}>
          <StatusBadge label={badge} tone="success" size="sm" />
        </View>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.description}>{description}</Text>

        {actions.length > 0 ? (
          <View style={styles.actionsContainer}>
            {actions.map((action) => (
              <AppButton
                key={action.label}
                label={action.label}
                variant={action.variant === "secondary" ? "outline" : "primary"}
                onPress={action.onPress}
              />
            ))}
          </View>
        ) : null}
      </AppCard>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  card: {
    maxWidth: theme.layout.cardMaxWidthCompact,
    alignItems: "center",
  },
  badgeWrapper: {
    marginBottom: theme.spacing.md,
  },
  title: {
    ...theme.typography.h2,
    color: theme.colors.text,
    textAlign: "center",
    marginBottom: theme.spacing.sm,
  },
  description: {
    ...theme.typography.bodySmall,
    color: theme.colors.textSecondary,
    textAlign: "center",
  },
  actionsContainer: {
    width: "100%",
    marginTop: theme.spacing.lg + theme.spacing.xs,
    gap: theme.spacing.sm + theme.spacing.xxs,
  },
});
