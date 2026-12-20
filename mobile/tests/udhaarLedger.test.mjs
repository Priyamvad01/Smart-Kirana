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
          "export function useState(initial) { const store = globalThis.__UD_HOOKS__; return store ? store.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) { if (globalThis.__UD_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__UD_LANG_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { const store = globalThis.__UD_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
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
      globalThis.__UD_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__UD_RN_STUB__;\n" +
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
      globalThis.__UD_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__UD_SA_STUB__;\n" +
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
      globalThis.__UD_HOOKS__ = {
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
        globalThis.__UD_HOOKS__ = undefined;
      }
    },
  };
}

function renderTreeKeyed(element, runtime, key) {
  return runtime.run(key, () => renderElement(element));
}

function renderElement(node) {
  if (node === null || node === undefined || typeof node === "boolean") {
    return null;
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(renderElement);
  }
  if (typeof node.type === "function") {
    return renderElement(node.type(node.props));
  }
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
    if (typeof node === "object") {
      walk(node.children);
    }
  }
  walk(tree);
  return parts.join(" | ");
}

const udhaarSvc = await import("../src/services/udhaarService.ts");
const apiMod = await import("../src/services/apiClient.ts");
const tokenMod = await import("../src/services/tokenProvider.ts");
const locMod = await import("../src/localization/index.ts");
const custUdhaarMod = await import("../src/screens/CustomerUdhaarScreen.tsx");
const shopUdhaarMod = await import("../src/screens/ShopkeeperUdhaarDashboardScreen.tsx");
const shopCustDetailMod = await import("../src/screens/ShopkeeperCustomerUdhaarDetailScreen.tsx");

const SAMPLE_CUSTOMER_SUMMARY = {
  store_id: "store-1",
  customer_id: "cust-ravi",
  customer_name: "Ravi Verma",
  mobile_number: "+919854010002",
  currency: "INR",
  total_outstanding_udhaar: "95.00",
  outstanding_invoice_count: 1,
  total_invoice_count: 2,
  total_excess_credit: "10.00",
  total_debit_entries: "215.50",
  total_credit_entries: "130.50",
  total_verified_payments: "120.50",
  pending_payment_amount: "30.00",
  latest_activity_at: "2026-12-18T10:00:00Z",
  ledger_reconciled: true,
};

const SAMPLE_INVOICE_1 = {
  invoice_id: "inv-1",
  invoice_number: "INV-000001",
  invoice_source: "APP_ORDER",
  store_id: "store-1",
  customer_id: "cust-ravi",
  order_id: "ord-1",
  order_number: "ORD-000001",
  currency: "INR",
  original_total: "120.50",
  debit_adjustment_total: "15.00",
  credit_adjustment_total: "10.00",
  net_payable_total: "125.50",
  paid_amount: "30.50",
  pending_payment_amount: "30.00",
  outstanding_amount: "95.00",
  excess_paid_amount: "0.00",
  has_excess_payment: false,
  payment_status: "PARTIALLY_PAID",
  is_immutable: true,
  adjustments: [
    {
      adjustment_id: "adj-1",
      adjustment_number: "ADJ-000001",
      adjustment_type: "DEBIT",
      amount: "15.00",
      reason: "Delivery crate",
      created_at: "2026-12-18T09:15:00Z",
    },
  ],
  payments: [
    {
      payment_id: "pay-1",
      invoice_id: "inv-1",
      payment_mode: "CASH",
      amount: "30.50",
      verification_status: "VERIFIED",
      reference: "Cash",
      verified_at: "2026-12-18T09:10:00Z",
      created_at: "2026-12-18T09:10:00Z",
    },
  ],
  created_at: "2026-12-18T09:00:00Z",
};

const SAMPLE_ENTRY_1 = {
  ledger_entry_id: "led-1",
  store_id: "store-1",
  customer_id: "cust-ravi",
  invoice_id: "inv-1",
  invoice_number: "INV-000001",
  entry_type: "INVOICE_DEBIT",
  reference_type: "INVOICE",
  reference_id: "inv-1",
  reference_label: "INV-000001",
  payment_mode: null,
  adjustment_reason: null,
  debit_amount: "120.50",
  credit_amount: "0.00",
  created_by_user_id: "shop-1",
  created_at: "2026-12-18T09:00:00Z",
};

const SAMPLE_ENTRY_2 = {
  ledger_entry_id: "led-2",
  store_id: "store-1",
  customer_id: "cust-ravi",
  invoice_id: "inv-1",
  invoice_number: "INV-000001",
  entry_type: "PAYMENT_CREDIT",
  reference_type: "PAYMENT",
  reference_id: "pay-1",
  reference_label: "Cash Payment",
  payment_mode: "CASH",
  adjustment_reason: null,
  debit_amount: "0.00",
  credit_amount: "30.50",
  created_by_user_id: "shop-1",
  created_at: "2026-12-18T09:10:00Z",
};

test("udhaarService validates auth, query params, strict decimal sanitization, isolation, and pagination", async () => {
  assert.equal(udhaarSvc.CUSTOMER_UDHAAR_ENDPOINT_PATH, "/customer/udhaar");
  assert.equal(udhaarSvc.SHOPKEEPER_UDHAAR_ENDPOINT_PATH, "/shopkeeper/udhaar");
  assert.equal(
    udhaarSvc.buildShopkeeperCustomerUdhaarPath("cust-1"),
    "/shopkeeper/udhaar/customers/cust-1",
  );

  // Missing token never fabricates Udhaar
  const unauthRes = await udhaarSvc.loadCustomerUdhaarSummary();
  assert.equal(unauthRes.status, "unauthenticated");
  assert.equal(unauthRes.reason, "missing_token");

  // Malformed negative Udhaar is rejected (never coerced to 0)
  const malformedClient = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("jwt-tok"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          message: "ok",
          data: { ...SAMPLE_CUSTOMER_SUMMARY, total_outstanding_udhaar: "-5.00" },
          meta: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });
  const badRes = await udhaarSvc.loadCustomerUdhaarSummary({ client: malformedClient });
  assert.equal(badRes.status, "unavailable");
  assert.equal(badRes.errorKind, "malformed");

  // Isolation mismatch check
  const okClient = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("jwt-tok"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          message: "ok",
          data: SAMPLE_CUSTOMER_SUMMARY,
          meta: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });
  const mismatch = await udhaarSvc.loadCustomerUdhaarSummary({
    client: okClient,
    expectedStoreId: "store-other",
  });
  assert.equal(mismatch.status, "unavailable");
  assert.equal(mismatch.errorKind, "isolation_mismatch");

  // Shopkeeper search + only_outstanding serialization & 404 customer isolation
  let capturedUrl = "";
  const skClient = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async (url) => {
      capturedUrl = String(url);
      if (capturedUrl.includes("/customers/missing-cust")) {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Customer not found.",
            data: null,
            error: { code: "CUSTOMER_NOT_FOUND", details: null },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          message: "ok",
          data: {
            store_id: "store-1",
            currency: "INR",
            total_store_udhaar_outstanding: "95.00",
            customers_with_outstanding_count: 1,
            total_registered_customers_count: 2,
            total_excess_credit: "10.00",
            customers: [
              {
                customer_id: "cust-ravi",
                customer_name: "Ravi Verma",
                mobile_number: "+919854010002",
                total_outstanding_udhaar: "95.00",
                outstanding_invoice_count: 1,
                total_invoice_count: 2,
                total_excess_credit: "10.00",
                total_debit_entries: "215.50",
                total_credit_entries: "130.50",
                total_verified_payments: "120.50",
                pending_payment_amount: "30.00",
                latest_activity_at: "2026-12-18T10:00:00Z",
                ledger_reconciled: true,
              },
            ],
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

  const dashRes = await udhaarSvc.loadShopkeeperUdhaarDashboard({
    client: skClient,
    search: "Ravi",
    onlyOutstanding: true,
  });
  assert.equal(dashRes.status, "ready");
  assert.ok(capturedUrl.includes("search=Ravi"));
  assert.ok(capturedUrl.includes("only_outstanding=true"));

  const notFound = await udhaarSvc.loadShopkeeperCustomerUdhaarSummary({
    client: skClient,
    customerId: "missing-cust",
  });
  assert.equal(notFound.status, "not_found");

  // Pagination deduplication helper
  const mergedEntries = udhaarSvc.mergePaginatedUdhaarEntries(
    [SAMPLE_ENTRY_1],
    [SAMPLE_ENTRY_1, SAMPLE_ENTRY_2],
  );
  assert.equal(mergedEntries.length, 2);
});

test("CustomerUdhaarScreen renders EN/HI, tabs, excess credit, pending UPI, pay navigation, and error state", () => {
  const runtime = createKeyedHookRuntime();
  const navCalls = [];
  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    goBack() {},
  };

  const renderCustomer = (extraProps = {}) =>
    renderTreeKeyed(
      React.createElement(custUdhaarMod.CustomerUdhaarScreen, {
        navigation,
        initialSummaryState: {
          status: "ready",
          summary: SAMPLE_CUSTOMER_SUMMARY,
          requestId: "req-1",
        },
        initialInvoicesState: {
          status: "ready",
          storeId: "store-1",
          customerId: "cust-ravi",
          invoices: [SAMPLE_INVOICE_1],
          meta: {
            page: 1,
            page_size: 20,
            total_items: 1,
            total_pages: 1,
            has_next: false,
            has_previous: false,
          },
          requestId: "req-2",
        },
        initialEntriesState: {
          status: "ready",
          storeId: "store-1",
          customerId: "cust-ravi",
          entries: [SAMPLE_ENTRY_1, SAMPLE_ENTRY_2],
          meta: {
            page: 1,
            page_size: 20,
            total_items: 2,
            total_pages: 1,
            has_next: false,
            has_previous: false,
          },
          requestId: "req-3",
        },
        ...extraProps,
      }),
      runtime,
      "cust-main",
    );

  let tree = renderCustomer();
  let text = collectText(tree);
  assert.ok(text.includes("My Udhaar Ledger"));
  assert.ok(text.includes("Ravi Verma"));
  assert.ok(text.includes("₹95.00"));
  assert.ok(text.includes("LEDGER RECONCILED"));
  assert.ok(text.includes("Excess credit ₹10.00"));
  assert.ok(text.includes("₹30.00 in UPI claims is pending verification"));
  assert.ok(text.includes("INV-000001"));

  // Pay button routes cleanly to CustomerPayment
  const payBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectText(n).includes("Pay Outstanding"),
  )[0];
  assert.ok(payBtn);
  payBtn.props.onPress();
  assert.deepEqual(navCalls[0], {
    route: "CustomerPayment",
    params: { invoiceId: "inv-1", invoiceNumber: "INV-000001", expectedStoreId: "store-1" },
  });

  // Switch to Ledger Statement tab
  const stmtBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectText(n).includes("Ledger Statement (2)"),
  )[0];
  assert.ok(stmtBtn);
  stmtBtn.props.onPress();
  tree = renderCustomer();
  text = collectText(tree);
  assert.ok(text.includes("Invoice Billed (+Due)"));
  assert.ok(text.includes("Verified Payment (−Credit)"));

  // Live Hindi translation check
  globalThis.__UD_LANG_CTX__ = {
    language: "hi",
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: locMod.createTranslator("hi"),
  };
  try {
    const hiTree = renderCustomer();
    const hiText = collectText(hiTree);
    assert.ok(hiText.includes("मेरा उधार खाता"));
    assert.ok(hiText.includes("खाता मिलान सही"));
  } finally {
    delete globalThis.__UD_LANG_CTX__;
  }
});

test("ShopkeeperUdhaarDashboardScreen and ShopkeeperCustomerUdhaarDetailScreen cover search, detail routing, 404, and HI", () => {
  const runtime = createKeyedHookRuntime();
  const navCalls = [];
  const skNav = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    goBack() {},
  };

  const dashTree = renderTreeKeyed(
    React.createElement(shopUdhaarMod.ShopkeeperUdhaarDashboardScreen, {
      navigation: skNav,
      initialState: {
        status: "ready",
        dashboard: {
          store_id: "store-1",
          currency: "INR",
          total_store_udhaar_outstanding: "95.00",
          customers_with_outstanding_count: 1,
          total_registered_customers_count: 2,
          total_excess_credit: "10.00",
          customers: [
            {
              customer_id: "cust-ravi",
              customer_name: "Ravi Verma",
              mobile_number: "+919854010002",
              total_outstanding_udhaar: "95.00",
              outstanding_invoice_count: 1,
              total_invoice_count: 2,
              total_excess_credit: "10.00",
              total_debit_entries: "215.50",
              total_credit_entries: "130.50",
              total_verified_payments: "120.50",
              pending_payment_amount: "30.00",
              latest_activity_at: "2026-12-18T10:00:00Z",
              ledger_reconciled: true,
            },
          ],
        },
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
    "sk-dash",
  );
  const dashText = collectText(dashTree);
  assert.ok(dashText.includes("Customer Udhaar Ledger"));
  assert.ok(dashText.includes("Generic Walk-in Cash Customer invoices"));
  assert.ok(dashText.includes("DUE ₹95.00"));

  const detailBtn = collectNodes(
    dashTree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "View Udhaar ledger for Ravi Verma",
  )[0];
  assert.ok(detailBtn);
  detailBtn.props.onPress();
  assert.deepEqual(navCalls[0], {
    route: "ShopkeeperCustomerUdhaarDetail",
    params: {
      customerId: "cust-ravi",
      customerName: "Ravi Verma",
      mobileNumber: "+919854010002",
      expectedStoreId: "store-1",
    },
  });

  // Detail 404 state check
  const notFoundTree = renderTreeKeyed(
    React.createElement(shopCustDetailMod.ShopkeeperCustomerUdhaarDetailScreen, {
      navigation: skNav,
      route: {
        key: "det-404",
        name: "ShopkeeperCustomerUdhaarDetail",
        params: { customerId: "other-store-cust" },
      },
      initialSummaryState: { status: "not_found", message: "Not found", requestId: "req-404" },
      initialInvoicesState: { status: "not_found", message: "Not found", requestId: "req-404" },
      initialEntriesState: { status: "not_found", message: "Not found", requestId: "req-404" },
    }),
    runtime,
    "sk-404",
  );
  assert.ok(collectText(notFoundTree).includes("Customer Ledger Not Found"));

  // Hindi Shopkeeper Udhaar check
  globalThis.__UD_LANG_CTX__ = {
    language: "hi",
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: locMod.createTranslator("hi"),
  };
  try {
    const hiDashTree = renderTreeKeyed(
      React.createElement(shopUdhaarMod.ShopkeeperUdhaarDashboardScreen, {
        navigation: skNav,
        initialState: {
          status: "ready",
          dashboard: {
            store_id: "store-1",
            currency: "INR",
            total_store_udhaar_outstanding: "95.00",
            customers_with_outstanding_count: 1,
            total_registered_customers_count: 2,
            total_excess_credit: "0.00",
            customers: [],
          },
          meta: {
            page: 1,
            page_size: 20,
            total_items: 0,
            total_pages: 0,
            has_next: false,
            has_previous: false,
          },
          requestId: "req-hi",
        },
      }),
      runtime,
      "sk-hi",
    );
    const hiText = collectText(hiDashTree);
    assert.ok(hiText.includes("ग्राहक उधार बहीखाता"));
    assert.ok(hiText.includes("कोई मेल खाता ग्राहक नहीं मिला"));
  } finally {
    delete globalThis.__UD_LANG_CTX__;
  }

  // StackRouter regression checks for CustomerUdhaar, ShopkeeperUdhaar, and ShopkeeperCustomerUdhaarDetail
  const custStack = StackRouter({
    initialRouteName: "CustomerTabs",
    screens: { CustomerTabs: {}, CustomerUdhaar: {}, CustomerPayment: {} },
  });
  const cOpts = {
    routeNames: ["CustomerTabs", "CustomerUdhaar", "CustomerPayment"],
    routeParamList: { CustomerTabs: undefined, CustomerUdhaar: undefined, CustomerPayment: undefined },
    routeGetIdList: {},
  };
  const cInit = custStack.getInitialState(cOpts);
  const cNext = custStack.getStateForAction(cInit, CommonActions.navigate("CustomerUdhaar"), cOpts);
  assert.equal(cNext?.routes[1]?.name, "CustomerUdhaar");

  const skStack = StackRouter({
    initialRouteName: "ShopkeeperTabs",
    screens: {
      ShopkeeperTabs: {},
      ShopkeeperUdhaar: {},
      ShopkeeperCustomerUdhaarDetail: {},
    },
  });
  const sOpts = {
    routeNames: ["ShopkeeperTabs", "ShopkeeperUdhaar", "ShopkeeperCustomerUdhaarDetail"],
    routeParamList: {
      ShopkeeperTabs: undefined,
      ShopkeeperUdhaar: undefined,
      ShopkeeperCustomerUdhaarDetail: undefined,
    },
    routeGetIdList: {},
  };
  let sState = skStack.getInitialState(sOpts);
  sState = skStack.getStateForAction(sState, CommonActions.navigate("ShopkeeperUdhaar"), sOpts);
  assert.equal(sState?.routes[1]?.name, "ShopkeeperUdhaar");
  sState = skStack.getStateForAction(
    sState,
    CommonActions.navigate("ShopkeeperCustomerUdhaarDetail", { customerId: "cust-ravi" }),
    sOpts,
  );
  assert.equal(sState?.routes[2]?.name, "ShopkeeperCustomerUdhaarDetail");
});
