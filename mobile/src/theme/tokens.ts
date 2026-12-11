import type { ViewStyle } from "react-native";

export const spacing = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radii = {
  none: 0,
  xs: 6,
  sm: 8,
  md: 10,
  lg: 12,
  xl: 16,
  pill: 999,
} as const;

export const shadows: Record<"none" | "sm" | "md", ViewStyle> = {
  none: {
    elevation: 0,
  },
  sm: {
    elevation: 2,
    shadowColor: "#13201A",
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  md: {
    elevation: 4,
    shadowColor: "#13201A",
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
};

export const layout = {
  touchTargetMinHeight: 48,
  compactActionMinHeight: 36,
  cardMaxWidthCompact: 380,
  contentMaxWidth: 520,
  breakpoints: {
    compactMaxWidth: 360,
    tabletMinWidth: 600,
  },
} as const;

export type ThemeSpacing = typeof spacing;
export type ThemeRadii = typeof radii;
export type ThemeLayout = typeof layout;
