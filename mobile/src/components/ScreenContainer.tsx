import React from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";

import { theme, useResponsiveLayout } from "@/theme";

export interface ScreenContainerProps {
  readonly children: React.ReactNode;
  readonly scrollable?: boolean;
  readonly centered?: boolean;
  readonly padded?: boolean;
  readonly keyboardAware?: boolean;
  readonly constrainWidth?: boolean;
  readonly edges?: readonly Edge[];
  readonly backgroundColor?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Responsive, safe-area and keyboard-aware screen container adapting across Android densities.
 */
export function ScreenContainer({
  children,
  scrollable = false,
  centered = false,
  padded = true,
  keyboardAware = true,
  constrainWidth = true,
  edges = ["bottom"],
  backgroundColor = theme.colors.background,
  style,
  contentContainerStyle,
  testID,
}: ScreenContainerProps): React.JSX.Element {
  const responsive = useResponsiveLayout();

  const responsivePaddingStyle: ViewStyle | null = padded
    ? {
        paddingHorizontal: responsive.horizontalPadding,
        paddingVertical: responsive.verticalPadding,
      }
    : null;

  const maxWidthStyle: ViewStyle | null =
    constrainWidth && responsive.isTablet
      ? {
          maxWidth: theme.layout.contentMaxWidth,
          alignSelf: "center",
        }
      : null;

  const layoutStyles = [
    styles.content,
    responsivePaddingStyle,
    maxWidthStyle,
    centered ? styles.centered : null,
    contentContainerStyle,
  ];

  const body = scrollable ? (
    <ScrollView
      contentContainerStyle={[styles.scrollContent, ...layoutStyles]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flexFill, ...layoutStyles]}>{children}</View>
  );

  return (
    <SafeAreaView
      testID={testID}
      edges={edges}
      style={[styles.safeArea, { backgroundColor }, style]}
    >
      {keyboardAware ? (
        <KeyboardAvoidingView
          style={styles.flexFill}
          behavior={Platform.OS === "android" ? "height" : "padding"}
        >
          {body}
        </KeyboardAvoidingView>
      ) : (
        body
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flexFill: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  content: {
    width: "100%",
  },
  centered: {
    alignItems: "center",
    justifyContent: "center",
  },
});
