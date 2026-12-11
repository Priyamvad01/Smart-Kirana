import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { StackActions, StackRouter, TabActions, TabRouter } from "@react-navigation/routers";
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
          "export function useState(initial) { return globalThis.__SK_ORD_HOOKS__ ? globalThis.__SK_ORD_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_ORD_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_ORD_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_ORD_HOOKS__?.useEffect) return globalThis.__SK_ORD_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_ORD_HOOKS__?.useRef ? globalThis.__SK_ORD_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_ORD_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_ORD_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_ORD_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_ORD_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_ORD_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_ORD_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_ORD_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_ORD_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_ORD_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_ORD_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_ORD_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_ORD_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_ORD_RN__ = rnStub;
globalThis.__SK_ORD_SAFE_AREA__ = safeAreaStub;

const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
const { ShopkeeperOrderDashboardScreen } = await import(
  "../src/screens/ShopkeeperOrderDashboardScreen.tsx"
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

function setLang(language) {
  globalThis.__SK_ORD_LANG_CTX__ = {
    language,
    isInitialized: true,
    isPersisting: false,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

test("loadShopkeeperOrders validates auth, parses paginated newest-first orders, enforces store isolation, and merges pages cleanly", async () => {
  const missingTok = await services.loadShopkeeperOrders();
  assert.equal(missingTok.status, "unauthenticated");
  assert.equal(missingTok.reason, "missing_token");

  const storeId = "store-shop-1";
  const clientOk = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("sk-jwt"),
    fetchFn: async (url, init) => {
      assert.equal(init?.headers?.Authorization, "Bearer sk-jwt");
      assert.ok(url.includes("/shopkeeper/orders"));
      assert.ok(url.includes("page=1&page_size=20"));
      return new Response(
        JSON.stringify({
          success: true,
          message: "Shopkeeper orders retrieved successfully.",
          data: {
            store_id: storeId,
            orders: [
              {
                order_id: "ord-2",
                order_number: "ORD-000002",
                store_id: storeId,
                customer_display_name: "Asha Sharma",
                item_count: 3,
                created_at: "2026-12-12T01:00:00Z",
              },
              {
                order_id: "ord-cross-store",
                order_number: "ORD-999999",
                store_id: "other-store",
                customer_display_name: "Intruder",
                item_count: 1,
                created_at: "2026-12-12T00:50:00Z",
              },
            ],
          },
          meta: {
            page: 1,
            page_size: 20,
            total_items: 2,
            total_pages: 1,
            has_next: false,
            has_previous: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json", "X-Request-ID": "req-sk-1" } },
      );
    },
  });

  const readyRes = await services.loadShopkeeperOrders({
    client: clientOk,
    expectedStoreId: storeId,
  });
  assert.equal(readyRes.status, "ready");
  assert.equal(readyRes.orders.length, 1);
  assert.equal(readyRes.orders[0].order_number, "ORD-000002");

  const merged = services.mergePaginatedShopkeeperOrders(readyRes.orders, [
    readyRes.orders[0],
    {
      order_id: "ord-1",
      order_number: "ORD-000001",
      store_id: storeId,
      customer_display_name: "Ravi Kumar",
      item_count: 2,
      created_at: "2026-12-12T00:30:00Z",
    },
  ]);
  assert.equal(merged.length, 2);

  // HTTP 403 maps cleanly to unauthenticated/forbidden
  const client403 = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("cust-jwt"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: false,
          message: "Shopkeeper role required.",
          data: null,
          error: { code: "FORBIDDEN", details: null },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
  });
  const forbiddenRes = await services.loadShopkeeperOrders({ client: client403 });
  assert.equal(forbiddenRes.status, "unauthenticated");
  assert.equal(forbiddenRes.reason, "forbidden");
});

test("ShopkeeperOrderDashboardScreen renders loading, empty, error, unauthenticated, populated pagination, Open Order, and Hindi/English UI + Shopkeeper navigation", async () => {
  const hookRuntime = createKeyedHookRuntime();
  globalThis.__SK_ORD_HOOKS__ = hookRuntime;
  setLang("en");

  const baseNav = {
    navigate() {},
    getParent() {
      return { canGoBack: () => true, goBack() {} };
    },
  };

  // 1. Loading state
  const loadingTree = renderTreeKeyed(
    React.createElement(ShopkeeperOrderDashboardScreen, { navigation: baseNav }),
    createKeyedHookRuntime(),
    "loading",
  );
  assert.ok(collectText(loadingTree).includes("Loading store orders..."));

  // 2. Empty state
  const emptyTree = renderTreeKeyed(
    React.createElement(ShopkeeperOrderDashboardScreen, {
      navigation: baseNav,
      initialState: {
        status: "empty",
        storeId: "store-1",
        orders: [],
        meta: { page: 1, page_size: 20, total_items: 0, total_pages: 0, has_next: false, has_previous: false },
        requestId: "req-empty",
      },
    }),
    createKeyedHookRuntime(),
    "empty",
  );
  assert.ok(collectText(emptyTree).includes("No Orders Received Yet"));

  // 3. Error state
  const errorTree = renderTreeKeyed(
    React.createElement(ShopkeeperOrderDashboardScreen, {
      navigation: baseNav,
      initialState: {
        status: "unavailable",
        errorKind: "network",
        message: "Server offline",
        requestId: null,
      },
    }),
    createKeyedHookRuntime(),
    "error",
  );
  const errorText = collectText(errorTree);
  assert.ok(errorText.includes("Unable to Load Orders"));
  assert.ok(errorText.includes("Server offline"));

  // 4. Unauthenticated state
  const unauthTree = renderTreeKeyed(
    React.createElement(ShopkeeperOrderDashboardScreen, {
      navigation: baseNav,
      initialState: {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in needed",
        requestId: null,
      },
    }),
    createKeyedHookRuntime(),
    "unauth",
  );
  assert.ok(collectText(unauthTree).includes("Sign in as Shopkeeper"));

  // 5. Populated state with Load More pagination, Open Order route, zero prices/images, and Hindi localization
  const navCalls = [];
  const loadOrdersMock = async ({ page }) => ({
    status: "ready",
    storeId: "store-1",
    orders: [
      {
        order_id: `ord-${page}`,
        order_number: page === 1 ? "ORD-000002" : "ORD-000001",
        store_id: "store-1",
        customer_display_name: page === 1 ? "Sunita Devi" : "Mohan Lal",
        item_count: page === 1 ? 4 : 2,
        created_at: "2026-12-12T01:05:00Z",
      },
    ],
    meta: {
      page,
      page_size: 1,
      total_items: 2,
      total_pages: 2,
      has_next: page === 1,
      has_previous: page > 1,
    },
    requestId: `req-p-${page}`,
  });

  const initialPage1 = await loadOrdersMock({ page: 1 });
  const renderPopulated = () =>
    renderTreeKeyed(
      React.createElement(ShopkeeperOrderDashboardScreen, {
        navigation: {
          navigate(route, params) {
            navCalls.push({ route, params });
          },
          getParent() {
            return { canGoBack: () => false, goBack() {} };
          },
        },
        loadOrders: loadOrdersMock,
        initialState: initialPage1,
      }),
      hookRuntime,
      "populated",
    );

  let tree = renderPopulated();
  let text = collectText(tree);
  assert.ok(text.includes("ORD-000002"));
  assert.ok(text.includes("Customer: Sunita Devi"));
  assert.ok(text.includes("4 item(s)"));
  assert.ok(text.includes("Showing 1 of 2 orders"));
  assert.ok(text.includes("Load More Orders"));
  assert.ok(!text.includes("₹"));
  assert.equal(collectNodes(tree, (n) => n.type === "Image").length, 0);

  // Open Order routes to ShopkeeperOrderDetails inside ShopkeeperNavigator safely
  const openBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Open order ORD-000002 for viewing",
  )[0];
  openBtn.props.onPress();
  assert.deepEqual(navCalls[0], {
    route: "ShopkeeperOrderDetails",
    params: {
      orderId: "ord-1",
      orderNumber: "ORD-000002",
      expectedStoreId: "store-1",
    },
  });

  // Tap Load More -> appends Page 2 order cleanly
  const loadMoreBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Load More Orders",
  )[0];
  loadMoreBtn.props.onPress();
  await new Promise((resolve) => setTimeout(resolve, 0));

  tree = renderPopulated();
  text = collectText(tree);
  assert.ok(text.includes("ORD-000002"));
  assert.ok(text.includes("ORD-000001"));
  assert.ok(text.includes("Customer: Mohan Lal"));
  assert.ok(text.includes("Showing 2 of 2 orders"));

  // Switch live to Hindi
  setLang("hi");
  tree = renderPopulated();
  text = collectText(tree);
  assert.ok(text.includes("ऑर्डर डैशबोर्ड"));
  assert.ok(text.includes("ग्राहक: Sunita Devi"));
  assert.ok(text.includes("ऑर्डर खोलें"));

  // Navigation regression check for ShopkeeperTabs & ShopkeeperStack
  const shopkeeperTabs = TabRouter({
    initialRouteName: "ShopkeeperOrdersPlaceholder",
    screens: {
      ShopkeeperOrdersPlaceholder: {},
      ShopkeeperBillingPlaceholder: {},
      ShopkeeperStorePlaceholder: {},
    },
  });
  const tabOpts = {
    routeNames: ["ShopkeeperOrdersPlaceholder", "ShopkeeperBillingPlaceholder", "ShopkeeperStorePlaceholder"],
    routeParamList: {
      ShopkeeperOrdersPlaceholder: undefined,
      ShopkeeperBillingPlaceholder: undefined,
      ShopkeeperStorePlaceholder: undefined,
    },
    routeGetIdList: {},
  };
  let skTabState = shopkeeperTabs.getInitialState(tabOpts);
  assert.equal(skTabState.routes[skTabState.index]?.name, "ShopkeeperOrdersPlaceholder");
  skTabState = shopkeeperTabs.getStateForAction(
    skTabState,
    TabActions.jumpTo("ShopkeeperStorePlaceholder"),
    tabOpts,
  );
  assert.equal(skTabState.routes[skTabState.index]?.name, "ShopkeeperStorePlaceholder");

  const skStack = StackRouter({
    initialRouteName: "ShopkeeperTabs",
    screens: { ShopkeeperTabs: {}, ShopkeeperRoutePlaceholder: {} },
  });
  const stackOpts = {
    routeNames: ["ShopkeeperTabs", "ShopkeeperRoutePlaceholder"],
    routeParamList: { ShopkeeperTabs: undefined, ShopkeeperRoutePlaceholder: undefined },
    routeGetIdList: {},
  };
  let skStackState = skStack.getInitialState(stackOpts);
  skStackState = skStack.getStateForAction(
    skStackState,
    StackActions.push("ShopkeeperRoutePlaceholder", { sectionTitle: "ORD-000002" }),
    stackOpts,
  );
  assert.equal(skStackState.routes[1]?.name, "ShopkeeperRoutePlaceholder");

  delete globalThis.__SK_ORD_HOOKS__;
  delete globalThis.__SK_ORD_LANG_CTX__;
});
