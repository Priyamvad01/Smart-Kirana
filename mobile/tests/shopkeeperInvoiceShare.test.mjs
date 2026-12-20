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
  Platform: {
    OS: "android",
    select(spec) {
      return spec.android ?? spec.default;
    },
  },
  Pressable: makeStub("Pressable"),
  ScrollView: makeStub("ScrollView"),
  Share: {
    sharedAction: "sharedAction",
    dismissedAction: "dismissedAction",
    async share() {
      return { action: "sharedAction" };
    },
  },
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
          "export function useState(initial) { return globalThis.__SK_SHARE_HOOKS__ ? globalThis.__SK_SHARE_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_SHARE_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_SHARE_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_SHARE_HOOKS__?.useEffect) return globalThis.__SK_SHARE_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_SHARE_HOOKS__?.useRef ? globalThis.__SK_SHARE_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__SK_SHARE_RN__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source: "const rn = globalThis.__SK_SHARE_RN__; export const { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } = rn; export default rn;",
      };
    }
    if (url === "virtual:safe-area") {
      globalThis.__SK_SHARE_SA__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source: "const sa = globalThis.__SK_SHARE_SA__; export const { SafeAreaView, useSafeAreaInsets } = sa; export default sa;",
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

const invoicePdfModulePromise = import("../src/utils/invoicePdf.ts");
const invoiceShareModulePromise = import("../src/services/invoiceShareService.ts");
const ordersServicePromise = import("../src/services/shopkeeperOrdersService.ts");
const screenModulePromise = import("../src/screens/ShopkeeperOrderDetailsScreen.tsx");
const localizationPromise = import("../src/localization/index.ts");

const FULL_INVOICE = {
  invoice_id: "inv-49",
  invoice_number: "INV-000049",
  invoice_source: "APP_ORDER",
  store_id: "store-1",
  store: {
    store_id: "store-1",
    name_en: "Shree Ganesh Kirana",
    name_hi: "श्री गणेश किराना",
    phone_number: "+919800001234",
    address_line: "12 Main Bazar Road, Jaipur",
    opening_hours: "07:00 AM - 09:30 PM",
  },
  order_id: "ord-49",
  order_number: "ORD-000049",
  customer: {
    customer_id: "cust-49",
    display_name: "Ramesh Kumar",
    mobile_number: "+919811112222",
    is_walkin_cash_generic: false,
    is_customer_available: true,
  },
  currency: "INR",
  is_walkin_cash_generic: false,
  original_total: "245.50",
  is_immutable: true,
  item_count: 2,
  items: [
    {
      invoice_item_id: "ii-1",
      order_item_id: "oi-1",
      item_type: "CATALOG",
      product_id: "prod-1",
      description_en: "Chakki Atta",
      description_hi: "चक्की आटा",
      fulfilled_qty: "5",
      unit_label: "kg",
      line_amount: "210.00",
    },
    {
      invoice_item_id: "ii-2",
      order_item_id: "oi-2",
      item_type: "CUSTOM_REQUEST",
      product_id: null,
      description_en: "Fresh Coriander <Green>",
      description_hi: "ताज़ा धनिया",
      fulfilled_qty: "1",
      unit_label: "bundle",
      line_amount: "35.50",
    },
  ],
  created_at: "2026-12-17T10:30:00Z",
};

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

test("PDF HTML and bill summary include EN/HI details, escape HTML, and omit missing optional info truthfully", async () => {
  const { buildInvoicePdfHtml, buildInvoiceSummaryText } = await invoicePdfModulePromise;
  const { sanitizeShopkeeperInvoice } = await ordersServicePromise;

  const parsed = sanitizeShopkeeperInvoice(FULL_INVOICE);
  assert.ok(parsed?.store);
  assert.equal(parsed.store.name_en, "Shree Ganesh Kirana");

  const htmlEn = buildInvoicePdfHtml(parsed, "en");
  assert.equal(htmlEn.includes("Shree Ganesh Kirana"), true);
  assert.equal(htmlEn.includes("श्री गणेश किराना"), true);
  assert.equal(htmlEn.includes("+919800001234"), true);
  assert.equal(htmlEn.includes("12 Main Bazar Road, Jaipur"), true);
  assert.equal(htmlEn.includes("INV-000049"), true);
  assert.equal(htmlEn.includes("ORD-000049"), true);
  assert.equal(htmlEn.includes("Ramesh Kumar"), true);
  assert.equal(htmlEn.includes("+919811112222"), true);
  assert.equal(htmlEn.includes("Chakki Atta"), true);
  assert.equal(htmlEn.includes("चक्की आटा"), true);
  assert.equal(htmlEn.includes("Fresh Coriander &lt;Green&gt;"), true);
  assert.equal(htmlEn.includes("5 kg"), true);
  assert.equal(htmlEn.includes("₹210.00"), true);
  assert.equal(htmlEn.includes("₹245.50"), true);

  const htmlHi = buildInvoicePdfHtml(parsed, "hi");
  assert.equal(htmlHi.includes('<html lang="hi">'), true);
  assert.equal(htmlHi.includes("अंतिम कुल राशि"), true);
  assert.equal(htmlHi.includes("चक्की आटा"), true);
  assert.equal(htmlHi.includes("INV-000049"), true);

  const summaryEn = buildInvoiceSummaryText(parsed, "en");
  assert.equal(summaryEn.includes("INV-000049"), true);
  assert.equal(summaryEn.includes("ORD-000049"), true);
  assert.equal(summaryEn.includes("Ramesh Kumar (+919811112222)"), true);
  assert.equal(summaryEn.includes("Items: 2"), true);
  assert.equal(summaryEn.includes("₹245.50"), true);

  const summaryHi = buildInvoiceSummaryText(parsed, "hi");
  assert.equal(summaryHi.includes("श्री गणेश किराना"), true);
  assert.equal(summaryHi.includes("INV-000049"), true);
  assert.equal(summaryHi.includes("कुल वस्तुएं: 2"), true);
  assert.equal(summaryHi.includes("₹245.50"), true);

  // Missing optional store details, no order_number, walk-in cash customer without mobile -> handled gracefully.
  const minimalWalkin = sanitizeShopkeeperInvoice({
    ...FULL_INVOICE,
    store: null,
    order_id: null,
    order_number: null,
    invoice_source: "WALKIN_POS",
    is_walkin_cash_generic: true,
    customer: {
      customer_id: "walkin-1",
      display_name: " ",
      mobile_number: "+919999999999",
      is_walkin_cash_generic: true,
      is_customer_available: false,
    },
  });
  assert.ok(minimalWalkin);
  assert.equal(minimalWalkin.store, null);

  const minimalHtml = buildInvoicePdfHtml(minimalWalkin, "en");
  assert.equal(minimalHtml.includes("Smart Kirana"), true);
  assert.equal(minimalHtml.includes("Walk-in Cash Customer"), true);
  assert.equal(minimalHtml.includes("Not available"), true);
  assert.equal(minimalHtml.includes("+919999999999"), false);
  assert.equal(minimalHtml.includes("Order No."), false);

  const minimalSummary = buildInvoiceSummaryText(minimalWalkin, "en");
  assert.equal(minimalSummary.includes("Smart Kirana"), true);
  assert.equal(minimalSummary.includes("Walk-in Cash Customer"), true);
  assert.equal(minimalSummary.includes("Store Contact:"), false);
});

test("shareInvoicePdfViaAndroidSheet handles PDF creation, Android Share Sheet, cancellation, unavailable device, and failures truthfully", async () => {
  const {
    previewInvoicePdfDocument,
    shareInvoicePdfViaAndroidSheet,
    shareInvoiceSummaryTextViaSheet,
  } = await invoiceShareModulePromise;

  const loggedOutcomes = [];
  const logStub = async (opts) => {
    loggedOutcomes.push({ invoiceId: opts.invoiceId, outcome: opts.shareOutcome });
    return {
      status: "recorded",
      requestId: "req-log",
      log: {
        share_log_id: "log-1",
        store_id: "store-1",
        invoice_id: opts.invoiceId,
        channel: "ANDROID_SHARE",
        share_outcome: opts.shareOutcome,
        shared_by_user_id: "user-1",
        created_at: "2026-12-17T11:00:00Z",
      },
    };
  };

  // 1. Success path: generates PDF -> opens Android shareAsync -> logs SHARE_SHEET_OPENED
  let capturedHtml = "";
  let capturedShareArgs = null;
  const openedResult = await shareInvoicePdfViaAndroidSheet({
    invoice: FULL_INVOICE,
    language: "en",
    printAdapter: {
      async printToFileAsync({ html }) {
        capturedHtml = html;
        return { uri: "file:///cache/INV-000049.pdf" };
      },
      async printAsync() {},
    },
    sharingAdapter: {
      async isAvailableAsync() {
        return true;
      },
      async shareAsync(url, options) {
        capturedShareArgs = { url, options };
      },
    },
    recordShareLog: logStub,
  });

  assert.equal(openedResult.status, "opened");
  assert.equal(openedResult.pdfUri, "file:///cache/INV-000049.pdf");
  assert.equal(openedResult.logRecorded, true);
  assert.equal(capturedHtml.includes("INV-000049"), true);
  assert.equal(capturedShareArgs?.url, "file:///cache/INV-000049.pdf");
  assert.equal(capturedShareArgs?.options?.mimeType, "application/pdf");

  // 2. Cancelled sharing -> returns cancelled and logs CANCELLED
  const cancelledResult = await shareInvoicePdfViaAndroidSheet({
    invoice: FULL_INVOICE,
    language: "hi",
    printAdapter: {
      async printToFileAsync() {
        return { uri: "file:///cache/INV-000049.pdf" };
      },
      async printAsync() {},
    },
    sharingAdapter: {
      async isAvailableAsync() {
        return true;
      },
      async shareAsync() {
        const err = new Error("User cancelled sharing");
        err.code = "ERR_SHARING_CANCELLED";
        throw err;
      },
    },
    recordShareLog: logStub,
  });
  assert.equal(cancelledResult.status, "cancelled");
  assert.equal(cancelledResult.logRecorded, true);

  // 3. Sharing unavailable -> logs UNAVAILABLE and avoids printToFileAsync
  let printCalledWhenUnavailable = false;
  const unavailableResult = await shareInvoicePdfViaAndroidSheet({
    invoice: FULL_INVOICE,
    language: "en",
    printAdapter: {
      async printToFileAsync() {
        printCalledWhenUnavailable = true;
        return { uri: "file:///cache/never.pdf" };
      },
      async printAsync() {},
    },
    sharingAdapter: {
      async isAvailableAsync() {
        return false;
      },
      async shareAsync() {},
    },
    recordShareLog: logStub,
  });
  assert.equal(unavailableResult.status, "unavailable");
  assert.equal(printCalledWhenUnavailable, false);

  // 4. Share log failure never blocks Android share UX
  const offlineLogResilient = await shareInvoicePdfViaAndroidSheet({
    invoice: FULL_INVOICE,
    language: "en",
    printAdapter: {
      async printToFileAsync() {
        return { uri: "file:///cache/INV-000049.pdf" };
      },
      async printAsync() {},
    },
    sharingAdapter: {
      async isAvailableAsync() {
        return true;
      },
      async shareAsync() {},
    },
    recordShareLog: async () => {
      throw new Error("Network offline");
    },
  });
  assert.equal(offlineLogResilient.status, "opened");
  assert.equal(offlineLogResilient.logRecorded, false);

  // 5. PDF error and Preview + Text summary share
  const pdfFail = await shareInvoicePdfViaAndroidSheet({
    invoice: FULL_INVOICE,
    language: "en",
    printAdapter: {
      async printToFileAsync() {
        throw new Error("WebView print failed");
      },
      async printAsync() {},
    },
    sharingAdapter: {
      async isAvailableAsync() {
        return true;
      },
      async shareAsync() {},
    },
    recordShareLog: logStub,
  });
  assert.equal(pdfFail.status, "failed");
  assert.equal(pdfFail.stage, "pdf");

  const previewOk = await previewInvoicePdfDocument({
    invoice: FULL_INVOICE,
    language: "en",
    printAdapter: {
      async printToFileAsync() {
        return { uri: "" };
      },
      async printAsync() {},
    },
  });
  assert.equal(previewOk.status, "opened");

  const textDismissed = await shareInvoiceSummaryTextViaSheet({
    invoice: FULL_INVOICE,
    language: "en",
    textShareAdapter: {
      async share() {
        return { action: "dismissedAction" };
      },
    },
    recordShareLog: logStub,
  });
  assert.equal(textDismissed.status, "cancelled");

  assert.deepEqual(loggedOutcomes, [
    { invoiceId: "inv-49", outcome: "SHARE_SHEET_OPENED" },
    { invoiceId: "inv-49", outcome: "CANCELLED" },
    { invoiceId: "inv-49", outcome: "UNAVAILABLE" },
    { invoiceId: "inv-49", outcome: "CANCELLED" },
  ]);
});

test("recordShopkeeperInvoiceShareLog enforces store isolation and maps 404/401/403", async () => {
  const { recordShopkeeperInvoiceShareLog } = await ordersServicePromise;

  const missingToken = await recordShopkeeperInvoiceShareLog({
    invoiceId: "inv-49",
    shareOutcome: "SHARE_SHEET_OPENED",
  });
  assert.equal(missingToken.status, "unauthenticated");

  let sentRequest = null;
  const wrongStoreResp = await recordShopkeeperInvoiceShareLog({
    invoiceId: "inv-49",
    shareOutcome: "SHARE_SHEET_OPENED",
    expectedStoreId: "store-2",
    client: {
      async requestEnvelope(endpoint, options) {
        sentRequest = { endpoint, options };
        return {
          requestId: "req-sl-1",
          data: {
            share_log_id: "sl-1",
            store_id: "store-1",
            invoice_id: "inv-49",
            channel: "ANDROID_SHARE",
            share_outcome: "SHARE_SHEET_OPENED",
            shared_by_user_id: "user-1",
            created_at: "2026-12-17T11:00:00Z",
          },
        };
      },
    },
  });
  assert.equal(sentRequest?.endpoint, "/shopkeeper/invoices/inv-49/share-logs");
  assert.equal(wrongStoreResp.status, "unavailable");
  assert.equal(wrongStoreResp.errorKind, "invalid_response");

  const validResp = await recordShopkeeperInvoiceShareLog({
    invoiceId: "inv-49",
    shareOutcome: "SHARE_SHEET_OPENED",
    expectedStoreId: "store-1",
    client: {
      async requestEnvelope() {
        return {
          requestId: "req-sl-2",
          data: {
            share_log_id: "sl-2",
            store_id: "store-1",
            invoice_id: "inv-49",
            channel: "ANDROID_SHARE",
            share_outcome: "SHARE_SHEET_OPENED",
            shared_by_user_id: "user-1",
            created_at: "2026-12-17T11:00:00Z",
          },
        };
      },
    },
  });
  assert.equal(validResp.status, "recorded");
  assert.equal(validResp.log.share_outcome, "SHARE_SHEET_OPENED");
});

test("ShopkeeperOrderDetailsScreen renders bilingual WhatsApp share UI, deduplicates taps, and surfaces truthful outcomes/retry", async () => {
  const { ShopkeeperOrderDetailsScreen } = await screenModulePromise;
  const { createTranslator } = await localizationPromise;

  const runtime = createHooksRuntime();
  let activeLanguage = "en";
  const setLanguage = (lang) => {
    activeLanguage = lang;
    globalThis.__SK_SHARE_LANG_CTX__ = {
      language: lang,
      t: createTranslator(lang),
      setLanguage,
    };
  };
  setLanguage("en");
  globalThis.__SK_SHARE_HOOKS__ = runtime.hooks;

  let shareCalls = 0;
  let resolveDeferredShare;
  let nextMode = "opened";

  const props = {
    navigation: { goBack() {}, canGoBack: () => true },
    route: {
      key: "r-49",
      name: "ShopkeeperOrderDetails",
      params: {
        orderId: "ord-49",
        orderNumber: "ORD-000049",
        expectedStoreId: "store-1",
      },
    },
    initialState: {
      status: "ready",
      requestId: "req-ord-49",
      order: {
        order_id: "ord-49",
        order_number: "ORD-000049",
        store_id: "store-1",
        is_read: true,
        read_at: "2026-12-17T10:15:00Z",
        is_cancelled: false,
        has_invoice: true,
        item_count: 2,
        customer: FULL_INVOICE.customer,
        items: [],
        created_at: "2026-12-17T10:00:00Z",
      },
    },
    initialBillSummary: {
      status: "ready",
      requestId: "req-bs-49",
      summary: {
        order_id: "ord-49",
        order_number: "ORD-000049",
        store_id: "store-1",
        currency: "INR",
        is_cancelled: false,
        has_invoice: true,
        total_item_count: 2,
        eligible_item_count: 2,
        priced_item_count: 2,
        pending_price_item_count: 0,
        unfulfilled_item_count: 0,
        unavailable_item_count: 0,
        is_pricing_complete: true,
        is_ready_for_billing: false,
        pricing_status: "COMPLETE",
        subtotal: "245.50",
        billable_items: [],
        missing_price_items: [],
        unfulfilled_items: [],
      },
    },
    initialInvoice: {
      status: "ready",
      requestId: "req-inv-49",
      invoice: FULL_INVOICE,
    },
    shareInvoicePdf: async () => {
      shareCalls += 1;
      await new Promise((resolve) => {
        resolveDeferredShare = resolve;
      });
      if (nextMode === "cancelled") {
        return {
          status: "cancelled",
          pdfUri: "file:///cache/INV-000049.pdf",
          summaryText: "summary",
          logRecorded: true,
        };
      }
      if (nextMode === "failed") {
        return {
          status: "failed",
          stage: "pdf",
          message: "Disk full",
          summaryText: "summary",
          logRecorded: false,
        };
      }
      return {
        status: "opened",
        pdfUri: "file:///cache/INV-000049.pdf",
        summaryText: "summary",
        logRecorded: true,
      };
    },
  };

  let tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  const initialTexts = collectTexts(tree).join(" ");
  assert.equal(initialTexts.includes("Share Invoice With Customer"), true);
  assert.equal(initialTexts.includes("Short Bill Summary"), true);
  assert.equal(initialTexts.includes("Shree Ganesh Kirana — Invoice Summary"), true);
  assert.equal(initialTexts.includes("Share PDF Invoice (WhatsApp)"), true);
  assert.equal(initialTexts.includes("Preview / Print PDF"), true);
  assert.equal(initialTexts.includes("Share Text Summary"), true);
  // Zero premature payment buttons
  assert.equal(initialTexts.includes("Record Payment"), false);

  const shareBtn = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      collectTexts(n).join("").includes("Share PDF Invoice (WhatsApp)"),
  )[0];
  assert.ok(shareBtn);

  // Double-tap while PDF share is processing triggers only 1 call
  const p1 = shareBtn.props.onPress();
  const p2 = shareBtn.props.onPress();
  assert.equal(shareCalls, 1);

  resolveDeferredShare();
  await Promise.all([p1, p2]);

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  const openedTexts = collectTexts(tree).join(" ");
  assert.equal(
    openedTexts.includes("Share sheet opened with the PDF invoice"),
    true,
  );
  assert.equal(openedTexts.includes("delivered"), false);

  // Cancellation shows truthful cancelled notice + Retry Share button
  nextMode = "cancelled";
  const shareBtn2 = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      collectTexts(n).join("").includes("Share PDF Invoice (WhatsApp)"),
  )[0];
  const cancelPromise = shareBtn2.props.onPress();
  resolveDeferredShare();
  await cancelPromise;

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  const cancelledTexts = collectTexts(tree).join(" ");
  assert.equal(cancelledTexts.includes("Sharing was cancelled"), true);
  assert.equal(cancelledTexts.includes("Retry Share"), true);

  // Hindi localization check
  setLanguage("hi");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime);
  const hiTexts = collectTexts(tree).join(" ");
  assert.equal(hiTexts.includes("ग्राहक को इनवॉइस भेजें"), true);
  assert.equal(hiTexts.includes("PDF इनवॉइस भेजें (WhatsApp)"), true);
  assert.equal(hiTexts.includes("श्री गणेश किराना — बिल / इनवॉइस"), true);

  delete globalThis.__SK_SHARE_HOOKS__;
  delete globalThis.__SK_SHARE_LANG_CTX__;
});
