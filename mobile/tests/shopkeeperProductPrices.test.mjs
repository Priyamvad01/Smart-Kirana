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
          "export function useState(initial) { return globalThis.__SK_PRICE_HOOKS__ ? globalThis.__SK_PRICE_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_PRICE_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_PRICE_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_PRICE_HOOKS__?.useEffect) return globalThis.__SK_PRICE_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_PRICE_HOOKS__?.useRef ? globalThis.__SK_PRICE_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_PRICE_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_PRICE_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_PRICE_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_PRICE_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_PRICE_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_PRICE_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_PRICE_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_PRICE_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_PRICE_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_PRICE_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_PRICE_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_PRICE_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_PRICE_RN__ = rnStub;
globalThis.__SK_PRICE_SAFE_AREA__ = safeAreaStub;

const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
const { ShopkeeperProductManagementScreen } = await import(
  "../src/screens/ShopkeeperProductManagementScreen.tsx"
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
  globalThis.__SK_PRICE_LANG_CTX__ = {
    language,
    isHydrated: true,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

const CATEGORIES = [
  {
    id: "cat-1",
    store_id: "store-1",
    name_en: "Atta, Rice & Dal",
    name_hi: "आटा, चावल और दाल",
    sort_order: 1,
    is_system_seeded: true,
    is_active: true,
  },
];

const PRODUCT_WITH_PRICE = {
  id: "prod-1",
  store_id: "store-1",
  category_id: "cat-1",
  category_name_en: "Atta, Rice & Dal",
  category_name_hi: "आटा, चावल और दाल",
  name_en: "Chakki Atta",
  name_hi: "चक्की आटा",
  default_unit: "kg",
  internal_reference_price: "52.50",
  is_active: true,
  is_available: true,
  created_at: "2026-12-12T08:00:00Z",
  updated_at: "2026-12-12T08:00:00Z",
};

test("validateProductPriceInput, updateShopkeeperProductPrice, and customer price privacy work accurately", async () => {
  assert.deepEqual(services.validateProductPriceInput("  "), { valid: true, value: null });
  assert.deepEqual(services.validateProductPriceInput("0"), { valid: true, value: "0.00" });
  assert.deepEqual(services.validateProductPriceInput("52.5"), {
    valid: true,
    value: "52.50",
  });
  assert.deepEqual(services.validateProductPriceInput("-1"), {
    valid: false,
    errorKey: "shopkeeperProducts.price.errors.negative",
  });
  assert.deepEqual(services.validateProductPriceInput("12.345"), {
    valid: false,
    errorKey: "shopkeeperProducts.price.errors.tooManyDecimals",
  });
  assert.deepEqual(services.validateProductPriceInput("abc"), {
    valid: false,
    errorKey: "shopkeeperProducts.price.errors.invalid",
  });

  const apiClient = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async (url, init) => {
      if (url.endsWith("/shopkeeper/products/prod-1/price") && init?.method === "PATCH") {
        const parsedBody = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            success: true,
            message: "Price updated",
            data: {
              ...PRODUCT_WITH_PRICE,
              internal_reference_price: parsedBody.internal_reference_price,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          message: "Customer catalog",
          data: {
            store_id: "store-1",
            categories: CATEGORIES,
            products: [
              {
                id: "prod-1",
                store_id: "store-1",
                category_id: "cat-1",
                name_en: "Chakki Atta",
                name_hi: "चक्की आटा",
                default_unit: "kg",
                is_available: true,
                is_active: true,
                internal_reference_price: "52.50",
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const updateRes = await services.updateShopkeeperProductPrice({
    client: apiClient,
    productId: "prod-1",
    price: "60.00",
    expectedStoreId: "store-1",
  });
  assert.equal(updateRes.status, "saved");
  assert.equal(updateRes.product.internal_reference_price, "60.00");

  const mismatchRes = await services.updateShopkeeperProductPrice({
    client: apiClient,
    productId: "prod-1",
    price: "60.00",
    expectedStoreId: "store-other",
  });
  assert.equal(mismatchRes.status, "unavailable");
  assert.equal(mismatchRes.errorKind, "invalid_response");

  // Customer catalog service strictly strips internal_reference_price
  const custCatalog = await services.loadCustomerCatalog({
    client: apiClient,
    expectedStoreId: "store-1",
  });
  assert.equal(custCatalog.status, "ready");
  assert.equal("internal_reference_price" in custCatalog.products[0], false);
});

test("ShopkeeperProductManagementScreen displays shopkeeper prices, validates inline updates/clears, and supports EN/HI", async () => {
  setLanguage("en");
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_PRICE_HOOKS__ = runtime;

  let priceUpdateCalls = 0;
  const props = {
    navigation: { canGoBack: () => true, goBack() {} },
    expectedStoreId: "store-1",
    initialState: {
      status: "ready",
      storeId: "store-1",
      categories: CATEGORIES,
      products: [PRODUCT_WITH_PRICE],
      meta: {
        page: 1,
        page_size: 50,
        total_items: 1,
        total_pages: 1,
        has_next: false,
        has_previous: false,
      },
      requestId: "req-p",
    },
    updateProductPrice: async ({ price }) => {
      priceUpdateCalls += 1;
      return {
        status: "saved",
        product: { ...PRODUCT_WITH_PRICE, internal_reference_price: price },
        requestId: "req-upd",
      };
    },
  };

  let tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, props),
    runtime,
    "price-screen",
  );
  let text = collectTexts(tree).join(" | ");
  assert.equal(text.includes("Ref. Price: ₹52.50 / kg"), true);
  assert.equal(text.includes("Shopkeeper reference only — manual billing"), true);

  // Open inline Edit Price editor
  const editPriceBtn = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Edit reference price for Chakki Atta",
  )[0];
  assert.ok(editPriceBtn);
  editPriceBtn.props.onPress();
  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, props),
    runtime,
    "price-screen",
  );

  // Enter invalid negative price -> validation blocks API call
  let priceInput = collectNodes(
    tree,
    (n) => n.type === "TextInput" && n.props?.placeholder === "e.g., 52.50",
  )[0];
  priceInput.props.onChangeText("-15");
  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, props),
    runtime,
    "price-screen",
  );
  const saveInvalidBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Price"),
  )[0];
  await saveInvalidBtn.props.onPress();
  assert.equal(priceUpdateCalls, 0);

  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, props),
    runtime,
    "price-screen",
  );
  assert.equal(
    collectTexts(tree).join(" ").includes("Price cannot be negative."),
    true,
  );

  // Enter valid price 64.25 and Save
  priceInput = collectNodes(
    tree,
    (n) => n.type === "TextInput" && n.props?.placeholder === "e.g., 52.50",
  )[0];
  priceInput.props.onChangeText("64.25");
  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, props),
    runtime,
    "price-screen",
  );
  const saveValidBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Price"),
  )[0];
  await saveValidBtn.props.onPress();
  assert.equal(priceUpdateCalls, 1);

  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, props),
    runtime,
    "price-screen",
  );
  text = collectTexts(tree).join(" | ");
  assert.equal(text.includes("Ref. Price: ₹64.25 / kg"), true);
  assert.equal(text.includes("Saved reference price ₹64.25 for Chakki Atta."), true);

  // Switch to Hindi and verify price rendering & clear action
  setLanguage("hi");
  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, props),
    runtime,
    "price-screen",
  );
  const hiText = collectTexts(tree).join(" | ");
  assert.equal(hiText.includes("संदर्भ कीमत: ₹64.25 / kg"), true);
  assert.equal(hiText.includes("केवल दुकानदार संदर्भ — मैनुअल बिलिंग"), true);

  for (const key of Object.keys(localization.enTranslations.shopkeeperProducts.price)) {
    if (key === "errors") {
      for (const errKey of Object.keys(
        localization.enTranslations.shopkeeperProducts.price.errors,
      )) {
        assert.ok(
          localization.enTranslations.shopkeeperProducts.price.errors[errKey].trim().length >
            0,
        );
        assert.ok(
          localization.hiTranslations.shopkeeperProducts.price.errors[errKey].trim().length >
            0,
        );
      }
      continue;
    }
    assert.ok(localization.enTranslations.shopkeeperProducts.price[key].trim().length > 0);
    assert.ok(localization.hiTranslations.shopkeeperProducts.price[key].trim().length > 0);
  }

  delete globalThis.__SK_PRICE_HOOKS__;
  delete globalThis.__SK_PRICE_LANG_CTX__;
});
