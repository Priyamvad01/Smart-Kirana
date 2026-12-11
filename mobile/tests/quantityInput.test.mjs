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
          "export function useContext(ctx) { if (globalThis.__QTY_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__QTY_LANG_CTX__; } return ctx?._currentValue; }\n" +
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
          "export const ActivityIndicator = globalThis.__QTY_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__QTY_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__QTY_RN__.Platform;\n" +
          "export const Pressable = globalThis.__QTY_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__QTY_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__QTY_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__QTY_RN__.Text;\n" +
          "export const TextInput = globalThis.__QTY_RN__.TextInput;\n" +
          "export const View = globalThis.__QTY_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__QTY_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__QTY_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__QTY_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__QTY_RN__ = rnStub;
globalThis.__QTY_SAFE_AREA__ = safeAreaStub;

const utils = await import("../src/utils/index.ts");
const components = await import("../src/components/index.ts");
const localization = await import("../src/localization/index.ts");
const { CustomerCatalogScreen } = await import("../src/screens/CustomerCatalogScreen.tsx");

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

test("APPROVED_STANDARD_UNITS includes all 10 approved kirana units", () => {
  assert.deepEqual(utils.APPROVED_STANDARD_UNITS, [
    "kg",
    "gram",
    "litre",
    "ml",
    "packet",
    "piece",
    "dozen",
    "bottle",
    "box",
    "bundle",
  ]);
});

test("validateProductQuantityDraft accepts valid quantities/free-form units, preserves exact text, and rejects empty/whitespace/invalid inputs", () => {
  const examples = [
    { quantityText: "5", unitText: "kg", value: 5 },
    { quantityText: "2", unitText: "litre", value: 2 },
    { quantityText: "3", unitText: "packets", value: 3 },
    { quantityText: "500", unitText: "gram", value: 500 },
    { quantityText: "2", unitText: "dozen", value: 2 },
    { quantityText: "0.5", unitText: "किलो", value: 0.5 },
    { quantityText: " 1.250 ", unitText: " Small Tin ", value: 1.25 },
  ];

  for (const sample of examples) {
    const res = utils.validateProductQuantityDraft(sample);
    assert.equal(res.isValid, true);
    assert.equal(res.quantityErrorCode, null);
    assert.equal(res.unitErrorCode, null);
    assert.equal(res.quantityValue, sample.value);
    assert.equal(res.preservedQuantityText, sample.quantityText);
    assert.equal(res.preservedUnitText, sample.unitText);
  }

  for (const emptyQty of ["", "   ", "\t\n"]) {
    const res = utils.validateProductQuantityDraft({ quantityText: emptyQty, unitText: "kg" });
    assert.equal(res.isValid, false);
    assert.equal(res.quantityErrorCode, "EMPTY_QUANTITY");
    assert.equal(res.quantityValue, null);
  }

  for (const invalidQty of ["0", "0.000", "-5", "abc", "5kg", "1.2345", "1.2.3"]) {
    const res = utils.validateProductQuantityDraft({ quantityText: invalidQty, unitText: "kg" });
    assert.equal(res.isValid, false);
    assert.equal(res.quantityErrorCode, "INVALID_QUANTITY");
    assert.equal(res.quantityValue, null);
  }

  for (const emptyUnit of ["", "   "]) {
    const res = utils.validateProductQuantityDraft({ quantityText: "2", unitText: emptyUnit });
    assert.equal(res.isValid, false);
    assert.equal(res.unitErrorCode, "EMPTY_UNIT");
  }

  const tooLongUnit = utils.validateProductQuantityDraft({
    quantityText: "2",
    unitText: "x".repeat(31),
  });
  assert.equal(tooLongUnit.isValid, false);
  assert.equal(tooLongUnit.unitErrorCode, "UNIT_TOO_LONG");
});

test("updateProductQuantityDraft isolates state strictly per product ID without leaking across products", () => {
  let drafts = {};
  drafts = utils.updateProductQuantityDraft(drafts, "prod-atta", { quantityText: "5" }, "kg");
  drafts = utils.updateProductQuantityDraft(drafts, "prod-oil", { quantityText: "2", unitText: "litre" }, "bottle");
  drafts = utils.updateProductQuantityDraft(drafts, "prod-atta", { unitText: "packets" }, "kg");

  const attaDraft = utils.getProductQuantityDraft(drafts, "prod-atta", "kg");
  const oilDraft = utils.getProductQuantityDraft(drafts, "prod-oil", "bottle");
  const untouchedDraft = utils.getProductQuantityDraft(drafts, "prod-spice", "gram");

  assert.equal(attaDraft.quantityText, "5");
  assert.equal(attaDraft.unitText, "packets");
  assert.equal(oilDraft.quantityText, "2");
  assert.equal(oilDraft.unitText, "litre");
  assert.equal(untouchedDraft.quantityText, "");
  assert.equal(untouchedDraft.unitText, "gram");
});

test("ProductQuantityInput renders 10 unit chips, validates whitespace in EN & HI, supports free-form edits, and has no + Add or prices", () => {
  const unitUpdates = [];
  const qtyUpdates = [];

  const validTree = renderTree(
    React.createElement(components.ProductQuantityInput, {
      productName: "Chakki Atta",
      quantityText: "5",
      unitText: "packs",
      quantityTouched: true,
      unitTouched: true,
      onChangeQuantity: (v) => qtyUpdates.push(v),
      onChangeUnit: (v) => unitUpdates.push(v),
    }),
  );

  const enText = collectStrings(validTree).join(" | ");
  assert.ok(enText.includes("Quantity & Unit"));
  assert.ok(enText.includes("5 packs"));
  assert.ok(!enText.includes("+ Add"));
  assert.ok(!enText.includes("₹"));

  const unitChips = findNodes(
    validTree,
    (node) => node.type === "Pressable" && node.props?.accessibilityRole === "button",
  );
  assert.equal(unitChips.length, 10);
  unitChips[3]?.props.onPress();
  assert.deepEqual(unitUpdates, ["ml"]);

  const whitespaceTree = renderTree(
    React.createElement(components.ProductQuantityInput, {
      productName: "Chakki Atta",
      quantityText: "   ",
      unitText: "   ",
      quantityTouched: true,
      unitTouched: true,
      onChangeQuantity: () => {},
      onChangeUnit: () => {},
    }),
  );
  const errEnText = collectStrings(whitespaceTree).join(" | ");
  assert.ok(errEnText.includes("Please enter a quantity (e.g. 5 or 0.5)."));
  assert.ok(errEnText.includes("Please enter or pick a unit (e.g. kg, litre, packet)."));

  globalThis.__QTY_LANG_CTX__ = {
    language: "hi",
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: localization.createTranslator("hi"),
  };
  try {
    const hiErrorTree = renderTree(
      React.createElement(components.ProductQuantityInput, {
        productName: "चक्की आटा",
        quantityText: "-2",
        unitText: "किलो",
        quantityTouched: true,
        unitTouched: true,
        onChangeQuantity: () => {},
        onChangeUnit: () => {},
      }),
    );
    const hiText = collectStrings(hiErrorTree).join(" | ");
    assert.ok(hiText.includes("मात्रा और इकाई"));
    assert.ok(hiText.includes("कृपया 0 से बड़ी संख्या दर्ज करें"));
    const inputs = findNodes(hiErrorTree, (n) => n.type === "TextInput");
    assert.equal(inputs[1]?.props.value, "किलो");
  } finally {
    delete globalThis.__QTY_LANG_CTX__;
  }
});

test("CustomerCatalogScreen integrates independent quantity controls per available product, disables out-of-stock, and keeps pending/error states clean", () => {
  const STORE_ID = "01950000-0000-7000-8000-000000000010";
  const navigation = { navigate() {} };

  const pendingTree = renderTree(
    React.createElement(CustomerCatalogScreen, {
      navigation,
      initialState: {
        status: "unavailable",
        reason: "api_not_implemented",
        message: "API missing.",
        requestId: null,
      },
    }),
  );
  const pendingText = collectStrings(pendingTree).join(" | ");
  assert.ok(pendingText.includes("Catalog Endpoint Not Available"));
  assert.ok(!pendingText.includes("Quantity & Unit"));

  const readyTree = renderTree(
    React.createElement(CustomerCatalogScreen, {
      navigation,
      expectedStoreId: STORE_ID,
      initialQuantityDrafts: {
        "p-atta": {
          quantityText: "5",
          unitText: "kg",
          quantityTouched: true,
          unitTouched: true,
        },
        "p-rice": {
          quantityText: "3",
          unitText: "packets",
          quantityTouched: true,
          unitTouched: true,
        },
      },
      initialState: {
        status: "ready",
        storeId: STORE_ID,
        categories: [
          {
            id: "cat-atta",
            store_id: STORE_ID,
            name_en: "Atta, Rice & Dal",
            name_hi: "आटा, चावल और दाल",
            sort_order: 1,
            is_system_seeded: true,
            is_active: true,
          },
          {
            id: "cat-oil",
            store_id: STORE_ID,
            name_en: "Oil & Ghee",
            name_hi: "तेल और घी",
            sort_order: 2,
            is_system_seeded: true,
            is_active: true,
          },
        ],
        products: [
          {
            id: "p-atta",
            store_id: STORE_ID,
            category_id: "cat-atta",
            name_en: "Chakki Atta",
            name_hi: "चक्की आटा",
            default_unit: "kg",
            is_available: true,
            is_active: true,
          },
          {
            id: "p-rice",
            store_id: STORE_ID,
            category_id: "cat-atta",
            name_en: "Basmati Rice",
            name_hi: "बासमती चावल",
            default_unit: "kg",
            is_available: true,
            is_active: true,
          },
          {
            id: "p-oil",
            store_id: STORE_ID,
            category_id: "cat-oil",
            name_en: "Mustard Oil",
            name_hi: "सरसों तेल",
            default_unit: "litre",
            is_available: false,
            is_active: true,
          },
        ],
        requestId: "req-qty",
      },
    }),
  );

  const readyText = collectStrings(readyTree).join(" | ");
  assert.ok(readyText.includes("5 kg"));
  assert.ok(readyText.includes("3 packets"));
  assert.ok(readyText.includes("Quantity entry is unavailable while out of stock."));
  const addButtons = findNodes(
    readyTree,
    (n) =>
      n.type === "Pressable" &&
      collectStrings(n).some((s) => s === "+ Add"),
  );
  assert.equal(addButtons.length, 2);
  assert.ok(!readyText.includes("₹"));
  assert.equal(findNodes(readyTree, (n) => n.type === "Image").length, 0);
});
