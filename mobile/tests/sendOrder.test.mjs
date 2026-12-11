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
          "export function useState(initial) { return globalThis.__SEND_HOOKS__ ? globalThis.__SEND_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SEND_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SEND_LANG_CTX__;\n" +
          "  if (globalThis.__SEND_CART_CTX__ && ctx?._currentValue && 'items' in ctx._currentValue) return globalThis.__SEND_CART_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SEND_HOOKS__?.useEffect) return globalThis.__SEND_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SEND_HOOKS__?.useRef ? globalThis.__SEND_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SEND_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SEND_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SEND_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SEND_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SEND_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SEND_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SEND_RN__.Text;\n" +
          "export const TextInput = globalThis.__SEND_RN__.TextInput;\n" +
          "export const View = globalThis.__SEND_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SEND_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SEND_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SEND_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SEND_RN__ = rnStub;
globalThis.__SEND_SAFE_AREA__ = safeAreaStub;

const utils = await import("../src/utils/index.ts");
const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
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

function makeSampleItems() {
  let items = [];
  items = utils.addCatalogProductToShoppingList(items, {
    productId: "prod-atta",
    storeId: "store-1",
    customerId: "cust-1",
    nameEn: "Chakki Atta",
    nameHi: "चक्की आटा",
    quantityText: "10",
    unitText: "kg",
  }).items;
  items = utils.addCustomProductRequestToShoppingList(items, {
    storeId: "store-1",
    customerId: "cust-1",
    customProductName: "Fresh Paneer",
    quantityText: "500",
    unitText: "gram",
    notes: "Soft malai paneer",
    requestId: "req-paneer",
  }).items;
  items = utils.addCatalogProductToShoppingList(items, {
    productId: "prod-oil",
    storeId: "store-2",
    customerId: "cust-1",
    nameEn: "Other Store Oil",
    nameHi: null,
    quantityText: "1",
    unitText: "litre",
  }).items;
  items = utils.addCatalogProductToShoppingList(items, {
    productId: "prod-dal",
    storeId: "store-1",
    customerId: "cust-2",
    nameEn: "Other Customer Dal",
    nameHi: null,
    quantityText: "2",
    unitText: "kg",
  }).items;
  return items;
}

function makeStatefulCartContext(initialItems = [], initialSavedLists = []) {
  let currentItems = [...initialItems];
  let currentSavedLists = [...initialSavedLists];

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
    isSavedListsLoaded: true,
    removedRevisionByProduct: {},
    addCatalogProduct: (input) => {
      const res = utils.addCatalogProductToShoppingList(currentItems, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    addCustomRequest: (input) => {
      const res = utils.addCustomProductRequestToShoppingList(currentItems, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    updateItemQuantity: (input) => {
      const res = utils.updateShoppingListItemQuantity(currentItems, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    removeItem: (input) => {
      const res = utils.removeShoppingListItem(currentItems, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    saveCurrentShoppingList: (input) => {
      const res = utils.createSavedShoppingListSnapshot(currentItems, currentSavedLists, input);
      if (res.ok) {
        currentSavedLists = [...res.savedLists];
      }
      return res;
    },
    useSavedList: (input) => {
      const res = utils.mergeSavedListIntoShoppingList(currentItems, currentSavedLists, input);
      if (res.ok) {
        currentItems = [...res.items];
      }
      return res;
    },
    getCatalogItem: (productId, storeId) =>
      utils.findCatalogItemInShoppingList(currentItems, productId, storeId),
    getStoreItems: (storeId, customerId) =>
      utils.getShoppingListItemsForStore(currentItems, storeId, customerId),
    getStoreItemCount: (storeId, customerId) =>
      utils.countDistinctShoppingListItems(currentItems, storeId, customerId),
    getSavedLists: (storeId, customerId) =>
      utils.getSavedListsForScope(currentSavedLists, storeId, customerId),
    getSavedListCount: (storeId, customerId) =>
      utils.getSavedListsForScope(currentSavedLists, storeId, customerId).length,
  };
}

function setLang(language) {
  globalThis.__SEND_LANG_CTX__ = {
    language,
    isInitialized: true,
    isPersisting: false,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

test("buildOrderSubmissionPayload prepares typed Phase 38 payload with strict store/customer isolation and no spoofable customer_id or prices", () => {
  const allItems = makeSampleItems();

  const emptyBuild = services.buildOrderSubmissionPayload([], {
    expectedStoreId: "store-1",
    authenticatedCustomer: { isAuthenticated: true, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" },
  });
  assert.equal(emptyBuild.ok, false);
  assert.equal(emptyBuild.errorReason, "empty_list");

  const mismatchBuild = services.buildOrderSubmissionPayload(allItems, {
    expectedStoreId: "store-2",
    authenticatedCustomer: { isAuthenticated: true, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" },
  });
  assert.equal(mismatchBuild.ok, false);
  assert.equal(mismatchBuild.errorReason, "store_mismatch");

  const built = services.buildOrderSubmissionPayload(allItems, {
    expectedStoreId: "store-1",
    authenticatedCustomer: { isAuthenticated: true, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" },
  });
  assert.equal(built.ok, true);
  assert.equal(built.payload.store_id, "store-1");
  assert.equal("customer_id" in built.payload, false);
  assert.equal(built.payload.items.length, 2);

  const [catLine, customLine] = built.payload.items;
  assert.deepEqual(catLine, {
    item_type: "CATALOG",
    product_id: "prod-atta",
    item_name_en: "Chakki Atta",
    item_name_hi: "चक्की आटा",
    requested_qty: "10",
    requested_unit: "kg",
  });
  assert.deepEqual(customLine, {
    item_type: "CUSTOM_REQUEST",
    product_id: null,
    custom_product_name: "Fresh Paneer",
    requested_qty: "500",
    requested_unit: "gram",
    notes: "Soft malai paneer",
  });
});

test("submitShoppingListOrder connects to POST /customer/orders with JWT auth, Idempotency-Key, genuine confirmation, and clean error paths", async () => {
  const scopedItems = makeSampleItems().slice(0, 2);

  // Empty list short-circuits with validation_error
  const emptyRes = await services.submitShoppingListOrder([], {
    expectedStoreId: "store-1",
  });
  assert.equal(emptyRes.status, "validation_error");
  assert.equal(emptyRes.reason, "empty_list");

  // Missing token without injected client fails cleanly with missing_token
  const noTokenRes = await services.submitShoppingListOrder(scopedItems, {
    expectedStoreId: "store-1",
  });
  assert.equal(noTokenRes.status, "unauthenticated");
  assert.equal(noTokenRes.reason, "missing_token");

  // Default endpoint hits POST /customer/orders with Authorization Bearer + Idempotency-Key
  let capturedUrl = null;
  let capturedHeaders = null;
  const clientOk = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("jwt-token-123"),
    fetchFn: async (url, init) => {
      capturedUrl = url;
      capturedHeaders = init?.headers;
      const parsedBody = JSON.parse(String(init?.body));
      assert.equal(parsedBody.store_id, "store-1");
      assert.equal("customer_id" in parsedBody, false);
      return new Response(
        JSON.stringify({
          success: true,
          message: "Order submitted to shopkeeper successfully.",
          data: {
            order_id: "ord-uuid-1",
            order_number: "ORD-000017",
            store_id: "store-1",
            customer_id: "cust-1",
            item_count: 2,
            items: [],
            created_at: "2026-12-12T00:50:00Z",
          },
          meta: null,
        }),
        { status: 201, headers: { "Content-Type": "application/json", "X-Request-ID": "req-ord-1" } },
      );
    },
  });

  const blockedUnauth = await services.submitShoppingListOrder(scopedItems, {
    expectedStoreId: "store-1",
    authenticatedCustomer: { isAuthenticated: false, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" },
    client: clientOk,
  });
  assert.equal(blockedUnauth.status, "unauthenticated");

  // Genuine backend 201 confirmation succeeds cleanly
  const submitted = await services.submitShoppingListOrder(scopedItems, {
    expectedStoreId: "store-1",
    authenticatedCustomer: { isAuthenticated: true, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" },
    client: clientOk,
    idempotencyKey: "idem-key-1",
  });
  assert.equal(submitted.status, "submitted");
  assert.equal(capturedUrl, "http://10.0.2.2:8000/api/v1/customer/orders");
  assert.equal(capturedHeaders?.Authorization, "Bearer jwt-token-123");
  assert.equal(capturedHeaders?.["Idempotency-Key"], "idem-key-1");
  assert.equal(submitted.orderNumber, "ORD-000017");
  assert.equal(submitted.submittedItemCount, 2);

  // HTTP 404 with PRODUCT_NOT_FOUND maps to rejected error (not api_not_implemented)
  const clientProductMissing = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("jwt-token-123"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: false,
          message: "One or more selected catalog products were not found.",
          data: null,
          error: { code: "PRODUCT_NOT_FOUND", details: null },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      ),
  });
  const missingProdRes = await services.submitShoppingListOrder(scopedItems, {
    expectedStoreId: "store-1",
    authenticatedCustomer: { isAuthenticated: true, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" },
    client: clientProductMissing,
  });
  assert.equal(missingProdRes.status, "error");
  assert.equal(missingProdRes.reason, "rejected");

  // Cross-store 403 maps cleanly to rejected (not unauthenticated)
  const clientCrossStore = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("jwt-token-123"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: false,
          message: "One or more selected products do not belong to your store.",
          data: null,
          error: { code: "CROSS_STORE_ACCESS_FORBIDDEN", details: null },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
  });
  const crossStoreRes = await services.submitShoppingListOrder(scopedItems, {
    expectedStoreId: "store-1",
    authenticatedCustomer: { isAuthenticated: true, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" },
    client: clientCrossStore,
  });
  assert.equal(crossStoreRes.status, "error");
  assert.equal(crossStoreRes.errorCode, "CROSS_STORE_ACCESS_FORBIDDEN");

  // Offline failure -> unavailable network
  const clientOffline = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("jwt-token-123"),
    fetchFn: async () => {
      throw new TypeError("Network unreachable");
    },
  });
  const offlineRes = await services.submitShoppingListOrder(scopedItems, {
    expectedStoreId: "store-1",
    authenticatedCustomer: { isAuthenticated: true, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" },
    client: clientOffline,
  });
  assert.equal(offlineRes.status, "unavailable");
  assert.equal(offlineRes.reason, "network");
});

test("CustomerShoppingListScreen supports review, cancellation, auth guard, failure preservation, duplicate-tap lock, genuine backend confirmation, and EN/HI UI", async () => {
  const hookRuntime = createKeyedHookRuntime();
  globalThis.__SEND_HOOKS__ = hookRuntime;

  const allItems = makeSampleItems();
  const savedBefore = utils.createSavedShoppingListSnapshot(allItems, [], {
    storeId: "store-1",
    customerId: "cust-1",
    name: "Saved Baseline",
    listId: "saved-base",
  }).savedLists;

  const cart = makeStatefulCartContext(allItems, savedBefore);
  globalThis.__SEND_CART_CTX__ = cart;
  setLang("en");

  // 1. Default screen without auth token: opens review, cancels cleanly, or prompts sign-in on send
  const renderDefault = () =>
    renderTreeKeyed(
      React.createElement(CustomerShoppingListScreen, {
        navigation: { navigate() {} },
        expectedStoreId: "store-1",
        customerId: "cust-1",
      }),
      hookRuntime,
      "send-default",
    );

  let tree = renderDefault();
  let text = collectText(tree);
  assert.ok(text.includes("Send to Shopkeeper"));
  assert.ok(!text.includes("₹"));
  assert.equal(collectNodes(tree, (n) => n.type === "Image").length, 0);

  collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Review and send shopping list to shopkeeper",
  )[0].props.onPress();
  tree = renderDefault();
  text = collectText(tree);

  assert.ok(text.includes("REVIEW BEFORE SENDING"));
  assert.ok(text.includes("Total distinct items to send: 2"));
  assert.ok(text.includes("Chakki Atta"));
  assert.ok(text.includes("Fresh Paneer"));
  assert.ok(text.includes("Note: Soft malai paneer"));

  // Cancel preserves everything
  collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Cancel sending and return to edit shopping list",
  )[0].props.onPress();
  tree = renderDefault();
  assert.ok(!collectText(tree).includes("REVIEW BEFORE SENDING"));

  // Confirm without token -> shows sign-in error, never pretends order succeeded, preserves items
  collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Review and send shopping list to shopkeeper",
  )[0].props.onPress();
  tree = renderDefault();
  await collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Confirm and send shopping list to shopkeeper",
  )[0].props.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  tree = renderDefault();
  text = collectText(tree);
  assert.ok(text.includes("Please sign in with your customer mobile number and PIN to send an order to the shopkeeper."));
  assert.ok(!text.includes("Shopping list sent to shopkeeper!"));
  assert.equal(cart.getStoreItemCount("store-1", "cust-1"), 2);
  assert.equal(cart.getSavedListCount("store-1", "cust-1"), 1);

  // Switch to Hindi and check Hindi review/error labels
  setLang("hi");
  tree = renderDefault();
  text = collectText(tree);
  assert.ok(text.includes("भेजने से पहले समीक्षा"));
  assert.ok(text.includes("कृपया अपने ग्राहक मोबाइल नंबर और पिन से साइन इन करें"));

  // 2. Duplicate-tap protection + genuine backend confirmation + network failure preservation
  setLang("en");
  let callCount = 0;
  let resolveInFlight;
  let nextMode = "pending_slow";

  const customSubmit = async (submitItems, opts) => {
    callCount += 1;
    assert.equal(submitItems.length, 2);
    assert.equal(opts.expectedStoreId, "store-1");
    assert.ok(typeof opts.idempotencyKey === "string" && opts.idempotencyKey.length > 0);
    if (nextMode === "pending_slow") {
      return new Promise((resolve) => {
        resolveInFlight = resolve;
      });
    }
    return {
      status: "unavailable",
      reason: "network",
      message: "Offline",
      payload: services.buildOrderSubmissionPayload(submitItems, opts).payload,
      requestId: null,
    };
  };

  const renderWithSubmit = () =>
    renderTreeKeyed(
      React.createElement(CustomerShoppingListScreen, {
        navigation: { navigate() {} },
        expectedStoreId: "store-1",
        customerId: "cust-1",
        onSubmitOrder: customSubmit,
        initialReviewOpen: true,
      }),
      hookRuntime,
      "send-custom",
    );

  let tree2 = renderWithSubmit();
  const confirmBtn2 = collectNodes(
    tree2,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Confirm and send shopping list to shopkeeper",
  )[0];

  const p1 = confirmBtn2.props.onPress();
  const p2 = confirmBtn2.props.onPress();
  assert.equal(callCount, 1);

  resolveInFlight({
    status: "submitted",
    orderId: "ord-1",
    orderNumber: "ORD-000042",
    storeId: "store-1",
    submittedItemCount: 2,
    createdAt: "2026-12-12T00:52:00Z",
    message: "Order submitted to shopkeeper successfully.",
    payload: services.buildOrderSubmissionPayload(allItems, { expectedStoreId: "store-1", authenticatedCustomer: { isAuthenticated: true, verifiedCustomerId: "cust-1", verifiedStoreId: "store-1" } }).payload,
    requestId: "req-42",
  });
  await Promise.all([p1, p2]);
  await new Promise((resolve) => setTimeout(resolve, 0));

  tree2 = renderWithSubmit();
  assert.ok(collectText(tree2).includes("Shopping list sent to shopkeeper! Reference: ORD-000042 (2 items)."));

  // Failed submission keeps active & saved lists intact
  nextMode = "network_fail";
  collectNodes(
    tree2,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Review and send shopping list to shopkeeper",
  )[0].props.onPress();
  tree2 = renderWithSubmit();
  await collectNodes(
    tree2,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Confirm and send shopping list to shopkeeper",
  )[0].props.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));
  tree2 = renderWithSubmit();
  assert.ok(collectText(tree2).includes("Unable to reach the server right now."));
  assert.equal(cart.getStoreItemCount("store-1", "cust-1"), 2);
  assert.equal(cart.getSavedListCount("store-1", "cust-1"), 1);

  delete globalThis.__SEND_HOOKS__;
  delete globalThis.__SEND_CART_CTX__;
  delete globalThis.__SEND_LANG_CTX__;
});
