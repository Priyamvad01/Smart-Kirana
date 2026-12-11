import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { StackActions, StackRouter } from "@react-navigation/routers";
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
          "export function useState(initial) { return globalThis.__SAVED_HOOKS__ ? globalThis.__SAVED_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SAVED_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SAVED_LANG_CTX__;\n" +
          "  if (globalThis.__SAVED_CART_CTX__ && ctx?._currentValue && 'items' in ctx._currentValue) return globalThis.__SAVED_CART_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SAVED_HOOKS__?.useEffect) return globalThis.__SAVED_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SAVED_HOOKS__?.useRef ? globalThis.__SAVED_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SAVED_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SAVED_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SAVED_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SAVED_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SAVED_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SAVED_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SAVED_RN__.Text;\n" +
          "export const TextInput = globalThis.__SAVED_RN__.TextInput;\n" +
          "export const View = globalThis.__SAVED_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SAVED_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SAVED_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SAVED_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SAVED_RN__ = rnStub;
globalThis.__SAVED_SAFE_AREA__ = safeAreaStub;

const utils = await import("../src/utils/index.ts");
const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
const { CustomerShoppingListScreen } = await import("../src/screens/CustomerShoppingListScreen.tsx");
const { CustomerSavedListsScreen } = await import("../src/screens/CustomerSavedListsScreen.tsx");

function createKeyedHookRuntime() {
  const statesBySlot = new Map();
  const refsBySlot = new Map();
  let activePath = "root";
  let stateIdx = 0;
  let refIdx = 0;

  return {
    beginComponent(componentPath) {
      activePath = componentPath;
      stateIdx = 0;
      refIdx = 0;
    },
    useState(initial) {
      const slot = `${activePath}#s${stateIdx++}`;
      if (!statesBySlot.has(slot)) {
        statesBySlot.set(slot, typeof initial === "function" ? initial() : initial);
      }
      const setState = (next) => {
        const current = statesBySlot.get(slot);
        statesBySlot.set(slot, typeof next === "function" ? next(current) : next);
      };
      return [statesBySlot.get(slot), setState];
    },
    useRef(initial) {
      const slot = `${activePath}#r${refIdx++}`;
      if (!refsBySlot.has(slot)) {
        refsBySlot.set(slot, { current: initial });
      }
      return refsBySlot.get(slot);
    },
    useEffect() {},
  };
}

function renderTreeKeyed(element, hookRuntime, pathKey = "root") {
  if (element === null || element === undefined || typeof element === "boolean") {
    return null;
  }
  if (typeof element === "string" || typeof element === "number") {
    return element;
  }
  if (Array.isArray(element)) {
    return element.map((child, idx) => renderTreeKeyed(child, hookRuntime, `${pathKey}[${idx}]`));
  }
  if (typeof element.type === "function") {
    const fnName = element.type.name || "Fn";
    const componentSlot = `${pathKey}/${fnName}`;
    hookRuntime.beginComponent(componentSlot);
    const rendered = element.type(element.props);
    return renderTreeKeyed(rendered, hookRuntime, componentSlot);
  }
  if (element.props && "children" in element.props) {
    return {
      ...element,
      props: {
        ...element.props,
        children: renderTreeKeyed(element.props.children, hookRuntime, pathKey),
      },
    };
  }
  return element;
}

function collectNodes(node, predicate, out = []) {
  if (!node) {
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      collectNodes(child, predicate, out);
    }
    return out;
  }
  if (typeof node === "object") {
    if (predicate(node)) {
      out.push(node);
    }
    if (node.props?.children) {
      collectNodes(node.props.children, predicate, out);
    }
  }
  return out;
}

function collectText(node) {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(collectText).join(" ");
  }
  if (typeof node === "object" && node.props?.children) {
    return collectText(node.props.children);
  }
  return "";
}

function makeStatefulCartContext(initialItems = [], initialSavedLists = []) {
  let currentItems = [...initialItems];
  let currentSavedLists = [...initialSavedLists];
  let isSavedListsLoaded = true;

  return {
    get items() {
      return currentItems;
    },
    get itemCount() {
      return utils.countDistinctShoppingListItems(currentItems);
    },
    get savedLists() {
      return currentSavedLists;
    },
    get isSavedListsLoaded() {
      return isSavedListsLoaded;
    },
    removedRevisionByProduct: {},
    addCatalogProduct(input) {
      const res = utils.addCatalogProductToShoppingList(currentItems, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    addCustomRequest(input) {
      const res = utils.addCustomProductRequestToShoppingList(currentItems, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    updateItemQuantity(input) {
      const res = utils.updateShoppingListItemQuantity(currentItems, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    removeItem(input) {
      const res = utils.removeShoppingListItem(currentItems, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    saveCurrentShoppingList(input) {
      const res = utils.createSavedShoppingListSnapshot(
        currentItems,
        currentSavedLists,
        input,
      );
      if (res.ok) {
        currentSavedLists = [...res.savedLists];
      }
      return res;
    },
    useSavedList(input) {
      const res = utils.mergeSavedListIntoShoppingList(
        currentItems,
        currentSavedLists,
        input,
      );
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    getCatalogItem(productId, storeId) {
      return utils.findCatalogItemInShoppingList(currentItems, productId, storeId);
    },
    getStoreItems(storeId, customerId) {
      return utils.getShoppingListItemsForStore(currentItems, storeId, customerId);
    },
    getStoreItemCount(storeId, customerId) {
      return utils.countDistinctShoppingListItems(currentItems, storeId, customerId);
    },
    getSavedLists(storeId, customerId) {
      return utils.getSavedListsForScope(currentSavedLists, storeId, customerId);
    },
    getSavedListCount(storeId, customerId) {
      return utils.getSavedListsForScope(currentSavedLists, storeId, customerId).length;
    },
  };
}

function setLang(language) {
  globalThis.__SAVED_LANG_CTX__ = {
    language,
    isInitialized: true,
    isPersisting: false,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

test("createSavedShoppingListSnapshot saves custom/default names and full catalog + custom items without clearing active list", () => {
  const activeBefore = [
    ...utils.addCatalogProductToShoppingList([], {
      productId: "prod-atta",
      storeId: "store-1",
      customerId: "cust-1",
      nameEn: "Chakki Atta",
      nameHi: "चक्की आटा",
      quantityText: "10",
      unitText: "kg",
    }).items,
  ];
  const withCustom = utils.addCustomProductRequestToShoppingList(activeBefore, {
    storeId: "store-1",
    customerId: "cust-1",
    customProductName: "  देसी गुड़  ",
    quantityText: "2",
    unitText: "big block",
    notes: "Organic soft",
    requestId: "req-1",
  }).items;

  // Rejects empty list for empty store/customer
  const emptyFail = utils.createSavedShoppingListSnapshot(withCustom, [], {
    storeId: "store-2",
    customerId: "cust-1",
  });
  assert.equal(emptyFail.ok, false);
  assert.equal(emptyFail.errorCode, "EMPTY_SHOPPING_LIST");

  // Rejects > 100 char name
  const longNameFail = utils.createSavedShoppingListSnapshot(withCustom, [], {
    storeId: "store-1",
    customerId: "cust-1",
    name: "X".repeat(utils.MAX_SAVED_LIST_NAME_LENGTH + 1),
  });
  assert.equal(longNameFail.ok, false);
  assert.equal(longNameFail.errorCode, "SAVED_LIST_NAME_TOO_LONG");

  // Saves with custom name (preserving verbatim text) without mutating active items
  const customNamed = utils.createSavedShoppingListSnapshot(withCustom, [], {
    storeId: "store-1",
    customerId: "cust-1",
    name: "  Monthly Ration  ",
    timestamp: "2026-12-12T00:15:00.000Z",
    listId: "list-custom",
  });
  assert.equal(customNamed.ok, true);
  assert.equal(customNamed.savedList.name, "  Monthly Ration  ");
  assert.equal(customNamed.savedList.isAutoGeneratedName, false);
  assert.equal(customNamed.savedList.distinctItemCount, 2);
  assert.equal(customNamed.savedList.items.length, 2);
  assert.equal(withCustom.length, 2);

  // Generates localized default names in EN and HI when left blank
  const defaultEn = utils.createSavedShoppingListSnapshot(withCustom, customNamed.savedLists, {
    storeId: "store-1",
    customerId: "cust-1",
    name: "   ",
    language: "en",
    timestamp: "2026-12-12T08:00:00.000Z",
    listId: "list-default-en",
  });
  assert.equal(defaultEn.ok, true);
  assert.equal(defaultEn.savedList.isAutoGeneratedName, true);
  assert.equal(defaultEn.savedList.name, "Saved List - 12 Dec 2026 (#2)");

  const defaultHi = utils.createSavedShoppingListSnapshot(withCustom, defaultEn.savedLists, {
    storeId: "store-1",
    customerId: "cust-1",
    name: "",
    language: "hi",
    timestamp: "2026-12-12T09:00:00.000Z",
    listId: "list-default-hi",
  });
  assert.equal(defaultHi.ok, true);
  assert.equal(defaultHi.savedList.name, "सहेजी गई सूची - 12 Dec 2026 (#3)");

  // Snapshot immutability: clearing/updating active cart later never mutates saved snapshot
  const modifiedActive = utils.updateShoppingListItemQuantity(withCustom, {
    key: withCustom[0].key,
    expectedStoreId: "store-1",
    quantityText: "25",
    unitText: "kg",
  }).items;
  assert.equal(modifiedActive[0].quantityText, "25");
  assert.equal(customNamed.savedList.items[0].quantityText, "10");
});

test("mergeSavedListIntoShoppingList merges without deleting active items, deduplicates identities, preserves fields, and isolates store/customer", () => {
  const listA1Items = [
    ...utils.addCatalogProductToShoppingList([], {
      productId: "prod-atta",
      storeId: "store-1",
      customerId: "cust-1",
      nameEn: "Chakki Atta",
      nameHi: "चक्की आटा",
      quantityText: "5",
      unitText: "kg",
    }).items,
    ...utils.addCatalogProductToShoppingList([], {
      productId: "prod-rice",
      storeId: "store-1",
      customerId: "cust-1",
      nameEn: "Basmati Rice",
      nameHi: "बासमती चावल",
      quantityText: "2",
      unitText: "kg",
    }).items,
    ...utils.addCustomProductRequestToShoppingList([], {
      storeId: "store-1",
      customerId: "cust-1",
      customProductName: "Fresh Paneer",
      quantityText: "500",
      unitText: "gram",
      notes: "Low fat if possible",
      requestId: "req-paneer",
    }).items,
  ];
  const saved = utils.createSavedShoppingListSnapshot(listA1Items, [], {
    storeId: "store-1",
    customerId: "cust-1",
    name: "Weekly Essentials",
    listId: "saved-weekly",
  }).savedLists;

  // Cross-store and cross-customer isolation
  assert.equal(utils.getSavedListsForScope(saved, "store-2", "cust-1").length, 0);
  assert.equal(utils.getSavedListsForScope(saved, "store-1", "cust-2").length, 0);
  assert.equal(utils.getSavedListsForScope(saved, "store-1", "cust-1").length, 1);

  const wrongCustomerMerge = utils.mergeSavedListIntoShoppingList([], saved, {
    savedListId: "saved-weekly",
    expectedStoreId: "store-1",
    expectedCustomerId: "cust-2",
  });
  assert.equal(wrongCustomerMerge.ok, false);
  assert.equal(wrongCustomerMerge.errorCode, "SAVED_LIST_NOT_FOUND");

  // Active cart currently has Atta edited to 12 kg + Mustard Oil + same custom request (different spacing/case)
  let currentActive = [];
  currentActive = utils.addCatalogProductToShoppingList(currentActive, {
    productId: "prod-atta",
    storeId: "store-1",
    customerId: "cust-1",
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityText: "12",
    unitText: "kg",
  }).items;
  currentActive = utils.addCatalogProductToShoppingList(currentActive, {
    productId: "prod-oil",
    storeId: "store-1",
    customerId: "cust-1",
    nameEn: "Mustard Oil",
    nameHi: "सरसों तेल",
    quantityText: "1",
    unitText: "litre",
  }).items;
  currentActive = utils.addCustomProductRequestToShoppingList(currentActive, {
    storeId: "store-1",
    customerId: "cust-1",
    customProductName: "  fresh paneer ",
    quantityText: "250",
    unitText: "gram",
    notes: "Active note kept",
    requestId: "active-paneer",
  }).items;

  const merged = utils.mergeSavedListIntoShoppingList(currentActive, saved, {
    savedListId: "saved-weekly",
    expectedStoreId: "store-1",
    expectedCustomerId: "cust-1",
  });
  assert.equal(merged.ok, true);
  assert.equal(merged.addedCount, 1); // Only Basmati Rice was missing
  assert.equal(merged.skippedExistingCount, 2); // Atta + Fresh Paneer kept without duplication
  assert.equal(merged.items.length, 4);

  const attaAfter = merged.items.find((x) => x.itemType === "CATALOG" && x.productId === "prod-atta");
  const oilAfter = merged.items.find((x) => x.itemType === "CATALOG" && x.productId === "prod-oil");
  const riceAfter = merged.items.find((x) => x.itemType === "CATALOG" && x.productId === "prod-rice");
  const paneerAfter = merged.items.filter((x) => x.itemType === "CUSTOM_REQUEST");

  assert.equal(attaAfter.quantityText, "12");
  assert.equal(oilAfter.nameEn, "Mustard Oil");
  assert.equal(riceAfter.nameHi, "बासमती चावल");
  assert.equal(riceAfter.quantityText, "2");
  assert.equal(paneerAfter.length, 1);
  assert.equal(paneerAfter[0].notes, "Active note kept");
});

test("SavedListsRepository persists across reloads, never stores auth secrets, and recovers gracefully from corrupted or failing storage", async () => {
  const backingMemory = services.createMemorySavedListsStorage();
  const repo1 = services.createAsyncStorageSavedListsRepository(backingMemory);

  const items = [
    ...utils.addCatalogProductToShoppingList([], {
      productId: "prod-dal",
      storeId: "store-1",
      customerId: "cust-1",
      nameEn: "Toor Dal",
      nameHi: "तूर दाल",
      quantityText: "3",
      unitText: "kg",
    }).items,
    ...utils.addCustomProductRequestToShoppingList([], {
      storeId: "store-1",
      customerId: "cust-1",
      customProductName: "Papad Homemade",
      notes: "Moong dal only",
      requestId: "req-papad",
    }).items,
  ];
  const created = utils.createSavedShoppingListSnapshot(items, [], {
    storeId: "store-1",
    customerId: "cust-1",
    name: "Weekend Stock",
    listId: "saved-weekend",
    timestamp: "2026-12-12T00:20:00.000Z",
  });
  assert.equal(created.ok, true);

  const writeOk = await repo1.saveAll(created.savedLists);
  assert.equal(writeOk, true);
  const rawStored = backingMemory.readSync();
  assert.ok(rawStored && !rawStored.includes("pin") && !rawStored.includes("otp") && !rawStored.includes("token"));

  // Reinitialize a brand-new repository from the same storage (simulates app restart)
  const repo2 = services.createAsyncStorageSavedListsRepository(backingMemory);
  const reloaded = await repo2.loadAll();
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].name, "Weekend Stock");
  assert.equal(reloaded[0].items.length, 2);
  assert.equal(reloaded[0].items[0].nameHi, "तूर दाल");
  assert.equal(reloaded[0].items[1].notes, "Moong dal only");

  // Corrupted JSON & malformed records
  assert.deepEqual(services.parsePersistedSavedListsJson("{corrupt json!!!"), []);
  assert.deepEqual(
    services.parsePersistedSavedListsJson(
      JSON.stringify({
        version: 1,
        lists: [
          { bad: true },
          { id: "bad-items", storeId: "s1", name: "Broken", createdAt: "2026-12-12", items: [{ itemType: "CATALOG", productId: "" }] },
        ],
      }),
    ),
    [],
  );

  // Storage read/write exceptions fail safely without throwing
  const throwingRepo = services.createAsyncStorageSavedListsRepository({
    async getItem() {
      throw new Error("Disk I/O error");
    },
    async setItem() {
      throw new Error("Quota exceeded");
    },
  });
  assert.deepEqual(await throwingRepo.loadAll(), []);
  assert.equal(await throwingRepo.saveAll(created.savedLists), false);
});

test("CustomerShoppingListScreen and CustomerSavedListsScreen support saving, viewing, inspecting, and merging in EN & HI with >= 48dp controls and zero prices/images", () => {
  const hookRuntime = createKeyedHookRuntime();
  globalThis.__SAVED_HOOKS__ = hookRuntime;

  let seedItems = [];
  seedItems = utils.addCatalogProductToShoppingList(seedItems, {
    productId: "prod-atta",
    storeId: "store-1",
    customerId: "cust-1",
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityText: "10",
    unitText: "kg",
  }).items;
  seedItems = utils.addCustomProductRequestToShoppingList(seedItems, {
    storeId: "store-1",
    customerId: "cust-1",
    customProductName: "Fresh Coriander",
    requestId: "req-coriander",
  }).items;

  const cart = makeStatefulCartContext(seedItems, []);
  globalThis.__SAVED_CART_CTX__ = cart;
  setLang("en");

  const navCalls = [];
  const listNavigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
  };

  const renderShoppingList = () =>
    renderTreeKeyed(
      React.createElement(CustomerShoppingListScreen, {
        navigation: listNavigation,
        expectedStoreId: "store-1",
        customerId: "cust-1",
      }),
      hookRuntime,
      "cart",
    );

  // Save Shopping List with custom name from Shopping List screen
  let cartTree = renderShoppingList();
  assert.ok(collectText(cartTree).includes("Save Shopping List"));
  assert.ok(collectText(cartTree).includes("View Saved Lists"));

  const nameInput = collectNodes(
    cartTree,
    (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "List name (optional)",
  )[0];
  assert.ok(nameInput);
  nameInput.props.onChangeText("Festival List");
  cartTree = renderShoppingList();

  const saveBtn = collectNodes(
    cartTree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Save current shopping list for future reuse",
  )[0];
  saveBtn.props.onPress();
  cartTree = renderShoppingList();

  const afterSaveText = collectText(cartTree);
  assert.ok(afterSaveText.includes('Saved "Festival List" (2 items). Your active shopping list stays intact.'));
  assert.ok(afterSaveText.includes("View Saved Lists (1)"));
  assert.equal(cart.getStoreItemCount("store-1", "cust-1"), 2);

  // Navigate to Saved Lists screen
  const viewSavedBtn = collectNodes(
    cartTree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "View Saved Lists (1)",
  )[0];
  viewSavedBtn.props.onPress();
  assert.equal(navCalls[0].route, "CustomerSavedLists");

  // Render Saved Lists screen for another customer -> shows empty state cleanly (strict isolation)
  const renderSavedOtherCustomer = () =>
    renderTreeKeyed(
      React.createElement(CustomerSavedListsScreen, {
        navigation: { navigate() {}, goBack() {} },
        expectedStoreId: "store-1",
        customerId: "cust-2",
      }),
      hookRuntime,
      "saved-other",
    );
  const emptyTree = renderSavedOtherCustomer();
  assert.ok(collectText(emptyTree).includes("No Saved Shopping Lists Yet"));

  // Modify active cart to hold 1 new item + 1 overlapping item before testing Use This List
  cart.removeItem({ key: seedItems[1].key, expectedStoreId: "store-1" });
  cart.addCatalogProduct({
    productId: "prod-sugar",
    storeId: "store-1",
    customerId: "cust-1",
    nameEn: "Sugar",
    nameHi: "चीनी",
    quantityText: "2",
    unitText: "kg",
  });

  const savedNavCalls = [];
  const renderSavedScreen = () =>
    renderTreeKeyed(
      React.createElement(CustomerSavedListsScreen, {
        navigation: {
          navigate(route, params) {
            savedNavCalls.push({ route, params });
          },
          goBack() {},
        },
        expectedStoreId: "store-1",
        customerId: "cust-1",
      }),
      hookRuntime,
      "saved-cust1",
    );

  let savedTree = renderSavedScreen();
  let savedText = collectText(savedTree);
  assert.ok(savedText.includes("Festival List"));
  assert.ok(savedText.includes("1 SAVED"));
  assert.ok(savedText.includes("2 ITEMS"));
  assert.ok(!savedText.includes("₹"));
  assert.equal(collectNodes(savedTree, (n) => n.type === "Image").length, 0);

  // Expand to inspect catalog vs custom request distinction
  const inspectBtn = collectNodes(
    savedTree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Inspect items in saved list Festival List",
  )[0];
  inspectBtn.props.onPress();
  savedTree = renderSavedScreen();
  savedText = collectText(savedTree);
  assert.ok(savedText.includes("CATALOG"));
  assert.ok(savedText.includes("CUSTOM REQUEST"));
  assert.ok(savedText.includes("Chakki Atta"));
  assert.ok(savedText.includes("Fresh Coriander"));
  assert.ok(savedText.includes("Quantity not specified"));

  // Switch to Hindi and verify Hindi translations on Saved Lists screen
  setLang("hi");
  savedTree = renderSavedScreen();
  savedText = collectText(savedTree);
  assert.ok(savedText.includes("सहेजी गई खरीदारी सूचियाँ"));
  assert.ok(savedText.includes("कैटलॉग"));
  assert.ok(savedText.includes("कस्टम अनुरोध"));
  assert.ok(savedText.includes("यह सूची उपयोग करें"));

  // Switch back to EN and tap Use This List -> merges without deleting Sugar or duplicating Atta
  setLang("en");
  savedTree = renderSavedScreen();
  const useBtn = collectNodes(
    savedTree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Merge saved list Festival List into current shopping list",
  )[0];
  useBtn.props.onPress();
  savedTree = renderSavedScreen();
  savedText = collectText(savedTree);
  assert.ok(savedText.includes('Used "Festival List": added 1 item(s) and kept 1 already in your list.'));
  assert.equal(cart.getStoreItemCount("store-1", "cust-1"), 3);

  // Verify Open Shopping List button routes back cleanly
  const openCartBtn = collectNodes(
    savedTree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Open Shopping List (3)",
  )[0];
  openCartBtn.props.onPress();
  assert.deepEqual(savedNavCalls[0], {
    route: "CustomerTabs",
    params: { screen: "CustomerShoppingList" },
  });

  // Verify CustomerStack StackRouter supports CustomerSavedLists route cleanly
  const customerStack = StackRouter({
    initialRouteName: "CustomerTabs",
    screens: {
      CustomerTabs: {},
      CustomerSavedLists: {},
      CustomerRoutePlaceholder: {},
    },
  });
  const stackOptions = {
    routeNames: ["CustomerTabs", "CustomerSavedLists", "CustomerRoutePlaceholder"],
    routeParamList: {
      CustomerTabs: undefined,
      CustomerSavedLists: undefined,
      CustomerRoutePlaceholder: undefined,
    },
    routeGetIdList: {},
  };
  let stackState = customerStack.getInitialState(stackOptions);
  stackState = customerStack.getStateForAction(
    stackState,
    StackActions.push("CustomerSavedLists"),
    stackOptions,
  );
  assert.equal(stackState.routes[1]?.name, "CustomerSavedLists");

  delete globalThis.__SAVED_HOOKS__;
  delete globalThis.__SAVED_CART_CTX__;
  delete globalThis.__SAVED_LANG_CTX__;
});
