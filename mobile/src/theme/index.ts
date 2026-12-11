import { colors } from "./colors";
import { layout, radii, shadows, spacing } from "./tokens";
import { typography } from "./typography";

export const theme = {
  colors,
  typography,
  spacing,
  radii,
  shadows,
  layout,
} as const;

export type AppTheme = typeof theme;

export { colors } from "./colors";
export type { StatusColorSet, ThemeColors } from "./colors";

export {
  clampFontSize,
  getResponsiveMetrics,
  getScreenSizeCategory,
  useResponsiveLayout,
} from "./responsive";
export type {
  ResponsiveLayoutState,
  ResponsiveMetrics,
  ScreenSizeCategory,
} from "./responsive";

export { layout, radii, shadows, spacing } from "./tokens";
export type { ThemeLayout, ThemeRadii, ThemeSpacing } from "./tokens";

export { fontFamilies, typography } from "./typography";
export type { ThemeTypography, TypographyVariant } from "./typography";
