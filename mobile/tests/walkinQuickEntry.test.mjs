import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CommonActions, StackRouter } from "@react-navigation/routers";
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
          "export function useState(initial) { const store = globalThis.__WQE_HOOKS__; return store ? store.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) { if (globalThis.__WQE_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__WQE_LANG_CTX__; } if (globalThis.__WQE_CTX__ && ctx?._currentValue === null) { return globalThis.__WQE_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { const store = globalThis.__WQE_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:async-storage") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export default { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__WQE_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__WQE_RN_STUB__;\n" +
          "export const ActivityIndicator = rn.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = rn.KeyboardAvoidingView;\n" +
          "export const Platform = rn.Platform;\n" +
          "export const Pressable = rn.Pressable;\n" +
          "export const ScrollView = rn.ScrollView;\n" +
          "export const StyleSheet = rn.StyleSheet;\n" +
          "export const Text = rn.Text;\n" +
          "export const TextInput = rn.TextInput;\n" +
          "export const View = rn.View;\n" +
          "export const useWindowDimensions = rn.useWindowDimensions;\n" +
          "export default rn;\n",
      };
    }
    if (url === "virtual:safe-area") {
      globalThis.__WQE_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__WQE_SA_STUB__;\n" +
          "export const SafeAreaView = sa.SafeAreaView;\n" +
          "export const useSafeAreaInsets = sa.useSafeAreaInsets;\n" +
          "export default sa;\n",
      };
    }
    if (url.startsWith("file://") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
      const filePath = fileURLToPath(url);
      const src = fs.readFileSync(filePath, "utf8");
      const out = ts.transpileModule(src, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
      });
      return { shortCircuit: true, format: "module", source: out.outputText };
    }
    return nextLoad(url, context);
  },
});

function createKeyedHookRuntime() {
  const scopes = new Map();
  let stateIdx = 0;
  let refIdx = 0;
  return {
    run(key, fn) {
      let scope = scopes.get(key);
      if (!scope) {
        scope = { states: [], refs: [] };
        scopes.set(key, scope);
      }
      const boundScope = scope;
      stateIdx = 0;
      refIdx = 0;
      globalThis.__WQE_HOOKS__ = {
        useState(initial) {
          const idx = stateIdx++;
          if (!(idx in boundScope.states)) {
            boundScope.states[idx] = typeof initial === "function" ? initial() : initial;
          }
          const setter = (next) => {
            boundScope.states[idx] =
              typeof next === "function" ? next(boundScope.states[idx]) : next;
          };
          return [boundScope.states[idx], setter];
        },
        useRef(initial) {
          const idx = refIdx++;
          if (!(idx in boundScope.refs)) {
            boundScope.refs[idx] = { current: initial };
          }
          return boundScope.refs[idx];
        },
      };
      try {
        return fn();
      } finally {
        globalThis.__WQE_HOOKS__ = undefined;
      }
    },
  };
}

function renderTreeKeyed(element, runtime, key) {
  return runtime.run(key, () => renderElement(element));
}

function renderElement(node) {
  if (node === null || node === undefined || typeof node === "boolean") return null;
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(renderElement);
  if (typeof node.type === "function") return renderElement(node.type(node.props));
  return {
    type: node.type,
    props: node.props ?? {},
    children: renderElement(node.props?.children),
  };
}

function collectNodes(tree, predicate, out = []) {
  if (!tree) return out;
  if (Array.isArray(tree)) {
    for (const item of tree) collectNodes(item, predicate, out);
    return out;
  }
  if (typeof tree === "object") {
    if (predicate(tree)) out.push(tree);
    collectNodes(tree.children, predicate, out);
  }
  return out;
}

function collectText(tree) {
  const parts = [];
  function walk(node) {
    if (node === null || node === undefined) return;
    if (typeof node === "string" || typeof node === "number") {
      parts.push(String(node));
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node === "object") walk(node.children);
  }
  walk(tree);
  return parts.join(" | ");
}

const billUtils = await import("../src/utils/walkinBillItems.ts");
const locMod = await import("../src/localization/index.ts");
const quickMod = await import("../src/screens/ShopkeeperWalkinQuickEntryScreen.tsx");
const entryMod = await import("../src/screens/ShopkeeperWalkinBillEntryScreen.tsx");

const STORE_ID = "store-p59-1";
const OTHER_STORE_ID = "store-p59-2";

const CATEGORIES = [
  {
    id: "cat-1",
    store_id: STORE_ID,
    name_en: "Atta, Rice & Dal",
    name_hi: "आटा, चावल और दाल",
    sort_order: 1,
    is_active: true,
  },
  {
    id: "cat-2",
    store_id: STORE_ID,
    name_en: "Oil & Ghee",
    name_hi: "तेल और घी",
    sort_order: 2,
    is_active: true,
  },
];

const PRODUCTS = [
  {
    id: "prod-1",
    store_id: STORE_ID,
    category_id: "cat-1",
    category_name_en: "Atta, Rice & Dal",
    category_name_hi: "आटा, चावल और दाल",
    name_en: "Chakki Atta",
    name_hi: "चक्की आटा",
    default_unit: "kg",
    internal_reference_price: "48.00",
    is_active: true,
    is_available: true,
    created_at: "2026-12-19T00:00:00Z",
    updated_at: "2026-12-19T00:00:00Z",
  },
  {
    id: "prod-2",
    store_id: STORE_ID,
    category_id: "cat-2",
    category_name_en: "Oil & Ghee",
    category_name_hi: "तेल और घी",
    name_en: "Mustard Oil",
    name_hi: "सरसों का तेल",
    default_unit: "litre",
    internal_reference_price: "155.00",
    is_active: true,
    is_available: true,
    created_at: "2026-12-19T00:00:00Z",
    updated_at: "2026-12-19T00:00:00Z",
  },
  {
    id: "prod-inactive",
    store_id: STORE_ID,
    category_id: "cat-1",
    category_name_en: "Atta, Rice & Dal",
    category_name_hi: "आटा, चावल और दाल",
    name_en: "Old Sugar",
    name_hi: "पुरानी चीनी",
    default_unit: "kg",
    internal_reference_price: "40.00",
    is_active: false,
    is_available: true,
    created_at: "2026-12-19T00:00:00Z",
    updated_at: "2026-12-19T00:00:00Z",
  },
  {
    id: "prod-foreign",
    store_id: OTHER_STORE_ID,
    category_id: "cat-1",
    category_name_en: "Atta, Rice & Dal",
    category_name_hi: "आटा, चावल और दाल",
    name_en: "Foreign Dal",
    name_hi: "अन्य दाल",
    default_unit: "kg",
    internal_reference_price: "99.00",
    is_active: true,
    is_available: true,
    created_at: "2026-12-19T00:00:00Z",
    updated_at: "2026-12-19T00:00:00Z",
  },
];

test("Phase 59 walkinBillItems validates free-form quantities, prevents duplicates, edits/removes safely, and isolates stores & custom items", () => {
  // Valid free-form examples + whitespace trimming
  for (const [raw, expected] of [
    ["  5   kg  ", "5 kg"],
    ["2 litre", "2 litre"],
    ["500 gram", "500 gram"],
    ["3 packets", "3 packets"],
    ["2 bottles", "2 bottles"],
    ["1 dozen", "1 dozen"],
    ["4 pieces", "4 pieces"],
    ["half dozen", "half dozen"],
  ]) {
    const res = billUtils.validateWalkinQuantityText(raw);
    assert.equal(res.isValid, true, raw);
    assert.equal(res.normalizedQuantityText, expected);
  }

  // Invalid quantities rejected cleanly
  assert.equal(billUtils.validateWalkinQuantityText("   ").errorCode, "EMPTY_QUANTITY");
  assert.equal(billUtils.validateWalkinQuantityText("0 kg").errorCode, "INVALID_QUANTITY");
  assert.equal(billUtils.validateWalkinQuantityText("-2 kg").errorCode, "INVALID_QUANTITY");
  assert.equal(billUtils.validateWalkinQuantityText("!!!").errorCode, "INVALID_QUANTITY");
  assert.equal(
    billUtils.validateWalkinQuantityText("a".repeat(60)).errorCode,
    "QUANTITY_TOO_LONG",
  );

  // Adding multiple catalog products + updating duplicate in place
  let items = [];
  const add1 = billUtils.addCatalogProductToWalkinBill(items, {
    storeId: STORE_ID,
    productId: "prod-1",
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    categoryId: "cat-1",
    categoryNameEn: "Atta, Rice & Dal",
    categoryNameHi: "आटा, चावल और दाल",
    defaultUnit: "kg",
    isActive: true,
    quantityText: " 5 kg ",
  });
  assert.equal(add1.ok, true);
  assert.equal(add1.outcome, "added");
  items = add1.items;

  const add2 = billUtils.addCatalogProductToWalkinBill(items, {
    storeId: STORE_ID,
    productId: "prod-2",
    nameEn: "Mustard Oil",
    nameHi: "सरसों का तेल",
    categoryId: "cat-2",
    categoryNameEn: "Oil & Ghee",
    categoryNameHi: "तेल और घी",
    defaultUnit: "litre",
    isActive: true,
    quantityText: "2 litre",
  });
  assert.equal(add2.ok, true);
  items = add2.items;
  assert.equal(items.length, 2);

  // Re-adding prod-1 updates quantity in place with zero duplicate rows
  const upd1 = billUtils.addCatalogProductToWalkinBill(items, {
    storeId: STORE_ID,
    productId: "prod-1",
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    categoryId: "cat-1",
    categoryNameEn: "Atta, Rice & Dal",
    categoryNameHi: "आटा, चावल और दाल",
    defaultUnit: "kg",
    isActive: true,
    quantityText: "10 kg",
  });
  assert.equal(upd1.ok, true);
  assert.equal(upd1.outcome, "updated");
  items = upd1.items;
  assert.equal(items.length, 2);
  assert.equal(items[0].quantityText, "10 kg");

  // Inactive product rejected
  const inactiveAdd = billUtils.addCatalogProductToWalkinBill(items, {
    storeId: STORE_ID,
    productId: "prod-inactive",
    nameEn: "Old Sugar",
    nameHi: null,
    categoryId: "cat-1",
    categoryNameEn: "Atta, Rice & Dal",
    categoryNameHi: null,
    defaultUnit: "kg",
    isActive: false,
    quantityText: "1 kg",
  });
  assert.equal(inactiveAdd.ok, false);
  assert.equal(inactiveAdd.errorCode, "PRODUCT_INACTIVE");

  // Custom item distinguishable (productId: null)
  const customAdd = billUtils.addCustomItemToWalkinBill(items, {
    storeId: STORE_ID,
    customProductName: "Loose Hing",
    quantityText: "50 gram",
    notes: "Small pouch",
  });
  assert.equal(customAdd.ok, true);
  assert.equal(customAdd.item.itemType, "CUSTOM_REQUEST");
  assert.equal(customAdd.item.productId, null);
  items = customAdd.items;
  assert.equal(items.length, 3);

  // Edit invalid preserves existing saved quantity; valid edits persist; remove isolates storeId
  const badEdit = billUtils.updateWalkinBillItemQuantity(items, {
    key: items[0].key,
    expectedStoreId: STORE_ID,
    quantityText: "  ",
  });
  assert.equal(badEdit.ok, false);
  assert.equal(badEdit.items[0].quantityText, "10 kg");

  const goodEdit = billUtils.updateWalkinBillItemQuantity(items, {
    key: items[0].key,
    expectedStoreId: STORE_ID,
    quantityText: "7.5 kg",
  });
  assert.equal(goodEdit.ok, true);
  items = goodEdit.items;
  assert.equal(items[0].quantityText, "7.5 kg");

  assert.equal(billUtils.getWalkinBillItemsForStore(items, OTHER_STORE_ID).length, 0);
  items = billUtils.removeWalkinBillItem(items, {
    key: items[1].key,
    expectedStoreId: STORE_ID,
  });
  assert.equal(items.length, 2);
});

test("Phase 59 ShopkeeperWalkinQuickEntryScreen supports search, category filtering, manual add/edit/remove/custom, customer & list preservation across navigation, zero prices, and EN/HI", () => {
  const runtime = createKeyedHookRuntime();
  const navCalls = [];
  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    goBack() {
      navCalls.push({ route: "goBack" });
    },
  };

  // Context stub preserving both selectedCustomer and billItems across customer change & navigation
  let ctxCustomer = {
    mode: "REGISTERED",
    storeId: STORE_ID,
    customer: {
      customer_id: "cust-59",
      store_id: STORE_ID,
      customer_name: "Ramesh Verma",
      mobile_number: "+919811112222",
      mobile_number_masked: "+91******2222",
      is_active: true,
      total_outstanding_udhaar: "100.00",
      outstanding_invoice_count: 1,
      currency: "INR",
    },
  };
  let ctxItems = [];
  globalThis.__WQE_CTX__ = {
    get selectedCustomer() {
      return ctxCustomer;
    },
    get billItems() {
      return ctxItems;
    },
    selectCustomer(next) {
      ctxCustomer = next;
      return true;
    },
    clearSelectedCustomer() {
      ctxCustomer = null;
    },
    getBillItemsForStore(sid) {
      return billUtils.getWalkinBillItemsForStore(ctxItems, sid);
    },
    addCatalogItem(input) {
      const res = billUtils.addCatalogProductToWalkinBill(ctxItems, input);
      if (res.ok) ctxItems = res.items;
      return res;
    },
    addCustomItem(input) {
      const res = billUtils.addCustomItemToWalkinBill(ctxItems, input);
      if (res.ok) ctxItems = res.items;
      return res;
    },
    updateBillItemQuantity(input) {
      const res = billUtils.updateWalkinBillItemQuantity(ctxItems, input);
      if (res.ok) ctxItems = res.items;
      return res;
    },
    removeBillItem(input) {
      ctxItems = billUtils.removeWalkinBillItem(ctxItems, input);
    },
    clearBillItems(sid) {
      ctxItems = ctxItems.filter((i) => i.storeId !== sid);
    },
  };

  try {
    const quickKey = "wqe-main";
    const renderQuick = () =>
      renderTreeKeyed(
        React.createElement(quickMod.ShopkeeperWalkinQuickEntryScreen, {
          navigation,
          expectedStoreId: STORE_ID,
          initialCatalogState: {
            status: "ready",
            storeId: STORE_ID,
            categories: CATEGORIES,
            products: PRODUCTS,
            meta: {
              page: 1,
              page_size: 50,
              total_items: 4,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            },
            requestId: "r-cat",
          },
        }),
        runtime,
        quickKey,
      );

    let tree = renderQuick();
    const initialText = collectText(tree);
    assert.ok(initialText.includes("Ramesh Verma"));
    assert.ok(initialText.includes("Chakki Atta"));
    assert.ok(initialText.includes("Mustard Oil"));
    // Inactive & cross-store products MUST be excluded; reference prices MUST NOT be shown as prices
    assert.equal(initialText.includes("Old Sugar"), false);
    assert.equal(initialText.includes("Foreign Dal"), false);
    assert.equal(initialText.includes("48.00"), false);
    assert.equal(initialText.includes("155.00"), false);
    assert.equal(initialText.includes("₹"), false);

    // Search & Category filter checks
    const searchInput = collectNodes(tree, (n) => n.type === "TextInput")[0];
    searchInput.props.onChangeText("सरसों");
    tree = renderQuick();
    assert.ok(collectText(tree).includes("Mustard Oil"));
    assert.equal(collectText(tree).includes("Chakki Atta"), false);

    searchInput.props.onChangeText("");
    const oilChip = collectNodes(
      tree,
      (n) => n.type === "Pressable" && collectText(n).includes("Oil & Ghee"),
    )[0];
    oilChip.props.onPress();
    tree = renderQuick();
    assert.ok(collectText(tree).includes("Mustard Oil"));
    assert.equal(collectText(tree).includes("Chakki Atta"), false);

    // Reset to All Categories and add Chakki Atta "5 kg"
    const allChip = collectNodes(
      tree,
      (n) => n.type === "Pressable" && collectText(n).includes("All Categories"),
    )[0];
    allChip.props.onPress();
    tree = renderQuick();

    const inputs = collectNodes(tree, (n) => n.type === "TextInput");
    // TextInput 0: search; TextInput 1: first product (Chakki Atta) quantity; TextInput 2: Mustard Oil quantity
    inputs[1].props.onChangeText("5 kg");
    tree = renderQuick();

    const addBtns = collectNodes(
      tree,
      (n) => n.type === "Pressable" && collectText(n).includes("+ Add") && !collectText(n).includes("Custom"),
    );
    addBtns[0].props.onPress();
    tree = renderQuick();

    assert.equal(ctxItems.length, 1);
    assert.equal(ctxItems[0].quantityText, "5 kg");
    assert.ok(collectText(tree).includes("Current Walk-in Bill List (1)"));

    // Custom item entry
    const inputsAfterAdd = collectNodes(tree, (n) => n.type === "TextInput");
    const len = inputsAfterAdd.length;
    inputsAfterAdd[len - 3].props.onChangeText("Fresh Paneer");
    inputsAfterAdd[len - 2].props.onChangeText("250 gram");
    inputsAfterAdd[len - 1].props.onChangeText("Soft pack");
    tree = renderQuick();
    const customBtn = collectNodes(
      tree,
      (n) => n.type === "Pressable" && collectText(n).includes("+ Add Custom Item"),
    )[0];
    customBtn.props.onPress();
    tree = renderQuick();

    assert.equal(ctxItems.length, 2);
    assert.equal(ctxItems[1].productId, null);
    assert.ok(collectText(tree).includes("Current Walk-in Bill List (2)"));
    assert.ok(collectText(tree).includes("Fresh Paneer"));

    // Changing customer preserves billItems in WalkinBillingContext
    globalThis.__WQE_CTX__.clearSelectedCustomer();
    assert.equal(ctxItems.length, 2);

    // BillEntry screen reflects preserved bill item count cleanly
    const entryText = collectText(
      renderTreeKeyed(
        React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
          navigation,
          expectedStoreId: STORE_ID,
          initialSearchState: {
            status: "ready",
            storeId: STORE_ID,
            query: null,
            normalizedMobile: null,
            customers: [],
            meta: {
              page: 1,
              page_size: 20,
              total_items: 0,
              total_pages: 0,
              has_next: false,
              has_previous: false,
            },
            requestId: "r-e",
          },
        }),
        runtime,
        "wqe-entry-check",
      ),
    );
    assert.ok(entryText.includes("Add Products & Quantities (2)"));

    // Hindi localization check
    globalThis.__WQE_LANG_CTX__ = {
      language: "hi",
      isHydrated: true,
      isSaving: false,
      setLanguage: async () => {},
      toggleLanguage: async () => {},
      t: locMod.createTranslator("hi"),
    };
    const hiText = collectText(renderQuick());
    assert.ok(hiText.includes("त्वरित उत्पाद और मात्रा प्रविष्टि"));
    assert.ok(hiText.includes("चक्की आटा"));
    assert.ok(hiText.includes("वर्तमान वॉक-इन बिल सूची (2)"));

    // StackRouter transition check
    const stack = StackRouter({
      initialRouteName: "ShopkeeperTabs",
      screens: {
        ShopkeeperTabs: {},
        ShopkeeperWalkinBillEntry: {},
        ShopkeeperWalkinQuickEntry: {},
      },
    });
    const opts = {
      routeNames: [
        "ShopkeeperTabs",
        "ShopkeeperWalkinBillEntry",
        "ShopkeeperWalkinQuickEntry",
      ],
      routeParamList: {
        ShopkeeperTabs: undefined,
        ShopkeeperWalkinBillEntry: undefined,
        ShopkeeperWalkinQuickEntry: undefined,
      },
      routeGetIdList: {},
    };
    const st = stack.getStateForAction(
      stack.getInitialState(opts),
      CommonActions.navigate("ShopkeeperWalkinQuickEntry", {
        expectedStoreId: STORE_ID,
      }),
      opts,
    );
    assert.equal(st?.routes[st.routes.length - 1]?.name, "ShopkeeperWalkinQuickEntry");
  } finally {
    delete globalThis.__WQE_CTX__;
    delete globalThis.__WQE_LANG_CTX__;
  }
});
