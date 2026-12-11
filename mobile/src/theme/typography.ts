import { Platform, type TextStyle } from "react-native";

/**
 * Platform-native sans-serif font stacks supporting clean English (Latin)
 * and Hindi (Devanagari) fallback rendering on Android without external font bundles.
 */
export const fontFamilies = {
  regular: Platform.select({ android: "sans-serif", default: "System" }),
  medium: Platform.select({ android: "sans-serif-medium", default: "System" }),
} as const;

/**
 * Bilingual-safe typography scale with generous line heights (1.35x-1.5x)
 * so Hindi Devanagari matras above and below characters never clip on Android.
 */
export const typography = {
  display: {
    fontFamily: fontFamilies.medium,
    fontSize: 28,
    lineHeight: 38,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  h1: {
    fontFamily: fontFamilies.medium,
    fontSize: 24,
    lineHeight: 34,
    fontWeight: "700",
  },
  h2: {
    fontFamily: fontFamilies.medium,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: "700",
  },
  h3: {
    fontFamily: fontFamilies.medium,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: "700",
  },
  subtitle: {
    fontFamily: fontFamilies.regular,
    fontSize: 15,
    lineHeight: 23,
    fontWeight: "500",
  },
  body: {
    fontFamily: fontFamilies.regular,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: "400",
  },
  bodySmall: {
    fontFamily: fontFamilies.regular,
    fontSize: 14,
    lineHeight: 21,
    fontWeight: "400",
  },
  label: {
    fontFamily: fontFamilies.medium,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "600",
  },
  button: {
    fontFamily: fontFamilies.medium,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
  },
  caption: {
    fontFamily: fontFamilies.regular,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: "500",
  },
  badge: {
    fontFamily: fontFamilies.medium,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
} as const satisfies Record<string, TextStyle>;

export type ThemeTypography = typeof typography;
export type TypographyVariant = keyof typeof typography;
