import type { BottomTabNavigationOptions } from "@react-navigation/bottom-tabs";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";

import { theme } from "@/theme";

/**
 * Shared theme-driven navigation header and tab-bar options for Smart Kirana flows.
 */
export const DEFAULT_STACK_SCREEN_OPTIONS: NativeStackNavigationOptions = {
  headerTitleAlign: "center",
  headerTintColor: theme.colors.text,
  headerStyle: {
    backgroundColor: theme.colors.surface,
  },
  headerTitleStyle: {
    fontFamily: theme.typography.h3.fontFamily,
    fontSize: theme.typography.h3.fontSize,
    fontWeight: theme.typography.h3.fontWeight,
    color: theme.colors.text,
  },
  contentStyle: {
    backgroundColor: theme.colors.background,
  },
};

export const DEFAULT_TAB_SCREEN_OPTIONS: BottomTabNavigationOptions = {
  headerTitleAlign: "center",
  headerTintColor: theme.colors.text,
  headerStyle: {
    backgroundColor: theme.colors.surface,
  },
  headerTitleStyle: {
    fontFamily: theme.typography.h3.fontFamily,
    fontSize: theme.typography.h3.fontSize,
    fontWeight: theme.typography.h3.fontWeight,
    color: theme.colors.text,
  },
  tabBarActiveTintColor: theme.colors.primary,
  tabBarInactiveTintColor: theme.colors.textMuted,
  tabBarStyle: {
    backgroundColor: theme.colors.surface,
    borderTopColor: theme.colors.border,
  },
  tabBarLabelStyle: {
    fontFamily: theme.typography.caption.fontFamily,
    fontSize: theme.typography.caption.fontSize,
    fontWeight: "600",
  },
};
