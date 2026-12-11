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
          "export function useState(initial) { return globalThis.__SK_MP_HOOKS__ ? globalThis.__SK_MP_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_MP_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_MP_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_MP_HOOKS__?.useEffect) return globalThis.__SK_MP_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_MP_HOOKS__?.useRef ? globalThis.__SK_MP_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_MP_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_MP_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_MP_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_MP_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_MP_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_MP_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_MP_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_MP_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_MP_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_MP_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_MP_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_MP_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_MP_RN__ = rnStub;
globalThis.__SK_MP_SAFE_AREA__ = safeAreaStub;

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
  globalThis.__SK_MP_LANG_CTX__ = {
    language,
    isHydrated: true,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

test("validateManualLineAmountInput, eligibility helpers, and saveShopkeeperOrderManualPrices contract", async () => {
  assert.deepEqual(services.validateManualLineAmountInput(""), {
    valid: false,
    errorKey: "shopkeeperOrderDetails.manualPrice.errors.required",
  });
  assert.deepEqual(services.validateManualLineAmountInput("  -5 "), {
    valid: false,
    errorKey: "shopkeeperOrderDetails.manualPrice.errors.negative",
  });
  assert.deepEqual(services.validateManualLineAmountInput("12.345"), {
    valid: false,
    errorKey: "shopkeeperOrderDetails.manualPrice.errors.tooManyDecimals",
  });
  assert.deepEqual(services.validateManualLineAmountInput("abc"), {
    valid: false,
    errorKey: "shopkeeperOrderDetails.manualPrice.errors.invalid",
  });
  assert.deepEqual(services.validateManualLineAmountInput("99999999999"), {
    valid: false,
    errorKey: "shopkeeperOrderDetails.manualPrice.errors.tooLarge",
  });
  assert.deepEqual(services.validateManualLineAmountInput("180"), {
    valid: true,
    value: "180.00",
  });
  assert.deepEqual(services.validateManualLineAmountInput("0"), {
    valid: true,
    value: "0.00",
  });
  assert.deepEqual(services.validateManualLineAmountInput("240.5"), {
    valid: true,
    value: "240.50",
  });

  const sampleItems = [
    {
      order_item_id: "item-1",
      item_type: "CATALOG",
      product_id: "prod-1",
      item_name_en: "Atta",
      item_name_hi: "आटा",
      requested_qty: "5",
      requested_unit: "kg",
      is_quantity_specified: true,
      is_available: true,
      fulfilled_qty: "4",
      fulfilled_unit: "kg",
      manual_line_amount: "180.00",
      notes: null,
    },
    {
      order_item_id: "item-2",
      item_type: "CUSTOM_REQUEST",
      product_id: null,
      item_name_en: "Paneer",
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
      item_name_en: "Gur",
      item_name_hi: null,
      requested_qty: "1",
      requested_unit: "kg",
      is_quantity_specified: true,
      is_available: true,
      fulfilled_qty: null,
      fulfilled_unit: null,
      manual_line_amount: null,
      notes: null,
    },
    {
      order_item_id: "item-4",
      item_type: "CUSTOM_REQUEST",
      product_id: null,
      item_name_en: "Masala",
      item_name_hi: null,
      requested_qty: "1",
      requested_unit: "packet",
      is_quantity_specified: true,
      is_available: false,
      fulfilled_qty: null,
      fulfilled_unit: null,
      manual_line_amount: null,
      notes: null,
    },
  ];

  assert.equal(services.isOrderItemEligibleForManualPrice(sampleItems[0]), true);
  assert.equal(services.isOrderItemEligibleForManualPrice(sampleItems[1]), true);
  assert.equal(services.isOrderItemEligibleForManualPrice(sampleItems[2]), false);
  assert.equal(services.isOrderItemEligibleForManualPrice(sampleItems[3]), false);
  assert.deepEqual(services.countManualPriceProgress(sampleItems), {
    eligibleCount: 2,
    pricedCount: 1,
    pendingCount: 1,
  });

  const missingToken = await services.saveShopkeeperOrderManualPrices({
    orderId: "ord-46",
    items: [{ order_item_id: "item-2", manual_line_amount: "95.00" }],
    tokenProvider: services.createNullTokenProvider(),
  });
  assert.equal(missingToken.status, "unauthenticated");

  let capturedPath = "";
  let capturedMethod = "";
  let mode = "ok";

  const client = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async (url, init) => {
      capturedPath = url;
      capturedMethod = init?.method ?? "";
      if (mode === "conflict") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Invoiced orders cannot have manual line prices modified.",
            error: { code: "ORDER_ALREADY_INVOICED" },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }
      if (mode === "validation") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Unavailable order items cannot receive a billable manual amount.",
            error: { code: "ITEM_UNAVAILABLE_FOR_PRICING" },
          }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          message: "Order manual line prices saved successfully.",
          data: {
            order_id: "ord-46",
            order_number: "ORD-000046",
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
                ...sampleItems[0],
                internal_reference_price: "45.00",
              },
              {
                ...sampleItems[3],
                manual_line_amount: "99.00",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const saved = await services.saveShopkeeperOrderManualPrices({
    client,
    orderId: "ord-46",
    expectedStoreId: "store-1",
    items: [{ order_item_id: "item-1", manual_line_amount: "180.00" }],
  });
  assert.equal(capturedMethod, "PATCH");
  assert.equal(
    capturedPath.endsWith("/shopkeeper/orders/ord-46/manual-prices"),
    true,
  );
  assert.equal(saved.status, "saved");
  assert.equal(saved.order.items[0].manual_line_amount, "180.00");
  assert.equal("internal_reference_price" in saved.order.items[0], false);
  // Sanitizer never trusts a manual_line_amount attached to an unavailable item.
  assert.equal(saved.order.items[1].manual_line_amount, null);

  mode = "validation";
  const rejected422 = await services.saveShopkeeperOrderManualPrices({
    client,
    orderId: "ord-46",
    items: [{ order_item_id: "item-4", manual_line_amount: "50.00" }],
  });
  assert.deepEqual(rejected422, {
    status: "rejected",
    reason: "validation",
    message: "Unavailable order items cannot receive a billable manual amount.",
    requestId: null,
  });

  mode = "conflict";
  const conflict409 = await services.saveShopkeeperOrderManualPrices({
    client,
    orderId: "ord-46",
    items: [{ order_item_id: "item-1", manual_line_amount: "180.00" }],
  });
  assert.deepEqual(conflict409, {
    status: "rejected",
    reason: "conflict",
    message: "Invoiced orders cannot have manual line prices modified.",
    requestId: null,
  });
});

test("ShopkeeperOrderDetailsScreen supports manual amount entry, edit, clear, saved vs pending distinction, and Hindi", async () => {
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_MP_HOOKS__ = runtime;
  setLanguage("en");

  const orderState = {
    status: "ready",
    requestId: "req-46",
    order: {
      order_id: "ord-46",
      order_number: "ORD-000046",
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
          manual_line_amount: null,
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
          manual_line_amount: "95.00",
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
    },
  };

  const savedCalls = [];
  const props = {
    navigation: { goBack: () => {}, canGoBack: () => true },
    route: {
      key: "ord-46",
      name: "ShopkeeperOrderDetails",
      params: { orderId: "ord-46", orderNumber: "ORD-000046", expectedStoreId: "store-1" },
    },
    initialState: orderState,
    saveManualPrices: async (opts) => {
      savedCalls.push(opts);
      const nextItems = opts.items;
      return {
        status: "saved",
        requestId: "req-mp-ok",
        order: {
          ...orderState.order,
          items: orderState.order.items.map((entry) => {
            const match = nextItems.find((u) => u.order_item_id === entry.order_item_id);
            return match ? { ...entry, manual_line_amount: match.manual_line_amount } : entry;
          }),
        },
      };
    },
  };

  let tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "mp");
  const initialTexts = collectTexts(tree).join(" ");
  assert.equal(initialTexts.includes("1 / 2 PRICED"), true);
  assert.equal(initialTexts.includes("PRICE PENDING"), true);
  assert.equal(initialTexts.includes("PRICE SAVED"), true);
  assert.equal(initialTexts.includes("₹95.00"), true);
  assert.equal(initialTexts.includes("NOT BILLABLE"), true);
  assert.equal(initialTexts.includes("3.5 kg"), true);

  // Open manual price form for Chakki Atta ("Enter Amount")
  const enterBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Enter Amount"),
  )[0];
  assert.ok(enterBtn);
  enterBtn.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "mp");

  const inputs = collectNodes(tree, (n) => n.type === "TextInput");
  assert.equal(inputs.length, 1);

  // Reject invalid negative entry cleanly on client before API call.
  inputs[0].props.onChangeText("-15");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "mp");
  const saveBtn1 = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Amount"),
  )[0];
  assert.ok(saveBtn1);
  await saveBtn1.props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "mp");
  assert.equal(savedCalls.length, 0);
  assert.equal(collectTexts(tree).join(" ").includes("cannot be negative"), true);

  // Enter valid amount "240.5" -> formatted to "240.50" and persisted cleanly.
  const inputs2 = collectNodes(tree, (n) => n.type === "TextInput");
  inputs2[0].props.onChangeText("240.5");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "mp");
  const saveBtn2 = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Amount"),
  )[0];
  await saveBtn2.props.onPress();
  assert.equal(savedCalls.length, 1);
  assert.deepEqual(savedCalls[0].items, [
    { order_item_id: "item-1", manual_line_amount: "240.50" },
  ]);

  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "mp");
  const afterSaveTexts = collectTexts(tree).join(" ");
  assert.equal(afterSaveTexts.includes("2 / 2 PRICED"), true);
  assert.equal(afterSaveTexts.includes("₹240.50"), true);
  assert.equal(afterSaveTexts.includes("Saved manual amount ₹240.50 for Chakki Atta."), true);

  // Edit existing amount & Clear Amount resets back to pending cleanly.
  const editBtns = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Edit Amount"),
  );
  assert.equal(editBtns.length, 2);
  editBtns[1].props.onPress();
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "mp");
  const clearBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Clear Amount"),
  )[0];
  assert.ok(clearBtn);
  await clearBtn.props.onPress();
  assert.equal(savedCalls.length, 2);
  assert.deepEqual(savedCalls[1].items, [
    { order_item_id: "item-2", manual_line_amount: null },
  ]);

  // Hindi rendering check
  setLanguage("hi");
  tree = renderTree(React.createElement(ShopkeeperOrderDetailsScreen, props), runtime, "mp");
  const hiTexts = collectTexts(tree).join(" ");
  assert.equal(hiTexts.includes("मैनुअल पंक्ति राशि"), true);
  assert.equal(hiTexts.includes("चक्की आटा"), true);

  delete globalThis.__SK_MP_HOOKS__;
  delete globalThis.__SK_MP_LANG_CTX__;
});
