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
      return false;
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
          "export function useState(initial) { return globalThis.__SK_CASH_HOOKS__ ? globalThis.__SK_CASH_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_CASH_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_CASH_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_CASH_HOOKS__?.useEffect) return globalThis.__SK_CASH_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_CASH_HOOKS__?.useRef ? globalThis.__SK_CASH_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__SK_CASH_RN__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__SK_CASH_RN__; export const { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } = rn; export default rn;",
      };
    }
    if (url === "virtual:safe-area") {
      globalThis.__SK_CASH_SA__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__SK_CASH_SA__; export const { SafeAreaView, useSafeAreaInsets } = sa; export default sa;",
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

function createSampleOrderDetail() {
  return {
    order_id: "ord-51",
    order_number: "ORD-000051",
    store_id: "store-51",
    created_at: "2026-12-18T09:00:00+00:00",
    submitted_at: "2026-12-18T09:00:00+00:00",
    is_cancelled: false,
    has_invoice: true,
    item_count: 1,
    customer: {
      customer_id: "cust-51",
      display_name: "Meena Sharma",
      mobile_number: "+919876500051",
      is_walkin_cash_generic: false,
      is_customer_available: true,
    },
    items: [
      {
        order_item_id: "oi-1",
        item_type: "CATALOG",
        product_id: "prod-1",
        item_name_en: "Basmati Rice",
        item_name_hi: "बासमती चावल",
        requested_qty: "2",
        requested_unit: "kg",
        is_quantity_specified: true,
        is_available: true,
        fulfilled_qty: "2",
        fulfilled_unit: "kg",
        manual_line_amount: "220.00",
        notes: null,
      },
    ],
  };
}

function createSampleBillSummary() {
  return {
    order_id: "ord-51",
    order_number: "ORD-000051",
    store_id: "store-51",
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
    subtotal: "220.00",
    billable_items: [],
    missing_price_items: [],
    unfulfilled_items: [],
  };
}

function createSampleInvoice() {
  return {
    invoice_id: "inv-51",
    invoice_number: "INV-000051",
    invoice_source: "APP_ORDER",
    store_id: "store-51",
    order_id: "ord-51",
    order_number: "ORD-000051",
    customer: {
      customer_id: "cust-51",
      display_name: "Meena Sharma",
      mobile_number: "+919876500051",
      is_walkin_cash_generic: false,
      is_customer_available: true,
    },
    currency: "INR",
    is_walkin_cash_generic: false,
    original_total: "220.00",
    is_immutable: true,
    item_count: 1,
    items: [
      {
        invoice_item_id: "ii-1",
        order_item_id: "oi-1",
        item_type: "CATALOG",
        product_id: "prod-1",
        description_en: "Basmati Rice",
        description_hi: "बासमती चावल",
        fulfilled_qty: "2",
        unit_label: "kg",
        line_amount: "220.00",
      },
    ],
    created_at: "2026-12-18T09:10:00+00:00",
  };
}

function createSamplePaymentInterface() {
  return {
    invoice_id: "inv-51",
    invoice_number: "INV-000051",
    invoice_source: "APP_ORDER",
    store_id: "store-51",
    store: {
      store_id: "store-51",
      name_en: "Smart Kirana",
      name_hi: "स्मार्ट किराना",
      phone_number: "+919811112222",
      address_line: "Main Market, Sector 4",
      opening_hours: "07:00 AM - 09:00 PM",
      upi_id: "smartkirana@upi",
      upi_display_name: "Smart Kirana Store",
    },
    order_id: "ord-51",
    order_number: "ORD-000051",
    currency: "INR",
    original_total: "220.00",
    net_payable_total: "220.00",
    paid_amount: "100.00",
    pending_payment_amount: "50.00",
    outstanding_amount: "120.00",
    payment_summary_reliable: true,
    payment_status: "PARTIALLY_PAID",
    allows_full_payment: true,
    allows_partial_payment: true,
    is_immutable: true,
    item_count: 1,
    items: [
      {
        invoice_item_id: "ii-1",
        item_type: "CATALOG",
        description_en: "Basmati Rice",
        description_hi: "बासमती चावल",
        fulfilled_qty: "2",
        unit_label: "kg",
        line_amount: "220.00",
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
        invoice_id: "inv-51",
        payment_mode: "CASH",
        amount: "100.00",
        verification_status: "VERIFIED",
        reference: "Counter advance",
        created_at: "2026-12-18T09:15:00Z",
        verified_at: "2026-12-18T09:15:00Z",
      },
      {
        payment_id: "pay-2",
        invoice_id: "inv-51",
        payment_mode: "UPI",
        amount: "50.00",
        verification_status: "PENDING",
        reference: "UTR41800012345",
        created_at: "2026-12-18T09:20:00Z",
        verified_at: null,
      },
    ],
    created_at: "2026-12-18T09:10:00Z",
  };
}

function createSampleShopkeeperPaymentsSummary() {
  return {
    invoice_id: "inv-51",
    invoice_number: "INV-000051",
    invoice_source: "APP_ORDER",
    store_id: "store-51",
    customer_id: "cust-51",
    is_walkin_cash_generic: false,
    currency: "INR",
    original_total: "220.00",
    net_payable_total: "220.00",
    paid_amount: "100.00",
    pending_payment_amount: "50.00",
    outstanding_amount: "120.00",
    is_immutable: true,
    payment_status: "PARTIALLY_PAID",
    payment_count: 2,
    payments: [
      {
        payment_id: "pay-1",
        invoice_id: "inv-51",
        store_id: "store-51",
        customer_id: "cust-51",
        payment_mode: "CASH",
        amount: "100.00",
        verification_status: "VERIFIED",
        reference: "Counter advance",
        recorded_by_user_id: "shop-user-1",
        verified_by_user_id: "shop-user-1",
        verified_at: "2026-12-18T09:15:00Z",
        created_at: "2026-12-18T09:15:00Z",
      },
      {
        payment_id: "pay-2",
        invoice_id: "inv-51",
        store_id: "store-51",
        customer_id: "cust-51",
        payment_mode: "UPI",
        amount: "50.00",
        verification_status: "PENDING",
        reference: "UTR41800012345",
        recorded_by_user_id: "cust-user-1",
        verified_by_user_id: null,
        verified_at: null,
        created_at: "2026-12-18T09:20:00Z",
      },
    ],
  };
}

test("UPI reference validator and Direct UPI deep-link builder validate strictly and sanitize output", async () => {
  const { validateUpiReferenceInput } = await moneyPromise;
  const {
    buildCustomerUpiPaymentIntentPath,
    buildDirectStoreUpiUri,
    buildShopkeeperInvoiceCashPaymentPath,
    buildShopkeeperInvoicePaymentsPath,
    buildShopkeeperVerifyUpiPaymentPath,
    sanitizeShopkeeperInvoicePaymentsSummary,
  } = await servicesPromise;

  assert.deepEqual(validateUpiReferenceInput("   "), {
    valid: true,
    normalized: null,
  });
  assert.deepEqual(validateUpiReferenceInput("   ", true), {
    valid: false,
    errorCode: "requiredUpiReference",
  });
  assert.equal(validateUpiReferenceInput("12345").errorCode, "invalidUpiReference");
  assert.equal(validateUpiReferenceInput("ABCDEFG").errorCode, "invalidUpiReference");
  assert.equal(validateUpiReferenceInput("UTR 123456").errorCode, "invalidUpiReference");
  assert.deepEqual(validateUpiReferenceInput("  UTR41800012345  "), {
    valid: true,
    normalized: "UTR41800012345",
  });

  const upiUri = buildDirectStoreUpiUri({
    upiId: "smartkirana@upi",
    payeeName: "Smart Kirana Store",
    amountDecimal: "70.00",
    invoiceNumber: "INV-000051",
  });
  assert.ok(upiUri);
  assert.equal(upiUri.startsWith("upi://pay?"), true);
  assert.equal(upiUri.includes("pa=smartkirana%40upi"), true);
  assert.equal(upiUri.includes("am=70.00"), true);
  assert.equal(upiUri.includes("cu=INR"), true);
  assert.equal(upiUri.includes("INV-000051"), true);

  assert.equal(
    buildCustomerUpiPaymentIntentPath("inv/51"),
    "/customer/invoices/inv%2F51/payments/upi-intent",
  );
  assert.equal(
    buildShopkeeperInvoicePaymentsPath("inv-51"),
    "/shopkeeper/invoices/inv-51/payments",
  );
  assert.equal(
    buildShopkeeperInvoiceCashPaymentPath("inv-51"),
    "/shopkeeper/invoices/inv-51/payments/cash",
  );
  assert.equal(
    buildShopkeeperVerifyUpiPaymentPath("pay-2"),
    "/shopkeeper/payments/pay-2/verify-upi",
  );

  const sanitized = sanitizeShopkeeperInvoicePaymentsSummary({
    ...createSampleShopkeeperPaymentsSummary(),
    payments: [
      ...createSampleShopkeeperPaymentsSummary().payments,
      { payment_id: "", payment_mode: "CASH", amount: "10.00", verification_status: "VERIFIED" },
    ],
  });
  assert.ok(sanitized);
  assert.equal(sanitized.payments.length, 2);
});

test("Service wrappers require auth cleanly and forward Idempotency-Key safely", async () => {
  const {
    recordShopkeeperCashPayment,
    submitCustomerDirectUpiPayment,
    verifyShopkeeperUpiPayment,
  } = await servicesPromise;

  const missingAuthCash = await recordShopkeeperCashPayment({
    invoiceId: "inv-51",
    amount: "50.00",
  });
  assert.equal(missingAuthCash.status, "unauthenticated");

  const capturedCalls = [];
  const fakeClient = {
    async requestEnvelope(pathArg, config) {
      capturedCalls.push({ pathArg, config });
      if (pathArg.endsWith("/payments/cash")) {
        return {
          statusCode: 201,
          requestId: "req-cash-1",
          data: {
            recorded_payment: {
              payment_id: "pay-cash-9",
              invoice_id: "inv-51",
              store_id: "store-51",
              customer_id: "cust-51",
              payment_mode: "CASH",
              amount: "50.00",
              verification_status: "VERIFIED",
              reference: "Counter cash",
              recorded_by_user_id: "shop-user-1",
              verified_by_user_id: "shop-user-1",
              verified_at: "2026-12-18T10:00:00Z",
              created_at: "2026-12-18T10:00:00Z",
            },
            summary: {
              ...createSampleShopkeeperPaymentsSummary(),
              paid_amount: "150.00",
              outstanding_amount: "70.00",
            },
          },
        };
      }
      if (pathArg.endsWith("/verify-upi")) {
        return {
          statusCode: 200,
          requestId: "req-verify-1",
          data: {
            payment: {
              payment_id: "pay-2",
              invoice_id: "inv-51",
              store_id: "store-51",
              customer_id: "cust-51",
              payment_mode: "UPI",
              amount: "50.00",
              verification_status: "VERIFIED",
              reference: "UTR41800012345",
              recorded_by_user_id: "cust-user-1",
              verified_by_user_id: "shop-user-1",
              verified_at: "2026-12-18T10:05:00Z",
              created_at: "2026-12-18T09:20:00Z",
            },
            summary: {
              ...createSampleShopkeeperPaymentsSummary(),
              paid_amount: "150.00",
              pending_payment_amount: "0.00",
              outstanding_amount: "70.00",
            },
          },
        };
      }
      return {
        statusCode: 201,
        requestId: "req-upi-1",
        data: {
          payment: {
            payment_id: "pay-upi-new",
            invoice_id: "inv-51",
            payment_mode: "UPI",
            amount: "70.00",
            verification_status: "PENDING",
            reference: "UTR9988776655",
            created_at: "2026-12-18T10:10:00Z",
            verified_at: null,
          },
          payment_interface: createSamplePaymentInterface(),
        },
      };
    },
  };

  const cashRes = await recordShopkeeperCashPayment({
    invoiceId: "inv-51",
    amount: "50.00",
    notes: "Counter cash",
    idempotencyKey: "cash-key-51",
    expectedStoreId: "store-51",
    client: fakeClient,
  });
  assert.equal(cashRes.status, "saved");
  assert.equal(capturedCalls[0].config.headers["Idempotency-Key"], "cash-key-51");
  assert.equal(cashRes.summary.outstanding_amount, "70.00");

  const verifyRes = await verifyShopkeeperUpiPayment({
    paymentId: "pay-2",
    decision: "VERIFIED",
    upiReference: "UTR41800012345",
    expectedStoreId: "store-51",
    client: fakeClient,
  });
  assert.equal(verifyRes.status, "saved");
  assert.equal(verifyRes.payment.verification_status, "VERIFIED");

  const upiRes = await submitCustomerDirectUpiPayment({
    invoiceId: "inv-51",
    amount: "70.00",
    upiReference: "UTR9988776655",
    idempotencyKey: "upi-key-51",
    expectedStoreId: "store-51",
    client: fakeClient,
  });
  assert.equal(upiRes.status, "submitted");
  assert.equal(capturedCalls[2].config.headers["Idempotency-Key"], "upi-key-51");
  assert.equal(upiRes.payment.verification_status, "PENDING");
});

test("CustomerPaymentScreen supports Direct UPI launch, invalid UTR guard, PENDING submission without fake settlement, and Hindi copy", async () => {
  const { CustomerPaymentScreen } = await customerPaymentScreenPromise;
  const { createTranslator } = await localizationPromise;

  const runtime = createKeyedHookRuntime();
  const setLanguage = (lang) => {
    globalThis.__SK_CASH_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_CASH_HOOKS__ = runtime.hooks;

  const openedUrls = [];
  const upiSubmissions = [];
  let failOnce = true;

  const props = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-pay-51",
      name: "CustomerPayment",
      params: {
        invoiceId: "inv-51",
        invoiceNumber: "INV-000051",
        expectedStoreId: "store-51",
      },
    },
    initialState: {
      status: "ready",
      requestId: "req-51",
      paymentInterface: createSamplePaymentInterface(),
    },
    openExternalUrl: async (url) => {
      openedUrls.push(url);
      return url.includes("smartkirana%40upi");
    },
    submitDirectUpiPayment: async (options) => {
      upiSubmissions.push(options);
      if (failOnce) {
        failOnce = false;
        return {
          status: "unavailable",
          errorKind: "network",
          message: "Temporary network error",
          requestId: "req-err",
        };
      }
      const nextInterface = {
        ...createSamplePaymentInterface(),
        pending_payment_amount: "120.00",
        payments: [
          ...createSamplePaymentInterface().payments,
          {
            payment_id: "pay-3",
            invoice_id: "inv-51",
            payment_mode: "UPI",
            amount: options.amount,
            verification_status: "PENDING",
            reference: options.upiReference ?? null,
            created_at: "2026-12-18T10:15:00Z",
            verified_at: null,
          },
        ],
      };
      return {
        status: "submitted",
        requestId: "req-upi-ok",
        isReplay: false,
        payment: nextInterface.payments[2],
        paymentInterface: nextInterface,
      };
    },
  };

  let tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  let textAll = collectTexts(tree).join(" ");
  assert.equal(textAll.includes("smartkirana@upi"), true);
  assert.equal(textAll.includes("Pending Verification"), true);
  assert.equal(textAll.includes("₹50.00"), true);
  assert.equal(textAll.includes("Invoice Payment History (2)"), true);

  // Switch to Direct Store UPI and open Review Summary
  const upiMethodBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Direct Store UPI"),
  )[0];
  assert.ok(upiMethodBtn);
  upiMethodBtn.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);

  const reviewBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review Payment Summary"),
  )[0];
  assert.ok(reviewBtn);
  reviewBtn.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);

  // Launch UPI app via deep-link
  const openUpiBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Open UPI App (If Installed)"),
  )[0];
  assert.ok(openUpiBtn);
  await openUpiBtn.props.onPress();
  assert.equal(openedUrls.length, 1);
  assert.equal(openedUrls[0].includes("am=120.00"), true);

  // Enter invalid UTR (no digits) -> client-side validation stops submission
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  const textInputs = collectNodes(tree, (n) => n.type === "TextInput");
  const utrInput = textInputs[textInputs.length - 1];
  assert.ok(utrInput);
  utrInput.props.onChangeText("ABCDEFG");
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);

  const submitUpiBad = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      collectTexts(n).join(" ").includes("Submit UPI Claim for Shopkeeper Check"),
  )[0];
  assert.ok(submitUpiBad);
  await submitUpiBad.props.onPress();
  assert.equal(upiSubmissions.length, 0);
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  assert.equal(
    collectTexts(tree)
      .join(" ")
      .includes(
        "UPI reference must be 6-64 characters (letters, digits, '.', '_', '-') with at least one digit.",
      ),
    true,
  );

  // Enter valid UTR, hit first error then retry cleanly with same idempotency key
  const utrInputValid = collectNodes(tree, (n) => n.type === "TextInput").at(-1);
  utrInputValid.props.onChangeText("UTR5566778899");
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);

  const submitBtn1 = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      collectTexts(n).join(" ").includes("Submit UPI Claim for Shopkeeper Check"),
  )[0];
  await submitBtn1.props.onPress();
  assert.equal(upiSubmissions.length, 1);
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  assert.equal(collectTexts(tree).join(" ").includes("Temporary network error"), true);

  // Retry succeeds with PENDING banner and preserves ₹120.00 outstanding (no fake Verified/Paid)
  const submitBtn2 = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      collectTexts(n).join(" ").includes("Submit UPI Claim for Shopkeeper Check"),
  )[0];
  await submitBtn2.props.onPress();
  assert.equal(upiSubmissions.length, 2);
  assert.equal(upiSubmissions[0].idempotencyKey, upiSubmissions[1].idempotencyKey);

  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  textAll = collectTexts(tree).join(" ");
  assert.equal(textAll.includes("UPI Claim Submitted (Pending Verification)"), true);
  assert.equal(textAll.includes("Payment Successful"), false);
  assert.equal(textAll.includes("₹120.00"), true);

  // Verify Hindi translation switch
  setLanguage("hi");
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  const hiText = collectTexts(tree).join(" ");
  assert.equal(
    hiText.includes(createTranslator("hi")("customerPayments.screen.upi.submittedBannerTitle")),
    true,
  );
});

test("ShopkeeperOrderDetailsScreen handles Cash payment recording and Pending UPI verify/reject flows cleanly", async () => {
  const { ShopkeeperOrderDetailsScreen } = await shopkeeperOrderScreenPromise;
  const { createTranslator } = await localizationPromise;

  const runtime = createKeyedHookRuntime();
  const setLanguage = (lang) => {
    globalThis.__SK_CASH_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_CASH_HOOKS__ = runtime.hooks;

  const recordedCashCalls = [];
  const verifyCalls = [];
  let liveSummary = createSampleShopkeeperPaymentsSummary();

  const props = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-sk-51",
      name: "ShopkeeperOrderDetails",
      params: { orderId: "ord-51", orderNumber: "ORD-000051", expectedStoreId: "store-51" },
    },
    initialState: {
      status: "ready",
      requestId: "req-ord-51",
      order: createSampleOrderDetail(),
    },
    initialBillSummary: {
      status: "ready",
      requestId: "req-bs-51",
      summary: createSampleBillSummary(),
    },
    initialInvoice: {
      status: "ready",
      requestId: "req-inv-51",
      invoice: createSampleInvoice(),
    },
    initialInvoicePayments: {
      status: "ready",
      requestId: "req-pay-list-51",
      summary: liveSummary,
    },
    recordCashPayment: async (options) => {
      recordedCashCalls.push(options);
      liveSummary = {
        ...liveSummary,
        paid_amount: "170.00",
        outstanding_amount: "50.00",
        payment_count: liveSummary.payment_count + 1,
        payments: [
          ...liveSummary.payments,
          {
            payment_id: "pay-3",
            invoice_id: "inv-51",
            store_id: "store-51",
            customer_id: "cust-51",
            payment_mode: "CASH",
            amount: options.amount,
            verification_status: "VERIFIED",
            reference: options.notes,
            verified_by_user_id: "shop-user-1",
            verified_at: "2026-12-18T10:30:00Z",
            created_at: "2026-12-18T10:30:00Z",
          },
        ],
      };
      return {
        status: "saved",
        requestId: "req-cash-ok",
        payment: liveSummary.payments[2],
        summary: liveSummary,
      };
    },
    verifyUpiPayment: async (options) => {
      verifyCalls.push(options);
      liveSummary = {
        ...liveSummary,
        paid_amount: options.decision === "VERIFIED" ? "220.00" : liveSummary.paid_amount,
        pending_payment_amount: "0.00",
        outstanding_amount: options.decision === "VERIFIED" ? "0.00" : liveSummary.outstanding_amount,
        payments: liveSummary.payments.map((p) =>
          p.payment_id === options.paymentId
            ? { ...p, verification_status: options.decision }
            : p,
        ),
      };
      return {
        status: "saved",
        requestId: "req-upi-verify-ok",
        payment: liveSummary.payments.find((p) => p.payment_id === options.paymentId),
        summary: liveSummary,
      };
    },
  };

  let tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  let textAll = collectTexts(tree).join(" ");
  assert.equal(textAll.includes("Invoice Payments & Direct UPI Verification"), true);
  assert.equal(textAll.includes("₹120.00"), true);
  assert.equal(textAll.includes("PENDING CHECK"), true);
  assert.equal(textAll.includes("UTR41800012345"), true);

  // Open Cash Form, try invalid over-balance amount 200 -> blocked locally
  const recordCashOpenBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Record Cash Payment"),
  )[0];
  assert.ok(recordCashOpenBtn);
  recordCashOpenBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  const cashInputs = collectNodes(tree, (n) => n.type === "TextInput");
  const cashAmountInput = cashInputs.find((i) =>
    String(i.props.placeholder || "").includes("125.50"),
  );
  assert.ok(cashAmountInput);
  cashAmountInput.props.onChangeText("200.00");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  const reviewCashBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review Cash Entry"),
  )[0];
  reviewCashBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(
    collectTexts(tree)
      .join(" ")
      .includes("Payment amount cannot exceed the confirmed outstanding balance."),
    true,
  );

  // Enter valid partial cash 70.00 + note, confirm, and record
  const cashInputs2 = collectNodes(tree, (n) => n.type === "TextInput");
  const cashAmountInput2 = cashInputs2.find((i) =>
    String(i.props.placeholder || "").includes("125.50"),
  );
  const cashNotesInput = cashInputs2.find((i) =>
    String(i.props.placeholder || "").includes("Counter cash receipt"),
  );
  cashAmountInput2.props.onChangeText("70.00");
  if (cashNotesInput) {
    cashNotesInput.props.onChangeText("Morning cash");
  }
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  const reviewCashOk = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review Cash Entry"),
  )[0];
  reviewCashOk.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(collectTexts(tree).join(" ").includes("Confirm Cash Received"), true);

  const confirmCashBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Confirm & Record Cash"),
  )[0];
  await confirmCashBtn.props.onPress();
  assert.equal(recordedCashCalls.length, 1);
  assert.equal(recordedCashCalls[0].amount, "70.00");
  assert.equal(recordedCashCalls[0].notes, "Morning cash");

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(collectTexts(tree).join(" ").includes("₹50.00"), true);

  // Review Pending UPI claim -> invalid format UTR blocked locally -> verify with valid UTR -> ₹0.00 balance
  const reviewUpiBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Review & Verify UPI"),
  )[0];
  assert.ok(reviewUpiBtn);
  reviewUpiBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  const verifyUpiInput = collectNodes(tree, (n) => n.type === "TextInput").at(-1);
  assert.ok(verifyUpiInput);
  verifyUpiInput.props.onChangeText("ABC");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  const verifySubmitBad = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Verify Received UPI"),
  )[0];
  await verifySubmitBad.props.onPress();
  assert.equal(verifyCalls.length, 0);
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(
    collectTexts(tree)
      .join(" ")
      .includes(
        "UPI reference must be 6-64 characters (letters, digits, '.', '_', '-') with at least one digit.",
      ),
    true,
  );

  // Enter matching UTR and verify
  const verifyUpiInput2 = collectNodes(tree, (n) => n.type === "TextInput").at(-1);
  verifyUpiInput2.props.onChangeText("UTR41800012345");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);

  const verifySubmitOk = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join(" ").includes("Verify Received UPI"),
  )[0];
  await verifySubmitOk.props.onPress();
  assert.equal(verifyCalls.length, 1);
  assert.equal(verifyCalls[0].decision, "VERIFIED");

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(collectTexts(tree).join(" ").includes("₹0.00"), true);

  // Check Hindi localization rendering
  setLanguage("hi");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  assert.equal(
    collectTexts(tree)
      .join(" ")
      .includes(createTranslator("hi")("shopkeeperOrderDetails.payments.sectionTitle")),
    true,
  );
});
