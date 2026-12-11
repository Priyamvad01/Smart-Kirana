import React from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { useTranslation } from "@/hooks/useTranslation";
import { LANGUAGE_OPTIONS } from "@/localization";
import { theme } from "@/theme";
import type { SupportedLanguage } from "@/types";

export interface LanguageSelectorProps {
  readonly compact?: boolean;
  readonly showHeading?: boolean;
  readonly title?: string;
  readonly subtitle?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly onLanguageChange?: (language: SupportedLanguage) => void;
}

/**
 * Reusable bilingual English / Hindi selector integrated with centralized LanguageContext & theme.
 */
export function LanguageSelector({
  compact = false,
  showHeading = true,
  title,
  subtitle,
  style,
  testID,
  onLanguageChange,
}: LanguageSelectorProps): React.JSX.Element {
  const { language, setLanguage, t } = useTranslation();

  const resolvedTitle = title ?? t("common.language.title");
  const resolvedSubtitle = subtitle ?? t("common.language.subtitle");

  const handleSelect = (code: SupportedLanguage): void => {
    void setLanguage(code);
    onLanguageChange?.(code);
  };

  return (
    <View testID={testID} style={[styles.container, style]}>
      {showHeading ? (
        <View style={styles.headerBlock}>
          <Text style={styles.title}>{resolvedTitle}</Text>
          {resolvedSubtitle ? <Text style={styles.subtitle}>{resolvedSubtitle}</Text> : null}
        </View>
      ) : null}

      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={resolvedTitle}
        style={[styles.optionsRow, compact ? styles.optionsRowCompact : null]}
      >
        {LANGUAGE_OPTIONS.map((option) => {
          const isSelected = option.code === language;
          return (
            <Pressable
              key={option.code}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={t("a11y.selectLanguageOption", {
                language: option.nativeLabel,
              })}
              onPress={() => handleSelect(option.code)}
              style={({ pressed }) => [
                styles.optionButton,
                compact ? styles.optionButtonCompact : null,
                isSelected ? styles.optionSelected : styles.optionUnselected,
                pressed ? styles.optionPressed : null,
              ]}
            >
              <Text
                style={[
                  styles.optionShortCode,
                  isSelected ? styles.optionTextSelected : styles.optionTextUnselected,
                ]}
              >
                {option.shortCode}
              </Text>
              <Text
                style={[
                  styles.optionLabel,
                  isSelected ? styles.optionTextSelected : styles.optionTextUnselected,
                ]}
              >
                {option.nativeLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    gap: theme.spacing.sm,
  },
  headerBlock: {
    gap: theme.spacing.xxs,
  },
  title: {
    ...theme.typography.label,
    color: theme.colors.text,
  },
  subtitle: {
    ...theme.typography.caption,
    color: theme.colors.textSecondary,
  },
  optionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    width: "100%",
  },
  optionsRowCompact: {
    gap: theme.spacing.xs,
  },
  optionButton: {
    flex: 1,
    minWidth: 120,
    minHeight: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing.xs,
  },
  optionButtonCompact: {
    minWidth: 100,
    paddingHorizontal: theme.spacing.sm,
  },
  optionSelected: {
    backgroundColor: theme.colors.primarySoft,
    borderColor: theme.colors.primary,
  },
  optionUnselected: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.borderStrong,
  },
  optionPressed: {
    opacity: 0.85,
  },
  optionShortCode: {
    ...theme.typography.badge,
  },
  optionLabel: {
    ...theme.typography.button,
  },
  optionTextSelected: {
    color: theme.colors.primary,
  },
  optionTextUnselected: {
    color: theme.colors.textSecondary,
  },
});
