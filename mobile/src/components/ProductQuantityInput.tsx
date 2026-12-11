import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { AppTextInput } from "@/components/AppTextInput";
import { StatusBadge } from "@/components/StatusBadge";
import { useTranslation } from "@/hooks";
import { theme, useResponsiveLayout } from "@/theme";
import {
  APPROVED_STANDARD_UNITS,
  MAX_UNIT_LABEL_LENGTH,
  validateProductQuantityDraft,
} from "@/utils";

export interface ProductQuantityInputProps {
  readonly productName: string;
  readonly quantityText: string;
  readonly unitText: string;
  readonly quantityTouched?: boolean;
  readonly unitTouched?: boolean;
  readonly disabled?: boolean;
  readonly onChangeQuantity: (value: string) => void;
  readonly onChangeUnit: (value: string) => void;
  readonly testID?: string;
}

/**
 * Reusable Phase 31 manual quantity & free-form unit entry component.
 * Provides all 10 approved standard unit suggestions without restricting custom unit input,
 * enforces minimum 48dp Android touch targets, and never translates user-entered values.
 */
export function ProductQuantityInput({
  productName,
  quantityText,
  unitText,
  quantityTouched = false,
  unitTouched = false,
  disabled = false,
  onChangeQuantity,
  onChangeUnit,
  testID,
}: ProductQuantityInputProps): React.JSX.Element {
  const { t } = useTranslation();
  const responsive = useResponsiveLayout();
  const validation = validateProductQuantityDraft({ quantityText, unitText });

  const showQuantityError =
    !disabled &&
    (quantityTouched || quantityText.length > 0) &&
    validation.quantityErrorCode !== null;

  const quantityErrorMessage = showQuantityError
    ? validation.quantityErrorCode === "EMPTY_QUANTITY"
      ? t("quantity.errors.emptyQuantity")
      : t("quantity.errors.invalidQuantity")
    : null;

  const showUnitError =
    !disabled &&
    (unitTouched || unitText.length > 0) &&
    validation.unitErrorCode !== null;

  const unitErrorMessage = showUnitError
    ? validation.unitErrorCode === "EMPTY_UNIT"
      ? t("quantity.errors.emptyUnit")
      : t("quantity.errors.unitTooLong")
    : null;

  const normalizedSelectedUnit = unitText.trim().toLowerCase();

  return (
    <View testID={testID} style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionLabel}>{t("quantity.sectionLabel")}</Text>
        {!disabled && validation.isValid ? (
          <StatusBadge
            label={t("quantity.enteredPreview", {
              quantity: validation.preservedQuantityText ?? quantityText,
              unit: validation.preservedUnitText ?? unitText,
            })}
            tone="success"
            size="sm"
          />
        ) : null}
      </View>

      {disabled ? (
        <Text style={styles.disabledNotice}>{t("quantity.unavailableNotice")}</Text>
      ) : (
        <>
          <View
            style={[
              styles.inputsRow,
              responsive.isCompact ? styles.inputsRowCompact : null,
            ]}
          >
            <AppTextInput
              label={t("quantity.quantityLabel")}
              required
              placeholder={t("quantity.quantityPlaceholder")}
              accessibilityLabel={t("quantity.quantityA11y", { product: productName })}
              keyboardType="decimal-pad"
              value={quantityText}
              onChangeText={onChangeQuantity}
              errorText={quantityErrorMessage}
              containerStyle={
                responsive.isCompact ? styles.inputFull : styles.quantityInputFlex
              }
            />

            <AppTextInput
              label={t("quantity.unitLabel")}
              required
              placeholder={t("quantity.unitPlaceholder")}
              accessibilityLabel={t("quantity.unitA11y", { product: productName })}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={MAX_UNIT_LABEL_LENGTH + 10}
              value={unitText}
              onChangeText={onChangeUnit}
              errorText={unitErrorMessage}
              containerStyle={
                responsive.isCompact ? styles.inputFull : styles.unitInputFlex
              }
            />
          </View>

          <Text style={styles.suggestionsLabel}>{t("quantity.suggestionsLabel")}</Text>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.unitChipsRow}
            accessibilityLabel={t("quantity.suggestionsLabel")}
          >
            {APPROVED_STANDARD_UNITS.map((unit) => {
              const isSelected = normalizedSelectedUnit === unit;
              return (
                <Pressable
                  key={unit}
                  accessibilityRole="button"
                  accessibilityLabel={t("quantity.selectUnitA11y", { unit })}
                  accessibilityState={{ selected: isSelected, disabled: false }}
                  onPress={() => onChangeUnit(unit)}
                  style={({ pressed }) => [
                    styles.unitChip,
                    isSelected ? styles.unitChipSelected : styles.unitChipUnselected,
                    pressed ? styles.unitChipPressed : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.unitChipText,
                      isSelected ? styles.unitChipTextSelected : styles.unitChipTextUnselected,
                    ]}
                  >
                    {unit}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    flexWrap: "wrap",
  },
  sectionLabel: {
    ...theme.typography.label,
    color: theme.colors.textSecondary,
  },
  disabledNotice: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  inputsRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing.sm,
    width: "100%",
  },
  inputsRowCompact: {
    flexDirection: "column",
  },
  inputFull: {
    width: "100%",
  },
  quantityInputFlex: {
    flex: 1,
    minWidth: 110,
  },
  unitInputFlex: {
    flex: 1.3,
    minWidth: 130,
  },
  suggestionsLabel: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
    marginTop: theme.spacing.xxs,
  },
  unitChipsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xxs,
  },
  unitChip: {
    minHeight: theme.layout.touchTargetMinHeight,
    minWidth: theme.layout.touchTargetMinHeight,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  unitChipSelected: {
    backgroundColor: theme.colors.primarySoft,
    borderColor: theme.colors.primary,
  },
  unitChipUnselected: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.borderStrong,
  },
  unitChipPressed: {
    opacity: 0.85,
  },
  unitChipText: {
    ...theme.typography.label,
  },
  unitChipTextSelected: {
    color: theme.colors.primary,
  },
  unitChipTextUnselected: {
    color: theme.colors.textSecondary,
  },
});
