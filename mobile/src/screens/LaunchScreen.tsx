import React from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  AppButton,
  AppCard,
  Divider,
  LanguageSelector,
  ScreenContainer,
  SectionHeading,
  StatusBadge,
} from "@/components";
import { useTranslation } from "@/hooks";
import type { TranslationKey } from "@/localization";
import type { RootFlowRouteName, RootStackScreenProps } from "@/navigation";
import { theme } from "@/theme";

const PREVIEW_FLOW_ROUTES: ReadonlyArray<{
  readonly routeName: RootFlowRouteName;
  readonly labelKey: TranslationKey;
}> = [
  { routeName: "AuthFlow", labelKey: "launch.previewAuth" },
  { routeName: "CustomerFlow", labelKey: "launch.previewCustomer" },
  { routeName: "ShopkeeperFlow", labelKey: "launch.previewShopkeeper" },
];

/**
 * Smart Kirana initial launch screen consuming centralized theme & Phase 28 Hindi/English localization.
 */
export function LaunchScreen({ navigation }: RootStackScreenProps<"Launch">): React.JSX.Element {
  const { t } = useTranslation();

  return (
    <ScreenContainer scrollable centered edges={["top", "bottom"]}>
      <AppCard elevated style={styles.card}>
        <View style={styles.badgeRow}>
          <StatusBadge label={t("common.platformLabel")} tone="success" />
        </View>
        <Text style={styles.title}>{t("common.appName")}</Text>
        <Text style={styles.bilingualSubtitle}>{t("common.appSubtitle")}</Text>
        <Text style={styles.subtitle}>{t("common.appTagline")}</Text>

        <Divider spacing="lg" />

        <LanguageSelector
          title={t("launch.languageTitle")}
          subtitle={t("launch.languageSubtitle")}
        />

        <Divider spacing="lg" />

        <SectionHeading
          title={t("launch.navSectionTitle")}
          subtitle={t("launch.navSectionSubtitle")}
          style={styles.sectionHeading}
        />

        <View style={styles.navActions}>
          {PREVIEW_FLOW_ROUTES.map((item) => (
            <AppButton
              key={item.routeName}
              label={t(item.labelKey)}
              variant="outline"
              onPress={() => navigation.navigate(item.routeName)}
            />
          ))}
        </View>
      </AppCard>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  card: {
    maxWidth: theme.layout.cardMaxWidthCompact,
    alignItems: "center",
  },
  badgeRow: {
    marginBottom: theme.spacing.md + theme.spacing.xxs,
  },
  title: {
    ...theme.typography.display,
    color: theme.colors.text,
    textAlign: "center",
    marginBottom: theme.spacing.xs,
  },
  bilingualSubtitle: {
    ...theme.typography.subtitle,
    color: theme.colors.primary,
    textAlign: "center",
    marginBottom: theme.spacing.sm,
  },
  subtitle: {
    ...theme.typography.body,
    color: theme.colors.textSecondary,
    textAlign: "center",
  },
  sectionHeading: {
    marginBottom: theme.spacing.md,
  },
  navActions: {
    width: "100%",
    gap: theme.spacing.sm + theme.spacing.xxs,
  },
});
