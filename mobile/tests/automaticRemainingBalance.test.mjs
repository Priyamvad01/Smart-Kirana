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
          "export function useState(initial) { return globalThis.__SK_P53_HOOKS__ ? globalThis.__SK_P53_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_P53_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_P53_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_P53_HOOKS__?.useEffect) return globalThis.__SK_P53_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_P53_HOOKS__?.useRef ? globalThis.__SK_P53_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__SK_P53_RN__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__SK_P53_RN__; export const { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } = rn; export default rn;",
      };
    }
    if (url === "virtual:safe-area") {
      globalThis.__SK_P53_SA__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__SK_P53_SA__; export const { SafeAreaView, useSafeAreaInsets } = sa; export default sa;",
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
const localizationPromise = import("../src/localization/index.ts");
const customerListPromise = import("../src/screens/CustomerOrdersInvoicesScreen.tsx");
const customerPayPromise = import("../src/screens/CustomerPaymentScreen.tsx");
const shopkeeperOrderPromise = import("../src/screens/ShopkeeperOrderDetailsScreen.tsx");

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

function createOrderDetailFixture() {
  return {
    order_id: "ord-53",
    order_number: "ORD-000053",
    store_id: "store-53",
    created_at: "2026-12-18T12:00:00+00:00",
    submitted_at: "2026-12-18T12:00:00+00:00",
    is_cancelled: false,
    has_invoice: true,
    item_count: 1,
    customer: {
      customer_id: "cust-53",
      display_name: "Neha Gupta",
      mobile_number: "+919853053053",
      is_walkin_cash_generic: false,
      is_customer_available: true,
    },
    items: [
      {
        order_item_id: "oi-53",
        item_type: "CATALOG",
        product_id: "prod-53",
        item_name_en: "Wheat Flour",
        item_name_hi: "गेहूं का आटा",
        requested_qty: "5",
        requested_unit: "kg",
        is_quantity_specified: true,
        is_available: true,
        fulfilled_qty: "5",
        fulfilled_unit: "kg",
        manual_line_amount: "200.00",
        notes: null,
      },
    ],
  };
}

function createInvoiceFixture() {
  return {
    invoice_id: "inv-53",
    invoice_number: "INV-000053",
    invoice_source: "APP_ORDER",
    store_id: "store-53",
    order_id: "ord-53",
    order_number: "ORD-000053",
    customer: {
      customer_id: "cust-53",
      display_name: "Neha Gupta",
      mobile_number: "+919853053053",
      is_walkin_cash_generic: false,
      is_customer_available: true,
    },
    currency: "INR",
    is_walkin_cash_generic: false,
    original_total: "200.00",
    is_immutable: true,
    item_count: 1,
    items: [
      {
        invoice_item_id: "ii-53",
        order_item_id: "oi-53",
        item_type: "CATALOG",
        product_id: "prod-53",
        description_en: "Wheat Flour",
        description_hi: "गेहूं का आटा",
        fulfilled_qty: "5",
        unit_label: "kg",
        line_amount: "200.00",
      },
    ],
    created_at: "2026-12-18T12:05:00+00:00",
  };
}

test("createShopkeeperInvoiceAdjustment validates auth, forwards Idempotency-Key, and enforces store isolation", async () => {
  const {
    buildShopkeeperInvoiceAdjustmentsPath,
    createShopkeeperInvoiceAdjustment,
  } = await servicesPromise;

  assert.equal(
    buildShopkeeperInvoiceAdjustmentsPath("inv/53"),
    "/shopkeeper/invoices/inv%2F53/adjustments",
  );

  const noAuth = await createShopkeeperInvoiceAdjustment({
    invoiceId: "inv-53",
    adjustmentType: "CREDIT",
    amount: "10.00",
    reason: "Discount",
  });
  assert.equal(noAuth.status, "unauthenticated");

  const calls = [];
  const fakeClient = {
    async requestEnvelope(pathArg, cfg) {
      calls.push({ pathArg, cfg });
      return {
        statusCode: 201,
        requestId: "req-adj-1",
        data: {
          adjustment: {
            adjustment_id: "adj-1",
            invoice_id: "inv-53",
            store_id: "store-53",
            adjustment_number: "ADJ-000001",
            adjustment_type: "CREDIT",
            amount: "20.00",
            reason: "Returned pack",
            is_walkin_cash_generic: false,
            created_by_user_id: "shop-53",
            created_at: "2026-12-18T12:10:00Z",
          },
          summary: {
            invoice_id: "inv-53",
            invoice_number: "INV-000053",
            invoice_source: "APP_ORDER",
            store_id: "store-other",
            order_id: "ord-53",
            order_number: "ORD-000053",
            currency: "INR",
            is_walkin_cash_generic: false,
            original_total: "200.00",
            debit_adjustment_total: "0.00",
            credit_adjustment_total: "20.00",
            net_payable_total: "180.00",
            paid_amount: "0.00",
            pending_payment_amount: "0.00",
            outstanding_amount: "180.00",
            excess_paid_amount: "0.00",
            has_excess_payment: false,
            payment_status: "UNPAID",
            is_immutable: true,
            adjustments: [],
            payments: [],
          },
        },
      };
    },
  };

  // Mismatched store_id rejected cleanly
  const mismatch = await createShopkeeperInvoiceAdjustment({
    invoiceId: "inv-53",
    adjustmentType: "CREDIT",
    amount: "20.00",
    reason: "Returned pack",
    idempotencyKey: "adj-key-53",
    expectedStoreId: "store-53",
    client: fakeClient,
  });
  assert.equal(mismatch.status, "unavailable");
  assert.equal(calls[0].cfg.headers["Idempotency-Key"], "adj-key-53");
});

test("Customer screens render Credit/Debit adjustments, Excess Paid status without negative balance, and EN/HI refresh/retry", async () => {
  const { sanitizeCustomerInvoiceSummary } = await servicesPromise;
  const { CustomerOrdersInvoicesScreen } = await customerListPromise;
  const { CustomerPaymentScreen } = await customerPayPromise;
  const { createTranslator } = await localizationPromise;

  const excessSummary = sanitizeCustomerInvoiceSummary({
    invoice_id: "inv-53",
    invoice_number: "INV-000053",
    invoice_source: "APP_ORDER",
    store_id: "store-53",
    currency: "INR",
    original_total: "200.00",
    debit_adjustment_total: "10.00",
    credit_adjustment_total: "50.00",
    net_payable_total: "160.00",
    paid_amount: "200.00",
    pending_payment_amount: "0.00",
    outstanding_amount: "0.00",
    excess_paid_amount: "40.00",
    has_excess_payment: true,
    payment_summary_reliable: true,
    payment_status: "EXCESS_PAID",
    item_count: 1,
    created_at: "2026-12-18T12:05:00Z",
  });
  assert.ok(excessSummary);
  assert.equal(excessSummary.payment_status, "EXCESS_PAID");
  assert.equal(excessSummary.has_excess_payment, true);

  const runtime = createKeyedHookRuntime();
  const hiT = createTranslator("hi");
  const setLanguage = (lang) => {
    globalThis.__SK_P53_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_P53_HOOKS__ = runtime.hooks;

  const listTree = renderTree(
    React.createElement(CustomerOrdersInvoicesScreen, {
      navigation: { navigate() {} },
      initialState: {
        status: "ready",
        requestId: "req-l53",
        storeId: "store-53",
        customerId: "cust-53",
        invoices: [excessSummary],
        meta: {
          page: 1,
          page_size: 20,
          total_items: 1,
          total_pages: 1,
          has_next: false,
          has_previous: false,
        },
      },
    }),
    runtime,
  );
  const listText = collectTexts(listTree).join(" ");
  assert.equal(listText.includes("EXCESS PAID"), true);
  assert.equal(listText.includes("₹160.00"), true);

  // CustomerPaymentScreen with error -> retry -> updated adjusted net payable + excess banner + adjustments list
  let loadCalls = 0;
  const runtime2 = createKeyedHookRuntime();
  globalThis.__SK_P53_HOOKS__ = runtime2.hooks;

  const payProps = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-cp-53",
      name: "CustomerPayment",
      params: { invoiceId: "inv-53", invoiceNumber: "INV-000053", expectedStoreId: "store-53" },
    },
    initialState: {
      status: "unavailable",
      errorKind: "network",
      message: "Connection timeout",
      requestId: "req-err-53",
    },
    loadPaymentInterface: async () => {
      loadCalls += 1;
      return {
        status: "ready",
        requestId: "req-ok-53",
        paymentInterface: {
          invoice_id: "inv-53",
          invoice_number: "INV-000053",
          invoice_source: "APP_ORDER",
          store_id: "store-53",
          store: {
            store_id: "store-53",
            name_en: "Smart Kirana",
            name_hi: "स्मार्ट किराना",
            phone_number: "+919811112222",
            address_line: "Sector 5",
            opening_hours: "07:00 AM - 09:00 PM",
          },
          order_id: "ord-53",
          order_number: "ORD-000053",
          currency: "INR",
          original_total: "200.00",
          debit_adjustment_total: "10.00",
          credit_adjustment_total: "50.00",
          net_payable_total: "160.00",
          paid_amount: "200.00",
          pending_payment_amount: "25.00",
          outstanding_amount: "0.00",
          excess_paid_amount: "40.00",
          has_excess_payment: true,
          payment_summary_reliable: true,
          payment_status: "EXCESS_PAID",
          allows_full_payment: false,
          allows_partial_payment: false,
          is_immutable: true,
          item_count: 1,
          items: [
            {
              invoice_item_id: "ii-53",
              item_type: "CATALOG",
              description_en: "Wheat Flour",
              description_hi: "गेहूं का आटा",
              fulfilled_qty: "5",
              unit_label: "kg",
              line_amount: "200.00",
            },
          ],
          adjustments: [
            {
              adjustment_id: "adj-2",
              adjustment_number: "ADJ-000002",
              adjustment_type: "CREDIT",
              amount: "50.00",
              reason: "Damaged flour bag credit",
              created_at: "2026-12-18T12:15:00Z",
            },
            {
              adjustment_id: "adj-1",
              adjustment_number: "ADJ-000001",
              adjustment_type: "DEBIT",
              amount: "10.00",
              reason: "Delivery fee",
              created_at: "2026-12-18T12:10:00Z",
            },
          ],
          available_payment_methods: [],
          unavailable_payment_methods: [],
          payments: [],
          created_at: "2026-12-18T12:05:00Z",
        },
      };
    },
  };

  let payTree = renderTree(React.createElement(CustomerPaymentScreen, payProps), runtime2);
  assert.equal(collectTexts(payTree).join(" ").includes("Connection timeout"), true);

  await collectNodes(
    payTree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Retry"),
  )[0].props.onPress();
  assert.equal(loadCalls, 1);

  payTree = renderTree(React.createElement(CustomerPaymentScreen, payProps), runtime2);
  const readyText = collectTexts(payTree).join(" ");
  assert.equal(readyText.includes("EXCESS PAID"), true);
  assert.equal(readyText.includes("₹200.00"), true);
  assert.equal(readyText.includes("₹10.00"), true);
  assert.equal(readyText.includes("₹50.00"), true);
  assert.equal(readyText.includes("₹160.00"), true);
  assert.equal(readyText.includes("₹25.00"), true);
  assert.equal(readyText.includes("₹40.00"), true);
  assert.equal(readyText.includes("-₹"), false);
  assert.equal(readyText.includes("Invoice Adjustments (2)"), true);
  assert.equal(readyText.includes("ADJ-000002"), true);
  assert.equal(readyText.includes("Damaged flour bag credit"), true);

  setLanguage("hi");
  payTree = renderTree(React.createElement(CustomerPaymentScreen, payProps), runtime2);
  assert.equal(
    collectTexts(payTree).join(" ").includes(hiT("customerPayments.screen.statusExcessPaidBadge")),
    true,
  );
});

test("ShopkeeperOrderDetailsScreen supports Credit/Debit Adjustment issuance, excess alert, refresh, and Hindi localization", async () => {
  const { ShopkeeperOrderDetailsScreen } = await shopkeeperOrderPromise;
  const { createTranslator } = await localizationPromise;

  const runtime = createKeyedHookRuntime();
  const hiT = createTranslator("hi");
  const setLanguage = (lang) => {
    globalThis.__SK_P53_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_P53_HOOKS__ = runtime.hooks;

  const adjustmentCalls = [];
  let currentSummary = {
    invoice_id: "inv-53",
    invoice_number: "INV-000053",
    invoice_source: "APP_ORDER",
    store_id: "store-53",
    order_id: "ord-53",
    order_number: "ORD-000053",
    currency: "INR",
    is_walkin_cash_generic: false,
    original_total: "200.00",
    debit_adjustment_total: "0.00",
    credit_adjustment_total: "0.00",
    net_payable_total: "200.00",
    paid_amount: "200.00",
    pending_payment_amount: "0.00",
    outstanding_amount: "0.00",
    excess_paid_amount: "0.00",
    has_excess_payment: false,
    payment_status: "PAID",
    is_immutable: true,
    adjustments: [],
    payments: [
      {
        payment_id: "pay-full-1",
        invoice_id: "inv-53",
        customer_id: "cust-53",
        store_id: "store-53",
        payment_mode: "CASH",
        amount: "200.00",
        verification_status: "VERIFIED",
        reference: "Full cash",
        recorded_by_user_id: "shop-53",
        verified_by_user_id: "shop-53",
        verified_at: "2026-12-18T12:08:00Z",
        created_at: "2026-12-18T12:08:00Z",
      },
    ],
  };

  const props = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-sk-53",
      name: "ShopkeeperOrderDetails",
      params: { orderId: "ord-53", orderNumber: "ORD-000053", expectedStoreId: "store-53" },
    },
    initialState: { status: "ready", requestId: "req-o53", order: createOrderDetailFixture() },
    initialBillSummary: {
      status: "ready",
      requestId: "req-bs53",
      summary: {
        order_id: "ord-53",
        order_number: "ORD-000053",
        store_id: "store-53",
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
        subtotal: "200.00",
        billable_items: [],
        missing_price_items: [],
        unfulfilled_items: [],
      },
    },
    initialInvoice: { status: "ready", requestId: "req-i53", invoice: createInvoiceFixture() },
    initialInvoicePayments: {
      status: "ready",
      requestId: "req-p53",
      summary: currentSummary,
    },
    createInvoiceAdjustment: async (options) => {
      adjustmentCalls.push(options);
      const nextAdj = {
        adjustment_id: "adj-53",
        invoice_id: "inv-53",
        store_id: "store-53",
        adjustment_number: "ADJ-000001",
        adjustment_type: options.adjustmentType,
        amount: options.amount,
        reason: options.reason,
        is_walkin_cash_generic: false,
        created_by_user_id: "shop-53",
        created_at: "2026-12-18T12:20:00Z",
      };
      currentSummary = {
        ...currentSummary,
        credit_adjustment_total: "25.00",
        net_payable_total: "175.00",
        outstanding_amount: "0.00",
        excess_paid_amount: "25.00",
        has_excess_payment: true,
        payment_status: "EXCESS_PAID",
        adjustments: [nextAdj],
      };
      return {
        status: "saved",
        requestId: "req-adj-ok",
        adjustment: nextAdj,
        summary: currentSummary,
      };
    },
  };

  let tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(collectTexts(tree).join(" ").includes("Invoice Fully Paid"), true);

  // Open Issue Credit / Debit Note form
  collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Issue Credit / Debit Note"),
  )[0].props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  // Attempt Credit > Net Payable (250.00 > 200.00) -> client validation rejects cleanly
  const inputs = collectNodes(tree, (n) => n.type === "TextInput");
  const amtInput = inputs.find((i) => String(i.props.placeholder || "").includes("25.50"));
  const reasonInput = inputs.find((i) => String(i.props.placeholder || "").includes("Returned"));
  assert.ok(amtInput);
  assert.ok(reasonInput);
  amtInput.props.onChangeText("250.00");
  reasonInput.props.onChangeText("Too much credit");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review Adjustment"),
  )[0].props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(
    collectTexts(tree).join(" ").includes("Credit adjustment cannot reduce Net Payable below ₹0.00."),
    true,
  );

  // Enter valid Credit 25.00 + reason -> Confirm -> Issue -> updates to EXCESS PAID & ₹25.00 credit due!
  const inputs2 = collectNodes(tree, (n) => n.type === "TextInput");
  inputs2.find((i) => String(i.props.placeholder || "").includes("25.50")).props.onChangeText("25.00");
  inputs2.find((i) => String(i.props.placeholder || "").includes("Returned")).props.onChangeText("Partial flour return");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review Adjustment"),
  )[0].props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(collectTexts(tree).join(" ").includes("Confirm Adjustment Note"), true);

  await collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Confirm & Issue Note"),
  )[0].props.onPress();
  assert.equal(adjustmentCalls.length, 1);
  assert.equal(adjustmentCalls[0].adjustmentType, "CREDIT");
  assert.equal(adjustmentCalls[0].amount, "25.00");
  assert.equal(adjustmentCalls[0].reason, "Partial flour return");

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  const afterText = collectTexts(tree).join(" ");
  assert.equal(afterText.includes("EXCESS PAID"), true);
  assert.equal(afterText.includes("₹175.00"), true);
  assert.equal(afterText.includes("Excess Verified Payment (Credit Due)"), true);
  assert.equal(afterText.includes("ADJ-000001"), true);
  assert.equal(afterText.includes("Partial flour return"), true);

  setLanguage("hi");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(
    collectTexts(tree)
      .join(" ")
      .includes(hiT("shopkeeperOrderDetails.payments.statusExcessPaidBadge")),
    true,
  );
});
