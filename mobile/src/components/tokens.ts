import { theme } from "@/theme";

/**
 * Backward-compatible alias exports backed strictly by centralized @/theme tokens.
 */
export const COMPONENT_SPACING = theme.spacing;

export const COMPONENT_COLORS = {
  background: theme.colors.background,
  surface: theme.colors.surface,
  surfaceMuted: theme.colors.surfaceMuted,
  border: theme.colors.border,
  borderStrong: theme.colors.borderStrong,
  primary: theme.colors.primary,
  primaryText: theme.colors.onPrimary,
  secondaryBg: theme.colors.primarySoft,
  secondaryText: theme.colors.secondary,
  danger: theme.colors.error,
  dangerBg: theme.colors.errorBackground,
  dangerText: theme.colors.onError,
  textPrimary: theme.colors.text,
  textSecondary: theme.colors.textSecondary,
  textMuted: theme.colors.textMuted,
  disabledBg: theme.colors.disabledBackground,
  disabledText: theme.colors.textDisabled,
} as const;

export const TOUCH_TARGET_MIN_HEIGHT = theme.layout.touchTargetMinHeight;
