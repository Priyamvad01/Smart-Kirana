import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import React from "react";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "..", "src");

function makeStub(name) {
  return function Host(props) {
    return React.createElement(name, props, props?.children);
  };
}

const rnStub = {
  ActivityIndicator: makeStub("ActivityIndicator"),
  KeyboardAvoidingView: makeStub("KeyboardAvoidingView"),
  Platform: {
    OS: "android",
    select(spec) {
      return spec.android ?? spec.default;
    },
  },
  Pressable: makeStub("Pressable"),
  ScrollView: makeStub("ScrollView"),
  StyleSheet: {
    create(styles) {
      return styles;
    },
  },
  Text: makeStub("Text"),
  TextInput: makeStub("TextInput"),
  View: makeStub("View"),
  useWindowDimensions() {
    return { width: 390, height: 844, scale: 3, fontScale: 1 };
  },
};

const safeAreaStub = {
  SafeAreaView: makeStub("SafeAreaView"),
  useSafeAreaInsets() {
    return { top: 24, bottom: 16, left: 0, right: 0 };
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react-native") {
      return { shortCircuit: true, url: "virtual:theme-rn" };
    }
    if (specifier === "react-native-safe-area-context") {
      return { shortCircuit: true, url: "virtual:theme-safe-area" };
    }
    if (specifier.startsWith("@/")) {
      const base = path.join(SRC_ROOT, specifier.slice(2));
      for (const candidate of [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.ts")]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { shortCircuit: true, url: pathToFileURL(candidate).href };
        }
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith(pathToFileURL(SRC_ROOT).href)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const base = path.resolve(parentDir, specifier);
      for (const candidate of [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.ts")]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { shortCircuit: true, url: pathToFileURL(candidate).href };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "virtual:theme-rn") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export const ActivityIndicator = globalThis.__THEME_RN_STUB__.ActivityIndicator;\n"
          + "export const KeyboardAvoidingView = globalThis.__THEME_RN_STUB__.KeyboardAvoidingView;\n"
          + "export const Platform = globalThis.__THEME_RN_STUB__.Platform;\n"
          + "export const Pressable = globalThis.__THEME_RN_STUB__.Pressable;\n"
          + "export const ScrollView = globalThis.__THEME_RN_STUB__.ScrollView;\n"
          + "export const StyleSheet = globalThis.__THEME_RN_STUB__.StyleSheet;\n"
          + "export const Text = globalThis.__THEME_RN_STUB__.Text;\n"
          + "export const TextInput = globalThis.__THEME_RN_STUB__.TextInput;\n"
          + "export const View = globalThis.__THEME_RN_STUB__.View;\n"
          + "export const useWindowDimensions = globalThis.__THEME_RN_STUB__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:theme-safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export const SafeAreaView = globalThis.__THEME_SA_STUB__.SafeAreaView;\n"
          + "export const useSafeAreaInsets = globalThis.__THEME_SA_STUB__.useSafeAreaInsets;\n",
      };
    }
    if (url.startsWith(pathToFileURL(SRC_ROOT).href) && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
      const filePath = fileURLToPath(url);
      const raw = fs.readFileSync(filePath, "utf8");
      const transpiled = ts.transpileModule(raw, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      });
      return { shortCircuit: true, format: "module", source: transpiled.outputText };
    }
    return nextLoad(url, context);
  },
});

globalThis.__THEME_RN_STUB__ = rnStub;
globalThis.__THEME_SA_STUB__ = safeAreaStub;

const {
  theme,
  colors,
  typography,
  spacing,
  radii,
  shadows,
  layout,
  clampFontSize,
  getResponsiveMetrics,
  getScreenSizeCategory,
} = await import("@/theme");
const legacyTokens = await import("@/components/tokens");
const { getStatusToneColors } = await import("@/components");

test("Theme defines semantic colors, spacing, radii, shadows, and touch-target layout tokens", () => {
  assert.ok(theme.colors === colors);
  assert.ok(colors.primary);
  assert.ok(colors.secondary);
  assert.ok(colors.background);
  assert.ok(colors.surface);
  assert.ok(colors.text);
  assert.ok(colors.textMuted);
  assert.ok(colors.border);
  assert.ok(colors.success);
  assert.ok(colors.warning);
  assert.ok(colors.error);

  for (const tone of ["neutral", "success", "warning", "error", "info"]) {
    const token = colors.status[tone];
    const compat = getStatusToneColors(tone);
    assert.equal(compat.backgroundColor, token.background);
    assert.equal(compat.textColor, token.text);
    assert.equal(compat.dotColor, token.dot);
  }

  assert.equal(layout.touchTargetMinHeight, 48);
  assert.ok(spacing.md < spacing.lg && spacing.lg < spacing.xl);
  assert.ok(radii.md < radii.xl && radii.pill === 999);
  assert.ok((shadows.sm.elevation ?? 0) > 0);
  assert.equal(legacyTokens.COMPONENT_COLORS.primary, colors.primary);
  assert.equal(legacyTokens.TOUCH_TARGET_MIN_HEIGHT, layout.touchTargetMinHeight);
});

test("Typography scale provides Android-safe Hindi/Devanagari clearance without clipping", () => {
  for (const variantName of [
    "display",
    "h1",
    "h2",
    "h3",
    "subtitle",
    "body",
    "bodySmall",
    "label",
    "button",
    "caption",
    "badge",
  ]) {
    const style = typography[variantName];
    assert.ok(style, `Missing typography variant ${variantName}`);
    assert.ok(style.fontSize >= 11);
    assert.ok(
      style.lineHeight >= Math.ceil(style.fontSize * 1.3),
      `${variantName} lineHeight (${style.lineHeight}) should provide >= 1.3x Devanagari clearance over fontSize (${style.fontSize})`,
    );
    assert.ok(style.fontFamily === "sans-serif" || style.fontFamily === "sans-serif-medium");
  }
});

test("Responsive metrics adapt cleanly across compact, regular, and tablet Android viewports", () => {
  assert.equal(getScreenSizeCategory(320), "compact");
  assert.equal(getScreenSizeCategory(390), "regular");
  assert.equal(getScreenSizeCategory(720), "tablet");

  const compact = getResponsiveMetrics({ width: 320, height: 568 });
  const regular = getResponsiveMetrics({ width: 390, height: 844 });
  const tablet = getResponsiveMetrics({ width: 800, height: 1280 });
  const landscape = getResponsiveMetrics({ width: 800, height: 390 });

  assert.equal(compact.isCompact, true);
  assert.equal(regular.isCompact, false);
  assert.equal(tablet.isTablet, true);
  assert.equal(landscape.isLandscape, true);
  assert.ok(compact.horizontalPadding < regular.horizontalPadding);
  assert.ok(regular.horizontalPadding < tablet.horizontalPadding);
  assert.equal(tablet.contentMaxWidth, layout.contentMaxWidth);
  assert.ok(compact.contentMaxWidth <= 320);

  assert.equal(clampFontSize(16, 1), 16);
  assert.equal(clampFontSize(16, 2.5), 20);
  assert.equal(clampFontSize(16, 0.5), 14);
});
