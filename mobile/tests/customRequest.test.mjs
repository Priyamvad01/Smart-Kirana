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
          "export function useState(initial) { return globalThis.__REQ_HOOKS__ ? globalThis.__REQ_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__REQ_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__REQ_LANG_CTX__;\n" +
          "  if (globalThis.__REQ_CART_CTX__ && ctx?._currentValue && 'items' in ctx._currentValue) return globalThis.__REQ_CART_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__REQ_HOOKS__?.useEffect) return globalThis.__REQ_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__REQ_HOOKS__?.useRef ? globalThis.__REQ_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__REQ_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__REQ_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__REQ_RN__.Platform;\n" +
          "export const Pressable = globalThis.__REQ_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__REQ_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__REQ_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__REQ_RN__.Text;\n" +
          "export const TextInput = globalThis.__REQ_RN__.TextInput;\n" +
          "export const View = globalThis.__REQ_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__REQ_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__REQ_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__REQ_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__REQ_RN__ = rnStub;
globalThis.__REQ_SAFE_AREA__ = safeAreaStub;

const utils = await import("../src/utils/index.ts");
const localization = await import("../src/localization/index.ts");
const { CustomProductRequestForm } = await import("../src/components/CustomProductRequestForm.tsx");
const { CustomerCatalogScreen } = await import("../src/screens/CustomerCatalogScreen.tsx");
const { CustomerShoppingListScreen } = await import("../src/screens/CustomerShoppingListScreen.tsx");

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

function makeStatefulCartContext(initialItems = []) {
  let currentItems = [...initialItems];
  return {
    get items() {
      return currentItems;
    },
    get itemCount() {
      return utils.countDistinctShoppingListItems(currentItems);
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
    getCatalogItem(productId, storeId) {
      return utils.findCatalogItemInShoppingList(currentItems, productId, storeId);
    },
    getStoreItems(storeId, customerId) {
      return utils.getShoppingListItemsForStore(currentItems, storeId, customerId);
    },
    getStoreItemCount(storeId, customerId) {
      return utils.countDistinctShoppingListItems(currentItems, storeId, customerId);
    },
  };
}

function setLang(language) {
  globalThis.__REQ_LANG_CTX__ = {
    language,
    isInitialized: true,
    isPersisting: false,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

test("addCustomProductRequestToShoppingList validates inputs, preserves original text, keeps productId null, and enforces store/customer isolation", () => {
  // Rejects empty / whitespace product name
  const emptyRes = utils.addCustomProductRequestToShoppingList([], {
    storeId: "store-1",
    customerId: "cust-1",
    customProductName: "   \t  ",
  });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.errorCode, "EMPTY_CUSTOM_NAME");

  // Rejects overly long custom product name (> 180 chars) and overly long notes (> 250 chars)
  const longNameRes = utils.addCustomProductRequestToShoppingList([], {
    storeId: "store-1",
    customProductName: "A".repeat(utils.MAX_CUSTOM_PRODUCT_NAME_LENGTH + 1),
  });
  assert.equal(longNameRes.ok, false);
  assert.equal(longNameRes.errorCode, "CUSTOM_NAME_TOO_LONG");

  const longNoteRes = utils.addCustomProductRequestToShoppingList([], {
    storeId: "store-1",
    customProductName: "Fresh Coriander",
    notes: "N".repeat(utils.MAX_CUSTOM_REQUEST_NOTES_LENGTH + 1),
  });
  assert.equal(longNoteRes.ok, false);
  assert.equal(longNoteRes.errorCode, "NOTES_TOO_LONG");

  // Rejects partial quantity without unit or unit without quantity
  const qtyOnly = utils.addCustomProductRequestToShoppingList([], {
    storeId: "store-1",
    customProductName: "Fresh Paneer",
    quantityText: "2",
    unitText: " ",
  });
  assert.equal(qtyOnly.ok, false);
  assert.equal(qtyOnly.errorCode, "EMPTY_UNIT");

  const unitOnly = utils.addCustomProductRequestToShoppingList([], {
    storeId: "store-1",
    customProductName: "Fresh Paneer",
    quantityText: "",
    unitText: "kg",
  });
  assert.equal(unitOnly.ok, false);
  assert.equal(unitOnly.errorCode, "EMPTY_QUANTITY");

  // Allows optional quantity/unit completely blank and preserves entered product name & notes verbatim
  let items = [];
  const noQtyRes = utils.addCustomProductRequestToShoppingList(items, {
    storeId: "store-1",
    customerId: "cust-1",
    customProductName: "  देसी गुड़ (Organic Jaggery)  ",
    notes: "Soft block preferred",
    requestId: "req-1",
  });
  assert.equal(noQtyRes.ok, true);
  assert.equal(noQtyRes.item.itemType, "CUSTOM_REQUEST");
  assert.equal(noQtyRes.item.productId, null);
  assert.equal(noQtyRes.item.customProductName, "  देसी गुड़ (Organic Jaggery)  ");
  assert.equal(noQtyRes.item.quantityValue, null);
  assert.equal(noQtyRes.item.quantityText, null);
  assert.equal(noQtyRes.item.unitLabel, null);
  assert.equal(noQtyRes.item.notes, "Soft block preferred");
  items = noQtyRes.items;

  // Allows valid quantity & free-form unit, plus adds alongside catalog items for Phase 37 readiness
  const withQtyRes = utils.addCustomProductRequestToShoppingList(items, {
    storeId: "store-1",
    customerId: "cust-1",
    customProductName: "Fresh Paneer",
    quantityText: "500",
    unitText: "gram",
    requestId: "req-2",
  });
  assert.equal(withQtyRes.ok, true);
  items = withQtyRes.items;

  const otherStoreRes = utils.addCustomProductRequestToShoppingList(items, {
    storeId: "store-2",
    customerId: "cust-1",
    customProductName: "Other Store Item",
    requestId: "req-3",
  });
  items = otherStoreRes.items;

  const otherCustomerRes = utils.addCustomProductRequestToShoppingList(items, {
    storeId: "store-1",
    customerId: "cust-2",
    customProductName: "Other Customer Item",
    requestId: "req-4",
  });
  items = otherCustomerRes.items;

  const catRes = utils.addCatalogProductToShoppingList(items, {
    productId: "prod-rice",
    storeId: "store-1",
    customerId: "cust-1",
    nameEn: "Basmati Rice",
    nameHi: "बासमती चावल",
    quantityText: "5",
    unitText: "kg",
  });
  assert.equal(catRes.ok, true);
  items = catRes.items;

  const scoped = utils.getShoppingListItemsForStore(items, "store-1", "cust-1");
  assert.equal(scoped.length, 3);
  assert.equal(utils.countDistinctShoppingListItems(items, "store-1", "cust-1"), 3);
  assert.equal(
    scoped.filter((entry) => entry.itemType === "CUSTOM_REQUEST").length,
    2,
  );
  assert.equal(
    scoped.filter((entry) => entry.itemType === "CATALOG").length,
    1,
  );
  assert.equal(
    localization.getShoppingListMutationErrorKey("EMPTY_CUSTOM_NAME"),
    "customRequest.emptyNameError",
  );
  assert.equal(
    localization.getShoppingListMutationErrorKey("CUSTOM_NAME_TOO_LONG"),
    "customRequest.nameTooLongError",
  );
  assert.equal(
    localization.getShoppingListMutationErrorKey("NOTES_TOO_LONG"),
    "customRequest.notesTooLongError",
  );
});

test("CustomProductRequestForm validates required product name, exposes >= 48dp chips, preserves text, and works in EN & HI", () => {
  const hookRuntime = createKeyedHookRuntime();
  globalThis.__REQ_HOOKS__ = hookRuntime;
  setLang("en");

  let submittedItem = null;
  const cart = makeStatefulCartContext();

  const renderForm = () =>
    renderTreeKeyed(
      React.createElement(CustomProductRequestForm, {
        storeId: "store-1",
        customerId: "cust-1",
        onSubmitRequest: (input) => cart.addCustomRequest(input),
        onSuccess: (item) => {
          submittedItem = item;
        },
      }),
      hookRuntime,
    );

  // Initial render check: 10 standard unit chips >= 48dp, zero prices/images
  let tree = renderForm();
  const unitChips = collectNodes(
    tree,
    (node) =>
      node.type === "Pressable" &&
      node.props?.accessibilityRole === "button" &&
      Boolean(node.props?.accessibilityState) &&
      "selected" in node.props.accessibilityState,
  );
  assert.equal(unitChips.length, 10);
  for (const chip of unitChips) {
    const resolvedStyle =
      typeof chip.props.style === "function"
        ? chip.props.style({ pressed: false })
        : chip.props.style;
    const flatStyle = Object.assign(
      {},
      ...(Array.isArray(resolvedStyle) ? resolvedStyle : [resolvedStyle]).filter(Boolean),
    );
    assert.ok(flatStyle.minHeight >= 48);
  }
  const initialText = collectText(tree);
  assert.ok(!initialText.includes("₹"));
  assert.equal(collectNodes(tree, (n) => n.type === "Image").length, 0);

  // Submit blank product name -> error message without adding item
  let submitBtn = collectNodes(
    tree,
    (node) => node.type === "Pressable" && node.props?.accessibilityLabel === "Add custom product request to shopping list",
  )[0];
  submitBtn.props.onPress();
  tree = renderForm();
  assert.ok(collectText(tree).includes("Please enter the product name you want to request."));
  assert.equal(cart.items.length, 0);

  // Switch to Hindi and verify Hindi error message
  setLang("hi");
  tree = renderForm();
  assert.ok(collectText(tree).includes("कृपया वह उत्पाद नाम लिखें जिसका आप अनुरोध करना चाहते हैं।"));
  setLang("en");
  tree = renderForm();

  // Fill product name, qty, tap unit chip, and add note
  const inputs = collectNodes(tree, (n) => n.type === "TextInput");
  assert.equal(inputs.length, 4);
  inputs[0].props.onChangeText("  Sendha Namak (Rock Salt)  ");
  inputs[1].props.onChangeText("2");
  unitChips[4].props.onPress(); // "packet"
  inputs[3].props.onChangeText("Crystal form only");

  tree = renderForm();
  submitBtn = collectNodes(
    tree,
    (node) => node.type === "Pressable" && node.props?.accessibilityLabel === "Add custom product request to shopping list",
  )[0];
  submitBtn.props.onPress();

  assert.equal(cart.items.length, 1);
  assert.ok(submittedItem);
  assert.equal(submittedItem.customProductName, "  Sendha Namak (Rock Salt)  ");
  assert.equal(submittedItem.quantityText, "2");
  assert.equal(submittedItem.unitLabel, "packet");
  assert.equal(submittedItem.notes, "Crystal form only");
  assert.equal(submittedItem.productId, null);

  // Form resets cleanly after submit
  tree = renderForm();
  const resetInputs = collectNodes(tree, (n) => n.type === "TextInput");
  assert.equal(resetInputs[0].props.value, "");
  assert.equal(resetInputs[1].props.value, "");
  assert.equal(resetInputs[2].props.value, "");
  assert.equal(resetInputs[3].props.value, "");

  delete globalThis.__REQ_HOOKS__;
});

test("CustomerCatalogScreen keeps Request a Product accessible during api_not_implemented and never alters catalog products", () => {
  const hookRuntime = createKeyedHookRuntime();
  globalThis.__REQ_HOOKS__ = hookRuntime;
  const cart = makeStatefulCartContext();
  globalThis.__REQ_CART_CTX__ = cart;
  setLang("en");

  const initialCatalog = {
    status: "unavailable",
    reason: "api_not_implemented",
    message: "Catalog API pending",
  };
  const navigation = { navigate() {} };

  const renderScreen = () =>
    renderTreeKeyed(
      React.createElement(CustomerCatalogScreen, {
        navigation,
        expectedStoreId: "store-1",
        customerId: "cust-1",
        initialState: initialCatalog,
      }),
      hookRuntime,
    );

  let tree = renderScreen();
  const initialText = collectText(tree);
  assert.ok(initialText.includes("Request a Product"));
  assert.ok(initialText.includes("Catalog Endpoint Not Available"));
  assert.ok(!initialText.includes("₹"));

  // Open custom request form while backend catalog is pending
  const openBtn = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Request a product not listed in the store catalog",
  )[0];
  openBtn.props.onPress();
  tree = renderScreen();
  assert.ok(collectText(tree).includes("Add Request to List"));

  // Enter request without optional quantity/unit
  const formInputs = collectNodes(
    tree,
    (n) => n.type === "TextInput" && n.props?.placeholder === "e.g., Fresh Paneer or Organic Jaggery",
  );
  assert.equal(formInputs.length, 1);
  formInputs[0].props.onChangeText("Kala Namak");
  tree = renderScreen();

  const submitBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Add custom product request to shopping list",
  )[0];
  submitBtn.props.onPress();
  tree = renderScreen();

  const postSubmitText = collectText(tree);
  assert.ok(postSubmitText.includes("Kala Namak"));
  assert.ok(postSubmitText.includes("List: 1 items"));
  assert.ok(postSubmitText.includes("View Shopping List (1)"));
  assert.equal(cart.getStoreItemCount("store-1", "cust-1"), 1);
  assert.equal(cart.getStoreItems("store-1", "cust-1")[0].productId, null);

  delete globalThis.__REQ_HOOKS__;
  delete globalThis.__REQ_CART_CTX__;
});

test("CustomerShoppingListScreen distinguishes catalog items from custom requests and supports Edit & Remove without prices or images", () => {
  const hookRuntime = createKeyedHookRuntime();
  globalThis.__REQ_HOOKS__ = hookRuntime;

  let items = [];
  const catRes = utils.addCatalogProductToShoppingList(items, {
    productId: "prod-atta",
    storeId: "store-1",
    customerId: "cust-1",
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityText: "10",
    unitText: "kg",
  });
  items = catRes.items;

  const customRes = utils.addCustomProductRequestToShoppingList(items, {
    storeId: "store-1",
    customerId: "cust-1",
    customProductName: "Desi Ghee Buffalo",
    notes: "1 litre glass jar if available",
    requestId: "req-ghee",
  });
  items = customRes.items;

  const cart = makeStatefulCartContext(items);
  globalThis.__REQ_CART_CTX__ = cart;
  setLang("en");

  const navigation = { navigate() {} };
  const renderList = () =>
    renderTreeKeyed(
      React.createElement(CustomerShoppingListScreen, {
        navigation,
        expectedStoreId: "store-1",
        customerId: "cust-1",
      }),
      hookRuntime,
    );

  let tree = renderList();
  let text = collectText(tree);
  assert.ok(text.includes("CATALOG"));
  assert.ok(text.includes("CUSTOM REQUEST"));
  assert.ok(text.includes("Chakki Atta"));
  assert.ok(text.includes("Desi Ghee Buffalo"));
  assert.ok(text.includes("Quantity not specified"));
  assert.ok(text.includes("Note: 1 litre glass jar if available"));
  assert.ok(!text.includes("₹"));
  assert.equal(collectNodes(tree, (n) => n.type === "Image").length, 0);

  // Switch to Hindi and check localized distinction badges
  setLang("hi");
  tree = renderList();
  text = collectText(tree);
  assert.ok(text.includes("कैटलॉग"));
  assert.ok(text.includes("कस्टम अनुरोध"));
  assert.ok(text.includes("चक्की आटा"));
  assert.ok(text.includes("Desi Ghee Buffalo")); // verbatim user-entered custom product name
  assert.ok(text.includes("मात्रा निर्दिष्ट नहीं"));

  // Switch back to EN and edit the custom request's quantity/unit
  setLang("en");
  tree = renderList();
  const editBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Edit quantity and unit for Desi Ghee Buffalo",
  )[0];
  editBtn.props.onPress();
  tree = renderList();

  const qtyInput = collectNodes(
    tree,
    (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Quantity for Desi Ghee Buffalo",
  )[0];
  const unitInput = collectNodes(
    tree,
    (n) => n.type === "TextInput" && n.props?.accessibilityLabel === "Unit for Desi Ghee Buffalo",
  )[0];
  qtyInput.props.onChangeText("1");
  unitInput.props.onChangeText("litre");
  tree = renderList();

  const saveBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Save quantity and unit for Desi Ghee Buffalo",
  )[0];
  saveBtn.props.onPress();
  tree = renderList();

  text = collectText(tree);
  assert.ok(text.includes("Updated Desi Ghee Buffalo to 1 litre."));
  const updatedCustom = cart.getStoreItems("store-1", "cust-1").find((x) => x.itemType === "CUSTOM_REQUEST");
  assert.equal(updatedCustom.quantityText, "1");
  assert.equal(updatedCustom.unitLabel, "litre");
  assert.equal(updatedCustom.notes, "1 litre glass jar if available");

  // Confirm removing the custom request leaves catalog item intact
  const removeBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Remove Desi Ghee Buffalo from shopping list",
  )[0];
  removeBtn.props.onPress();
  tree = renderList();

  const confirmBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Confirm removing Desi Ghee Buffalo from shopping list",
  )[0];
  confirmBtn.props.onPress();
  tree = renderList();

  assert.equal(cart.getStoreItemCount("store-1", "cust-1"), 1);
  assert.ok(collectText(tree).includes("Removed Desi Ghee Buffalo from your shopping list."));

  delete globalThis.__REQ_HOOKS__;
  delete globalThis.__REQ_CART_CTX__;
});
