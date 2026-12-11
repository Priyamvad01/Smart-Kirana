import React, { useState } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { useTranslation } from "@/hooks";
import { theme } from "@/theme";

export interface AppTextInputProps extends TextInputProps {
  readonly label?: string;
  readonly helperText?: string;
  readonly errorText?: string | null;
  readonly required?: boolean;
  readonly requiredError?: boolean;
  readonly containerStyle?: StyleProp<ViewStyle>;
  readonly inputStyle?: StyleProp<TextStyle>;
}

export function resolveInputBorderColor(options: {
  readonly hasError: boolean;
  readonly isFocused: boolean;
  readonly isEditable: boolean;
}): string {
  if (!options.isEditable) {
    return theme.colors.border;
  }
  if (options.hasError) {
    return theme.colors.error;
  }
  if (options.isFocused) {
    return theme.colors.primary;
  }
  return theme.colors.borderStrong;
}

/**
 * Accessible bilingual-ready text input consuming centralized Smart Kirana theme tokens.
 */
export function AppTextInput({
  label,
  helperText,
  errorText,
  required = false,
  requiredError = false,
  editable = true,
  containerStyle,
  inputStyle,
  onFocus,
  onBlur,
  accessibilityLabel,
  accessibilityHint,
  placeholderTextColor = theme.colors.textMuted,
  ...rest
}: AppTextInputProps): React.JSX.Element {
  const { t } = useTranslation();
  const [isFocused, setIsFocused] = useState(false);
  const customError = errorText?.trim() ? errorText.trim() : null;
  const trimmedError = customError ?? (requiredError ? t("validation.requiredField") : null);
  const hasError = trimmedError !== null;
  const borderColor = resolveInputBorderColor({
    hasError,
    isFocused,
    isEditable: editable,
  });

  const handleFocus: NonNullable<TextInputProps["onFocus"]> = (event) => {
    setIsFocused(true);
    onFocus?.(event);
  };

  const handleBlur: NonNullable<TextInputProps["onBlur"]> = (event) => {
    setIsFocused(false);
    onBlur?.(event);
  };

  return (
    <View style={[styles.container, containerStyle]}>
      {label ? (
        <Text style={styles.label}>
          {label}
          {required ? <Text style={styles.requiredMark}> *</Text> : null}
        </Text>
      ) : null}

      <TextInput
        {...rest}
        editable={editable}
        onFocus={handleFocus}
        onBlur={handleBlur}
        placeholderTextColor={placeholderTextColor}
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityHint={accessibilityHint ?? (required ? t("a11y.requiredFieldHint") : undefined)}
        accessibilityState={{ disabled: !editable }}
        style={[
          styles.input,
          { borderColor },
          !editable ? styles.inputDisabled : null,
          inputStyle,
        ]}
      />

      {hasError ? (
        <Text accessibilityLiveRegion="polite" style={styles.errorText}>
          {trimmedError}
        </Text>
      ) : helperText ? (
        <Text style={styles.helperText}>{helperText}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
  },
  label: {
    ...theme.typography.label,
    color: theme.colors.text,
    marginBottom: theme.spacing.xs + theme.spacing.xxs,
  },
  requiredMark: {
    color: theme.colors.error,
  },
  input: {
    ...theme.typography.body,
    minHeight: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.md + theme.spacing.xxs,
    paddingVertical: theme.spacing.sm + theme.spacing.xxs,
    borderWidth: 1.5,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    color: theme.colors.text,
  },
  inputDisabled: {
    backgroundColor: theme.colors.surfaceMuted,
    color: theme.colors.textDisabled,
  },
  helperText: {
    ...theme.typography.caption,
    marginTop: theme.spacing.xs,
    color: theme.colors.textSecondary,
  },
  errorText: {
    ...theme.typography.caption,
    marginTop: theme.spacing.xs,
    color: theme.colors.errorText,
  },
});
