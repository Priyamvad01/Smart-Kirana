import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { AppButton } from "@/components/AppButton";
import { AppTextInput } from "@/components/AppTextInput";
import { StatusBadge } from "@/components/StatusBadge";
import { useTranslation } from "@/hooks";
import {
  getShoppingListMutationErrorKey,
  type TranslationKey,
} from "@/localization";
import { theme } from "@/theme";
import {
  APPROVED_STANDARD_UNITS,
  MAX_CUSTOM_PRODUCT_NAME_LENGTH,
  MAX_CUSTOM_REQUEST_NOTES_LENGTH,
  MAX_UNIT_LABEL_LENGTH,
  type AddCustomProductRequestInput,
  type AddCustomRequestResult,
  type ShoppingListCustomRequestItem,
} from "@/utils";

export interface CustomProductRequestFormProps {
  readonly storeId?: string;
  readonly customerId?: string | null;
  readonly onSubmitRequest: (input: AddCustomProductRequestInput) => AddCustomRequestResult;
  readonly onCancel?: () => void;
  readonly onSuccess?: (item: ShoppingListCustomRequestItem) => void;
  readonly initialProductName?: string;
  readonly initialQuantityText?: string;
  readonly initialUnitText?: string;
  readonly initialNotes?: string;
}

/**
 * Reusable Phase 35 form for requesting groceries missing from the official catalog.
 * Preserves customer-entered text verbatim, enforces store/customer scoping, supports
 * optional quantity/unit (validated when entered), and never renders prices or images.
 */
export function CustomProductRequestForm({
  storeId,
  customerId,
  onSubmitRequest,
  onCancel,
  onSuccess,
  initialProductName = "",
  initialQuantityText = "",
  initialUnitText = "",
  initialNotes = "",
}: CustomProductRequestFormProps): React.JSX.Element {
  const { t } = useTranslation();
  const [productName, setProductName] = useState<string>(initialProductName);
  const [quantityText, setQuantityText] = useState<string>(initialQuantityText);
  const [unitText, setUnitText] = useState<string>(initialUnitText);
  const [notes, setNotes] = useState<string>(initialNotes);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);

  const handleSubmit = (): void => {
    const result = onSubmitRequest({
      storeId,
      customerId,
      customProductName: productName,
      quantityText,
      unitText,
      notes,
    });

    if (!result.ok) {
      setErrorKey(getShoppingListMutationErrorKey(result.errorCode));
      return;
    }

    setProductName("");
    setQuantityText("");
    setUnitText("");
    setNotes("");
    setErrorKey(null);
    onSuccess?.(result.item);
  };

  return (
    <View style={styles.container}>
      <View style={styles.badgeRow}>
        <StatusBadge label={t("customRequest.sectionBadge")} tone="warning" size="sm" />
      </View>

      <AppTextInput
        label={t("customRequest.productNameLabel")}
        required
        placeholder={t("customRequest.productNamePlaceholder")}
        accessibilityLabel={t("customRequest.productNameLabel")}
        value={productName}
        maxLength={MAX_CUSTOM_PRODUCT_NAME_LENGTH + 20}
        onChangeText={(text) => {
          setErrorKey(null);
          setProductName(text);
        }}
      />

      <View style={styles.qtyRow}>
        <View style={styles.qtyCol}>
          <AppTextInput
            label={t("customRequest.quantityOptionalLabel")}
            placeholder={t("customRequest.quantityOptionalPlaceholder")}
            accessibilityLabel={t("customRequest.quantityOptionalLabel")}
            keyboardType="decimal-pad"
            value={quantityText}
            onChangeText={(text) => {
              setErrorKey(null);
              setQuantityText(text);
            }}
          />
        </View>
        <View style={styles.unitCol}>
          <AppTextInput
            label={t("customRequest.unitOptionalLabel")}
            placeholder={t("customRequest.unitOptionalPlaceholder")}
            accessibilityLabel={t("customRequest.unitOptionalLabel")}
            value={unitText}
            maxLength={MAX_UNIT_LABEL_LENGTH + 10}
            onChangeText={(text) => {
              setErrorKey(null);
              setUnitText(text);
            }}
          />
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.unitChipsRow}
        accessibilityLabel={t("quantity.suggestionsLabel")}
      >
        {APPROVED_STANDARD_UNITS.map((unit) => {
          const isSelected = unitText.trim().toLowerCase() === unit;
          return (
            <Pressable
              key={unit}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={t("quantity.selectUnitA11y", {
                unit,
                product: productName.trim() || t("customRequest.productNameLabel"),
              })}
              onPress={() => {
                setErrorKey(null);
                setUnitText(unit);
              }}
              style={({ pressed }) => [
                styles.unitChip,
                isSelected ? styles.unitChipSelected : styles.unitChipDefault,
                pressed ? styles.unitChipPressed : null,
              ]}
            >
              <Text
                style={[
                  styles.unitChipText,
                  isSelected ? styles.unitChipTextSelected : styles.unitChipTextDefault,
                ]}
              >
                {unit}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <AppTextInput
        label={t("customRequest.noteLabel")}
        placeholder={t("customRequest.notePlaceholder")}
        accessibilityLabel={t("customRequest.noteLabel")}
        multiline
        numberOfLines={3}
        maxLength={MAX_CUSTOM_REQUEST_NOTES_LENGTH + 20}
        value={notes}
        onChangeText={(text) => {
          setErrorKey(null);
          setNotes(text);
        }}
        style={styles.notesInput}
      />

      {errorKey ? (
        <View accessibilityLiveRegion="polite" style={styles.errorBanner}>
          <Text style={styles.errorText}>{t(errorKey)}</Text>
        </View>
      ) : null}

      <Text style={styles.disclaimerText}>{t("customRequest.disclaimer")}</Text>

      <View style={styles.actionsRow}>
        <AppButton
          label={t("customRequest.submitButton")}
          variant="primary"
          fullWidth={false}
          style={styles.actionButtonFlex}
          accessibilityLabel={t("customRequest.submitButtonA11y")}
          onPress={handleSubmit}
        />
        {onCancel ? (
          <AppButton
            label={t("customRequest.cancelButton")}
            variant="secondary"
            fullWidth={false}
            style={styles.actionButtonFlex}
            accessibilityLabel={t("customRequest.cancelButtonA11y")}
            onPress={onCancel}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  qtyRow: {
    flexDirection: "row",
    gap: theme.spacing.sm,
    width: "100%",
  },
  qtyCol: {
    flex: 1,
  },
  unitCol: {
    flex: 1,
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
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.pill,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  unitChipDefault: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.borderStrong,
  },
  unitChipSelected: {
    backgroundColor: theme.colors.primarySoft,
    borderColor: theme.colors.primary,
  },
  unitChipPressed: {
    opacity: 0.85,
  },
  unitChipText: {
    ...theme.typography.caption,
    fontWeight: "600",
  },
  unitChipTextDefault: {
    color: theme.colors.textSecondary,
  },
  unitChipTextSelected: {
    color: theme.colors.primary,
  },
  notesInput: {
    minHeight: 72,
    textAlignVertical: "top",
    paddingTop: theme.spacing.xs,
  },
  errorBanner: {
    backgroundColor: theme.colors.errorBackground,
    borderRadius: theme.radii.sm,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
  },
  errorText: {
    ...theme.typography.caption,
    color: theme.colors.errorText,
    fontWeight: "600",
  },
  disclaimerText: {
    ...theme.typography.caption,
    color: theme.colors.textMuted,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xxs,
  },
  actionButtonFlex: {
    flex: 1,
    minWidth: 132,
  },
});
