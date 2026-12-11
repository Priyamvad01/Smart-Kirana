import { useMemo } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets, type EdgeInsets } from "react-native-safe-area-context";

import { layout, spacing } from "@/theme/tokens";

export type ScreenSizeCategory = "compact" | "regular" | "tablet";

export interface ResponsiveMetrics {
  readonly sizeCategory: ScreenSizeCategory;
  readonly isCompact: boolean;
  readonly isTablet: boolean;
  readonly isLandscape: boolean;
  readonly horizontalPadding: number;
  readonly verticalPadding: number;
  readonly contentMaxWidth: number;
}

export interface ResponsiveLayoutState extends ResponsiveMetrics {
  readonly width: number;
  readonly height: number;
  readonly fontScale: number;
  readonly insets: EdgeInsets;
}

export function getScreenSizeCategory(width: number): ScreenSizeCategory {
  if (width < layout.breakpoints.compactMaxWidth) {
    return "compact";
  }
  if (width >= layout.breakpoints.tabletMinWidth) {
    return "tablet";
  }
  return "regular";
}

/**
 * Clamp accessibility font scaling cleanly within readable bounds to prevent overflow.
 */
export function clampFontSize(
  baseSize: number,
  fontScale: number,
  maxMultiplier = 1.25,
): number {
  const safeScale = Math.min(Math.max(fontScale || 1, 0.85), maxMultiplier);
  return Math.round(baseSize * safeScale);
}

/**
 * Pure responsive layout metrics calculator for small, regular, and tablet Android screens.
 */
export function getResponsiveMetrics(dimensions: {
  readonly width: number;
  readonly height: number;
}): ResponsiveMetrics {
  const sizeCategory = getScreenSizeCategory(dimensions.width);
  const isCompact = sizeCategory === "compact";
  const isTablet = sizeCategory === "tablet";
  const isLandscape = dimensions.width > dimensions.height;

  const horizontalPadding = isCompact
    ? spacing.md + spacing.xxs
    : isTablet
      ? spacing.xl + spacing.xs
      : spacing.lg + spacing.xs;

  const verticalPadding = isCompact ? spacing.md : spacing.lg;

  const contentMaxWidth = isTablet
    ? layout.contentMaxWidth
    : Math.max(dimensions.width - horizontalPadding * 2, 240);

  return {
    sizeCategory,
    isCompact,
    isTablet,
    isLandscape,
    horizontalPadding,
    verticalPadding,
    contentMaxWidth,
  };
}

/**
 * React hook providing reactive screen dimensions, safe-area insets, and responsive layout tokens.
 */
export function useResponsiveLayout(): ResponsiveLayoutState {
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  return useMemo(() => {
    const metrics = getResponsiveMetrics({ width, height });
    return {
      ...metrics,
      width,
      height,
      fontScale,
      insets,
    };
  }, [width, height, fontScale, insets]);
}
