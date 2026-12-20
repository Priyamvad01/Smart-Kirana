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
          "export function useState(initial) { const store = globalThis.__PH_HOOKS__; return store ? store.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) { if (globalThis.__PH_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__PH_LANG_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { const store = globalThis.__PH_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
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
      globalThis.__PH_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__PH_RN_STUB__;\n" +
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
      globalThis.__PH_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__PH_SA_STUB__;\n" +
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
      globalThis.__PH_HOOKS__ = {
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
        globalThis.__PH_HOOKS__ = undefined;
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

const phSvc = await import("../src/services/paymentHistoryService.ts");
const apiMod = await import("../src/services/apiClient.ts");
const tokenMod = await import("../src/services/tokenProvider.ts");
const locMod = await import("../src/localization/index.ts");
const custHistMod = await import("../src/screens/CustomerPaymentHistoryScreen.tsx");
const shopHistMod = await import("../src/screens/ShopkeeperPaymentHistoryScreen.tsx");

const SAMPLE_FILTER_SUMMARY = {
  currency: "INR",
  total_matching_count: 2,
  verified_cash_total: "40.00",
  verified_upi_total: "0.00",
  verified_razorpay_total: "0.00",
  verified_total: "40.00",
  pending_upi_total: "25.00",
  rejected_or_failed_total: "0.00",
};

const SAMPLE_CUST_PAY_VERIFIED = {
  payment_id: "pay-v1",
  invoice_id: "inv-1",
  invoice_number: "INV-000001",
  order_id: "ord-1",
  order_number: "ORD-000001",
  store_id: "store-1",
  store_name_en: "Smart Kirana",
  store_name_hi: "स्मार्ट किराना",
  currency: "INR",
  payment_mode: "CASH",
  amount: "40.00",
  verification_status: "VERIFIED",
  reference_masked: "Counter cash",
  invoice_original_total: "100.00",
  invoice_net_payable: "100.00",
  invoice_current_outstanding: "60.00",
  outstanding_after_payment: "60.00",
  verified_at: "2026-12-18T10:00:00Z",
  created_at: "2026-12-18T10:00:00Z",
};

const SAMPLE_CUST_PAY_PENDING = {
  ...SAMPLE_CUST_PAY_VERIFIED,
  payment_id: "pay-p1",
  payment_mode: "UPI",
  amount: "25.00",
  verification_status: "PENDING",
  reference_masked: "****1122",
  outstanding_after_payment: null,
  verified_at: null,
};

const SAMPLE_CUST_SUMMARY = {
  store_id: "store-1",
  customer_id: "cust-ravi",
  customer_name: "Ravi Sharma",
  mobile_number: "+919855010002",
  currency: "INR",
  total_outstanding_udhaar: "60.00",
  outstanding_invoice_count: 1,
  settled_invoice_count: 1,
  pending_upi_invoice_count: 1,
  total_invoice_count: 2,
  total_verified_payments: "40.00",
  total_verified_cash_payments: "40.00",
  total_verified_upi_payments: "0.00",
  total_pending_upi_claims: "25.00",
  total_rejected_or_failed_claims: "0.00",
  total_debit_adjustments: "0.00",
  total_credit_adjustments: "0.00",
  total_excess_credit: "0.00",
  latest_payment_at: "2026-12-18T10:00:00Z",
  latest_activity_at: "2026-12-18T10:05:00Z",
  ledger_reconciled: true,
};

const SAMPLE_SHOP_SUMMARY = {
  store_id: "store-1",
  currency: "INR",
  total_outstanding_udhaar: "60.00",
  customers_with_outstanding_count: 1,
  fully_paid_customers_count: 1,
  customers_with_pending_upi_count: 1,
  total_registered_customers_count: 2,
  outstanding_invoice_count: 1,
  total_verified_cash_payments: "190.00",
  registered_verified_cash_payments: "40.00",
  walkin_verified_cash_payments: "150.00",
  total_verified_upi_payments: "0.00",
  total_pending_upi_claims: "25.00",
  total_rejected_or_failed_claims: "0.00",
  total_excess_credit: "0.00",
  date_range_from: null,
  date_range_to: null,
  date_range_verified_collections: "190.00",
  date_range_verified_cash_collections: "190.00",
  date_range_verified_upi_collections: "0.00",
  latest_payment_at: "2026-12-18T10:00:00Z",
};

test("paymentHistoryService validates filter ranges, query serialization, sanitization, and pagination merge", async () => {
  assert.deepEqual(
    phSvc.validatePaymentHistoryFilters({ dateFrom: "2026-12-19", dateTo: "2026-12-10" }),
    { ok: false, error: "invalid_date_range" },
  );
  assert.deepEqual(
    phSvc.validatePaymentHistoryFilters({ dateFrom: "2026-02-30" }),
    { ok: false, error: "invalid_date" },
  );
  assert.deepEqual(
    phSvc.validatePaymentHistoryFilters({ minAmount: "100.00", maxAmount: "20.00" }),
    { ok: false, error: "invalid_amount_range" },
  );
  assert.deepEqual(
    phSvc.validatePaymentHistoryFilters({
      dateFrom: "2026-12-01",
      dateTo: "2026-12-19",
      minAmount: "10.00",
      maxAmount: "200.50",
    }),
    { ok: true },
  );

  // Missing token never fabricates payment history
  const unauthRes = await phSvc.loadCustomerPaymentHistory();
  assert.equal(unauthRes.status, "unauthenticated");
  assert.equal(unauthRes.reason, "missing_token");

  // Pending payments returned with non-null outstanding_after_payment must get sanitized safely to null
  let capturedUrl = "";
  const client = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("cust-jwt"),
    fetchFn: async (url) => {
      capturedUrl = String(url);
      return new Response(
        JSON.stringify({
          success: true,
          message: "ok",
          data: {
            store_id: "store-1",
            customer_id: "cust-ravi",
            invoice_id: null,
            summary: SAMPLE_FILTER_SUMMARY,
            payments: [
              SAMPLE_CUST_PAY_VERIFIED,
              { ...SAMPLE_CUST_PAY_PENDING, outstanding_after_payment: "35.00" },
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
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const hist = await phSvc.loadCustomerPaymentHistory({
    client,
    paymentMode: "CASH",
    dateFrom: "2026-12-01",
    dateTo: "2026-12-19",
  });
  assert.equal(hist.status, "ready");
  assert.ok(capturedUrl.includes("payment_mode=CASH"));
  assert.ok(capturedUrl.includes("date_from=2026-12-01"));
  assert.equal(hist.payments[1].outstanding_after_payment, null);

  const merged = phSvc.mergePaginatedCustomerPaymentHistory(
    [SAMPLE_CUST_PAY_VERIFIED],
    [SAMPLE_CUST_PAY_VERIFIED, SAMPLE_CUST_PAY_PENDING],
  );
  assert.equal(merged.length, 2);
});

test("CustomerPaymentHistoryScreen displays verified vs pending payments, balances, filters, navigation, and EN/HI", () => {
  const runtime = createKeyedHookRuntime();
  const navCalls = [];
  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    goBack() {},
  };

  const renderCust = () =>
    renderTreeKeyed(
      React.createElement(custHistMod.CustomerPaymentHistoryScreen, {
        navigation,
        initialSummaryState: {
          status: "ready",
          summary: SAMPLE_CUST_SUMMARY,
          requestId: "req-s",
        },
        initialHistoryState: {
          status: "ready",
          storeId: "store-1",
          customerId: "cust-ravi",
          invoiceId: null,
          summary: SAMPLE_FILTER_SUMMARY,
          payments: [SAMPLE_CUST_PAY_VERIFIED, SAMPLE_CUST_PAY_PENDING],
          meta: {
            page: 1,
            page_size: 20,
            total_items: 2,
            total_pages: 1,
            has_next: true,
            has_previous: false,
          },
          requestId: "req-h",
        },
      }),
      runtime,
      "cust-hist",
    );

  const tree = renderCust();
  const text = collectText(tree);
  assert.ok(text.includes("My Payment History"));
  assert.ok(text.includes("INV-000001"));
  assert.ok(text.includes("₹60.00"));
  assert.ok(text.includes("₹40.00"));
  assert.ok(text.includes("****1122"));
  assert.ok(text.includes("Unverified / Rejected — balance did not reduce"));
  assert.ok(text.includes("Load More Payments"));

  const payBtns = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectText(n).includes("View / Pay Invoice"),
  );
  assert.equal(payBtns.length, 2);
  payBtns[0].props.onPress();
  assert.equal(navCalls[0].route, "CustomerPayment");

  globalThis.__PH_LANG_CTX__ = {
    language: "hi",
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: locMod.createTranslator("hi"),
  };
  try {
    const hiText = collectText(renderCust());
    assert.ok(hiText.includes("मेरा भुगतान इतिहास"));
    assert.ok(hiText.includes("असत्यापित / अस्वीकृत"));
  } finally {
    delete globalThis.__PH_LANG_CTX__;
  }
});

test("ShopkeeperPaymentHistoryScreen displays walk-in privacy, shopkeeper attribution, store totals, HI, and navigation", () => {
  const runtime = createKeyedHookRuntime();
  const navCalls = [];
  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    goBack() {},
  };

  const renderSk = () =>
    renderTreeKeyed(
      React.createElement(shopHistMod.ShopkeeperPaymentHistoryScreen, {
        navigation,
        initialSummaryState: {
          status: "ready",
          summary: SAMPLE_SHOP_SUMMARY,
          requestId: "req-ss",
        },
        initialHistoryState: {
          status: "ready",
          storeId: "store-1",
          customerId: null,
          invoiceId: null,
          summary: SAMPLE_FILTER_SUMMARY,
          payments: [
            {
              payment_id: "pay-w1",
              invoice_id: "inv-w1",
              invoice_number: "INV-WALKIN-5501",
              invoice_source: "WALKIN_POS",
              order_id: null,
              order_number: null,
              store_id: "store-1",
              customer_id: "cust-generic",
              customer_name: "Walk-in Cash Customer",
              customer_mobile: null,
              is_walkin_cash_generic: true,
              currency: "INR",
              payment_mode: "CASH",
              amount: "150.00",
              verification_status: "VERIFIED",
              reference_masked: "Walk-in desk",
              recorded_by_user_id: "shop-1",
              recorded_by_name: "Mahesh Keeper",
              verified_by_user_id: "shop-1",
              verified_by_name: "Mahesh Keeper",
              invoice_original_total: "150.00",
              invoice_net_payable: "150.00",
              invoice_current_outstanding: "0.00",
              outstanding_after_payment: "0.00",
              verified_at: "2026-12-18T08:00:00Z",
              created_at: "2026-12-18T08:00:00Z",
            },
            {
              payment_id: "pay-r1",
              invoice_id: "inv-1",
              invoice_number: "INV-000001",
              invoice_source: "APP_ORDER",
              order_id: "ord-1",
              order_number: "ORD-000001",
              store_id: "store-1",
              customer_id: "cust-ravi",
              customer_name: "Ravi Sharma",
              customer_mobile: "+919855010002",
              is_walkin_cash_generic: false,
              currency: "INR",
              payment_mode: "CASH",
              amount: "40.00",
              verification_status: "VERIFIED",
              reference_masked: "Counter cash",
              recorded_by_user_id: "shop-1",
              recorded_by_name: "Mahesh Keeper",
              verified_by_user_id: "shop-1",
              verified_by_name: "Mahesh Keeper",
              invoice_original_total: "100.00",
              invoice_net_payable: "100.00",
              invoice_current_outstanding: "60.00",
              outstanding_after_payment: "60.00",
              verified_at: "2026-12-18T10:00:00Z",
              created_at: "2026-12-18T10:00:00Z",
            },
          ],
          meta: {
            page: 1,
            page_size: 20,
            total_items: 2,
            total_pages: 1,
            has_next: false,
            has_previous: false,
          },
          requestId: "req-sh",
        },
      }),
      runtime,
      "sk-hist",
    );

  const tree = renderSk();
  const text = collectText(tree);
  assert.ok(text.includes("Store Payment History"));
  assert.ok(text.includes("ANONYMOUS WALK-IN"));
  assert.ok(text.includes("Walk-in Cash Customer"));
  assert.ok(text.includes("Ravi Sharma"));
  assert.ok(text.includes("+919855010002"));
  assert.ok(text.includes("Mahesh Keeper"));
  assert.ok(text.includes("₹150.00"));
  assert.ok(text.includes("₹190.00"));

  // Only non-walkin registered customer has "View Ledger & Invoices" detail button
  const detailBtns = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectText(n).includes("View Ledger & Invoices"),
  );
  assert.equal(detailBtns.length, 1);
  detailBtns[0].props.onPress();
  assert.equal(navCalls[0].route, "ShopkeeperCustomerUdhaarDetail");
  assert.equal(navCalls[0].params.customerId, "cust-ravi");

  // Navigation StackRouter regression checks
  const custStack = StackRouter({
    initialRouteName: "CustomerTabs",
    screens: { CustomerTabs: {}, CustomerPaymentHistory: {} },
  });
  const cOpts = {
    routeNames: ["CustomerTabs", "CustomerPaymentHistory"],
    routeParamList: { CustomerTabs: undefined, CustomerPaymentHistory: undefined },
    routeGetIdList: {},
  };
  const cNext = custStack.getStateForAction(
    custStack.getInitialState(cOpts),
    CommonActions.navigate("CustomerPaymentHistory"),
    cOpts,
  );
  assert.equal(cNext?.routes[1]?.name, "CustomerPaymentHistory");

  const skStack = StackRouter({
    initialRouteName: "ShopkeeperTabs",
    screens: { ShopkeeperTabs: {}, ShopkeeperPaymentHistory: {} },
  });
  const sOpts = {
    routeNames: ["ShopkeeperTabs", "ShopkeeperPaymentHistory"],
    routeParamList: { ShopkeeperTabs: undefined, ShopkeeperPaymentHistory: undefined },
    routeGetIdList: {},
  };
  const sNext = skStack.getStateForAction(
    skStack.getInitialState(sOpts),
    CommonActions.navigate("ShopkeeperPaymentHistory"),
    sOpts,
  );
  assert.equal(sNext?.routes[1]?.name, "ShopkeeperPaymentHistory");
});
