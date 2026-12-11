/**
 * Centralized semantic color palette for the Smart Kirana Android application.
 */
export interface StatusColorSet {
  readonly background: string;
  readonly text: string;
  readonly border: string;
  readonly dot: string;
}

export const colors = {
  // Brand & Primary Actions
  primary: "#1B6B46",
  primaryPressed: "#145336",
  primarySoft: "#E8F4EE",
  primaryBorder: "#C5E1D2",
  onPrimary: "#FFFFFF",

  // Secondary Accent
  secondary: "#155437",
  secondarySoft: "#E6F4F1",
  secondaryBorder: "#BEE3DB",
  onSecondary: "#155437",

  // Surfaces & Canvas
  background: "#F6F8F7",
  surface: "#FFFFFF",
  surfaceMuted: "#F1F5F3",
  surfaceElevated: "#FFFFFF",

  // Typography Hierarchy
  text: "#13201A",
  textSecondary: "#4F6058",
  textMuted: "#6B7C73",
  textDisabled: "#8A9A92",

  // Borders & Interactive States
  border: "#D5DFDA",
  borderStrong: "#9FB3A9",
  disabledBackground: "#E4EAE7",

  // Semantic Feedback States
  success: "#1B6B46",
  successBackground: "#E8F4EE",
  successText: "#155437",

  warning: "#D97706",
  warningBackground: "#FEF3C7",
  warningText: "#92400E",

  error: "#B42318",
  errorBackground: "#FEE4E2",
  errorText: "#B42318",
  onError: "#FFFFFF",

  info: "#0284C7",
  infoBackground: "#E0F2FE",
  infoText: "#075985",

  status: {
    neutral: {
      background: "#F1F5F3",
      text: "#4F6058",
      border: "#D5DFDA",
      dot: "#6B7C73",
    },
    success: {
      background: "#E8F4EE",
      text: "#155437",
      border: "#C5E1D2",
      dot: "#1B6B46",
    },
    warning: {
      background: "#FEF3C7",
      text: "#92400E",
      border: "#FDE68A",
      dot: "#D97706",
    },
    error: {
      background: "#FEE4E2",
      text: "#B42318",
      border: "#FECACA",
      dot: "#B42318",
    },
    info: {
      background: "#E0F2FE",
      text: "#075985",
      border: "#BAE6FD",
      dot: "#0284C7",
    },
  } satisfies Record<"neutral" | "success" | "warning" | "error" | "info", StatusColorSet>,
} as const;

export type ThemeColors = typeof colors;
