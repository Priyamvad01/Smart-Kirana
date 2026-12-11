import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useTranslation } from "@/hooks";
import { theme } from "@/theme";

export type AppButtonVariant = "primary" | "secondary" | "outline" | "danger";

export interface AppButtonProps {
  readonly label: string;
  readonly onPress?: () => void;
  readonly variant?: AppButtonVariant;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly fullWidth?: boolean;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

interface VariantStyleSpec {
  readonly backgroundColor: string;
  readonly textColor: string;
  readonly borderColor: string;
  readonly borderWidth: number;
}

const BUTTON_VARIANTS: Record<AppButtonVariant, VariantStyleSpec> = {
  primary: {
    backgroundColor: theme.colors.primary,
    textColor: theme.colors.onPrimary,
    borderColor: theme.colors.primary,
    borderWidth: 1,
  },
  secondary: {
    backgroundColor: theme.colors.primarySoft,
    textColor: theme.colors.onSecondary,
    borderColor: theme.colors.primaryBorder,
    borderWidth: 1,
  },
  outline: {
    backgroundColor: theme.colors.surface,
    textColor: theme.colors.text,
    borderColor: theme.colors.borderStrong,
    borderWidth: 1,
  },
  danger: {
    backgroundColor: theme.colors.error,
    textColor: theme.colors.onError,
    borderColor: theme.colors.error,
    borderWidth: 1,
  },
};

export function resolveButtonInteractionState(options: {
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly hasOnPress?: boolean;
}): { readonly isDisabled: boolean; readonly canTriggerPress: boolean } {
  const isDisabled = Boolean(options.disabled || options.loading);
  return {
    isDisabled,
    canTriggerPress: !isDisabled && Boolean(options.hasOnPress),
  };
}

/**
 * Accessible, touch-friendly button backed by centralized Smart Kirana theme tokens.
 */
export function AppButton({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  loading = false,
  fullWidth = true,
  accessibilityLabel,
  accessibilityHint,
  style,
  testID,
}: AppButtonProps): React.JSX.Element {
  const { t } = useTranslation();
  const variantSpec = BUTTON_VARIANTS[variant];
  const { isDisabled, canTriggerPress } = resolveButtonInteractionState({
    disabled,
    loading,
    hasOnPress: Boolean(onPress),
  });
  const resolvedHint = accessibilityHint ?? (loading ? t("a11y.buttonBusyHint") : undefined);

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={resolvedHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={canTriggerPress ? onPress : undefined}
      style={({ pressed }) => [
        styles.base,
        fullWidth ? styles.fullWidth : null,
        {
          backgroundColor: isDisabled
            ? theme.colors.disabledBackground
            : variantSpec.backgroundColor,
          borderColor: isDisabled ? theme.colors.border : variantSpec.borderColor,
          borderWidth: variantSpec.borderWidth,
        },
        pressed && canTriggerPress ? styles.pressed : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          size="small"
          color={isDisabled ? theme.colors.textDisabled : variantSpec.textColor}
          style={styles.spinner}
        />
      ) : null}
      <Text
        style={[
          styles.label,
          { color: isDisabled ? theme.colors.textDisabled : variantSpec.textColor },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    borderRadius: theme.radii.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  fullWidth: {
    width: "100%",
  },
  pressed: {
    opacity: 0.82,
  },
  spinner: {
    marginRight: theme.spacing.sm,
  },
  label: {
    ...theme.typography.button,
    flexShrink: 1,
    textAlign: "center",
  },
});
