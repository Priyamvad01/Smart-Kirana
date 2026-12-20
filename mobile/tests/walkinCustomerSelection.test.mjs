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
          "export function useState(initial) { const store = globalThis.__WCS_HOOKS__; return store ? store.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) { if (globalThis.__WCS_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__WCS_LANG_CTX__; } if (globalThis.__WCS_CTX__ && ctx?._currentValue === null) { return globalThis.__WCS_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { const store = globalThis.__WCS_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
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
      globalThis.__WCS_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__WCS_RN_STUB__;\n" +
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
      globalThis.__WCS_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__WCS_SA_STUB__;\n" +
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
      const boundScope = scope;
      globalThis.__WCS_HOOKS__ = {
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
        globalThis.__WCS_HOOKS__ = undefined;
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

const STORE_ID = "store-p57-1";

const SAMPLE_CUSTOMER_1 = {
  customer_id: "cust-1",
  store_id: STORE_ID,
  customer_name: "Ramesh Verma",
  mobile_number: "+919811112222",
  mobile_number_masked: "+91******2222",
  is_active: true,
  total_outstanding_udhaar: "240.50",
  outstanding_invoice_count: 2,
  currency: "INR",
};

const SAMPLE_CUSTOMER_2 = {
  customer_id: "cust-2",
  store_id: STORE_ID,
  customer_name: "Sunita Sharma",
  mobile_number: "+919833334444",
  mobile_number_masked: "+91******4444",
  is_active: true,
  total_outstanding_udhaar: "0.00",
  outstanding_invoice_count: 0,
  currency: "INR",
};

test("Phase 57 searchShopkeeperCustomers validates input, handles auth/store isolation, and uses GET only", async () => {
  // Missing token
  const unauth = await wbSvc.searchShopkeeperCustomers({ search: "9811" });
  assert.equal(unauth.status, "unauthenticated");
  assert.equal(unauth.reason, "missing_token");

  // Search input validation checks (no network requests made)
  assert.equal(wbSvc.validateCustomerSearchInput("a").valid, false);
  assert.equal(wbSvc.validateCustomerSearchInput("!@#").valid, false);
  assert.equal(wbSvc.validateCustomerSearchInput("1234567890").valid, false);
  assert.equal(wbSvc.validateCustomerSearchInput("98765").valid, true);
  assert.equal(wbSvc.validateCustomerSearchInput("+91 98111 12222").valid, true);
  assert.equal(wbSvc.validateCustomerSearchInput("Ramesh").valid, true);

  const badRes = await wbSvc.searchShopkeeperCustomers({ search: "1234567890" });
  assert.equal(badRes.status, "invalid_input");
  assert.equal(badRes.reason, "invalid_mobile");

  const methodsCalled = [];
  const requestedUrls = [];
  const client = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async (url, init) => {
      methodsCalled.push(init?.method ?? "GET");
      requestedUrls.push(String(url));
      return new Response(
        JSON.stringify({
          success: true,
          message: "ok",
          data: {
            store_id: STORE_ID,
            query: "9811",
            normalized_mobile: null,
            customers: [SAMPLE_CUSTOMER_1],
          },
          meta: {
            page: 1,
            page_size: 20,
            total_items: 1,
            total_pages: 1,
            has_next: false,
            has_previous: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const okRes = await wbSvc.searchShopkeeperCustomers({
    client,
    search: "9811",
    expectedStoreId: STORE_ID,
  });
  assert.equal(okRes.status, "ready");
  assert.equal(okRes.customers.length, 1);
  assert.equal(okRes.customers[0].mobile_number_masked, "+91******2222");
  assert.equal(okRes.customers[0].total_outstanding_udhaar, "240.50");
  assert.deepEqual(methodsCalled, ["GET"]);
  assert.ok(requestedUrls[0].includes("/shopkeeper/customers"));

  // Cross-store envelope mismatch rejected
  const crossStore = await wbSvc.searchShopkeeperCustomers({
    client,
    search: "9811",
    expectedStoreId: "other-store",
  });
  assert.equal(crossStore.status, "unavailable");
  assert.equal(crossStore.errorKind, "isolation_mismatch");

  // Selection isolation guard
  assert.equal(
    wbSvc.buildRegisteredCustomerSelection(SAMPLE_CUSTOMER_1, "other-store"),
    null,
  );
  assert.equal(
    wbSvc.buildRegisteredCustomerSelection(
      { ...SAMPLE_CUSTOMER_1, is_active: false },
      STORE_ID,
    ),
    null,
  );

  // 401/403 mapping
  const forbiddenClient = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("cust-jwt"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: { code: "FORBIDDEN", message: "Shopkeeper required" },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
  });
  const unauthRes = await wbSvc.searchShopkeeperCustomers({
    client: forbiddenClient,
    search: "Ramesh",
  });
  assert.equal(unauthRes.status, "unauthenticated");
  assert.equal(unauthRes.reason, "forbidden");
});

test("Phase 57 UI covers search, debounce, validation, states, selection, change customer, anonymous walk-in, EN/HI, and navigation persistence", async () => {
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

  // Shared context stub simulating WalkinBillingProvider across Dashboard <-> Entry
  let ctxSelection = null;
  globalThis.__WCS_CTX__ = {
    get selectedCustomer() {
      return ctxSelection;
    },
    selectCustomer(next, expected) {
      if (expected && next.storeId !== expected) return false;
      ctxSelection = next;
      return true;
    },
    clearSelectedCustomer() {
      ctxSelection = null;
    },
  };

  try {
    // 1. Loading & Error/Retry & Empty states
    const loadingText = collectText(
      renderTreeKeyed(
        React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
          navigation,
          expectedStoreId: STORE_ID,
        }),
        runtime,
        "wcs-loading",
      ),
    );
    assert.ok(loadingText.includes("Searching store registered customers"));

    let retryCount = 0;
    const errTree = renderTreeKeyed(
      React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
        navigation,
        expectedStoreId: STORE_ID,
        searchCustomers: async () => {
          retryCount += 1;
          return {
            status: "unavailable",
            errorKind: "network",
            message: "Timeout",
            requestId: null,
          };
        },
        initialSearchState: {
          status: "unavailable",
          errorKind: "network",
          message: "Timeout",
          requestId: null,
        },
      }),
      runtime,
      "wcs-err",
    );
    const retryBtn = collectNodes(
      errTree,
      (n) => n.type === "Pressable" && collectText(n).includes("Retry"),
    )[0];
    assert.ok(retryBtn);
    retryBtn.props.onPress();
    assert.equal(retryCount, 1);

    const emptyText = collectText(
      renderTreeKeyed(
        React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
          navigation,
          expectedStoreId: STORE_ID,
          initialSearchState: {
            status: "ready",
            storeId: STORE_ID,
            query: "Unknown",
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
            requestId: "r-empty",
          },
        }),
        runtime,
        "wcs-empty",
      ),
    );
    assert.ok(emptyText.includes("No Registered Customers Found"));

    // 2. Debounce & Search Input Validation without unnecessary API hits
    const debouncedQueries = [];
    const debounceKey = "wcs-debounce";
    const renderDebounceScreen = () =>
      renderTreeKeyed(
        React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
          navigation,
          expectedStoreId: STORE_ID,
          debounceMs: 10,
          searchCustomers: async (opts) => {
            debouncedQueries.push(opts?.search ?? "");
            return {
              status: "ready",
              storeId: STORE_ID,
              query: opts?.search ?? null,
              normalizedMobile: null,
              customers: [SAMPLE_CUSTOMER_1],
              meta: {
                page: 1,
                page_size: 20,
                total_items: 1,
                total_pages: 1,
                has_next: false,
                has_previous: false,
              },
              requestId: "r-deb",
            };
          },
          initialSearchState: {
            status: "ready",
            storeId: STORE_ID,
            query: null,
            normalizedMobile: null,
            customers: [SAMPLE_CUSTOMER_1, SAMPLE_CUSTOMER_2],
            meta: {
              page: 1,
              page_size: 20,
              total_items: 2,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            },
            requestId: "r-init",
          },
        }),
        runtime,
        debounceKey,
      );

    let searchTree = renderDebounceScreen();
    let input = collectNodes(searchTree, (n) => n.type === "TextInput")[0];
    assert.ok(input);

    // Invalid input -> shows validation message and does NOT hit API
    input.props.onChangeText("1234567890");
    await new Promise((r) => setTimeout(r, 25));
    searchTree = renderDebounceScreen();
    assert.ok(collectText(searchTree).includes("Enter a valid 10-digit Indian mobile number"));
    assert.equal(debouncedQueries.length, 0);

    // Rapid typing debounces into a single API call
    input = collectNodes(searchTree, (n) => n.type === "TextInput")[0];
    input.props.onChangeText("98");
    input.props.onChangeText("9811");
    assert.equal(debouncedQueries.length, 0);
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(debouncedQueries, ["9811"]);

    // 3. Registered customer selection + summary + change customer + dashboard persistence
    const selectKey = "wcs-select";
    const selectionEvents = [];
    const renderSelectScreen = () =>
      renderTreeKeyed(
        React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
          navigation,
          expectedStoreId: STORE_ID,
          onSelectionChange: (sel) => selectionEvents.push(sel),
          initialSearchState: {
            status: "ready",
            storeId: STORE_ID,
            query: null,
            normalizedMobile: null,
            customers: [SAMPLE_CUSTOMER_1, SAMPLE_CUSTOMER_2],
            meta: {
              page: 1,
              page_size: 20,
              total_items: 2,
              total_pages: 1,
              has_next: false,
              has_previous: false,
            },
            requestId: "r-sel",
          },
        }),
        runtime,
        selectKey,
      );

    let listTree = renderSelectScreen();
    const listText = collectText(listTree);
    assert.ok(listText.includes("Ramesh Verma"));
    assert.ok(listText.includes("+91******2222"));
    assert.ok(listText.includes("₹240.50"));

    const selectBtns = collectNodes(
      listTree,
      (n) => n.type === "Pressable" && collectText(n).includes("Select Customer"),
    );
    assert.equal(selectBtns.length, 2);
    selectBtns[0].props.onPress();

    // Context preserved across Dashboard screen
    assert.equal(ctxSelection?.mode, "REGISTERED");
    assert.equal(ctxSelection?.customer.customer_id, "cust-1");

    const selectedTree = renderSelectScreen();
    const selectedText = collectText(selectedTree);
    assert.ok(selectedText.includes("Selected Customer for This Bill"));
    assert.ok(selectedText.includes("Ramesh Verma"));
    assert.ok(selectedText.includes("+919811112222"));
    assert.ok(selectedText.includes("₹240.50"));
    assert.ok(selectedText.includes("ZERO RECORDS CREATED"));

    const dashWithSelectionText = collectText(
      renderTreeKeyed(
        React.createElement(dashMod.ShopkeeperWalkinBillingDashboardScreen, {
          navigation,
          expectedStoreId: STORE_ID,
          initialState: {
            status: "ready",
            store: {
              store_id: STORE_ID,
              name_en: "Smart Kirana",
              name_hi: "स्मार्ट किराना",
              owner_name: "Mahesh",
              phone_number: "+919800000001",
              address_line: "Bazaar",
              opening_hours: "8-9",
              upi_id: "sk@upi",
              is_active: true,
            },
            requestId: "r-dash",
          },
        }),
        runtime,
        "wcs-dash-selected",
      ),
    );
    assert.ok(dashWithSelectionText.includes("Continue With Selected Customer"));
    assert.ok(dashWithSelectionText.includes("Ramesh Verma"));
    assert.ok(dashWithSelectionText.includes("+919811112222"));

    // Change customer restores search & anonymous walk-in options
    const changeBtn = collectNodes(
      selectedTree,
      (n) => n.type === "Pressable" && collectText(n).includes("Change Customer"),
    )[0];
    assert.ok(changeBtn);
    changeBtn.props.onPress();
    assert.equal(ctxSelection, null);

    const changedTree = renderSelectScreen();
    const anonBtn = collectNodes(
      changedTree,
      (n) =>
        n.type === "Pressable" &&
        collectText(n).includes("Select Anonymous Walk-in Cash"),
    )[0];
    assert.ok(anonBtn);
    anonBtn.props.onPress();
    assert.equal(ctxSelection?.mode, "ANONYMOUS_WALKIN");

    const anonSummaryText = collectText(renderSelectScreen());
    assert.ok(anonSummaryText.includes("Generic Walk-in Cash Customer"));
    assert.ok(anonSummaryText.includes("Strictly 100% immediate Cash payment only"));

    // 4. Hindi localization verification on selected customer summary
    globalThis.__WCS_LANG_CTX__ = {
      language: "hi",
      isHydrated: true,
      isSaving: false,
      setLanguage: async () => {},
      toggleLanguage: async () => {},
      t: locMod.createTranslator("hi"),
    };
    const hiSelectedText = collectText(renderSelectScreen());
    assert.ok(hiSelectedText.includes("इस बिल के लिए चयनित ग्राहक"));
    assert.ok(hiSelectedText.includes("सामान्य वॉक-इन नकद ग्राहक"));
    assert.ok(hiSelectedText.includes("ग्राहक बदलें"));

    // 5. Navigation StackRouter route params preservation
    const stack = StackRouter({
      initialRouteName: "ShopkeeperTabs",
      screens: { ShopkeeperTabs: {}, ShopkeeperWalkinBillEntry: {} },
    });
    const opts = {
      routeNames: ["ShopkeeperTabs", "ShopkeeperWalkinBillEntry"],
      routeParamList: { ShopkeeperTabs: undefined, ShopkeeperWalkinBillEntry: undefined },
      routeGetIdList: {},
    };
    const navState = stack.getStateForAction(
      stack.getInitialState(opts),
      CommonActions.navigate("ShopkeeperWalkinBillEntry", {
        expectedStoreId: STORE_ID,
        selectedCustomer: {
          mode: "REGISTERED",
          storeId: STORE_ID,
          customer: SAMPLE_CUSTOMER_1,
        },
      }),
      opts,
    );
    assert.equal(
      navState?.routes[1]?.params?.selectedCustomer?.customer?.customer_id,
      "cust-1",
    );
  } finally {
    delete globalThis.__WCS_CTX__;
    delete globalThis.__WCS_LANG_CTX__;
  }
});
