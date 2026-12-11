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
          "export function useState(initial) { return globalThis.__SK_INV_HOOKS__ ? globalThis.__SK_INV_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_INV_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_INV_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_INV_HOOKS__?.useEffect) return globalThis.__SK_INV_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_INV_HOOKS__?.useRef ? globalThis.__SK_INV_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_INV_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_INV_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_INV_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_INV_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_INV_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_INV_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_INV_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_INV_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_INV_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_INV_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_INV_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_INV_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_INV_RN__ = rnStub;
globalThis.__SK_INV_SAFE_AREA__ = safeAreaStub;

const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
const { ShopkeeperOrderDetailsScreen } = await import(
  "../src/screens/ShopkeeperOrderDetailsScreen.tsx"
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
    runtime.beginComponent(pathKey);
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
    for (const entry of node) {
      collectNodes(entry, predicate, out);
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
  if (node === null || node === undefined || typeof node === "boolean") {
    return out;
  }
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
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

function setLanguage(language) {
  globalThis.__SK_INV_LANG_CTX__ = {
    language,
    isHydrated: true,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

const SAMPLE_INVOICE = {
  invoice_id: "inv-48",
  invoice_number: "INV-000001",
  invoice_source: "APP_ORDER",
  store_id: "store-1",
  order_id: "ord-48",
  order_number: "ORD-000048",
  customer: {
    customer_id: "cust-1",
    display_name: "Asha Devi",
    mobile_number: "+919811112222",
    is_walkin_cash_generic: false,
    is_customer_available: true,
  },
  currency: "INR",
  is_walkin_cash_generic: false,
  original_total: "162.55",
  is_immutable: true,
  item_count: 2,
  items: [
    {
      invoice_item_id: "ii-1",
      order_item_id: "item-1",
      item_type: "CATALOG",
      product_id: "prod-1",
      description_en: "Chakki Atta",
      description_hi: "चक्की आटा",
      fulfilled_qty: "3.500",
      unit_label: "kg",
      line_amount: "162.55",
    },
    {
      invoice_item_id: "ii-2",
      order_item_id: "item-2",
      item_type: "CUSTOM_REQUEST",
      product_id: null,
      description_en: "Free Dhaniya",
      description_hi: null,
      fulfilled_qty: "1.000",
      unit_label: "bundle",
      line_amount: "0.00",
    },
  ],
  created_at: "2026-12-12T10:15:00+00:00",
};

test("generateShopkeeperOrderInvoice and loadShopkeeperOrderInvoice validate auth, store isolation, conflicts, and snapshot data", async () => {
  const missingTok = await services.generateShopkeeperOrderInvoice({
    orderId: "ord-48",
    tokenProvider: services.createNullTokenProvider(),
  });
  assert.equal(missingTok.status, "unauthenticated");

  let mode = "ok";
  let lastMethod = "";
  let lastUrl = "";
  const client = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async (url, init) => {
      lastUrl = url;
      lastMethod = init?.method ?? "GET";
      if (mode === "already_invoiced") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "An invoice has already been generated for this order.",
            error: { code: "ORDER_ALREADY_INVOICED" },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }
      if (mode === "incomplete") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Enter manual amounts for all billable items.",
            error: { code: "INCOMPLETE_BILL_PRICING" },
          }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        );
      }
      if (mode === "not_found") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "No invoice generated yet.",
            error: { code: "INVOICE_NOT_FOUND" },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          message: "OK",
          data: SAMPLE_INVOICE,
        }),
        { status: lastMethod === "POST" ? 201 : 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const genRes = await services.generateShopkeeperOrderInvoice({
    client,
    orderId: "ord-48",
    expectedStoreId: "store-1",
  });
  assert.equal(lastMethod, "POST");
  assert.equal(lastUrl.endsWith("/shopkeeper/orders/ord-48/invoice"), true);
  assert.equal(genRes.status, "generated");
  assert.equal(genRes.invoice.invoice_number, "INV-000001");
  assert.equal(genRes.invoice.original_total, "162.55");
  assert.equal(genRes.invoice.items[0].fulfilled_qty, "3.5");
  assert.equal(genRes.invoice.items[1].line_amount, "0.00");

  const storeMismatch = await services.generateShopkeeperOrderInvoice({
    client,
    orderId: "ord-48",
    expectedStoreId: "store-other",
  });
  assert.equal(storeMismatch.status, "unavailable");
  assert.equal(storeMismatch.errorKind, "invalid_response");

  mode = "already_invoiced";
  const dupRes = await services.generateShopkeeperOrderInvoice({
    client,
    orderId: "ord-48",
  });
  assert.deepEqual(dupRes, {
    status: "rejected",
    reason: "conflict",
    errorCode: "ORDER_ALREADY_INVOICED",
    message: "An invoice has already been generated for this order.",
    requestId: null,
  });

  mode = "incomplete";
  const incRes = await services.generateShopkeeperOrderInvoice({
    client,
    orderId: "ord-48",
  });
  assert.deepEqual(incRes, {
    status: "rejected",
    reason: "validation",
    errorCode: "INCOMPLETE_BILL_PRICING",
    message: "Enter manual amounts for all billable items.",
    requestId: null,
  });

  mode = "ok";
  const getRes = await services.loadShopkeeperOrderInvoice({
    client,
    orderId: "ord-48",
    expectedStoreId: "store-1",
  });
  assert.equal(lastMethod, "GET");
  assert.equal(getRes.status, "ready");
  assert.equal(getRes.invoice.invoice_number, "INV-000001");

  mode = "not_found";
  const get404 = await services.loadShopkeeperOrderInvoice({
    client,
    orderId: "ord-48",
  });
  assert.equal(get404.status, "not_found");
});

test("ShopkeeperOrderDetailsScreen handles invoice eligibility, confirmation, duplicate-tap lock, issued read-only state, and Hindi", async () => {
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_INV_HOOKS__ = runtime;
  setLanguage("en");

  const orderBase = {
    order_id: "ord-48",
    order_number: "ORD-000048",
    store_id: "store-1",
    created_at: "2026-12-12T10:00:00+00:00",
    is_cancelled: false,
    has_invoice: false,
    item_count: 2,
    customer: {
      customer_id: "cust-1",
      display_name: "Asha Devi",
      mobile_number: "+919811112222",
      is_walkin_cash_generic: false,
      is_customer_available: true,
    },
    items: [
      {
        order_item_id: "item-1",
        item_type: "CATALOG",
        product_id: "prod-1",
        item_name_en: "Chakki Atta",
        item_name_hi: "चक्की आटा",
        requested_qty: "5",
        requested_unit: "kg",
        is_quantity_specified: true,
        is_available: true,
        fulfilled_qty: "3.5",
        fulfilled_unit: "kg",
        manual_line_amount: "162.55",
        notes: null,
      },
      {
        order_item_id: "item-2",
        item_type: "CUSTOM_REQUEST",
        product_id: null,
        item_name_en: "Free Dhaniya",
        item_name_hi: null,
        requested_qty: "1",
        requested_unit: "bundle",
        is_quantity_specified: true,
        is_available: true,
        fulfilled_qty: "1",
        fulfilled_unit: "bundle",
        manual_line_amount: "0.00",
        notes: null,
      },
    ],
  };

  // Ineligible bill summary hides Generate Final Invoice button.
  const ineligibleTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, {
      navigation: { goBack: () => {}, canGoBack: () => true },
      route: {
        key: "ord-48-inelig",
        name: "ShopkeeperOrderDetails",
        params: { orderId: "ord-48", orderNumber: "ORD-000048", expectedStoreId: "store-1" },
      },
      initialState: { status: "ready", requestId: "req-1", order: orderBase },
      initialBillSummary: {
        status: "ready",
        requestId: "req-bs-0",
        summary: {
          order_id: "ord-48",
          order_number: "ORD-000048",
          store_id: "store-1",
          currency: "INR",
          is_cancelled: false,
          has_invoice: false,
          total_item_count: 2,
          eligible_item_count: 2,
          priced_item_count: 1,
          pending_price_item_count: 1,
          unfulfilled_item_count: 0,
          unavailable_item_count: 0,
          is_pricing_complete: false,
          is_ready_for_billing: false,
          pricing_status: "INCOMPLETE_PRICES",
          subtotal: "162.55",
          billable_items: [],
          missing_price_items: [],
          unfulfilled_items: [],
        },
      },
    }),
    createKeyedHookRuntime(),
    "inv-inelig",
  );
  assert.equal(collectTexts(ineligibleTree).join(" ").includes("Generate Final Invoice"), false);

  let isIssued = false;
  let generateCalls = 0;
  let resolveDeferredGenerate;

  const props = {
    navigation: { goBack: () => {}, canGoBack: () => true },
    route: {
      key: "ord-48",
      name: "ShopkeeperOrderDetails",
      params: { orderId: "ord-48", orderNumber: "ORD-000048", expectedStoreId: "store-1" },
    },
    initialState: { status: "ready", requestId: "req-48", order: orderBase },
    initialBillSummary: {
      status: "ready",
      requestId: "req-bs-48",
      summary: {
        order_id: "ord-48",
        order_number: "ORD-000048",
        store_id: "store-1",
        currency: "INR",
        is_cancelled: false,
        has_invoice: false,
        total_item_count: 2,
        eligible_item_count: 2,
        priced_item_count: 2,
        pending_price_item_count: 0,
        unfulfilled_item_count: 0,
        unavailable_item_count: 0,
        is_pricing_complete: true,
        is_ready_for_billing: true,
        pricing_status: "COMPLETE",
        subtotal: "162.55",
        billable_items: [],
        missing_price_items: [],
        unfulfilled_items: [],
      },
    },
    loadBillSummary: async () => ({
      status: "ready",
      requestId: "req-bs-after",
      summary: {
        order_id: "ord-48",
        order_number: "ORD-000048",
        store_id: "store-1",
        currency: "INR",
        is_cancelled: false,
        has_invoice: isIssued,
        total_item_count: 2,
        eligible_item_count: 2,
        priced_item_count: 2,
        pending_price_item_count: 0,
        unfulfilled_item_count: 0,
        unavailable_item_count: 0,
        is_pricing_complete: true,
        is_ready_for_billing: !isIssued,
        pricing_status: "COMPLETE",
        subtotal: "162.55",
        billable_items: [],
        missing_price_items: [],
        unfulfilled_items: [],
      },
    }),
    generateOrderInvoice: async () => {
      generateCalls += 1;
      await new Promise((resolve) => {
        resolveDeferredGenerate = resolve;
      });
      isIssued = true;
      return {
        status: "generated",
        requestId: "req-gen-1",
        invoice: {
          ...SAMPLE_INVOICE,
          items: SAMPLE_INVOICE.items.map((it) => ({
            ...it,
            fulfilled_qty: it.fulfilled_qty === "3.500" ? "3.5" : "1",
          })),
        },
      };
    },
  };

  let tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "inv");
  const genBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Generate Final Invoice"),
  )[0];
  assert.ok(genBtn);
  genBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "inv");

  const confirmText = collectTexts(tree).join(" ");
  assert.equal(confirmText.includes("Confirm Final Invoice"), true);
  assert.equal(confirmText.includes("Final Invoice Total: ₹162.55 (2 billable item(s))"), true);

  const confirmBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Confirm & Issue Invoice"),
  )[0];
  assert.ok(confirmBtn);

  // Trigger rapid double tap: in-flight ref prevents duplicate API calls!
  const firstPromise = confirmBtn.props.onPress();
  const secondPromise = confirmBtn.props.onPress();
  assert.equal(generateCalls, 1);

  resolveDeferredGenerate();
  await Promise.all([firstPromise, secondPromise]);

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "inv");
  const issuedTexts = collectTexts(tree).join(" ");
  assert.equal(issuedTexts.includes("Final Invoice"), true);
  assert.equal(issuedTexts.includes("INVOICE ISSUED • READ-ONLY"), true);
  assert.equal(issuedTexts.includes("INV-000001"), true);
  assert.equal(issuedTexts.includes("₹162.55"), true);
  assert.equal(issuedTexts.includes("₹0.00"), true);
  // Locked state removes Review, Edit Amount, and Generate Invoice buttons, and keeps WhatsApp/payment UI absent.
  assert.equal(issuedTexts.includes("Review Qty / Availability"), false);
  assert.equal(issuedTexts.includes("Edit Amount"), false);
  assert.equal(issuedTexts.includes("Generate Final Invoice"), false);
  assert.equal(issuedTexts.includes("Share on WhatsApp"), false);
  assert.equal(issuedTexts.includes("Record Payment"), false);

  // Hindi UI check
  setLanguage("hi");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "inv");
  const hiTexts = collectTexts(tree).join(" ");
  assert.equal(hiTexts.includes("अंतिम इनवॉइस"), true);
  assert.equal(hiTexts.includes("इनवॉइस जारी • केवल देखने हेतु"), true);
  assert.equal(hiTexts.includes("चक्की आटा"), true);
  assert.equal(hiTexts.includes("INV-000001"), true);

  delete globalThis.__SK_INV_HOOKS__;
  delete globalThis.__SK_INV_LANG_CTX__;
});
