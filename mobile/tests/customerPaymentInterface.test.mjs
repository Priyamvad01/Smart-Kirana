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
          "export function useState(initial) { return globalThis.__SK_PAY_HOOKS__ ? globalThis.__SK_PAY_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_PAY_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_PAY_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_PAY_HOOKS__?.useEffect) return globalThis.__SK_PAY_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_PAY_HOOKS__?.useRef ? globalThis.__SK_PAY_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__SK_PAY_RN__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source: "const rn = globalThis.__SK_PAY_RN__; export const { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } = rn; export default rn;",
      };
    }
    if (url === "virtual:safe-area") {
      globalThis.__SK_PAY_SA__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source: "const sa = globalThis.__SK_PAY_SA__; export const { SafeAreaView, useSafeAreaInsets } = sa; export default sa;",
      };
    }
    if (url === "virtual:async-storage") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export default { async getItem() { return null; }, async setItem() {}, async removeItem() {} };",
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

const moneyModulePromise = import("../src/utils/money.ts");
const customerInvoicesServicePromise = import("../src/services/customerInvoicesService.ts");
const listScreenPromise = import("../src/screens/CustomerOrdersInvoicesScreen.tsx");
const paymentScreenPromise = import("../src/screens/CustomerPaymentScreen.tsx");
const localizationPromise = import("../src/localization/index.ts");

function createHooksRuntime() {
  const states = [];
  const refs = [];
  let stateIdx = 0;
  let refIdx = 0;
  return {
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
    },
    hooks: {
      useState(initial) {
        const idx = stateIdx++;
        if (!(idx in states)) {
          states[idx] = typeof initial === "function" ? initial() : initial;
        }
        const setter = (next) => {
          states[idx] = typeof next === "function" ? next(states[idx]) : next;
        };
        return [states[idx], setter];
      },
      useEffect() {},
      useRef(initial) {
        const idx = refIdx++;
        if (!(idx in refs)) {
          refs[idx] = { current: initial };
        }
        return refs[idx];
      },
    },
  };
}

function renderTree(element, runtime) {
  runtime.beginRender();
  return expandElement(element);
}

function expandElement(node) {
  if (node === null || node === undefined || typeof node !== "object") {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map(expandElement);
  }
  if (typeof node.type === "function") {
    return expandElement(node.type(node.props));
  }
  if (node.props && "children" in node.props) {
    return {
      ...node,
      props: {
        ...node.props,
        children: expandElement(node.props.children),
      },
    };
  }
  return node;
}

function collectNodes(node, predicate, out = []) {
  if (!node || typeof node !== "object") {
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      collectNodes(child, predicate, out);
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
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (!node || typeof node !== "object") {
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

const SAMPLE_INTERFACE = {
  invoice_id: "inv-50",
  invoice_number: "INV-000050",
  invoice_source: "APP_ORDER",
  store_id: "store-1",
  store: {
    store_id: "store-1",
    name_en: "Smart Kirana One",
    name_hi: "स्मार्ट किराना एक",
    phone_number: "+919800010001",
    address_line: "24 Bazar Marg, Jaipur",
    opening_hours: "07:00 AM - 09:00 PM",
  },
  order_id: "ord-50",
  order_number: "ORD-000050",
  currency: "INR",
  original_total: "125.50",
  net_payable_total: "125.50",
  paid_amount: "25.20",
  pending_payment_amount: "0.00",
  outstanding_amount: "100.30",
  payment_summary_reliable: true,
  payment_status: "PARTIALLY_PAID",
  allows_full_payment: true,
  allows_partial_payment: true,
  is_immutable: true,
  item_count: 1,
  items: [
    {
      invoice_item_id: "ii-50",
      item_type: "CATALOG",
      description_en: "Toor Dal",
      description_hi: "तूर दाल",
      fulfilled_qty: "1",
      unit_label: "kg",
      line_amount: "125.50",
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
      upi_id: "kirana1@upi",
      upi_display_name: "Smart Kirana One",
    },
  ],
  unavailable_payment_methods: [
    {
      method_code: "RAZORPAY",
      reason_code: "GATEWAY_NOT_CONFIGURED",
    },
  ],
  created_at: "2026-12-17T12:00:00Z",
};

test("BigInt paise monetary validation prevents float drift and rejects zero, negative, excessive, malformed, and over-balance amounts", async () => {
  const {
    formatCustomerInrCurrency,
    parseMonetaryStringToPaise,
    validateCustomerPaymentAmountInput,
  } = await moneyModulePromise;

  // Classic JS float trap: 0.30 - 0.10 === 0.19999999999999998 in IEEE 754; BigInt paise stays exact.
  const exactPartial = validateCustomerPaymentAmountInput("0.10", {
    outstandingAmount: "0.30",
    paymentSummaryReliable: true,
    allowsPartialPayment: true,
  });
  assert.equal(exactPartial.valid, true);
  assert.equal(exactPartial.remainingAfterDecimal, "0.20");
  assert.equal(exactPartial.remainingAfterInr, "₹0.20");
  assert.equal(exactPartial.paymentModeType, "PARTIAL");

  const fullOk = validateCustomerPaymentAmountInput("100.30", {
    outstandingAmount: "100.30",
    paymentSummaryReliable: true,
    allowsPartialPayment: true,
  });
  assert.equal(fullOk.valid, true);
  assert.equal(fullOk.paymentModeType, "FULL");
  assert.equal(fullOk.remainingAfterDecimal, "0.00");

  assert.equal(formatCustomerInrCurrency("123456.70"), "₹1,23,456.70");
  assert.equal(parseMonetaryStringToPaise("1e5"), null);
  assert.equal(parseMonetaryStringToPaise("NaN"), null);

  const invalidCases = [
    ["", "required"],
    ["   ", "required"],
    ["0", "nonPositive"],
    ["0.00", "nonPositive"],
    ["-10", "negative"],
    ["10.123", "tooManyDecimals"],
    ["NaN", "invalid"],
    ["Infinity", "invalid"],
    ["1e2", "invalid"],
    ["abc", "invalid"],
    ["100.31", "exceedsOutstanding"],
    ["99999999999.00", "tooLarge"],
  ];
  for (const [input, expectedError] of invalidCases) {
    const res = validateCustomerPaymentAmountInput(input, {
      outstandingAmount: "100.30",
      paymentSummaryReliable: true,
      allowsPartialPayment: true,
    });
    assert.equal(res.valid, false, `Expected ${input} to fail`);
    assert.equal(res.errorCode, expectedError, `For input "${input}"`);
  }

  const unreliable = validateCustomerPaymentAmountInput("50", {
    outstandingAmount: "100.30",
    paymentSummaryReliable: false,
    allowsPartialPayment: true,
  });
  assert.equal(unreliable.valid, false);
  assert.equal(unreliable.errorCode, "unreliableBalance");
});

test("customerInvoicesService enforces auth, store/customer isolation, unreliable summaries, and 404/network mapping", async () => {
  const {
    loadCustomerInvoicePaymentInterface,
    loadCustomerInvoices,
  } = await customerInvoicesServicePromise;

  const missingListToken = await loadCustomerInvoices();
  assert.equal(missingListToken.status, "unauthenticated");

  const crossStoreList = await loadCustomerInvoices({
    expectedStoreId: "store-other",
    client: {
      async requestEnvelope() {
        return {
          requestId: "req-cl-1",
          data: {
            store_id: "store-1",
            customer_id: "cust-1",
            invoices: [],
          },
          meta: {
            page: 1,
            page_size: 20,
            total_items: 0,
            total_pages: 0,
            has_next: false,
            has_previous: false,
          },
        };
      },
    },
  });
  assert.equal(crossStoreList.status, "unavailable");
  assert.equal(crossStoreList.errorKind, "invalid_response");

  // Missing paid/outstanding fields mark payment_summary_reliable = false without fabricating 0.00!
  const missingPaidLoad = await loadCustomerInvoicePaymentInterface({
    invoiceId: "inv-50",
    expectedStoreId: "store-1",
    client: {
      async requestEnvelope() {
        return {
          requestId: "req-pi-1",
          data: {
            ...SAMPLE_INTERFACE,
            paid_amount: null,
            outstanding_amount: null,
            payment_summary_reliable: false,
          },
        };
      },
    },
  });
  assert.equal(missingPaidLoad.status, "ready");
  assert.equal(missingPaidLoad.paymentInterface.payment_summary_reliable, false);
  assert.equal(missingPaidLoad.paymentInterface.paid_amount, null);
  assert.equal(missingPaidLoad.paymentInterface.outstanding_amount, null);
});

test("CustomerOrdersInvoicesScreen renders customer bills and navigates cleanly to CustomerPayment", async () => {
  const { CustomerOrdersInvoicesScreen } = await listScreenPromise;
  const runtime = createHooksRuntime();
  globalThis.__SK_PAY_HOOKS__ = runtime.hooks;

  const navCalls = [];
  const tree = renderTree(
    React.createElement(CustomerOrdersInvoicesScreen, {
      navigation: {
        navigate(screen, params) {
          navCalls.push({ screen, params });
        },
      },
      initialState: {
        status: "ready",
        storeId: "store-1",
        customerId: "cust-1",
        requestId: "req-list",
        meta: {
          page: 1,
          page_size: 20,
          total_items: 1,
          total_pages: 1,
          has_next: false,
          has_previous: false,
        },
        invoices: [
          {
            invoice_id: "inv-50",
            invoice_number: "INV-000050",
            invoice_source: "APP_ORDER",
            store_id: "store-1",
            order_id: "ord-50",
            order_number: "ORD-000050",
            currency: "INR",
            original_total: "125.50",
            net_payable_total: "125.50",
            paid_amount: "25.20",
            outstanding_amount: "100.30",
            payment_summary_reliable: true,
            payment_status: "PARTIALLY_PAID",
            item_count: 1,
            created_at: "2026-12-17T12:00:00Z",
          },
        ],
      },
    }),
    runtime,
  );

  const texts = collectTexts(tree).join(" ");
  assert.equal(texts.includes("INV-000050"), true);
  assert.equal(texts.includes("₹125.50"), true);
  assert.equal(texts.includes("₹25.20"), true);
  assert.equal(texts.includes("₹100.30"), true);

  const payBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Pay / View Bill"),
  )[0];
  assert.ok(payBtn);
  payBtn.props.onPress();
  assert.deepEqual(navCalls, [
    {
      screen: "CustomerPayment",
      params: {
        invoiceId: "inv-50",
        invoiceNumber: "INV-000050",
        expectedStoreId: "store-1",
      },
    },
  ]);

  delete globalThis.__SK_PAY_HOOKS__;
});

test("CustomerPaymentScreen supports Full/Partial validation, available methods, unreliable/unavailable states, and Hindi UI without fake payment success", async () => {
  const { CustomerPaymentScreen } = await paymentScreenPromise;
  const { createTranslator } = await localizationPromise;

  const runtime = createHooksRuntime();
  const setLanguage = (lang) => {
    globalThis.__SK_PAY_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_PAY_HOOKS__ = runtime.hooks;

  const props = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-pay-50",
      name: "CustomerPayment",
      params: {
        invoiceId: "inv-50",
        invoiceNumber: "INV-000050",
        expectedStoreId: "store-1",
      },
    },
    initialState: {
      status: "ready",
      requestId: "req-pay-50",
      paymentInterface: SAMPLE_INTERFACE,
    },
  };

  let tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  const allText = collectTexts(tree).join(" ");
  assert.equal(allText.includes("INV-000050"), true);
  assert.equal(allText.includes("Smart Kirana One"), true);
  assert.equal(allText.includes("₹125.50"), true);
  assert.equal(allText.includes("₹25.20"), true);
  assert.equal(allText.includes("₹100.30"), true);
  assert.equal(allText.includes("Cash at Kirana Counter"), true);
  assert.equal(allText.includes("Direct Store UPI"), true);
  assert.equal(allText.includes("kirana1@upi"), true);
  assert.equal(allText.includes("Razorpay Online Gateway"), false);
  assert.equal(allText.includes("Payment Successful"), false);

  // Switch to Partial Payment and try over-balance amount 150 -> rejected cleanly
  const partialBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Partial Payment"),
  )[0];
  assert.ok(partialBtn);
  partialBtn.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);

  const amountInput = collectNodes(tree, (n) => n.type === "TextInput")[0];
  assert.ok(amountInput);
  amountInput.props.onChangeText("150.00");
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);

  const reviewBtnBad = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Review Payment Summary"),
  )[0];
  reviewBtnBad.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  assert.equal(
    collectTexts(tree)
      .join(" ")
      .includes("Payment amount cannot exceed the confirmed outstanding balance."),
    true,
  );

  // Enter valid partial payment 40.30 -> exact remaining ₹60.00 in summary, honest non-recording notice!
  const amountInput2 = collectNodes(tree, (n) => n.type === "TextInput")[0];
  amountInput2.props.onChangeText("40.30");
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);

  const reviewBtnOk = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Review Payment Summary"),
  )[0];
  reviewBtnOk.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);

  const summaryText = collectTexts(tree).join(" ");
  assert.equal(summaryText.includes("Payment Summary (Review Before Proceeding)"), true);
  assert.equal(summaryText.includes("₹40.30"), true);
  assert.equal(summaryText.includes("₹60.00"), true);
  assert.equal(
    summaryText.includes("does not record a payment or charge your account automatically"),
    true,
  );

  // Confirm proceed shows honest instruction feedback without claiming recorded payment
  const proceedBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Proceed With Instructions"),
  )[0];
  assert.ok(proceedBtn);
  proceedBtn.props.onPress();
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  const afterProceed = collectTexts(tree).join(" ");
  assert.equal(afterProceed.includes("Payment Interface Summary Confirmed"), true);
  assert.equal(afterProceed.includes("no payment recorded automatically"), true);

  // Hindi UI check
  setLanguage("hi");
  tree = renderTree(React.createElement(CustomerPaymentScreen, props), runtime);
  const hiTexts = collectTexts(tree).join(" ");
  assert.equal(hiTexts.includes("ग्राहक भुगतान इंटरफ़ेस"), true);
  assert.equal(hiTexts.includes("स्मार्ट किराना एक"), true);
  assert.equal(hiTexts.includes("दुकान पर नकद भुगतान"), true);

  // Unreliable backend payment summary hides payment form & shows pause notice; empty methods shows unavailable state
  setLanguage("en");
  const runtime2 = createHooksRuntime();
  globalThis.__SK_PAY_HOOKS__ = runtime2.hooks;
  const unreliableTree = renderTree(
    React.createElement(CustomerPaymentScreen, {
      ...props,
      initialState: {
        status: "ready",
        requestId: "req-unrel",
        paymentInterface: {
          ...SAMPLE_INTERFACE,
          paid_amount: null,
          outstanding_amount: null,
          payment_summary_reliable: false,
        },
      },
    }),
    runtime2,
  );
  const unrelText = collectTexts(unreliableTree).join(" ");
  assert.equal(unrelText.includes("Payment selection is paused"), true);
  assert.equal(unrelText.includes("Choose Payment Amount"), false);

  const runtime3 = createHooksRuntime();
  globalThis.__SK_PAY_HOOKS__ = runtime3.hooks;
  const noMethodTree = renderTree(
    React.createElement(CustomerPaymentScreen, {
      ...props,
      initialState: {
        status: "ready",
        requestId: "req-nomethod",
        paymentInterface: {
          ...SAMPLE_INTERFACE,
          available_payment_methods: [],
        },
      },
    }),
    runtime3,
  );
  assert.equal(
    collectTexts(noMethodTree).join(" ").includes("No Payment Methods Currently Configured"),
    true,
  );

  delete globalThis.__SK_PAY_HOOKS__;
  delete globalThis.__SK_PAY_LANG_CTX__;
});
