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
          "export function useState(initial) { return globalThis.__SK_BS_HOOKS__ ? globalThis.__SK_BS_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_BS_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_BS_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_BS_HOOKS__?.useEffect) return globalThis.__SK_BS_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_BS_HOOKS__?.useRef ? globalThis.__SK_BS_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_BS_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_BS_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_BS_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_BS_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_BS_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_BS_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_BS_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_BS_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_BS_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_BS_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_BS_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_BS_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_BS_RN__ = rnStub;
globalThis.__SK_BS_SAFE_AREA__ = safeAreaStub;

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
  globalThis.__SK_BS_LANG_CTX__ = {
    language,
    isHydrated: true,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

test("loadShopkeeperOrderBillSummary sanitizes server totals, zero/null subtotals, store mismatch, and 404/network errors", async () => {
  assert.equal(services.formatInrCurrency("162.5"), "₹162.50");
  assert.equal(services.formatInrCurrency("0"), "₹0.00");
  assert.equal(services.formatInrCurrency(null), null);

  const missingToken = await services.loadShopkeeperOrderBillSummary({
    orderId: "ord-47",
    tokenProvider: services.createNullTokenProvider(),
  });
  assert.equal(missingToken.status, "unauthenticated");

  let mode = "incomplete";
  let capturedUrl = "";
  const client = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async (url) => {
      capturedUrl = url;
      if (mode === "not_found") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Order was not found.",
            error: { code: "ORDER_NOT_FOUND" },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      if (mode === "server_error") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Unable to calculate bill summary.",
            error: { code: "INTERNAL_ERROR" },
          }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          message: "Order bill summary calculated successfully.",
          data: {
            order_id: "ord-47",
            order_number: "ORD-000047",
            store_id: "store-1",
            currency: "INR",
            is_cancelled: false,
            has_invoice: false,
            total_item_count: 3,
            eligible_item_count: 2,
            priced_item_count: mode === "zero_unpriced" ? 0 : 1,
            pending_price_item_count: mode === "zero_unpriced" ? 2 : 1,
            unfulfilled_item_count: 0,
            unavailable_item_count: 1,
            is_pricing_complete: false,
            is_ready_for_billing: false,
            pricing_status: "INCOMPLETE_PRICES",
            subtotal: mode === "zero_unpriced" ? null : "162.50",
            billable_items:
              mode === "zero_unpriced"
                ? []
                : [
                    {
                      order_item_id: "item-1",
                      item_type: "CATALOG",
                      item_name_en: "Chakki Atta",
                      item_name_hi: "चक्की आटा",
                      fulfilled_qty: "3.500",
                      fulfilled_unit: "kg",
                      manual_line_amount: "162.5",
                    },
                  ],
            missing_price_items: [
              {
                order_item_id: "item-2",
                item_type: "CUSTOM_REQUEST",
                item_name_en: "Fresh Paneer",
                item_name_hi: null,
                fulfilled_qty: "250.000",
                fulfilled_unit: "gram",
              },
            ],
            unfulfilled_items: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const partial = await services.loadShopkeeperOrderBillSummary({
    client,
    orderId: "ord-47",
    expectedStoreId: "store-1",
  });
  assert.equal(capturedUrl.endsWith("/shopkeeper/orders/ord-47/bill-summary"), true);
  assert.equal(partial.status, "ready");
  assert.equal(partial.summary.subtotal, "162.50");
  assert.equal(partial.summary.billable_items[0].fulfilled_qty, "3.5");
  assert.equal(partial.summary.missing_price_items[0].item_name_en, "Fresh Paneer");

  mode = "zero_unpriced";
  const unpriced = await services.loadShopkeeperOrderBillSummary({
    client,
    orderId: "ord-47",
    expectedStoreId: "store-1",
  });
  assert.equal(unpriced.status, "ready");
  assert.equal(unpriced.summary.subtotal, null);

  const mismatch = await services.loadShopkeeperOrderBillSummary({
    client,
    orderId: "ord-47",
    expectedStoreId: "store-other",
  });
  assert.equal(mismatch.status, "unavailable");
  assert.equal(mismatch.errorKind, "invalid_response");

  mode = "not_found";
  const notFound = await services.loadShopkeeperOrderBillSummary({
    client,
    orderId: "ord-missing",
  });
  assert.equal(notFound.status, "not_found");

  mode = "server_error";
  const unavailable = await services.loadShopkeeperOrderBillSummary({
    client,
    orderId: "ord-47",
  });
  assert.equal(unavailable.status, "unavailable");
});

test("ShopkeeperOrderDetailsScreen displays bill subtotal, incomplete pricing, refreshes on edits/reviews, supports retry, and renders Hindi", async () => {
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_BS_HOOKS__ = runtime;
  setLanguage("en");

  const orderData = {
    order_id: "ord-47",
    order_number: "ORD-000047",
    store_id: "store-1",
    created_at: "2026-12-12T10:00:00+00:00",
    is_cancelled: false,
    has_invoice: false,
    item_count: 3,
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
        item_name_en: "Fresh Paneer",
        item_name_hi: null,
        requested_qty: "250",
        requested_unit: "gram",
        is_quantity_specified: true,
        is_available: true,
        fulfilled_qty: "250",
        fulfilled_unit: "gram",
        manual_line_amount: null,
        notes: null,
      },
      {
        order_item_id: "item-3",
        item_type: "CUSTOM_REQUEST",
        product_id: null,
        item_name_en: "Organic Gur",
        item_name_hi: null,
        requested_qty: "1",
        requested_unit: "kg",
        is_quantity_specified: true,
        is_available: false,
        fulfilled_qty: null,
        fulfilled_unit: null,
        manual_line_amount: null,
        notes: null,
      },
    ],
  };

  let currentPhase = "incomplete";
  let billSummaryCalls = 0;

  const props = {
    navigation: { goBack: () => {}, canGoBack: () => true },
    route: {
      key: "ord-47",
      name: "ShopkeeperOrderDetails",
      params: { orderId: "ord-47", orderNumber: "ORD-000047", expectedStoreId: "store-1" },
    },
    initialState: {
      status: "ready",
      requestId: "req-47",
      order: orderData,
    },
    initialBillSummary: {
      status: "ready",
      requestId: "req-bs-1",
      summary: {
        order_id: "ord-47",
        order_number: "ORD-000047",
        store_id: "store-1",
        currency: "INR",
        is_cancelled: false,
        has_invoice: false,
        total_item_count: 3,
        eligible_item_count: 2,
        priced_item_count: 1,
        pending_price_item_count: 1,
        unfulfilled_item_count: 0,
        unavailable_item_count: 1,
        is_pricing_complete: false,
        is_ready_for_billing: false,
        pricing_status: "INCOMPLETE_PRICES",
        subtotal: "162.55",
        billable_items: [
          {
            order_item_id: "item-1",
            item_type: "CATALOG",
            item_name_en: "Chakki Atta",
            item_name_hi: "चक्की आटा",
            fulfilled_qty: "3.5",
            fulfilled_unit: "kg",
            manual_line_amount: "162.55",
          },
        ],
        missing_price_items: [
          {
            order_item_id: "item-2",
            item_type: "CUSTOM_REQUEST",
            item_name_en: "Fresh Paneer",
            item_name_hi: null,
            fulfilled_qty: "250",
            fulfilled_unit: "gram",
          },
        ],
        unfulfilled_items: [],
      },
    },
    loadBillSummary: async () => {
      billSummaryCalls += 1;
      if (currentPhase === "error") {
        return {
          status: "unavailable",
          errorKind: "server",
          message: "Summary backend unavailable",
          requestId: "req-err",
        };
      }
      return {
        status: "ready",
        requestId: "req-bs-complete",
        summary: {
          order_id: "ord-47",
          order_number: "ORD-000047",
          store_id: "store-1",
          currency: "INR",
          is_cancelled: false,
          has_invoice: false,
          total_item_count: 3,
          eligible_item_count: 2,
          priced_item_count: 2,
          pending_price_item_count: 0,
          unfulfilled_item_count: 0,
          unavailable_item_count: 1,
          is_pricing_complete: true,
          is_ready_for_billing: true,
          pricing_status: "COMPLETE",
          subtotal: "250.00",
          billable_items: [],
          missing_price_items: [],
          unfulfilled_items: [],
        },
      };
    },
    saveManualPrices: async () => {
      currentPhase = "complete";
      return {
        status: "saved",
        requestId: "req-mp",
        order: {
          ...orderData,
          items: orderData.items.map((it) =>
            it.order_item_id === "item-2" ? { ...it, manual_line_amount: "87.45" } : it,
          ),
        },
      };
    },
    saveOrderReview: async () => ({
      status: "saved",
      requestId: "req-rev",
      order: orderData,
    }),
  };

  let tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");
  const initialTexts = collectTexts(tree).join(" ");
  assert.equal(initialTexts.includes("Bill Summary (Auto-Calculated)"), true);
  assert.equal(initialTexts.includes("PRICING INCOMPLETE"), true);
  assert.equal(initialTexts.includes("₹162.55"), true);
  assert.equal(initialTexts.includes("Eligible: 2 • Priced: 1 • Pending Price: 1"), true);
  assert.equal(initialTexts.includes("Unavailable items excluded: 1"), true);
  assert.equal(initialTexts.includes("Fresh Paneer (250 gram)"), true);
  // Ensure no misleading final invoice generation or payment actions exist.
  assert.equal(initialTexts.includes("Generate Invoice"), false);
  assert.equal(initialTexts.includes("Record Payment"), false);

  // Enter Amount for Fresh Paneer -> saves and automatically recalculates Bill Summary to ₹250.00.
  const enterBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Enter Amount"),
  )[0];
  assert.ok(enterBtn);
  enterBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");

  const input = collectNodes(tree, (n) => n.type === "TextInput")[0];
  input.props.onChangeText("87.45");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");

  const saveBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Amount"),
  )[0];
  await saveBtn.props.onPress();
  assert.equal(billSummaryCalls, 1);

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");
  const updatedTexts = collectTexts(tree).join(" ");
  assert.equal(updatedTexts.includes("PRICING COMPLETE"), true);
  assert.equal(updatedTexts.includes("₹250.00"), true);

  // Triggering a review also refreshes bill summary cleanly.
  const reviewBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Review Qty / Availability"),
  )[0];
  reviewBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");
  const saveRevBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Review"),
  )[0];
  await saveRevBtn.props.onPress();
  assert.equal(billSummaryCalls, 2);

  // Test error + retry flow inside Bill Summary card.
  currentPhase = "error";
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");
  const recalcBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Recalculate Summary"),
  )[0];
  await recalcBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");
  assert.equal(
    collectTexts(tree).join(" ").includes("Unable to Calculate Bill Summary"),
    true,
  );

  currentPhase = "complete";
  const retryBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Retry"),
  )[0];
  await retryBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");
  assert.equal(collectTexts(tree).join(" ").includes("₹250.00"), true);

  // Hindi UI check
  setLanguage("hi");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "bs");
  const hiTexts = collectTexts(tree).join(" ");
  assert.equal(hiTexts.includes("बिल सारांश (स्वचालित योग)"), true);
  assert.equal(hiTexts.includes("कीमतें पूर्ण"), true);
  assert.equal(hiTexts.includes("₹250.00"), true);

  delete globalThis.__SK_BS_HOOKS__;
  delete globalThis.__SK_BS_LANG_CTX__;
});
