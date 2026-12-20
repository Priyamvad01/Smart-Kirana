import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CommonActions, StackRouter, TabActions, TabRouter } from "@react-navigation/routers";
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
          "export function useState(initial) { const store = globalThis.__WB_HOOKS__; return store ? store.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) { if (globalThis.__WB_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__WB_LANG_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { const store = globalThis.__WB_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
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
      globalThis.__WB_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__WB_RN_STUB__;\n" +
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
      globalThis.__WB_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__WB_SA_STUB__;\n" +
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
  let active = null;
  let stateIdx = 0;
  let refIdx = 0;
  return {
    run(key, fn) {
      let scope = scopes.get(key);
      if (!scope) {
        scope = { states: [], refs: [] };
        scopes.set(key, scope);
      }
      active = scope;
      stateIdx = 0;
      refIdx = 0;
      globalThis.__WB_HOOKS__ = {
        useState(initial) {
          const idx = stateIdx++;
          if (!(idx in active.states)) {
            active.states[idx] = typeof initial === "function" ? initial() : initial;
          }
          const setter = (next) => {
            active.states[idx] =
              typeof next === "function" ? next(active.states[idx]) : next;
          };
          return [active.states[idx], setter];
        },
        useRef(initial) {
          const idx = refIdx++;
          if (!(idx in active.refs)) {
            active.refs[idx] = { current: initial };
          }
          return active.refs[idx];
        },
      };
      try {
        return fn();
      } finally {
        globalThis.__WB_HOOKS__ = undefined;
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

const wbSvc = await import("../src/services/walkinBillingService.ts");
const apiMod = await import("../src/services/apiClient.ts");
const tokenMod = await import("../src/services/tokenProvider.ts");
const locMod = await import("../src/localization/index.ts");
const dashMod = await import("../src/screens/ShopkeeperWalkinBillingDashboardScreen.tsx");
const entryMod = await import("../src/screens/ShopkeeperWalkinBillEntryScreen.tsx");

const SAMPLE_STORE = {
  store_id: "store-1",
  name_en: "Smart Kirana",
  name_hi: "स्मार्ट किराना",
  owner_name: "Mahesh Gupta",
  phone_number: "+919800000001",
  address_line: "12 Main Bazaar",
  opening_hours: "7:00 AM - 9:30 PM",
  upi_id: "smartkirana@upi",
  is_active: true,
};

test("walkinBillingService reads existing GET /shopkeeper/store safely without mutations and rejects isolation mismatches", async () => {
  assert.equal(wbSvc.SHOPKEEPER_STORE_ENDPOINT_PATH, "/shopkeeper/store");

  const unauth = await wbSvc.loadShopkeeperStoreContext();
  assert.equal(unauth.status, "unauthenticated");
  assert.equal(unauth.reason, "missing_token");

  const methodsCalled = [];
  const client = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async (_url, init) => {
      methodsCalled.push(init?.method ?? "GET");
      return new Response(
        JSON.stringify({
          success: true,
          message: "ok",
          data: SAMPLE_STORE,
          meta: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const okRes = await wbSvc.loadShopkeeperStoreContext({
    client,
    expectedStoreId: "store-1",
  });
  assert.equal(okRes.status, "ready");
  assert.equal(okRes.store.name_en, "Smart Kirana");
  assert.deepEqual(methodsCalled, ["GET"]);

  const mismatch = await wbSvc.loadShopkeeperStoreContext({
    client,
    expectedStoreId: "other-store",
  });
  assert.equal(mismatch.status, "unavailable");
  assert.equal(mismatch.errorKind, "isolation_mismatch");
});

test("ShopkeeperWalkinBillingDashboardScreen and ShopkeeperWalkinBillEntryScreen handle states, rules, zero premature creation, EN/HI, and navigation", () => {
  const runtime = createKeyedHookRuntime();
  const navCalls = [];
  const goBackCalls = [];
  let storeFetchCalls = 0;

  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    goBack() {
      goBackCalls.push("goBack");
    },
  };

  // Loading state
  const loadingTree = renderTreeKeyed(
    React.createElement(dashMod.ShopkeeperWalkinBillingDashboardScreen, {
      navigation,
    }),
    runtime,
    "wb-loading",
  );
  assert.ok(collectText(loadingTree).includes("Loading store details for Walk-in Billing"));

  // Error + Retry state
  const errorTree = renderTreeKeyed(
    React.createElement(dashMod.ShopkeeperWalkinBillingDashboardScreen, {
      navigation,
      loadStore: async () => {
        storeFetchCalls += 1;
        return {
          status: "unavailable",
          errorKind: "network",
          message: "Backend unreachable",
          requestId: null,
        };
      },
      initialState: {
        status: "unavailable",
        errorKind: "network",
        message: "Backend unreachable",
        requestId: null,
      },
    }),
    runtime,
    "wb-error",
  );
  assert.ok(collectText(errorTree).includes("Unable to Load Store Details"));
  const retryBtn = collectNodes(
    errorTree,
    (n) => n.type === "Pressable" && collectText(n).includes("Retry"),
  )[0];
  assert.ok(retryBtn);
  retryBtn.props.onPress();
  assert.equal(storeFetchCalls, 1);

  // Ready state: title, instructions, rules, Start New Walk-in Bill, shortcuts, back nav, zero mutations
  const readyTree = renderTreeKeyed(
    React.createElement(dashMod.ShopkeeperWalkinBillingDashboardScreen, {
      navigation,
      loadStore: async () => {
        throw new Error("Should not create or fetch unexpectedly on Start New Walk-in Bill");
      },
      initialState: { status: "ready", store: SAMPLE_STORE, requestId: "req-1" },
    }),
    runtime,
    "wb-ready",
  );
  const readyText = collectText(readyTree);
  assert.ok(readyText.includes("Walk-in Billing"));
  assert.ok(readyText.includes("Smart Kirana"));
  assert.ok(readyText.includes("Start New Walk-in Bill"));
  assert.ok(readyText.includes("Anonymous Walk-in Cash Customer"));
  assert.ok(readyText.includes("Registered Customer Account"));
  assert.ok(readyText.includes("Back to Shopkeeper Dashboard"));

  const startBtn = collectNodes(
    readyTree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Start New Walk-in Bill",
  )[0];
  assert.ok(startBtn);
  startBtn.props.onPress();
  assert.deepEqual(navCalls[0], {
    route: "ShopkeeperWalkinBillEntry",
    params: { expectedStoreId: "store-1" },
  });

  const backBtn = collectNodes(
    readyTree,
    (n) =>
      n.type === "Pressable" &&
      collectText(n).includes("Back to Shopkeeper Dashboard"),
  )[0];
  assert.ok(backBtn);
  backBtn.props.onPress();
  assert.equal(navCalls[1].route, "ShopkeeperOrdersPlaceholder");

  // Entry screen verifies Phase 57 selection options, ZERO RECORDS CREATED and back navigation
  const entryTree = renderTreeKeyed(
    React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
      navigation,
      expectedStoreId: "store-1",
      initialSearchState: {
        status: "ready",
        storeId: "store-1",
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
        requestId: "req-entry",
      },
    }),
    runtime,
    "wb-entry",
  );
  const entryText = collectText(entryTree);
  assert.ok(entryText.includes("Select Walk-in Customer"));
  assert.ok(entryText.includes("ZERO RECORDS CREATED"));
  assert.ok(entryText.includes("Existing Customer Selection (Phase 57"));
  assert.ok(entryText.includes("Quick Customer Registration (Phase 58"));
  assert.ok(entryText.includes("Quick Product & Quantity Entry (Phase 59"));
  assert.ok(entryText.includes("Walk-in Invoice & Payment (Phase 60)"));

  const entryBack = collectNodes(
    entryTree,
    (n) =>
      n.type === "Pressable" &&
      collectText(n).includes("Back to Walk-in Billing"),
  )[0];
  assert.ok(entryBack);
  entryBack.props.onPress();
  assert.deepEqual(goBackCalls, ["goBack"]);

  // Hindi localization check across both screens
  globalThis.__WB_LANG_CTX__ = {
    language: "hi",
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: locMod.createTranslator("hi"),
  };
  try {
    const hiDash = collectText(
      renderTreeKeyed(
        React.createElement(dashMod.ShopkeeperWalkinBillingDashboardScreen, {
          navigation,
          initialState: { status: "ready", store: SAMPLE_STORE, requestId: "req-hi" },
        }),
        runtime,
        "wb-hi",
      ),
    );
    assert.ok(hiDash.includes("वॉक-इन बिलिंग"));
    assert.ok(hiDash.includes("नया वॉक-इन बिल शुरू करें"));
    assert.ok(hiDash.includes("स्मार्ट किराना"));
    assert.ok(hiDash.includes("अनाम वॉक-इन नकद ग्राहक"));

    const hiEntry = collectText(
      renderTreeKeyed(
        React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
          navigation,
          expectedStoreId: "store-1",
          initialSearchState: {
            status: "ready",
            storeId: "store-1",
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
            requestId: "req-entry-hi",
          },
        }),
        runtime,
        "wb-entry-hi",
      ),
    );
    assert.ok(hiEntry.includes("वॉक-इन ग्राहक चुनें"));
    assert.ok(hiEntry.includes("कोई रिकॉर्ड नहीं बना"));
  } finally {
    delete globalThis.__WB_LANG_CTX__;
  }

  // Navigation regression checks (TabRouter + StackRouter)
  const skTabs = TabRouter({
    initialRouteName: "ShopkeeperOrdersPlaceholder",
    screens: {
      ShopkeeperOrdersPlaceholder: {},
      ShopkeeperBillingPlaceholder: {},
      ShopkeeperStorePlaceholder: {},
    },
  });
  const tabOpts = {
    routeNames: [
      "ShopkeeperOrdersPlaceholder",
      "ShopkeeperBillingPlaceholder",
      "ShopkeeperStorePlaceholder",
    ],
    routeParamList: {
      ShopkeeperOrdersPlaceholder: undefined,
      ShopkeeperBillingPlaceholder: undefined,
      ShopkeeperStorePlaceholder: undefined,
    },
    routeGetIdList: {},
  };
  const jumped = skTabs.getStateForAction(
    skTabs.getInitialState(tabOpts),
    TabActions.jumpTo("ShopkeeperBillingPlaceholder"),
    tabOpts,
  );
  assert.equal(jumped?.routes[jumped.index]?.name, "ShopkeeperBillingPlaceholder");

  const skStack = StackRouter({
    initialRouteName: "ShopkeeperTabs",
    screens: { ShopkeeperTabs: {}, ShopkeeperWalkinBillEntry: {} },
  });
  const sOpts = {
    routeNames: ["ShopkeeperTabs", "ShopkeeperWalkinBillEntry"],
    routeParamList: { ShopkeeperTabs: undefined, ShopkeeperWalkinBillEntry: undefined },
    routeGetIdList: {},
  };
  const pushed = skStack.getStateForAction(
    skStack.getInitialState(sOpts),
    CommonActions.navigate("ShopkeeperWalkinBillEntry"),
    sOpts,
  );
  assert.equal(pushed?.routes[1]?.name, "ShopkeeperWalkinBillEntry");
  const popped = skStack.getStateForAction(pushed, CommonActions.goBack(), sOpts);
  assert.equal(popped?.routes.length, 1);
});
