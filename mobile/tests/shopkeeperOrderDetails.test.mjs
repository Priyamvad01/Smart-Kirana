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
          "export function useState(initial) { return globalThis.__SK_ORDDET_HOOKS__ ? globalThis.__SK_ORDDET_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_ORDDET_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_ORDDET_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_ORDDET_HOOKS__?.useEffect) return globalThis.__SK_ORDDET_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_ORDDET_HOOKS__?.useRef ? globalThis.__SK_ORDDET_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_ORDDET_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_ORDDET_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_ORDDET_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_ORDDET_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_ORDDET_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_ORDDET_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_ORDDET_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_ORDDET_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_ORDDET_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_ORDDET_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_ORDDET_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_ORDDET_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_ORDDET_RN__ = rnStub;
globalThis.__SK_ORDDET_SAFE_AREA__ = safeAreaStub;

const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
const { ShopkeeperOrderDashboardScreen } = await import(
  "../src/screens/ShopkeeperOrderDashboardScreen.tsx"
);
const { ShopkeeperOrderDetailsScreen } = await import(
  "../src/screens/ShopkeeperOrderDetailsScreen.tsx"
);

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

function renderTree(element, runtime, pathKey = "root") {
  if (element === null || element === undefined || typeof element === "boolean") {
    return null;
  }
  if (typeof element === "string" || typeof element === "number") {
    return element;
  }
  if (Array.isArray(element)) {
    return element.map((child, idx) => renderTree(child, runtime, `${pathKey}.${idx}`));
  }
  if (typeof element.type === "function") {
    runtime.beginComponent(pathKey);
    const rendered = element.type(element.props || {});
    return renderTree(rendered, runtime, `${pathKey}>fn`);
  }
  const nextChildren =
    element.props && "children" in element.props
      ? renderTree(element.props.children, runtime, `${pathKey}.c`)
      : undefined;
  return React.cloneElement(
    element,
    element.props,
    ...(nextChildren === undefined ? [] : Array.isArray(nextChildren) ? nextChildren : [nextChildren]),
  );
}

function collectNodes(node, predicate, out = []) {
  if (!node || typeof node !== "object") {
    return out;
  }
  if (Array.isArray(node)) {
    for (const entry of node) {
      collectNodes(entry, predicate, out);
    }
    return out;
  }
  if (predicate(node)) {
    out.push(node);
  }
  if (node.props?.children !== undefined) {
    collectNodes(node.props.children, predicate, out);
  }
  return out;
}

function collectTexts(node, out = []) {
  if (node === null || node === undefined || typeof node === "boolean") {
    return out;
  }
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      collectTexts(child, out);
    }
    return out;
  }
  if (node.props?.children !== undefined) {
    collectTexts(node.props.children, out);
  }
  return out;
}

function setLanguage(language) {
  globalThis.__SK_ORDDET_LANG_CTX__ = {
    language,
    isHydrated: true,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

const SAMPLE_DETAIL_PAYLOAD = {
  order_id: "ord-42",
  order_number: "ORD-000042",
  store_id: "store-1",
  created_at: "2026-12-12T08:15:00+00:00",
  item_count: 3,
  customer: {
    customer_id: "cust-1",
    display_name: "Asha Devi",
    mobile_number: "+919811112222",
    is_walkin_cash_generic: false,
    is_customer_available: true,
  },
  items: [
    {
      order_item_id: "item-1",
      item_type: "CATALOG",
      product_id: "prod-1",
      item_name_en: "Chakki Atta",
      item_name_hi: "चक्की आटा",
      requested_qty: "5.000",
      requested_unit: "kg",
      is_quantity_specified: true,
      notes: null,
      internal_reference_price: "99.00",
    },
    {
      order_item_id: "item-2",
      item_type: "CUSTOM_REQUEST",
      product_id: null,
      item_name_en: "Fresh Paneer",
      item_name_hi: null,
      requested_qty: "250.000",
      requested_unit: "gram",
      is_quantity_specified: true,
      notes: "Soft block only",
    },
    {
      order_item_id: "item-3",
      item_type: "CUSTOM_REQUEST",
      product_id: null,
      item_name_en: "Loose Haldi",
      item_name_hi: null,
      requested_qty: "1.000",
      requested_unit: "unspecified",
      is_quantity_specified: false,
      notes: null,
    },
  ],
};

test("loadShopkeeperOrderDetails parses catalog/custom lines cleanly and maps 404, auth, and store mismatch", async () => {
  const unauthRes = await services.loadShopkeeperOrderDetails({
    orderId: "ord-42",
    tokenProvider: services.createNullTokenProvider(),
  });
  assert.equal(unauthRes.status, "unauthenticated");
  assert.equal(unauthRes.reason, "missing_token");

  const emptyOrderId = await services.loadShopkeeperOrderDetails({
    orderId: "   ",
    tokenProvider: services.createVolatileTokenProvider("tok"),
  });
  assert.equal(emptyOrderId.status, "not_found");

  let mode = "ok";
  const client = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("shopkeeper-jwt"),
    fetchFn: async () => {
      if (mode === "not_found") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Order was not found.",
            error: { code: "ORDER_NOT_FOUND" },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      if (mode === "server_error") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Server error",
            error: { code: "INTERNAL_ERROR" },
          }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          message: "OK",
          data: SAMPLE_DETAIL_PAYLOAD,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const okRes = await services.loadShopkeeperOrderDetails({
    client,
    orderId: "ord-42",
    expectedStoreId: "store-1",
  });
  assert.equal(okRes.status, "ready");
  assert.equal(okRes.order.order_number, "ORD-000042");
  assert.equal(okRes.order.items[0].requested_qty, "5");
  assert.equal(okRes.order.items[1].requested_qty, "250");
  assert.equal(okRes.order.items[2].is_quantity_specified, false);
  assert.equal("internal_reference_price" in okRes.order.items[0], false);

  const mismatchRes = await services.loadShopkeeperOrderDetails({
    client,
    orderId: "ord-42",
    expectedStoreId: "store-other",
  });
  assert.equal(mismatchRes.status, "unavailable");
  assert.equal(mismatchRes.errorKind, "invalid_response");

  mode = "not_found";
  const notFoundRes = await services.loadShopkeeperOrderDetails({
    client,
    orderId: "ord-foreign",
  });
  assert.equal(notFoundRes.status, "not_found");

  mode = "server_error";
  const serverErrRes = await services.loadShopkeeperOrderDetails({
    client,
    orderId: "ord-42",
  });
  assert.equal(serverErrRes.status, "unavailable");
  assert.equal(serverErrRes.errorKind, "server");
});

test("ShopkeeperOrderDashboardScreen navigates Open Order to ShopkeeperOrderDetails and StackRouter handles transitions", () => {
  setLanguage("en");
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_ORDDET_HOOKS__ = runtime;

  const navCalls = [];
  const tree = renderTree(
    React.createElement(ShopkeeperOrderDashboardScreen, {
      navigation: {
        navigate(route, params) {
          navCalls.push({ route, params });
        },
        getParent: () => ({ canGoBack: () => false, goBack() {} }),
      },
      initialState: {
        status: "ready",
        storeId: "store-1",
        orders: [
          {
            order_id: "ord-42",
            order_number: "ORD-000042",
            store_id: "store-1",
            customer_display_name: "Asha Devi",
            item_count: 3,
            created_at: "2026-12-12T08:15:00+00:00",
          },
        ],
        meta: {
          page: 1,
          page_size: 20,
          total_items: 1,
          total_pages: 1,
          has_next: false,
          has_previous: false,
        },
        requestId: "req-dash",
      },
    }),
    runtime,
  );

  const openBtn = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Open order ORD-000042 for viewing",
  )[0];
  assert.ok(openBtn);
  openBtn.props.onPress();

  assert.deepEqual(navCalls[0], {
    route: "ShopkeeperOrderDetails",
    params: {
      orderId: "ord-42",
      orderNumber: "ORD-000042",
      expectedStoreId: "store-1",
    },
  });

  const skStack = StackRouter({
    initialRouteName: "ShopkeeperTabs",
    screens: { ShopkeeperTabs: {}, ShopkeeperOrderDetails: {} },
  });
  const stackOpts = {
    routeNames: ["ShopkeeperTabs", "ShopkeeperOrderDetails"],
    routeParamList: { ShopkeeperTabs: undefined, ShopkeeperOrderDetails: undefined },
    routeGetIdList: {},
  };
  let stackState = skStack.getInitialState(stackOpts);
  stackState = skStack.getStateForAction(
    stackState,
    StackActions.push("ShopkeeperOrderDetails", navCalls[0].params),
    stackOpts,
  );
  assert.equal(stackState.routes[1]?.name, "ShopkeeperOrderDetails");
  assert.equal(stackState.routes[1]?.params?.orderId, "ord-42");

  delete globalThis.__SK_ORDDET_HOOKS__;
  delete globalThis.__SK_ORDDET_LANG_CTX__;
});

test("ShopkeeperOrderDetailsScreen renders ready details, walk-in/empty cases, loading/error/retry/not-found, and EN/HI localization", async () => {
  setLanguage("en");
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_ORDDET_HOOKS__ = runtime;

  const navCalls = [];
  const nav = {
    canGoBack: () => true,
    goBack() {
      navCalls.push("goBack");
    },
  };
  const route = {
    key: "sk-orddet-1",
    name: "ShopkeeperOrderDetails",
    params: {
      orderId: "ord-42",
      orderNumber: "ORD-000042",
      expectedStoreId: "store-1",
    },
  };

  // Loading state
  const loadingTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, { navigation: nav, route }),
    runtime,
    "loading",
  );
  assert.equal(
    collectTexts(loadingTree).join(" ").includes("Loading order details..."),
    true,
  );

  // Ready state (English)
  const readyState = {
    status: "ready",
    order: services.sanitizeShopkeeperOrderDetail(SAMPLE_DETAIL_PAYLOAD),
    requestId: "req-1",
  };
  const readyTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, {
      navigation: nav,
      route,
      initialState: readyState,
    }),
    runtime,
    "ready-en",
  );
  const readyText = collectTexts(readyTree).join(" | ");
  assert.equal(readyText.includes("ORD-000042"), true);
  assert.equal(readyText.includes("Asha Devi"), true);
  assert.equal(readyText.includes("+919811112222"), true);
  assert.equal(readyText.includes("Chakki Atta"), true);
  assert.equal(readyText.includes("Fresh Paneer"), true);
  assert.equal(readyText.includes("Soft block only"), true);
  assert.equal(readyText.includes("5 kg"), true);
  assert.equal(readyText.includes("250 gram"), true);
  assert.equal(readyText.includes("Quantity not specified"), true);
  assert.equal(readyText.includes("CATALOG"), true);
  assert.equal(readyText.includes("CUSTOM REQUEST"), true);
  assert.equal(readyText.includes("₹"), false);
  assert.equal(collectNodes(readyTree, (n) => n.type === "Image").length, 0);

  // Hindi switch
  setLanguage("hi");
  const readyHiTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, {
      navigation: nav,
      route,
      initialState: readyState,
    }),
    runtime,
    "ready-hi",
  );
  const hiText = collectTexts(readyHiTree).join(" | ");
  assert.equal(hiText.includes("चक्की आटा"), true);
  assert.equal(hiText.includes("ग्राहक जानकारी"), true);
  assert.equal(hiText.includes("कस्टम अनुरोध"), true);

  // Walk-in customer with empty items
  setLanguage("en");
  const walkinEmptyTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, {
      navigation: nav,
      route,
      initialState: {
        status: "ready",
        order: {
          order_id: "ord-walkin",
          order_number: "ORD-000099",
          store_id: "store-1",
          created_at: "2026-12-12T08:15:00+00:00",
          item_count: 0,
          customer: {
            customer_id: "cust-w",
            display_name: "Walk-in Cash Customer",
            mobile_number: null,
            is_walkin_cash_generic: true,
            is_customer_available: false,
          },
          items: [],
        },
        requestId: "req-w",
      },
    }),
    runtime,
    "walkin",
  );
  const walkinText = collectTexts(walkinEmptyTree).join(" | ");
  assert.equal(walkinText.includes("WALK-IN CUSTOMER"), true);
  assert.equal(walkinText.includes("Not available"), true);
  assert.equal(walkinText.includes("No Order Items Found"), true);

  // Error state + Retry button recovery
  let retryCalls = 0;
  const errProps = {
    navigation: nav,
    route,
    initialState: {
      status: "unavailable",
      errorKind: "network",
      message: "Backend unreachable",
      requestId: null,
    },
    loadOrderDetails: async () => {
      retryCalls += 1;
      return readyState;
    },
  };
  let errTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, errProps),
    runtime,
    "err-retry",
  );
  assert.equal(collectTexts(errTree).join(" ").includes("Backend unreachable"), true);
  const retryBtn = collectNodes(
    errTree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Retry"),
  )[0];
  assert.ok(retryBtn);
  const rawStyle = retryBtn.props.style;
  const evaluated = typeof rawStyle === "function" ? rawStyle({ pressed: false }) : rawStyle;
  assert.equal(
    (Array.isArray(evaluated) ? evaluated : [evaluated])
      .flat(Infinity)
      .some((s) => s && typeof s === "object" && s.minHeight >= 48),
    true,
  );
  await retryBtn.props.onPress();
  assert.equal(retryCalls, 1);

  errTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, errProps),
    runtime,
    "err-retry",
  );
  assert.equal(collectTexts(errTree).join(" ").includes("Asha Devi"), true);

  // Not-found state -> Back button triggers navigation.goBack
  const notFoundTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, {
      navigation: nav,
      route,
      initialState: {
        status: "not_found",
        message: "Order was not found.",
        requestId: "req-404",
      },
    }),
    runtime,
    "not-found",
  );
  assert.equal(collectTexts(notFoundTree).join(" ").includes("Order Not Found"), true);
  const backBtn = collectNodes(
    notFoundTree,
    (n) =>
      n.type === "Pressable" &&
      collectTexts(n).join("").includes("Back to Order Dashboard"),
  )[0];
  assert.ok(backBtn);
  backBtn.props.onPress();
  assert.equal(navCalls.includes("goBack"), true);

  const assertNonEmptyParity = (enNode, hiNode) => {
    for (const key of Object.keys(enNode)) {
      const enVal = enNode[key];
      const hiVal = hiNode[key];
      if (typeof enVal === "string") {
        assert.ok(enVal.trim().length > 0);
        assert.ok(typeof hiVal === "string" && hiVal.trim().length > 0);
      } else {
        assertNonEmptyParity(enVal, hiVal);
      }
    }
  };
  assertNonEmptyParity(
    localization.enTranslations.shopkeeperOrderDetails,
    localization.hiTranslations.shopkeeperOrderDetails,
  );

  delete globalThis.__SK_ORDDET_HOOKS__;
  delete globalThis.__SK_ORDDET_LANG_CTX__;
});
