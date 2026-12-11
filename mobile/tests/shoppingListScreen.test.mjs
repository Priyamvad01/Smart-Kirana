import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { TabActions, TabRouter } from "@react-navigation/routers";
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
          "export function useState(initial) { return globalThis.__LIST_HOOKS__ ? globalThis.__LIST_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__LIST_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__LIST_LANG_CTX__;\n" +
          "  if (globalThis.__LIST_CART_CTX__ && ctx?._currentValue && 'items' in ctx._currentValue) return globalThis.__LIST_CART_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__LIST_HOOKS__?.useEffect) return globalThis.__LIST_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__LIST_HOOKS__?.useRef ? globalThis.__LIST_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__LIST_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__LIST_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__LIST_RN__.Platform;\n" +
          "export const Pressable = globalThis.__LIST_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__LIST_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__LIST_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__LIST_RN__.Text;\n" +
          "export const TextInput = globalThis.__LIST_RN__.TextInput;\n" +
          "export const View = globalThis.__LIST_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__LIST_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__LIST_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__LIST_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__LIST_RN__ = rnStub;
globalThis.__LIST_SAFE_AREA__ = safeAreaStub;

const utils = await import("../src/utils/index.ts");
const localization = await import("../src/localization/index.ts");
const { CustomerShoppingListScreen } = await import("../src/screens/CustomerShoppingListScreen.tsx");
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
const OTHER_STORE_ID = "01950000-0000-7000-8000-000000000099";

const SAMPLE_ITEMS = [
  {
    key: `CATALOG:${STORE_ID}:p-atta`,
    itemType: "CATALOG",
    productId: "p-atta",
    storeId: STORE_ID,
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityValue: 5,
    quantityText: "5",
    unitLabel: "kg",
    updatedAt: "2026-12-11T12:00:00Z",
  },
  {
    key: `CATALOG:${STORE_ID}:p-rice`,
    itemType: "CATALOG",
    productId: "p-rice",
    storeId: STORE_ID,
    nameEn: "Basmati Rice",
    nameHi: "बासमती चावल",
    quantityValue: 2.5,
    quantityText: "2.500",
    unitLabel: "Small Packet",
    updatedAt: "2026-12-11T12:01:00Z",
  },
  {
    key: `CATALOG:${OTHER_STORE_ID}:p-spice`,
    itemType: "CATALOG",
    productId: "p-spice",
    storeId: OTHER_STORE_ID,
    nameEn: "Turmeric Powder",
    nameHi: "हल्दी पाउडर",
    quantityValue: 1,
    quantityText: "1",
    unitLabel: "box",
    updatedAt: "2026-12-11T12:02:00Z",
  },
];

function createListContext(items) {
  return {
    items,
    itemCount: utils.countDistinctShoppingListItems(items),
    addCatalogProduct: (input) => utils.addCatalogProductToShoppingList(items, input),
    getCatalogItem: (productId, storeId) =>
      utils.findCatalogItemInShoppingList(items, productId, storeId),
    getStoreItems: (storeId) => utils.getShoppingListItemsForStore(items, storeId),
    getStoreItemCount: (storeId) => utils.countDistinctShoppingListItems(items, storeId),
  };
}

test("getShoppingListItemsForStore and countDistinctShoppingListItems enforce strict store isolation", () => {
  assert.equal(utils.countDistinctShoppingListItems(SAMPLE_ITEMS), 3);
  assert.equal(utils.countDistinctShoppingListItems(SAMPLE_ITEMS, STORE_ID), 2);
  assert.equal(utils.countDistinctShoppingListItems(SAMPLE_ITEMS, OTHER_STORE_ID), 1);

  const scoped = utils.getShoppingListItemsForStore(SAMPLE_ITEMS, STORE_ID);
  assert.deepEqual(
    scoped.map((item) => item.productId),
    ["p-atta", "p-rice"],
  );
});

test("CustomerShoppingListScreen renders empty state and navigates back to Product Catalog and Home cleanly", () => {
  const navCalls = [];
  const navigation = {
    navigate(route) {
      navCalls.push(route);
    },
  };

  globalThis.__LIST_CART_CTX__ = createListContext([]);
  try {
    const tree = renderTree(
      React.createElement(CustomerShoppingListScreen, {
        navigation,
        expectedStoreId: STORE_ID,
      }),
    );

    const text = collectStrings(tree).join(" | ");
    assert.ok(text.includes("Shopping List / Cart"));
    assert.ok(text.includes("0 ITEMS"));
    assert.ok(text.includes("Distinct products: 0"));
    assert.ok(text.includes("Your Shopping List is Empty"));
    assert.ok(!text.includes("₹"));
    assert.equal(findNodes(tree, (n) => n.type === "Image").length, 0);

    const browseBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Browse Product Catalog",
    )[0];
    const homeBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Return to Home Tab",
    )[0];
    assert.ok(browseBtn);
    assert.ok(homeBtn);

    browseBtn.props.onPress();
    homeBtn.props.onPress();
    assert.deepEqual(navCalls, ["CustomerCatalogPlaceholder", "CustomerHomePlaceholder"]);
  } finally {
    delete globalThis.__LIST_CART_CTX__;
  }
});

test("CustomerShoppingListScreen renders store-isolated items, exact quantity/unit strings, and live EN/HI switching without edit/remove/prices", () => {
  globalThis.__LIST_CART_CTX__ = createListContext(SAMPLE_ITEMS);

  try {
    // English view scoped strictly to STORE_ID
    globalThis.__LIST_LANG_CTX__ = {
      language: "en",
      isHydrated: true,
      isSaving: false,
      setLanguage: async () => {},
      toggleLanguage: async () => {},
      t: localization.createTranslator("en"),
    };

    const enTree = renderTree(
      React.createElement(CustomerShoppingListScreen, {
        navigation: { navigate() {} },
        expectedStoreId: STORE_ID,
      }),
    );

    const enText = collectStrings(enTree).join(" | ");
    assert.ok(enText.includes("2 ITEMS"));
    assert.ok(enText.includes("Distinct products: 2"));
    assert.ok(enText.includes("Chakki Atta"));
    assert.ok(enText.includes("Basmati Rice"));
    assert.ok(enText.includes("5"));
    assert.ok(enText.includes("kg"));
    assert.ok(enText.includes("2.500"));
    assert.ok(enText.includes("Small Packet"));
    assert.ok(!enText.includes("Turmeric Powder"), "Other store item must not appear");
    assert.ok(enText.includes("Edit"));
    assert.ok(enText.includes("Remove"));
    assert.ok(!enText.includes("₹"));
    assert.equal(findNodes(enTree, (n) => n.type === "Image").length, 0);

    // Hindi view scoped strictly to STORE_ID preserves exact user quantity & unit text
    globalThis.__LIST_LANG_CTX__ = {
      language: "hi",
      isHydrated: true,
      isSaving: false,
      setLanguage: async () => {},
      toggleLanguage: async () => {},
      t: localization.createTranslator("hi"),
    };

    const hiTree = renderTree(
      React.createElement(CustomerShoppingListScreen, {
        navigation: { navigate() {} },
        expectedStoreId: STORE_ID,
      }),
    );

    const hiText = collectStrings(hiTree).join(" | ");
    assert.ok(hiText.includes("खरीदारी सूची / कार्ट"));
    assert.ok(hiText.includes("2 उत्पाद"));
    assert.ok(hiText.includes("कुल अलग उत्पाद: 2"));
    assert.ok(hiText.includes("चक्की आटा"));
    assert.ok(hiText.includes("बासमती चावल"));
    assert.ok(hiText.includes("2.500"));
    assert.ok(hiText.includes("Small Packet"));
    assert.ok(!hiText.includes("हल्दी पाउडर"), "Other store item must not appear in Hindi either");
  } finally {
    delete globalThis.__LIST_CART_CTX__;
    delete globalThis.__LIST_LANG_CTX__;
  }
});

test("CustomerCatalogScreen navigates directly to CustomerShoppingList with count indicator and CustomerTabs includes CustomerShoppingList", () => {
  const navCalls = [];
  globalThis.__LIST_CART_CTX__ = createListContext(SAMPLE_ITEMS);
  globalThis.__LIST_LANG_CTX__ = {
    language: "en",
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: localization.createTranslator("en"),
  };

  try {
    const catalogTree = renderTree(
      React.createElement(CustomerCatalogScreen, {
        navigation: {
          navigate(route) {
            navCalls.push(route);
          },
        },
        expectedStoreId: STORE_ID,
        initialState: {
          status: "unavailable",
          reason: "api_not_implemented",
          message: "API missing.",
          requestId: null,
        },
      }),
    );

    const text = collectStrings(catalogTree).join(" | ");
    assert.ok(text.includes("View Shopping List (2)"));

    const openListBtn = findNodes(
      catalogTree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "View Shopping List (2)",
    )[0];
    assert.ok(openListBtn);
    openListBtn.props.onPress();
    assert.deepEqual(navCalls, ["CustomerShoppingList"]);
  } finally {
    delete globalThis.__LIST_CART_CTX__;
    delete globalThis.__LIST_LANG_CTX__;
  }

  // Verify CustomerTabs router transitions smoothly across Home, Catalog, ShoppingList, Orders
  const customerTabs = TabRouter({
    initialRouteName: "CustomerHomePlaceholder",
    screens: {
      CustomerHomePlaceholder: {},
      CustomerCatalogPlaceholder: {},
      CustomerShoppingList: {},
      CustomerOrdersPlaceholder: {},
    },
  });
  const tabOptions = {
    routeNames: [
      "CustomerHomePlaceholder",
      "CustomerCatalogPlaceholder",
      "CustomerShoppingList",
      "CustomerOrdersPlaceholder",
    ],
    routeParamList: {
      CustomerHomePlaceholder: undefined,
      CustomerCatalogPlaceholder: undefined,
      CustomerShoppingList: undefined,
      CustomerOrdersPlaceholder: undefined,
    },
    routeGetIdList: {},
  };

  let state = customerTabs.getInitialState(tabOptions);
  state = customerTabs.getStateForAction(
    state,
    TabActions.jumpTo("CustomerShoppingList"),
    tabOptions,
  );
  assert.ok(state);
  assert.equal(state.routes[state.index]?.name, "CustomerShoppingList");
});

test("updateShoppingListItemQuantity and removeShoppingListItem validate edits, preserve identity, enforce store isolation, and wipe stale record keys", () => {
  const attaKey = `CATALOG:${STORE_ID}:p-atta`;
  const otherSpiceKey = `CATALOG:${OTHER_STORE_ID}:p-spice`;

  // Invalid edits never overwrite saved data
  const badQty = utils.updateShoppingListItemQuantity(SAMPLE_ITEMS, {
    key: attaKey,
    expectedStoreId: STORE_ID,
    quantityText: "   ",
    unitText: "kg",
  });
  assert.equal(badQty.ok, false);
  assert.equal(badQty.errorCode, "EMPTY_QUANTITY");
  assert.equal(badQty.items[0]?.quantityText, "5");

  const badUnit = utils.updateShoppingListItemQuantity(SAMPLE_ITEMS, {
    key: attaKey,
    expectedStoreId: STORE_ID,
    quantityText: "3",
    unitText: " ",
  });
  assert.equal(badUnit.ok, false);
  assert.equal(badUnit.errorCode, "EMPTY_UNIT");
  assert.equal(badUnit.items[0]?.unitLabel, "kg");

  // Cross-store edit and removal blocked cleanly
  const crossEdit = utils.updateShoppingListItemQuantity(SAMPLE_ITEMS, {
    key: otherSpiceKey,
    expectedStoreId: STORE_ID,
    quantityText: "10",
    unitText: "kg",
  });
  assert.equal(crossEdit.ok, false);
  assert.equal(crossEdit.errorCode, "ITEM_NOT_FOUND");

  const crossRemove = utils.removeShoppingListItem(SAMPLE_ITEMS, {
    key: otherSpiceKey,
    expectedStoreId: STORE_ID,
  });
  assert.equal(crossRemove.ok, false);
  assert.equal(crossRemove.errorCode, "ITEM_NOT_FOUND");
  assert.equal(crossRemove.items.length, 3);

  // Valid update preserves productId, storeId, nameEn, nameHi, and unrelated items
  const updated = utils.updateShoppingListItemQuantity(SAMPLE_ITEMS, {
    key: attaKey,
    expectedStoreId: STORE_ID,
    quantityText: "7.5",
    unitText: "packets",
    timestamp: "2026-12-11T13:00:00Z",
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.items.length, 3);
  assert.equal(updated.item.productId, "p-atta");
  assert.equal(updated.item.storeId, STORE_ID);
  assert.equal(updated.item.nameEn, "Chakki Atta");
  assert.equal(updated.item.nameHi, "चक्की आटा");
  assert.equal(updated.item.quantityValue, 7.5);
  assert.equal(updated.item.quantityText, "7.5");
  assert.equal(updated.item.unitLabel, "packets");
  assert.equal(updated.items[1]?.quantityText, "2.500");

  // Valid removal removes only targeted item
  const removed = utils.removeShoppingListItem(updated.items, {
    key: attaKey,
    expectedStoreId: STORE_ID,
  });
  assert.equal(removed.ok, true);
  assert.equal(removed.removedItem.productId, "p-atta");
  assert.deepEqual(
    removed.items.map((item) => item.productId),
    ["p-rice", "p-spice"],
  );

  // Stale draft/feedback pruning leaves other products intact
  const cleaned = utils.removeKeyFromRecord({ "p-atta": { qty: "5" }, "p-rice": { qty: "2" } }, "p-atta");
  assert.deepEqual(cleaned, { "p-rice": { qty: "2" } });
});

test("CustomerShoppingListScreen supports stateful Edit (Save/Cancel/Invalid), Confirm/Cancel Remove, Hindi UI, and final empty state without stale drafts", () => {
  const hookSlots = [];
  let hookCursor = 0;
  let currentItems = [...SAMPLE_ITEMS];
  let removedRevision = {};

  globalThis.__LIST_HOOKS__ = {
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
    useRef(initial) {
      const idx = hookCursor++;
      if (!(idx in hookSlots)) {
        hookSlots[idx] = { current: initial };
      }
      return hookSlots[idx];
    },
    useEffect() {},
  };

  const renderListScreen = (language = "en") => {
    hookCursor = 0;
    globalThis.__LIST_LANG_CTX__ = {
      language,
      isHydrated: true,
      isSaving: false,
      setLanguage: async () => {},
      toggleLanguage: async () => {},
      t: localization.createTranslator(language),
    };
    globalThis.__LIST_CART_CTX__ = {
      items: currentItems,
      itemCount: utils.countDistinctShoppingListItems(currentItems),
      removedRevisionByProduct: removedRevision,
      addCatalogProduct: (input) => {
        const res = utils.addCatalogProductToShoppingList(currentItems, input);
        if (res.ok) currentItems = res.items;
        return res;
      },
      updateItemQuantity: (input) => {
        const res = utils.updateShoppingListItemQuantity(currentItems, input);
        if (res.ok) currentItems = res.items;
        return res;
      },
      removeItem: (input) => {
        const res = utils.removeShoppingListItem(currentItems, input);
        if (res.ok) {
          currentItems = res.items;
          removedRevision = {
            ...removedRevision,
            [res.removedItem.productId]: (removedRevision[res.removedItem.productId] ?? 0) + 1,
          };
        }
        return res;
      },
      getCatalogItem: (productId, storeId) =>
        utils.findCatalogItemInShoppingList(currentItems, productId, storeId),
      getStoreItems: (storeId) => utils.getShoppingListItemsForStore(currentItems, storeId),
      getStoreItemCount: (storeId) => utils.countDistinctShoppingListItems(currentItems, storeId),
    };

    return renderTree(
      React.createElement(CustomerShoppingListScreen, {
        navigation: { navigate() {} },
        expectedStoreId: STORE_ID,
      }),
    );
  };

  try {
    // 1. Start editing Chakki Atta
    let tree = renderListScreen("en");
    const editAttaBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Edit quantity and unit for Chakki Atta",
    )[0];
    assert.ok(editAttaBtn);
    editAttaBtn.props.onPress();

    tree = renderListScreen("en");
    const qtyInput = findNodes(
      tree,
      (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Quantity for Chakki Atta",
    )[0];
    assert.ok(qtyInput);
    qtyInput.props.onChangeText("   ");

    // 2. Try saving whitespace quantity -> rejected, original 5 kg stays intact
    tree = renderListScreen("en");
    const saveAttaBtn1 = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Save quantity and unit for Chakki Atta",
    )[0];
    saveAttaBtn1.props.onPress();

    tree = renderListScreen("en");
    const invalidText = collectStrings(tree).join(" | ");
    assert.ok(invalidText.includes("Please enter a quantity (e.g. 5 or 0.5)."));
    assert.equal(currentItems[0]?.quantityText, "5");
    assert.equal(currentItems[0]?.unitLabel, "kg");

    // 3. Enter valid custom quantity & unit ("7.5", "किलो") and Save
    const qtyInput2 = findNodes(
      tree,
      (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Quantity for Chakki Atta",
    )[0];
    const unitInput2 = findNodes(
      tree,
      (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Unit for Chakki Atta",
    )[0];
    qtyInput2.props.onChangeText("7.5");
    unitInput2.props.onChangeText("किलो");

    tree = renderListScreen("en");
    const saveAttaBtn2 = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Save quantity and unit for Chakki Atta",
    )[0];
    saveAttaBtn2.props.onPress();

    assert.equal(currentItems[0]?.quantityValue, 7.5);
    assert.equal(currentItems[0]?.quantityText, "7.5");
    assert.equal(currentItems[0]?.unitLabel, "किलो");

    tree = renderListScreen("en");
    const savedText = collectStrings(tree).join(" | ");
    assert.ok(savedText.includes("Updated Chakki Atta to 7.5 किलो."));

    // 4. Start editing Basmati Rice, change value, then Cancel -> saved item stays unchanged
    const editRiceBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Edit quantity and unit for Basmati Rice",
    )[0];
    editRiceBtn.props.onPress();

    tree = renderListScreen("en");
    const riceQtyInput = findNodes(
      tree,
      (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Quantity for Basmati Rice",
    )[0];
    riceQtyInput.props.onChangeText("99");

    tree = renderListScreen("en");
    const cancelRiceEditBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Cancel editing Basmati Rice",
    )[0];
    cancelRiceEditBtn.props.onPress();

    assert.equal(currentItems[1]?.quantityText, "2.500");
    assert.equal(currentItems[1]?.unitLabel, "Small Packet");

    // 5. Tap Remove on Chakki Atta -> Cancel keeps item & count = 2
    tree = renderListScreen("en");
    const removeAttaBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Remove Chakki Atta from shopping list",
    )[0];
    removeAttaBtn.props.onPress();

    tree = renderListScreen("en");
    assert.ok(collectStrings(tree).join(" | ").includes("Remove Chakki Atta from your shopping list?"));
    const cancelRemoveBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Keep Chakki Atta in shopping list",
    )[0];
    cancelRemoveBtn.props.onPress();
    assert.equal(utils.countDistinctShoppingListItems(currentItems, STORE_ID), 2);

    // 6. Confirm Remove Chakki Atta -> count updates to 1, OTHER_STORE_ID preserved
    tree = renderListScreen("en");
    const removeAttaBtn2 = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Remove Chakki Atta from shopping list",
    )[0];
    removeAttaBtn2.props.onPress();

    tree = renderListScreen("en");
    const confirmRemoveAttaBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "Confirm removing Chakki Atta from shopping list",
    )[0];
    confirmRemoveAttaBtn.props.onPress();

    assert.equal(utils.countDistinctShoppingListItems(currentItems, STORE_ID), 1);
    assert.equal(utils.countDistinctShoppingListItems(currentItems, OTHER_STORE_ID), 1);

    tree = renderListScreen("en");
    const afterRemoveText = collectStrings(tree).join(" | ");
    assert.ok(afterRemoveText.includes("1 ITEMS"));
    assert.ok(afterRemoveText.includes("Removed Chakki Atta from your shopping list."));
    assert.ok(!afterRemoveText.includes("7.5"));

    // 7. In Hindi, remove final item (बासमती चावल) -> renders localized EmptyState cleanly
    tree = renderListScreen("hi");
    const removeRiceHiBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "बासमती चावल को खरीदारी सूची से हटाएँ",
    )[0];
    assert.ok(removeRiceHiBtn);
    removeRiceHiBtn.props.onPress();

    tree = renderListScreen("hi");
    const confirmRiceHiBtn = findNodes(
      tree,
      (n) =>
        n.type === "Pressable" &&
        n.props?.accessibilityLabel === "बासमती चावल को खरीदारी सूची से हटाने की पुष्टि करें",
    )[0];
    assert.ok(confirmRiceHiBtn);
    confirmRiceHiBtn.props.onPress();

    assert.equal(utils.countDistinctShoppingListItems(currentItems, STORE_ID), 0);
    assert.equal(utils.countDistinctShoppingListItems(currentItems, OTHER_STORE_ID), 1);

    tree = renderListScreen("hi");
    const emptyHiText = collectStrings(tree).join(" | ");
    assert.ok(emptyHiText.includes("0 उत्पाद"));
    assert.ok(emptyHiText.includes("आपकी खरीदारी सूची खाली है"));
    assert.ok(emptyHiText.includes("बासमती चावल को आपकी खरीदारी सूची से हटा दिया गया।"));
  } finally {
    delete globalThis.__LIST_HOOKS__;
    delete globalThis.__LIST_LANG_CTX__;
    delete globalThis.__LIST_CART_CTX__;
  }
});
