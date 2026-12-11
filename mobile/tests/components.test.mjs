import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire, registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import React from "react";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = path.resolve(__dirname, "..");
const SRC_ROOT = path.join(MOBILE_ROOT, "src");
const require = createRequire(import.meta.url);

// Lightweight Node 26 hook to compile project @/* TSX/TS files and stub RN primitives without Jest/Babel.
const realReactState = {
  value: undefined,
  setter(next) {
    realReactState.value = typeof next === "function" ? next(realReactState.value) : next;
  },
};

function makeHostStub(name) {
  return function HostComponent(props) {
    return React.createElement(name, props, props?.children);
  };
}

const rnStub = {
  ActivityIndicator: makeHostStub("ActivityIndicator"),
  KeyboardAvoidingView: makeHostStub("KeyboardAvoidingView"),
  Platform: {
    OS: "android",
    select(spec) {
      return spec.android ?? spec.default;
    },
  },
  Pressable: makeHostStub("Pressable"),
  ScrollView: makeHostStub("ScrollView"),
  StyleSheet: {
    create(styles) {
      return styles;
    },
  },
  Text: makeHostStub("Text"),
  TextInput: makeHostStub("TextInput"),
  View: makeHostStub("View"),
  useWindowDimensions() {
    return { width: 390, height: 844, scale: 3, fontScale: 1 };
  },
};

const safeAreaStub = {
  SafeAreaView: makeHostStub("SafeAreaView"),
  useSafeAreaInsets() {
    return { top: 24, bottom: 16, left: 0, right: 0 };
  },
};

function runWithCleanHookMock(fn, initialState = false) {
  realReactState.value = initialState;
  return fn();
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "real:react") {
      return nextResolve("react", { ...context, parentURL: import.meta.url });
    }
    if (specifier === "react" && context.parentURL?.startsWith(pathToFileURL(SRC_ROOT).href)) {
      return { shortCircuit: true, url: "virtual:react" };
    }
    if (specifier === "react-native") {
      return { shortCircuit: true, url: "virtual:react-native" };
    }
    if (specifier === "react-native-safe-area-context") {
      return { shortCircuit: true, url: "virtual:react-native-safe-area-context" };
    }
    if (specifier === "@react-native-async-storage/async-storage") {
      return { shortCircuit: true, url: "virtual:async-storage" };
    }
    if (specifier.startsWith("@/")) {
      const base = path.join(SRC_ROOT, specifier.slice(2));
      for (const candidate of [
        base,
        `${base}.tsx`,
        `${base}.ts`,
        path.join(base, "index.tsx"),
        path.join(base, "index.ts"),
      ]) {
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
      for (const candidate of [
        base,
        `${base}.tsx`,
        `${base}.ts`,
        path.join(base, "index.tsx"),
        path.join(base, "index.ts"),
      ]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return { shortCircuit: true, url: pathToFileURL(candidate).href };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "virtual:react") {
      return {
        shortCircuit: true,
        format: "module",
        source: 'import * as RealReact from "real:react";\n'
          + 'export * from "real:react";\n'
          + 'export function useState(initial) { return globalThis.__USE_STATE_HOOK__(initial); }\n'
          + 'export function useContext(ctx) { return ctx?._currentValue; }\n'
          + 'export function useCallback(fn) { return fn; }\n'
          + 'export function useEffect() {}\n'
          + 'export function useRef(initial) { return { current: initial }; }\n'
          + 'export function useMemo(factory) { return factory(); }\n'
          + 'export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n',
      };
    }
    if (url === "virtual:async-storage") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export default { getItem: async () => null, setItem: async () => {} };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export const ActivityIndicator = globalThis.__RN_STUB__.ActivityIndicator;\n"
          + "export const KeyboardAvoidingView = globalThis.__RN_STUB__.KeyboardAvoidingView;\n"
          + "export const Platform = globalThis.__RN_STUB__.Platform;\n"
          + "export const Pressable = globalThis.__RN_STUB__.Pressable;\n"
          + "export const ScrollView = globalThis.__RN_STUB__.ScrollView;\n"
          + "export const StyleSheet = globalThis.__RN_STUB__.StyleSheet;\n"
          + "export const Text = globalThis.__RN_STUB__.Text;\n"
          + "export const TextInput = globalThis.__RN_STUB__.TextInput;\n"
          + "export const View = globalThis.__RN_STUB__.View;\n"
          + "export const useWindowDimensions = globalThis.__RN_STUB__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:react-native-safe-area-context") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export const SafeAreaView = globalThis.__SAFE_AREA_STUB__.SafeAreaView;\n"
          + "export const useSafeAreaInsets = globalThis.__SAFE_AREA_STUB__.useSafeAreaInsets;\n",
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
      return {
        shortCircuit: true,
        format: "module",
        source: transpiled.outputText,
      };
    }
    return nextLoad(url, context);
  },
});

globalThis.__RN_STUB__ = rnStub;
globalThis.__SAFE_AREA_STUB__ = safeAreaStub;
globalThis.__USE_STATE_HOOK__ = (initial) => {
  if (realReactState.value === undefined) {
    realReactState.value = typeof initial === "function" ? initial() : initial;
  }
  return [realReactState.value, realReactState.setter];
};
assert.ok(require);

const components = await import("@/components");
const {
  AppButton,
  AppCard,
  AppTextInput,
  Divider,
  EmptyState,
  ErrorState,
  LoadingIndicator,
  ScreenContainer,
  SectionHeading,
  StatusBadge,
  getStatusToneColors,
  resolveButtonInteractionState,
  resolveDividerMargin,
  resolveInputBorderColor,
} = components;

function collectElements(node, predicate, results = []) {
  if (!node || typeof node !== "object") {
    return results;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectElements(item, predicate, results);
    }
    return results;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) {
      results.push(node);
    }
    if (node.props && "children" in node.props) {
      collectElements(node.props.children, predicate, results);
    }
  }
  return results;
}

function renderWithSimpleState(renderFn, initialState = undefined) {
  return runWithCleanHookMock(renderFn, initialState);
}

test("AppButton handles variants, accessibility, disabled, and loading states cleanly", () => {
  assert.deepEqual(
    resolveButtonInteractionState({ disabled: false, loading: false, hasOnPress: true }),
    { isDisabled: false, canTriggerPress: true },
  );
  assert.deepEqual(
    resolveButtonInteractionState({ disabled: true, loading: false, hasOnPress: true }),
    { isDisabled: true, canTriggerPress: false },
  );
  assert.deepEqual(
    resolveButtonInteractionState({ disabled: false, loading: true, hasOnPress: true }),
    { isDisabled: true, canTriggerPress: false },
  );

  let pressed = 0;
  const activeTree = AppButton({
    label: "Save Customer",
    variant: "primary",
    onPress: () => {
      pressed += 1;
    },
  });
  assert.equal(activeTree.props.accessibilityRole, "button");
  assert.equal(activeTree.props.accessibilityLabel, "Save Customer");
  assert.deepEqual(activeTree.props.accessibilityState, { disabled: false, busy: false });
  activeTree.props.onPress();
  assert.equal(pressed, 1);

  const loadingTree = AppButton({
    label: "Saving...",
    variant: "secondary",
    loading: true,
    onPress: () => {
      pressed += 1;
    },
  });
  assert.equal(loadingTree.props.disabled, true);
  assert.equal(loadingTree.props.onPress, undefined);
  assert.deepEqual(loadingTree.props.accessibilityState, { disabled: true, busy: true });
  const spinners = collectElements(loadingTree, (el) => el.type === rnStub.ActivityIndicator);
  assert.equal(spinners.length, 1);
  assert.equal(pressed, 1);
});

test("AppTextInput resolves border colors and renders label, required marker, helper, and error state", () => {
  const defaultColor = resolveInputBorderColor({
    hasError: false,
    isFocused: false,
    isEditable: true,
  });
  const focusedColor = resolveInputBorderColor({
    hasError: false,
    isFocused: true,
    isEditable: true,
  });
  const errorColor = resolveInputBorderColor({
    hasError: true,
    isFocused: true,
    isEditable: true,
  });
  const disabledColor = resolveInputBorderColor({
    hasError: true,
    isFocused: true,
    isEditable: false,
  });
  assert.notEqual(defaultColor, focusedColor);
  assert.notEqual(focusedColor, errorColor);
  assert.notEqual(errorColor, disabledColor);

  const withError = renderWithSimpleState(() =>
    AppTextInput({
      label: "Mobile Number",
      required: true,
      helperText: "10-digit mobile number",
      errorText: "Enter a valid mobile number",
    }),
  );
  const textsErr = collectElements(withError, (el) => el.type === rnStub.Text);
  const textContentErr = textsErr.map((t) => collectElements(t, () => false) && t.props.children).flat();
  assert.ok(textContentErr.includes("Enter a valid mobile number"));
  assert.ok(!textContentErr.includes("10-digit mobile number"));

  const withHelper = renderWithSimpleState(() =>
    AppTextInput({
      label: "Store Name",
      helperText: "Shown to store customers",
      editable: false,
    }),
  );
  const inputs = collectElements(withHelper, (el) => el.type === rnStub.TextInput);
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0]?.props.editable, false);
  assert.deepEqual(inputs[0]?.props.accessibilityState, { disabled: true });
});

test("AppCard and ScreenContainer support static, pressable, centered, and scrollable modes", () => {
  const staticCard = AppCard({ children: React.createElement(rnStub.Text, null, "Body") });
  assert.equal(staticCard.type, rnStub.View);

  let cardTapped = false;
  const pressableCard = AppCard({
    children: React.createElement(rnStub.Text, null, "Tap"),
    onPress: () => {
      cardTapped = true;
    },
    accessibilityLabel: "Tap card",
  });
  assert.equal(pressableCard.type, rnStub.Pressable);
  pressableCard.props.onPress();
  assert.equal(cardTapped, true);

  const staticScreen = ScreenContainer({
    children: React.createElement(rnStub.View, null),
    scrollable: false,
  });
  assert.equal(staticScreen.type, safeAreaStub.SafeAreaView);
  assert.equal(collectElements(staticScreen, (el) => el.type === rnStub.KeyboardAvoidingView).length, 1);
  assert.equal(collectElements(staticScreen, (el) => el.type === rnStub.ScrollView).length, 0);

  const scrollScreen = ScreenContainer({
    children: React.createElement(rnStub.View, null),
    scrollable: true,
    keyboardAware: false,
  });
  assert.equal(collectElements(scrollScreen, (el) => el.type === rnStub.KeyboardAvoidingView).length, 0);
  assert.equal(collectElements(scrollScreen, (el) => el.type === rnStub.ScrollView).length, 1);
});

test("LoadingIndicator, EmptyState, and ErrorState expose accessibility and callback behavior", () => {
  const loader = LoadingIndicator({ message: "Fetching catalog...", fullScreen: true });
  assert.equal(loader.props.accessibilityRole, "progressbar");
  assert.equal(loader.props.accessibilityLabel, "Fetching catalog...");

  let actionCount = 0;
  const emptyTree = EmptyState({
    title: "No items found",
    description: "Add products to get started.",
    actionLabel: "Refresh",
    onAction: () => {
      actionCount += 1;
    },
  });
  assert.equal(emptyTree.props.badgeTone, "neutral");
  assert.equal(emptyTree.props.actionLabel, "Refresh");
  emptyTree.props.onAction();
  assert.equal(actionCount, 1);

  let retried = 0;
  const errorTree = ErrorState({
    message: "Network unavailable",
    onRetry: () => {
      retried += 1;
    },
  });
  assert.equal(errorTree.props.badgeTone, "error");
  assert.equal(errorTree.props.title, "Something went wrong");
  assert.equal(errorTree.props.actionLabel, "Try Again");
  errorTree.props.onAction();
  assert.equal(retried, 1);
});

test("SectionHeading, Divider, and StatusBadge render expected semantics and styles", () => {
  let headingAction = 0;
  const heading = SectionHeading({
    title: "Categories",
    subtitle: "Bilingual product groups",
    actionLabel: "View All",
    onActionPress: () => {
      headingAction += 1;
    },
  });
  const headerTexts = collectElements(
    heading,
    (el) => el.type === rnStub.Text && el.props.accessibilityRole === "header",
  );
  assert.equal(headerTexts.length, 1);
  assert.equal(headerTexts[0]?.props.children, "Categories");
  const actionBtns = collectElements(heading, (el) => el.type === rnStub.Pressable);
  assert.equal(actionBtns.length, 1);
  actionBtns[0]?.props.onPress();
  assert.equal(headingAction, 1);

  assert.equal(resolveDividerMargin("none"), 0);
  assert.ok(resolveDividerMargin("lg") > resolveDividerMargin("sm"));
  const labeledDivider = Divider({ label: "OR" });
  const dividerTexts = collectElements(labeledDivider, (el) => el.type === rnStub.Text);
  assert.equal(dividerTexts[0]?.props.children, "OR");
  const verticalDivider = Divider({ orientation: "vertical" });
  assert.equal(verticalDivider.type, rnStub.View);

  for (const tone of ["neutral", "success", "warning", "error", "info"]) {
    const colors = getStatusToneColors(tone);
    assert.ok(colors.backgroundColor && colors.textColor && colors.dotColor);
  }
  const badge = StatusBadge({ label: "VERIFIED", tone: "success", showDot: true });
  assert.equal(badge.props.accessibilityRole, "text");
  assert.equal(badge.props.accessibilityLabel, "VERIFIED");
});
