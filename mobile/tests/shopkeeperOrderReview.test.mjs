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
          "export function useState(initial) { return globalThis.__SK_REV_HOOKS__ ? globalThis.__SK_REV_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_REV_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_REV_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_REV_HOOKS__?.useEffect) return globalThis.__SK_REV_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_REV_HOOKS__?.useRef ? globalThis.__SK_REV_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_REV_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_REV_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_REV_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_REV_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_REV_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_REV_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_REV_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_REV_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_REV_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_REV_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_REV_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_REV_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_REV_RN__ = rnStub;
globalThis.__SK_REV_SAFE_AREA__ = safeAreaStub;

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
  globalThis.__SK_REV_LANG_CTX__ = {
    language,
    isHydrated: true,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

const BASE_ORDER_DETAIL = {
  order_id: "ord-45",
  order_number: "ORD-000045",
  store_id: "store-1",
  created_at: "2026-12-12T08:15:00+00:00",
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
      order_item_id: "item-cat-1",
      item_type: "CATALOG",
      product_id: "prod-1",
      item_name_en: "Chakki Atta",
      item_name_hi: "चक्की आटा",
      requested_qty: "5.000",
      requested_unit: "kg",
      is_quantity_specified: true,
      is_available: true,
      fulfilled_qty: null,
      fulfilled_unit: null,
      notes: null,
    },
    {
      order_item_id: "item-custom-1",
      item_type: "CUSTOM_REQUEST",
      product_id: null,
      item_name_en: "Loose Haldi",
      item_name_hi: null,
      requested_qty: "1.000",
      requested_unit: "unspecified",
      is_quantity_specified: false,
      is_available: true,
      fulfilled_qty: null,
      fulfilled_unit: null,
      notes: "Small pouch",
    },
  ],
};

test("validateOrderItemReviewInput and saveShopkeeperOrderItemReviews enforce validation and store isolation", async () => {
  assert.deepEqual(
    services.validateOrderItemReviewInput({
      isAvailable: false,
      fulfilledQtyText: "5",
      fulfilledUnitText: "kg",
    }),
    {
      valid: true,
      value: { is_available: false, fulfilled_qty: null, fulfilled_unit: null },
    },
  );
  assert.deepEqual(
    services.validateOrderItemReviewInput({
      isAvailable: true,
      fulfilledQtyText: "3.500",
      fulfilledUnitText: "kg",
    }),
    {
      valid: true,
      value: { is_available: true, fulfilled_qty: "3.5", fulfilled_unit: "kg" },
    },
  );
  assert.equal(
    services.validateOrderItemReviewInput({
      isAvailable: true,
      fulfilledQtyText: "0",
      fulfilledUnitText: "kg",
    }).valid,
    false,
  );
  assert.equal(
    services.validateOrderItemReviewInput({
      isAvailable: true,
      fulfilledQtyText: "2",
      fulfilledUnitText: "unspecified",
    }).valid,
    false,
  );

  const apiClient = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async (url, init) => {
      assert.equal(url.endsWith("/shopkeeper/orders/ord-45/review"), true);
      assert.equal(init?.method, "PATCH");
      return new Response(
        JSON.stringify({
          success: true,
          message: "Saved",
          data: {
            ...BASE_ORDER_DETAIL,
            items: [
              {
                ...BASE_ORDER_DETAIL.items[0],
                fulfilled_qty: "3.500",
                fulfilled_unit: "kg",
              },
              {
                ...BASE_ORDER_DETAIL.items[1],
                is_available: false,
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const saveRes = await services.saveShopkeeperOrderItemReviews({
    client: apiClient,
    orderId: "ord-45",
    expectedStoreId: "store-1",
    items: [
      {
        order_item_id: "item-cat-1",
        is_available: true,
        fulfilled_qty: "3.5",
        fulfilled_unit: "kg",
      },
    ],
  });
  assert.equal(saveRes.status, "saved");
  assert.equal(saveRes.order.items[0].requested_qty, "5");
  assert.equal(saveRes.order.items[0].fulfilled_qty, "3.5");
  assert.equal(saveRes.order.items[1].is_available, false);

  const mismatchRes = await services.saveShopkeeperOrderItemReviews({
    client: apiClient,
    orderId: "ord-45",
    expectedStoreId: "store-other",
    items: [
      {
        order_item_id: "item-cat-1",
        is_available: true,
        fulfilled_qty: "3.5",
        fulfilled_unit: "kg",
      },
    ],
  });
  assert.equal(mismatchRes.status, "unavailable");
  assert.equal(mismatchRes.errorKind, "invalid_response");
});

test("ShopkeeperOrderDetailsScreen supports quantity adjustment, unavailable marking, validation, and EN/HI UI", async () => {
  setLanguage("en");
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_REV_HOOKS__ = runtime;

  let saveCalls = 0;
  const props = {
    navigation: { canGoBack: () => true, goBack() {} },
    route: {
      key: "ord-45-route",
      name: "ShopkeeperOrderDetails",
      params: {
        orderId: "ord-45",
        orderNumber: "ORD-000045",
        expectedStoreId: "store-1",
      },
    },
    initialState: {
      status: "ready",
      order: services.sanitizeShopkeeperOrderDetail(BASE_ORDER_DETAIL),
      requestId: "req-1",
    },
    saveOrderReview: async ({ items }) => {
      saveCalls += 1;
      const update = items[0];
      const nextItems = BASE_ORDER_DETAIL.items.map((it) =>
        it.order_item_id === update.order_item_id
          ? {
              ...it,
              is_available: update.is_available,
              fulfilled_qty: update.fulfilled_qty,
              fulfilled_unit: update.fulfilled_unit,
            }
          : it,
      );
      return {
        status: "saved",
        order: services.sanitizeShopkeeperOrderDetail({
          ...BASE_ORDER_DETAIL,
          items: nextItems,
        }),
        requestId: "req-save",
      };
    },
  };

  let tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  let text = collectTexts(tree).join(" | ");
  assert.equal(text.includes("5 kg"), true);
  assert.equal(text.includes("Not reviewed yet"), true);
  assert.equal(text.includes("₹"), false);

  // Open Review on Chakki Atta
  const reviewBtn = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Review quantity and availability for Chakki Atta",
  )[0];
  reviewBtn.props.onPress();
  tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );

  // Set invalid qty 0 -> blocks API call cleanly
  let qtyInput = collectNodes(
    tree,
    (n) => n.type === "TextInput" && n.props?.placeholder === "e.g., 3 or 0.5",
  )[0];
  qtyInput.props.onChangeText("0");
  tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  const saveInvalidBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Review"),
  )[0];
  await saveInvalidBtn.props.onPress();
  assert.equal(saveCalls, 0);

  tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  assert.equal(
    collectTexts(tree).join(" ").includes("Enter a number greater than 0"),
    true,
  );

  // Adjust fulfilled qty to 3.5 -> original requested 5 kg stays preserved alongside 3.5 kg fulfilled
  qtyInput = collectNodes(
    tree,
    (n) => n.type === "TextInput" && n.props?.placeholder === "e.g., 3 or 0.5",
  )[0];
  qtyInput.props.onChangeText("3.5");
  tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  const saveValidBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Review"),
  )[0];
  await saveValidBtn.props.onPress();
  assert.equal(saveCalls, 1);

  tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  text = collectTexts(tree).join(" | ");
  assert.equal(text.includes("5 kg"), true);
  assert.equal(text.includes("3.5 kg"), true);
  assert.equal(
    text.includes("Saved quantity & availability review for Chakki Atta."),
    true,
  );

  // Mark Loose Haldi custom request unavailable
  const reviewCustomBtn = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Review quantity and availability for Loose Haldi",
  )[0];
  reviewCustomBtn.props.onPress();
  tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  const markUnavailBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Mark Unavailable"),
  )[0];
  markUnavailBtn.props.onPress();
  tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  const saveUnavailBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Review"),
  )[0];
  await saveUnavailBtn.props.onPress();

  tree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  text = collectTexts(tree).join(" | ");
  assert.equal(text.includes("UNAVAILABLE"), true);
  assert.equal(text.includes("Marked unavailable"), true);

  // Switch to Hindi and check translations + key parity
  setLanguage("hi");
  const hiTree = renderTree(
    React.createElement(ShopkeeperOrderDetailsScreen, props),
    runtime,
    "rev-screen",
  );
  const hiText = collectTexts(hiTree).join(" | ");
  assert.equal(hiText.includes("पूरी की गई मात्रा"), true);
  assert.equal(hiText.includes("अनुपलब्ध चिह्नित"), true);

  const assertNonEmptyParity = (enNode, hiNode) => {
    for (const key of Object.keys(enNode)) {
      const enVal = enNode[key];
      const hiVal = hiNode[key];
      if (typeof enVal === "string") {
        assert.ok(enVal.trim().length > 0);
        assert.ok(typeof hiVal === "string" && hiVal.trim().length > 0);
      } else {
        assertNonEmptyParity(enVal, hiVal);
      }
    }
  };
  assertNonEmptyParity(
    localization.enTranslations.shopkeeperOrderDetails.review,
    localization.hiTranslations.shopkeeperOrderDetails.review,
  );

  delete globalThis.__SK_REV_HOOKS__;
  delete globalThis.__SK_REV_LANG_CTX__;
});
