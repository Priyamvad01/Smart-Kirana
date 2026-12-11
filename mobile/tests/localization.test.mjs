import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import React from "react";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = path.resolve(__dirname, "..");
const SRC_ROOT = path.join(MOBILE_ROOT, "src");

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
      return { shortCircuit: true, url: "virtual:safe-area" };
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
        source:
          'import * as RealReact from "real:react";\n' +
          'export * from "real:react";\n' +
          "export function useState(initial) { return [initial, () => {}]; }\n" +
          "export function useContext(ctx) { return globalThis.__I18N_TEST_CTX__ ?? ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { return { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__I18N_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__I18N_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__I18N_RN__.Platform;\n" +
          "export const Pressable = globalThis.__I18N_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__I18N_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__I18N_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__I18N_RN__.Text;\n" +
          "export const TextInput = globalThis.__I18N_RN__.TextInput;\n" +
          "export const View = globalThis.__I18N_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__I18N_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__I18N_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__I18N_SAFE_AREA__.useSafeAreaInsets;\n",
      };
    }
    if (url === "virtual:async-storage") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export default { getItem: async () => null, setItem: async () => {} };\n",
      };
    }
    if (url.startsWith(pathToFileURL(SRC_ROOT).href) && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
      const filePath = fileURLToPath(url);
      const source = fs.readFileSync(filePath, "utf8");
      const transpiled = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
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

globalThis.__I18N_RN__ = rnStub;
globalThis.__I18N_SAFE_AREA__ = safeAreaStub;

const localization = await import("../src/localization/index.ts");
const components = await import("../src/components/index.ts");
const { LaunchScreen } = await import("../src/screens/LaunchScreen.tsx");

function collectLeafKeys(obj, prefix = "") {
  const keys = [];
  for (const [key, val] of Object.entries(obj)) {
    const nextPath = prefix ? `${prefix}.${key}` : key;
    if (typeof val === "string") {
      keys.push(nextPath);
    } else if (val && typeof val === "object") {
      keys.push(...collectLeafKeys(val, nextPath));
    }
  }
  return keys.sort();
}

function renderTree(element) {
  if (element === null || element === undefined || typeof element === "boolean") {
    return null;
  }
  if (typeof element === "string" || typeof element === "number") {
    return element;
  }
  if (Array.isArray(element)) {
    return element.map(renderTree);
  }
  if (typeof element.type === "function") {
    return renderTree(element.type(element.props));
  }
  return {
    type: element.type,
    props: element.props,
    children: renderTree(element.props?.children),
  };
}

function collectTextInline(node) {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(collectTextInline).join("");
  }
  return collectTextInline(node.children);
}

function collectStrings(node, acc = []) {
  if (node === null || node === undefined || typeof node === "boolean") {
    return acc;
  }
  if (typeof node === "string" || typeof node === "number") {
    acc.push(String(node));
    return acc;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectStrings(item, acc);
    }
    return acc;
  }
  if (node.type === "Text") {
    acc.push(collectTextInline(node.children));
    return acc;
  }
  collectStrings(node.children, acc);
  return acc;
}

function findNodes(node, predicate, acc = []) {
  if (!node || typeof node !== "object") {
    return acc;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      findNodes(item, predicate, acc);
    }
    return acc;
  }
  if (predicate(node)) {
    acc.push(node);
  }
  findNodes(node.children, predicate, acc);
  return acc;
}

test("English and Hindi translation dictionaries maintain 100% key parity and non-empty strings", () => {
  const enKeys = collectLeafKeys(localization.enTranslations);
  const hiKeys = collectLeafKeys(localization.hiTranslations);

  assert.deepEqual(enKeys, hiKeys);
  assert.ok(enKeys.length >= 45);

  const enT = localization.createTranslator("en");
  const hiT = localization.createTranslator("hi");

  for (const key of enKeys) {
    assert.ok(enT(key).trim().length > 0, `Empty English translation for key: ${key}`);
    assert.ok(hiT(key).trim().length > 0, `Empty Hindi translation for key: ${key}`);
  }
});

test("resolveTranslation handles English/Hindi lookup, interpolation, and missing-key fallback safely", () => {
  assert.equal(
    localization.resolveTranslation("en", "customerDashboard.welcomeCustomer", {
      name: "Priya Verma",
    }),
    "Welcome, Priya Verma",
  );
  assert.equal(
    localization.resolveTranslation("hi", "customerDashboard.welcomeCustomer", {
      name: "Priya Verma",
    }),
    "नमस्ते, Priya Verma",
  );
  assert.equal(
    localization.resolveTranslation("hi", "nonexistent.section.missingKey"),
    "nonexistent.section.missingKey",
  );
  assert.equal(localization.normalizeSupportedLanguage(" HI "), "hi");
  assert.equal(localization.normalizeSupportedLanguage("en"), "en");
  assert.equal(localization.normalizeSupportedLanguage("fr"), null);
  assert.equal(localization.normalizeSupportedLanguage(null), null);
});

test("Language preference storage defaults to English, persists Hindi across restarts, and recovers from invalid/failing storage", async () => {
  const freshStorage = localization.createMemoryLanguageStorage(null);
  assert.equal(await localization.loadPersistedLanguage(freshStorage), "en");

  const savedHi = await localization.savePersistedLanguage("hi", freshStorage);
  assert.equal(savedHi, true);
  assert.equal(freshStorage.readSync(), "hi");
  assert.equal(await localization.loadPersistedLanguage(freshStorage), "hi");

  const rejectedInvalid = await localization.savePersistedLanguage("es", freshStorage);
  assert.equal(rejectedInvalid, false);
  assert.equal(await localization.loadPersistedLanguage(freshStorage), "hi");

  const corruptStorage = localization.createMemoryLanguageStorage("invalid-code");
  assert.equal(await localization.loadPersistedLanguage(corruptStorage), "en");

  const failingStorage = {
    async getItem() {
      throw new Error("Storage read unavailable");
    },
    async setItem() {
      throw new Error("Storage write unavailable");
    },
  };
  assert.equal(await localization.loadPersistedLanguage(failingStorage), "en");
  assert.equal(await localization.savePersistedLanguage("hi", failingStorage), false);
});

test("LanguageSelector & LaunchScreen switch immediately between English and Hindi while keeping navigation intact", async () => {
  const storage = localization.createMemoryLanguageStorage("en");
  let activeLanguage = "en";
  let currentTranslator = localization.createTranslator("en");
  const persistedChanges = [];

  const bindContext = (lang) => {
    activeLanguage = lang;
    currentTranslator = localization.createTranslator(lang);
    globalThis.__I18N_TEST_CTX__ = {
      language: activeLanguage,
      isHydrated: true,
      isSaving: false,
      setLanguage: async (next) => {
        await localization.savePersistedLanguage(next, storage);
        persistedChanges.push(next);
        bindContext(next);
      },
      toggleLanguage: async () => {
        const next = activeLanguage === "en" ? "hi" : "en";
        await localization.savePersistedLanguage(next, storage);
        bindContext(next);
      },
      t: currentTranslator,
    };
  };

  try {
    bindContext("en");
    const navigatedRoutes = [];
    const nav = {
      navigate(routeName) {
        navigatedRoutes.push(routeName);
      },
    };

    const enTree = renderTree(React.createElement(LaunchScreen, { navigation: nav }));
    const enText = collectStrings(enTree).join(" | ");
    assert.ok(enText.includes("Smart Kirana"));
    assert.ok(enText.includes("Preview Customer Flow"));

    const hindiRadio = findNodes(
      enTree,
      (node) =>
        node.type === "Pressable" &&
        node.props?.accessibilityRole === "radio" &&
        node.props?.accessibilityLabel?.includes("हिन्दी"),
    )[0];
    assert.ok(hindiRadio, "Hindi radio option missing in LanguageSelector");

    hindiRadio.props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(storage.readSync(), "hi");
    assert.deepEqual(persistedChanges, ["hi"]);

    const hiTree = renderTree(React.createElement(LaunchScreen, { navigation: nav }));
    const hiText = collectStrings(hiTree).join(" | ");
    assert.ok(hiText.includes("स्मार्ट किराना"));
    assert.ok(hiText.includes("ग्राहक फ्लो देखें"));

    const customerBtn = findNodes(
      hiTree,
      (node) =>
        node.type === "Pressable" &&
        node.props?.accessibilityRole === "button" &&
        node.props?.accessibilityLabel === "ग्राहक फ्लो देखें",
    )[0];
    assert.ok(customerBtn);
    customerBtn.props.onPress();
    assert.deepEqual(navigatedRoutes, ["CustomerFlow"]);
  } finally {
    delete globalThis.__I18N_TEST_CTX__;
  }
});
