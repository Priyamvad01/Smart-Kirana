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
          "export function useState(initial) { return globalThis.__ADD_HOOKS__ ? globalThis.__ADD_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__ADD_LANG_CTX__ && ctx && ctx._currentValue && 'language' in ctx._currentValue) return globalThis.__ADD_LANG_CTX__;\n" +
          "  if (globalThis.__ADD_LIST_CTX__ && ctx && ctx._currentValue && 'items' in ctx._currentValue) return globalThis.__ADD_LIST_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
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
          "export const ActivityIndicator = globalThis.__ADD_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__ADD_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__ADD_RN__.Platform;\n" +
          "export const Pressable = globalThis.__ADD_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__ADD_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__ADD_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__ADD_RN__.Text;\n" +
          "export const TextInput = globalThis.__ADD_RN__.TextInput;\n" +
          "export const View = globalThis.__ADD_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__ADD_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__ADD_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__ADD_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__ADD_RN__ = rnStub;
globalThis.__ADD_SAFE_AREA__ = safeAreaStub;

const utils = await import("../src/utils/index.ts");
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

const STORE_ID = "01950000-0000-7000-8000-000000000010";

test("addCatalogProductToShoppingList adds valid products independently, updates duplicates in place, and rejects invalid/out-of-stock inputs", () => {
  const initial = [];

  // Invalid empty / whitespace quantity or unit is rejected safely
  const emptyRes = utils.addCatalogProductToShoppingList(initial, {
    productId: "p-atta",
    storeId: STORE_ID,
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityText: "   ",
    unitText: "kg",
    isAvailable: true,
  });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.errorCode, "EMPTY_QUANTITY");
  assert.equal(emptyRes.items.length, 0);

  const invalidUnitRes = utils.addCatalogProductToShoppingList(initial, {
    productId: "p-atta",
    storeId: STORE_ID,
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityText: "5",
    unitText: " ",
    isAvailable: true,
  });
  assert.equal(invalidUnitRes.ok, false);
  assert.equal(invalidUnitRes.errorCode, "EMPTY_UNIT");

  const outOfStockRes = utils.addCatalogProductToShoppingList(initial, {
    productId: "p-oil",
    storeId: STORE_ID,
    nameEn: "Mustard Oil",
    nameHi: "सरसों तेल",
    quantityText: "1",
    unitText: "litre",
    isAvailable: false,
  });
  assert.equal(outOfStockRes.ok, false);
  assert.equal(outOfStockRes.errorCode, "PRODUCT_UNAVAILABLE");

  // Add first product
  const addAtta = utils.addCatalogProductToShoppingList(initial, {
    productId: "p-atta",
    storeId: STORE_ID,
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityText: "5",
    unitText: "kg",
    isAvailable: true,
    timestamp: "2026-12-11T10:00:00Z",
  });
  assert.equal(addAtta.ok, true);
  assert.equal(addAtta.outcome, "added");
  assert.equal(addAtta.items.length, 1);
  assert.equal(addAtta.item.nameEn, "Chakki Atta");
  assert.equal(addAtta.item.nameHi, "चक्की आटा");
  assert.equal(addAtta.item.quantityValue, 5);
  assert.equal(addAtta.item.quantityText, "5");
  assert.equal(addAtta.item.unitLabel, "kg");

  // Independent addition of second product does not overwrite first
  const addRice = utils.addCatalogProductToShoppingList(addAtta.items, {
    productId: "p-rice",
    storeId: STORE_ID,
    nameEn: "Basmati Rice",
    nameHi: "बासमती चावल",
    quantityText: "2",
    unitText: "packets",
    isAvailable: true,
    timestamp: "2026-12-11T10:01:00Z",
  });
  assert.equal(addRice.ok, true);
  assert.equal(addRice.outcome, "added");
  assert.equal(addRice.items.length, 2);

  // Re-adding first product updates existing entry in place without creating duplicates
  const reAddAtta = utils.addCatalogProductToShoppingList(addRice.items, {
    productId: "p-atta",
    storeId: STORE_ID,
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityText: "2.5",
    unitText: "किलो",
    isAvailable: true,
    timestamp: "2026-12-11T10:02:00Z",
  });
  assert.equal(reAddAtta.ok, true);
  assert.equal(reAddAtta.outcome, "updated");
  assert.equal(reAddAtta.items.length, 2);

  const attaEntry = utils.findCatalogItemInShoppingList(reAddAtta.items, "p-atta", STORE_ID);
  const riceEntry = utils.findCatalogItemInShoppingList(reAddAtta.items, "p-rice", STORE_ID);
  assert.equal(attaEntry?.quantityValue, 2.5);
  assert.equal(attaEntry?.quantityText, "2.5");
  assert.equal(attaEntry?.unitLabel, "किलो");
  assert.equal(riceEntry?.quantityValue, 2);
  assert.equal(riceEntry?.unitLabel, "packets");
});

test("CustomerCatalogScreen + Add handles stateful validation, duplicate updates, confirmation messages, and Hindi/English UI", () => {
  const categories = [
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
  ];
  const products = [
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
  ];

  // Minimal stateful React hook simulation for CustomerCatalogScreen re-renders
  const hookSlots = [];
  let hookCursor = 0;
  let currentItems = [];

  globalThis.__ADD_HOOKS__ = {
    useState(initial) {
      const idx = hookCursor++;
      if (!(idx in hookSlots)) {
        hookSlots[idx] = typeof initial === "function" ? initial() : initial;
      }
      return [
        hookSlots[idx],
        (next) => {
          hookSlots[idx] = typeof next === "function" ? next(hookSlots[idx]) : next;
        },
      ];
    },
  };

  const renderWithState = (language = "en") => {
    hookCursor = 0;
    globalThis.__ADD_LANG_CTX__ = {
      language,
      isHydrated: true,
      isSaving: false,
      setLanguage: async () => {},
      toggleLanguage: async () => {},
      t: localization.createTranslator(language),
    };
    globalThis.__ADD_LIST_CTX__ = {
      items: currentItems,
      itemCount: currentItems.length,
      addCatalogProduct: (input) => {
        const res = utils.addCatalogProductToShoppingList(currentItems, input);
        if (res.ok) {
          currentItems = res.items;
        }
        return res;
      },
      getCatalogItem: (productId, storeId) =>
        utils.findCatalogItemInShoppingList(currentItems, productId, storeId),
      getStoreItems: (storeId) => utils.getShoppingListItemsForStore(currentItems, storeId),
      getStoreItemCount: (storeId) => utils.countDistinctShoppingListItems(currentItems, storeId),
    };

    return renderTree(
      React.createElement(CustomerCatalogScreen, {
        navigation: { navigate() {} },
        expectedStoreId: STORE_ID,
        initialState: {
          status: "ready",
          storeId: STORE_ID,
          categories,
          products,
          requestId: "req-add",
        },
      }),
    );
  };

  try {
    // 1. Initial render: tap + Add on Basmati Rice while quantity is empty -> rejects and shows validation error
    let tree = renderWithState("en");
    const riceAddBtn1 = findNodes(
      tree,
      (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Add Basmati Rice to shopping list",
    )[0];
    assert.ok(riceAddBtn1);
    riceAddBtn1.props.onPress();
    assert.equal(currentItems.length, 0);

    tree = renderWithState("en");
    const errText = collectStrings(tree).join(" | ");
    assert.ok(errText.includes("Please enter a quantity (e.g. 5 or 0.5)."));

    // 2. Enter valid quantity on Chakki Atta ("5 kg") & tap + Add -> added confirmation + header list badge
    const attaQtyInput = findNodes(
      tree,
      (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Quantity for Chakki Atta",
    )[0];
    assert.ok(attaQtyInput);
    attaQtyInput.props.onChangeText("5");

    tree = renderWithState("en");
    const attaAddBtn = findNodes(
      tree,
      (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Add Chakki Atta to shopping list",
    )[0];
    assert.ok(attaAddBtn);
    attaAddBtn.props.onPress();

    assert.equal(currentItems.length, 1);
    assert.equal(currentItems[0]?.productId, "p-atta");
    assert.equal(currentItems[0]?.quantityValue, 5);
    assert.equal(currentItems[0]?.unitLabel, "kg");

    tree = renderWithState("en");
    const afterAddText = collectStrings(tree).join(" | ");
    assert.ok(afterAddText.includes("Added 5 kg to your shopping list."));
    assert.ok(afterAddText.includes("IN LIST: 5 kg"));
    assert.ok(afterAddText.includes("List: 1 items"));

    // 3. Re-add Chakki Atta with new quantity "2.5" and unit "packets" -> updates existing row without duplicate
    const attaQtyInput2 = findNodes(
      tree,
      (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Quantity for Chakki Atta",
    )[0];
    const attaUnitInput2 = findNodes(
      tree,
      (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Unit for Chakki Atta",
    )[0];
    attaQtyInput2.props.onChangeText("2.5");
    attaUnitInput2.props.onChangeText("packets");

    tree = renderWithState("en");
    const attaAddBtn2 = findNodes(
      tree,
      (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Add Chakki Atta to shopping list",
    )[0];
    attaAddBtn2.props.onPress();

    assert.equal(currentItems.length, 1);
    assert.equal(currentItems[0]?.quantityText, "2.5");
    assert.equal(currentItems[0]?.unitLabel, "packets");

    tree = renderWithState("en");
    const afterUpdateText = collectStrings(tree).join(" | ");
    assert.ok(afterUpdateText.includes("Updated to 2.5 packets in your shopping list."));

    // 4. Switching UI live to Hindi translates + Add confirmation, badge, and button labels while keeping "2.5 packets"
    tree = renderWithState("hi");
    const hiText = collectStrings(tree).join(" | ");
    assert.ok(hiText.includes("+ जोड़ें"));
    assert.ok(hiText.includes("आपकी सूची में मात्रा 2.5 packets अपडेट की गई।"));
    assert.ok(hiText.includes("सूची में: 2.5 packets"));
    assert.ok(hiText.includes("सूची: 1 उत्पाद"));
    assert.ok(!hiText.includes("₹"));
    assert.equal(findNodes(tree, (n) => n.type === "Image").length, 0);

    // Out-of-stock Mustard Oil must not render an Add button
    const oilAddBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        typeof n.props?.accessibilityLabel === "string" &&
        n.props.accessibilityLabel.includes("सरसों तेल"),
    );
    assert.equal(oilAddBtn.length, 0);
  } finally {
    delete globalThis.__ADD_HOOKS__;
    delete globalThis.__ADD_LANG_CTX__;
    delete globalThis.__ADD_LIST_CTX__;
  }
});

test("CustomerCatalogScreen keeps + Add hidden in api_not_implemented and unavailable states", () => {
  const tree = renderTree(
    React.createElement(CustomerCatalogScreen, {
      navigation: { navigate() {} },
      initialState: {
        status: "unavailable",
        reason: "api_not_implemented",
        message: "API missing.",
        requestId: null,
      },
    }),
  );

  const text = collectStrings(tree).join(" | ");
  assert.ok(text.includes("Catalog Endpoint Not Available"));
  assert.ok(!text.includes("+ Add"));
  assert.ok(!text.includes("List:"));
});
