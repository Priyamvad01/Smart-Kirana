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
  Linking: {
    async canOpenURL() {
      return true;
    },
    async openURL() {},
  },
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
          "export function useState(initial) { return globalThis.__SK_P52_HOOKS__ ? globalThis.__SK_P52_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_P52_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_P52_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_P52_HOOKS__?.useEffect) return globalThis.__SK_P52_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_P52_HOOKS__?.useRef ? globalThis.__SK_P52_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__SK_P52_RN__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__SK_P52_RN__; export const { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } = rn; export default rn;",
      };
    }
    if (url === "virtual:safe-area") {
      globalThis.__SK_P52_SA__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__SK_P52_SA__; export const { SafeAreaView, useSafeAreaInsets } = sa; export default sa;",
      };
    }
    if (url === "virtual:async-storage") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export default { async getItem() { return null; }, async setItem() {}, async removeItem() {} };",
      };
    }
    if (url.startsWith("file://") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
      const filePath = fileURLToPath(url);
      const sourceText = fs.readFileSync(filePath, "utf8");
      const transpiled = ts.transpileModule(sourceText, {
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

const servicesPromise = import("../src/services/index.ts");
const moneyPromise = import("../src/utils/money.ts");
const localizationPromise = import("../src/localization/index.ts");
const customerListScreenPromise = import("../src/screens/CustomerOrdersInvoicesScreen.tsx");
const customerPaymentScreenPromise = import("../src/screens/CustomerPaymentScreen.tsx");
const shopkeeperOrderScreenPromise = import("../src/screens/ShopkeeperOrderDetailsScreen.tsx");

function createKeyedHookRuntime() {
  const statesBySlot = new Map();
  const refsBySlot = new Map();
  let activePath = "root";
  let stateIdx = 0;
  let refIdx = 0;

  return {
    hooks: {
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
    },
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
    runtime.hooks.beginComponent(pathKey);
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
    for (const item of node) {
      collectNodes(item, predicate, out);
    }
    return out;
  }
  if (predicate(node)) {
    out.push(node);
  }
  if (node.props && "children" in node.props) {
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
    for (const item of node) {
      collectTexts(item, out);
    }
    return out;
  }
  if (node.props && "children" in node.props) {
    collectTexts(node.props.children, out);
  }
  return out;
}

function createOrderFixture() {
  return {
    order_id: "ord-52",
    order_number: "ORD-000052",
    store_id: "store-52",
    created_at: "2026-12-18T11:00:00+00:00",
    submitted_at: "2026-12-18T11:00:00+00:00",
    is_cancelled: false,
    has_invoice: true,
    item_count: 1,
    customer: {
      customer_id: "cust-52",
      display_name: "Rohan Verma",
      mobile_number: "+919852052052",
      is_walkin_cash_generic: false,
      is_customer_available: true,
    },
    items: [
      {
        order_item_id: "oi-52",
        item_type: "CATALOG",
        product_id: "prod-52",
        item_name_en: "Mustard Oil",
        item_name_hi: "सरसों का तेल",
        requested_qty: "2",
        requested_unit: "litre",
        is_quantity_specified: true,
        is_available: true,
        fulfilled_qty: "2",
        fulfilled_unit: "litre",
        manual_line_amount: "320.00",
        notes: null,
      },
    ],
  };
}

function createBillSummaryFixture() {
  return {
    order_id: "ord-52",
    order_number: "ORD-000052",
    store_id: "store-52",
    currency: "INR",
    is_cancelled: false,
    has_invoice: true,
    total_item_count: 1,
    eligible_item_count: 1,
    priced_item_count: 1,
    pending_price_item_count: 0,
    unfulfilled_item_count: 0,
    unavailable_item_count: 0,
    is_pricing_complete: true,
    is_ready_for_billing: false,
    pricing_status: "COMPLETE",
    subtotal: "320.00",
    billable_items: [],
    missing_price_items: [],
    unfulfilled_items: [],
  };
}

function createInvoiceFixture() {
  return {
    invoice_id: "inv-52",
    invoice_number: "INV-000052",
    invoice_source: "APP_ORDER",
    store_id: "store-52",
    order_id: "ord-52",
    order_number: "ORD-000052",
    customer: {
      customer_id: "cust-52",
      display_name: "Rohan Verma",
      mobile_number: "+919852052052",
      is_walkin_cash_generic: false,
      is_customer_available: true,
    },
    currency: "INR",
    is_walkin_cash_generic: false,
    original_total: "320.00",
    is_immutable: true,
    item_count: 1,
    items: [
      {
        invoice_item_id: "ii-52",
        order_item_id: "oi-52",
        item_type: "CATALOG",
        product_id: "prod-52",
        description_en: "Mustard Oil",
        description_hi: "सरसों का तेल",
        fulfilled_qty: "2",
        unit_label: "litre",
        line_amount: "320.00",
      },
    ],
    created_at: "2026-12-18T11:10:00+00:00",
  };
}

function createAdjustedPaymentInterface(overrides = {}) {
  return {
    invoice_id: "inv-52",
    invoice_number: "INV-000052",
    invoice_source: "APP_ORDER",
    store_id: "store-52",
    store: {
      store_id: "store-52",
      name_en: "Smart Kirana",
      name_hi: "स्मार्ट किराना",
      phone_number: "+919811112222",
      address_line: "Sector 7 Market",
      opening_hours: "07:00 AM - 09:00 PM",
      upi_id: "smartkirana@upi",
      upi_display_name: "Smart Kirana Store",
    },
    order_id: "ord-52",
    order_number: "ORD-000052",
    currency: "INR",
    original_total: "320.00",
    net_payable_total: "300.00",
    paid_amount: "120.00",
    pending_payment_amount: "50.00",
    outstanding_amount: "180.00",
    payment_summary_reliable: true,
    payment_status: "PARTIALLY_PAID",
    allows_full_payment: true,
    allows_partial_payment: true,
    is_immutable: true,
    item_count: 1,
    items: [
      {
        invoice_item_id: "ii-52",
        item_type: "CATALOG",
        description_en: "Mustard Oil",
        description_hi: "सरसों का तेल",
        fulfilled_qty: "2",
        unit_label: "litre",
        line_amount: "320.00",
      },
    ],
    available_payment_methods: [
      {
        method_code: "CASH",
        execution_mode: "OFFLINE_SHOPKEEPER_VERIFIED",
        is_available: true,
        requires_shopkeeper_verification: true,
        is_online_execution_ready: false,
        upi_id: null,
        upi_display_name: null,
      },
      {
        method_code: "UPI",
        execution_mode: "DIRECT_STORE_UPI",
        is_available: true,
        requires_shopkeeper_verification: true,
        is_online_execution_ready: false,
        upi_id: "smartkirana@upi",
        upi_display_name: "Smart Kirana Store",
      },
    ],
    unavailable_payment_methods: [
      {
        method_code: "RAZORPAY",
        reason_code: "GATEWAY_NOT_CONFIGURED",
      },
    ],
    payments: [
      {
        payment_id: "pay-1",
        invoice_id: "inv-52",
        payment_mode: "CASH",
        amount: "70.00",
        verification_status: "VERIFIED",
        reference: "Cash part 1",
        created_at: "2026-12-18T11:15:00Z",
        verified_at: "2026-12-18T11:15:00Z",
      },
      {
        payment_id: "pay-2",
        invoice_id: "inv-52",
        payment_mode: "UPI",
        amount: "50.00",
        verification_status: "VERIFIED",
        reference: "UTR52VERIFIED1",
        created_at: "2026-12-18T11:20:00Z",
        verified_at: "2026-12-18T11:22:00Z",
      },
      {
        payment_id: "pay-3",
        invoice_id: "inv-52",
        payment_mode: "UPI",
        amount: "50.00",
        verification_status: "PENDING",
        reference: "UTR52PENDING3",
        created_at: "2026-12-18T11:25:00Z",
        verified_at: null,
      },
    ],
    created_at: "2026-12-18T11:10:00Z",
    ...overrides,
  };
}

test("CustomerOrdersInvoicesScreen distinguishes PENDING_VERIFICATION from PARTIALLY_PAID with separate pending totals in EN & HI", async () => {
  const { sanitizeCustomerInvoiceSummary } = await servicesPromise;
  const { CustomerOrdersInvoicesScreen } = await customerListScreenPromise;
  const { createTranslator } = await localizationPromise;

  const parsedPendingInv = sanitizeCustomerInvoiceSummary({
    invoice_id: "inv-pending-1",
    invoice_number: "INV-000101",
    invoice_source: "APP_ORDER",
    store_id: "store-52",
    currency: "INR",
    original_total: "200.00",
    net_payable_total: "200.00",
    paid_amount: "0.00",
    pending_payment_amount: "200.00",
    outstanding_amount: "200.00",
    payment_summary_reliable: true,
    payment_status: "PENDING_VERIFICATION",
    item_count: 1,
    created_at: "2026-12-18T11:00:00Z",
  });
  const parsedPartialWithPending = sanitizeCustomerInvoiceSummary({
    invoice_id: "inv-partial-1",
    invoice_number: "INV-000102",
    invoice_source: "APP_ORDER",
    store_id: "store-52",
    currency: "INR",
    original_total: "320.00",
    net_payable_total: "300.00",
    paid_amount: "120.00",
    pending_payment_amount: "50.00",
    outstanding_amount: "180.00",
    payment_summary_reliable: true,
    payment_status: "PARTIALLY_PAID",
    item_count: 1,
    created_at: "2026-12-18T11:05:00Z",
  });
  assert.ok(parsedPendingInv);
  assert.ok(parsedPartialWithPending);
  assert.equal(parsedPendingInv.payment_status, "PENDING_VERIFICATION");
  assert.equal(parsedPartialWithPending.payment_status, "PARTIALLY_PAID");

  const runtime = createKeyedHookRuntime();
  const hiT = createTranslator("hi");
  const setLanguage = (lang) => {
    globalThis.__SK_P52_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_P52_HOOKS__ = runtime.hooks;

  const props = {
    navigation: { navigate() {} },
    initialState: {
      status: "ready",
      requestId: "req-list-52",
      storeId: "store-52",
      customerId: "cust-52",
      invoices: [parsedPendingInv, parsedPartialWithPending],
      meta: {
        page: 1,
        page_size: 20,
        total_items: 2,
        total_pages: 1,
        has_next: false,
        has_previous: false,
      },
    },
  };

  let tree = renderTree(React.createElement(CustomerOrdersInvoicesScreen, props), runtime);
  const enText = collectTexts(tree).join(" ");
  assert.equal(enText.includes("PENDING VERIFICATION"), true);
  assert.equal(enText.includes("PARTIALLY PAID"), true);
  assert.equal(enText.includes("Pending UPI Verification"), true);
  assert.equal(enText.includes("₹50.00"), true);
  assert.equal(enText.includes("₹180.00"), true);

  setLanguage("hi");
  tree = renderTree(React.createElement(CustomerOrdersInvoicesScreen, props), runtime);
  const hiText = collectTexts(tree).join(" ");
  assert.equal(hiText.includes(hiT("customerPayments.list.statusPendingVerificationBadge")), true);
  assert.equal(hiText.includes(hiT("customerPayments.list.statusPartiallyPaidBadge")), true);
});

test("CustomerPaymentScreen supports Full/Partial amount selection, remaining balance calculation, multiple history, error/retry, duplicate lock, and Settled completion", async () => {
  const { validateCustomerPaymentAmountInput } = await moneyPromise;
  const { CustomerPaymentScreen } = await customerPaymentScreenPromise;
  const { createTranslator } = await localizationPromise;

  // BigInt remaining balance math on multiple partial installments
  const p1 = validateCustomerPaymentAmountInput("80.25", {
    outstandingAmount: "180.00",
    paymentSummaryReliable: true,
    allowsPartialPayment: true,
  });
  assert.equal(p1.valid, true);
  assert.equal(p1.paymentModeType, "PARTIAL");
  assert.equal(p1.remainingAfterDecimal, "99.75");

  const fullRemaining = validateCustomerPaymentAmountInput("180.00", {
    outstandingAmount: "180.00",
    paymentSummaryReliable: true,
    allowsPartialPayment: true,
  });
  assert.equal(fullRemaining.valid, true);
  assert.equal(fullRemaining.paymentModeType, "FULL");
  assert.equal(fullRemaining.remainingAfterDecimal, "0.00");

  const runtime = createKeyedHookRuntime();
  const setLanguage = (lang) => {
    globalThis.__SK_P52_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_P52_HOOKS__ = runtime.hooks;

  // 1. Error -> Retry recovery preserves state cleanly
  let loadCount = 0;
  const retryProps = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-err-52",
      name: "CustomerPayment",
      params: { invoiceId: "inv-52", invoiceNumber: "INV-000052", expectedStoreId: "store-52" },
    },
    initialState: {
      status: "unavailable",
      errorKind: "network",
      message: "Backend offline",
      requestId: "req-err-52",
    },
    loadPaymentInterface: async () => {
      loadCount += 1;
      return {
        status: "ready",
        requestId: "req-ok-52",
        paymentInterface: createAdjustedPaymentInterface(),
      };
    },
  };
  let retryTree = renderTree(React.createElement(CustomerPaymentScreen, retryProps), runtime);
  assert.equal(collectTexts(retryTree).join(" ").includes("Backend offline"), true);
  const retryBtn = collectNodes(
    retryTree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Retry"),
  )[0];
  await retryBtn.props.onPress();
  assert.equal(loadCount, 1);

  // 2. Adjusted Net Payable (320 -> 300), multiple payments (3 rows), Full vs Partial + Duplicate lock
  let resolveDeferredSubmit;
  let submitCallCount = 0;
  const runtime2 = createKeyedHookRuntime();
  globalThis.__SK_P52_HOOKS__ = runtime2.hooks;

  const activeProps = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-pay-52",
      name: "CustomerPayment",
      params: { invoiceId: "inv-52", invoiceNumber: "INV-000052", expectedStoreId: "store-52" },
    },
    initialState: {
      status: "ready",
      requestId: "req-52",
      paymentInterface: createAdjustedPaymentInterface(),
    },
    submitDirectUpiPayment: async (options) => {
      submitCallCount += 1;
      await new Promise((resolve) => {
        resolveDeferredSubmit = resolve;
      });
      return {
        status: "submitted",
        requestId: "req-upi-52",
        isReplay: false,
        payment: {
          payment_id: "pay-4",
          invoice_id: "inv-52",
          payment_mode: "UPI",
          amount: options.amount,
          verification_status: "PENDING",
          reference: options.upiReference ?? null,
          created_at: "2026-12-18T11:30:00Z",
          verified_at: null,
        },
        paymentInterface: createAdjustedPaymentInterface({
          pending_payment_amount: "130.00",
        }),
      };
    },
  };

  let tree = renderTree(React.createElement(CustomerPaymentScreen, activeProps), runtime2);
  let textAll = collectTexts(tree).join(" ");
  assert.equal(textAll.includes("PARTIALLY PAID"), true);
  assert.equal(textAll.includes("₹320.00"), true);
  assert.equal(textAll.includes("₹300.00"), true);
  assert.equal(textAll.includes("₹120.00"), true);
  assert.equal(textAll.includes("₹50.00"), true);
  assert.equal(textAll.includes("₹180.00"), true);
  assert.equal(textAll.includes("Multiple payments supported"), true);
  assert.equal(textAll.includes("Invoice Payment History (3)"), true);
  assert.equal(textAll.includes("UTR52VERIFIED1"), true);
  assert.equal(textAll.includes("UTR52PENDING3"), true);

  // Switch to Partial Payment, verify ₹80.25 leaves ₹99.75 in Review Summary, and test duplicate tap lock
  const partialBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Partial Payment"),
  )[0];
  partialBtn.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, activeProps), runtime2);

  collectNodes(tree, (n) => n.type === "TextInput")[0].props.onChangeText("80.25");
  tree = renderTree(React.createElement(CustomerPaymentScreen, activeProps), runtime2);

  const upiBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Direct Store UPI"),
  )[0];
  upiBtn.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, activeProps), runtime2);

  const reviewBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review Payment Summary"),
  )[0];
  reviewBtn.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, activeProps), runtime2);
  textAll = collectTexts(tree).join(" ");
  assert.equal(textAll.includes("Partial Payment"), true);
  assert.equal(textAll.includes("₹80.25"), true);
  assert.equal(textAll.includes("₹99.75"), true);

  // Concurrent double tap on Submit UPI Claim triggers strictly ONCE
  const submitBtn = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      collectTexts(n).join(" ").includes("Submit UPI Claim for Shopkeeper Check"),
  )[0];
  const pFirst = submitBtn.props.onPress();
  const pSecond = submitBtn.props.onPress();
  assert.equal(submitCallCount, 1);
  resolveDeferredSubmit();
  await Promise.all([pFirst, pSecond]);
  assert.equal(submitCallCount, 1);

  // 3. Settled PAID invoice state shows FULLY PAID notice & hides payment form
  const settledRuntime = createKeyedHookRuntime();
  globalThis.__SK_P52_HOOKS__ = settledRuntime.hooks;
  const settledTree = renderTree(
    React.createElement(CustomerPaymentScreen, {
      ...activeProps,
      initialState: {
        status: "ready",
        requestId: "req-settled-52",
        paymentInterface: createAdjustedPaymentInterface({
          paid_amount: "300.00",
          pending_payment_amount: "0.00",
          outstanding_amount: "0.00",
          payment_status: "PAID",
          allows_full_payment: false,
          allows_partial_payment: false,
          available_payment_methods: [],
        }),
      },
    }),
    settledRuntime,
  );
  const settledText = collectTexts(settledTree).join(" ");
  assert.equal(settledText.includes("FULLY PAID"), true);
  assert.equal(settledText.includes("No further payment is required"), true);
});

test("ShopkeeperOrderDetailsScreen displays Original & Net Payable totals, multiple payments, PENDING_VERIFICATION, and Invoice Fully Paid state in EN & HI", async () => {
  const { ShopkeeperOrderDetailsScreen } = await shopkeeperOrderScreenPromise;
  const { createTranslator } = await localizationPromise;

  const runtime = createKeyedHookRuntime();
  const hiT = createTranslator("hi");
  const setLanguage = (lang) => {
    globalThis.__SK_P52_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_P52_HOOKS__ = runtime.hooks;

  let summaryData = {
    invoice_id: "inv-52",
    invoice_number: "INV-000052",
    invoice_source: "APP_ORDER",
    store_id: "store-52",
    order_id: "ord-52",
    order_number: "ORD-000052",
    currency: "INR",
    is_walkin_cash_generic: false,
    original_total: "320.00",
    net_payable_total: "300.00",
    paid_amount: "0.00",
    pending_payment_amount: "120.00",
    outstanding_amount: "300.00",
    payment_status: "PENDING_VERIFICATION",
    is_immutable: true,
    payments: [
      {
        payment_id: "pay-upi-1",
        invoice_id: "inv-52",
        customer_id: "cust-52",
        store_id: "store-52",
        payment_mode: "UPI",
        amount: "120.00",
        verification_status: "PENDING",
        reference: "UTR52FIRST120",
        recorded_by_user_id: "cust-user-52",
        verified_by_user_id: null,
        verified_at: null,
        created_at: "2026-12-18T11:12:00Z",
      },
    ],
  };

  let cashCallCount = 0;
  let resolveCash;
  const props = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-sk-52",
      name: "ShopkeeperOrderDetails",
      params: { orderId: "ord-52", orderNumber: "ORD-000052", expectedStoreId: "store-52" },
    },
    initialState: { status: "ready", requestId: "req-ord-52", order: createOrderFixture() },
    initialBillSummary: {
      status: "ready",
      requestId: "req-bs-52",
      summary: createBillSummaryFixture(),
    },
    initialInvoice: { status: "ready", requestId: "req-inv-52", invoice: createInvoiceFixture() },
    initialInvoicePayments: {
      status: "ready",
      requestId: "req-pay-52",
      summary: summaryData,
    },
    verifyUpiPayment: async (options) => {
      summaryData = {
        ...summaryData,
        paid_amount: "120.00",
        pending_payment_amount: "0.00",
        outstanding_amount: "180.00",
        payment_status: "PARTIALLY_PAID",
        payments: summaryData.payments.map((p) =>
          p.payment_id === options.paymentId
            ? { ...p, verification_status: "VERIFIED" }
            : p,
        ),
      };
      return {
        status: "saved",
        requestId: "req-ver-52",
        payment: summaryData.payments[0],
        summary: summaryData,
      };
    },
    recordCashPayment: async (options) => {
      cashCallCount += 1;
      await new Promise((resolve) => {
        resolveCash = resolve;
      });
      summaryData = {
        ...summaryData,
        paid_amount: "300.00",
        pending_payment_amount: "0.00",
        outstanding_amount: "0.00",
        payment_status: "PAID",
        payments: [
          {
            payment_id: "pay-cash-final",
            invoice_id: "inv-52",
            customer_id: "cust-52",
            store_id: "store-52",
            payment_mode: "CASH",
            amount: options.amount,
            verification_status: "VERIFIED",
            reference: options.notes,
            recorded_by_user_id: "shop-user-52",
            verified_by_user_id: "shop-user-52",
            verified_at: "2026-12-18T11:30:00Z",
            created_at: "2026-12-18T11:30:00Z",
          },
          ...summaryData.payments,
        ],
      };
      return {
        status: "saved",
        requestId: "req-cash-52",
        payment: summaryData.payments[0],
        summary: summaryData,
      };
    },
  };

  // Shows PENDING VERIFICATION badge + both Original ₹320.00 and Net Payable ₹300.00
  let tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  let textAll = collectTexts(tree).join(" ");
  assert.equal(textAll.includes("PENDING VERIFICATION"), true);
  assert.equal(textAll.includes("₹320.00"), true);
  assert.equal(textAll.includes("₹300.00"), true);

  // Verify partial UPI claim -> transitions to PARTIALLY PAID (₹180.00 outstanding)
  collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review & Verify UPI"),
  )[0].props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  await collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Verify Received UPI"),
  )[0].props.onPress();

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  textAll = collectTexts(tree).join(" ");
  assert.equal(textAll.includes("PARTIALLY PAID"), true);
  assert.equal(textAll.includes("₹180.00"), true);

  // Use Full Remaining shortcut to settle remaining ₹180.00 in cash (with duplicate-tap protection)
  collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Record Cash Payment"),
  )[0].props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Full Remaining (₹180.00)"),
  )[0].props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review Cash Entry"),
  )[0].props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  const confirmCashBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Confirm & Record Cash"),
  )[0];
  const cashTap1 = confirmCashBtn.props.onPress();
  const cashTap2 = confirmCashBtn.props.onPress();
  assert.equal(cashCallCount, 1);
  resolveCash();
  await Promise.all([cashTap1, cashTap2]);
  assert.equal(cashCallCount, 1);

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  textAll = collectTexts(tree).join(" ");
  assert.equal(textAll.includes("Invoice Fully Paid"), true);
  assert.equal(textAll.includes("Invoice Payment History (2)"), true);
  assert.equal(textAll.includes("Record Cash Payment"), false);

  setLanguage("hi");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(
    collectTexts(tree)
      .join(" ")
      .includes(hiT("shopkeeperOrderDetails.payments.fullyPaidTitle")),
    true,
  );
});
