import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { StackActions, StackRouter } from "@react-navigation/routers";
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
          "export function useState(initial) { return globalThis.__SK_PROD_HOOKS__ ? globalThis.__SK_PROD_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_PROD_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_PROD_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_PROD_HOOKS__?.useEffect) return globalThis.__SK_PROD_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_PROD_HOOKS__?.useRef ? globalThis.__SK_PROD_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_PROD_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_PROD_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_PROD_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_PROD_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_PROD_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_PROD_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_PROD_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_PROD_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_PROD_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_PROD_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_PROD_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_PROD_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_PROD_RN__ = rnStub;
globalThis.__SK_PROD_SAFE_AREA__ = safeAreaStub;

const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
const { ShopkeeperOrderDashboardScreen } = await import(
  "../src/screens/ShopkeeperOrderDashboardScreen.tsx"
);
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
  globalThis.__SK_PROD_LANG_CTX__ = {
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
  {
    id: "cat-2",
    store_id: "store-1",
    name_en: "Oil & Ghee",
    name_hi: "तेल और घी",
    sort_order: 2,
    is_system_seeded: true,
    is_active: true,
  },
];

const INITIAL_PRODUCTS = [
  {
    id: "prod-1",
    store_id: "store-1",
    category_id: "cat-1",
    category_name_en: "Atta, Rice & Dal",
    category_name_hi: "आटा, चावल और दाल",
    name_en: "Chakki Atta",
    name_hi: "चक्की आटा",
    default_unit: "kg",
    is_active: true,
    is_available: true,
    created_at: "2026-12-12T08:00:00Z",
    updated_at: "2026-12-12T08:00:00Z",
  },
];

test("shopkeeperCatalogService and connected loadCustomerCatalog handle auth, store isolation, CRUD, and duplicates", async () => {
  const unauthShop = await services.loadShopkeeperProducts({
    tokenProvider: services.createNullTokenProvider(),
  });
  assert.equal(unauthShop.status, "unauthenticated");

  const clientCalls = [];
  let mode = "ok";
  const apiClient = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("jwt-token"),
    fetchFn: async (url, init) => {
      clientCalls.push({ url, method: init?.method, body: init?.body });
      if (mode === "duplicate") {
        return new Response(
          JSON.stringify({
            success: false,
            message: "Duplicate product",
            error: { code: "DUPLICATE_PRODUCT" },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/shopkeeper/products") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            success: true,
            message: "Created",
            data: INITIAL_PRODUCTS[0],
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/shopkeeper/products/prod-1/deactivate")) {
        return new Response(
          JSON.stringify({
            success: true,
            message: "Deactivated",
            data: { ...INITIAL_PRODUCTS[0], is_active: false },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/customer/catalog")) {
        return new Response(
          JSON.stringify({
            success: true,
            message: "Catalog loaded",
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
                  internal_reference_price: "50.00",
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          message: "Loaded",
          data: {
            store_id: "store-1",
            categories: CATEGORIES,
            products: INITIAL_PRODUCTS,
          },
          meta: {
            page: 1,
            page_size: 50,
            total_items: 1,
            total_pages: 1,
            has_next: false,
            has_previous: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const shopListRes = await services.loadShopkeeperProducts({
    client: apiClient,
    expectedStoreId: "store-1",
  });
  assert.equal(shopListRes.status, "ready");
  assert.equal(shopListRes.categories.length, 2);
  assert.equal(shopListRes.products.length, 1);

  const custCatalogRes = await services.loadCustomerCatalog({
    client: apiClient,
    expectedStoreId: "store-1",
  });
  assert.equal(custCatalogRes.status, "ready");
  assert.equal(custCatalogRes.products[0].name_en, "Chakki Atta");
  assert.equal("internal_reference_price" in custCatalogRes.products[0], false);
  assert.equal(
    clientCalls.some((c) => c.url.endsWith("/customer/catalog") && c.method === "GET"),
    true,
  );

  const custMismatch = await services.loadCustomerCatalog({
    client: apiClient,
    expectedStoreId: "store-other",
  });
  assert.equal(custMismatch.status, "unavailable");
  assert.equal(custMismatch.reason, "invalid_response");

  const created = await services.createShopkeeperProduct({
    client: apiClient,
    input: {
      categoryId: "cat-1",
      nameEn: "Chakki Atta",
      nameHi: "चक्की आटा",
      defaultUnit: "kg",
      isActive: true,
    },
    expectedStoreId: "store-1",
  });
  assert.equal(created.status, "saved");

  const deactivated = await services.toggleShopkeeperProductActiveState({
    client: apiClient,
    productId: "prod-1",
    isActive: false,
    expectedStoreId: "store-1",
  });
  assert.equal(deactivated.status, "saved");
  assert.equal(deactivated.product.is_active, false);

  mode = "duplicate";
  const dupRes = await services.createShopkeeperProduct({
    client: apiClient,
    input: {
      categoryId: "cat-1",
      nameEn: "Chakki Atta",
      nameHi: "चक्की आटा",
      defaultUnit: "kg",
      isActive: true,
    },
  });
  assert.equal(dupRes.status, "rejected");
  assert.equal(dupRes.reason, "duplicate");
});

test("ShopkeeperProductManagementScreen supports EN/HI add, edit, validation, activate/deactivate, and navigation", async () => {
  setLanguage("en");
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_PROD_HOOKS__ = runtime;

  const navCalls = [];
  const dashTree = renderTree(
    React.createElement(ShopkeeperOrderDashboardScreen, {
      navigation: {
        navigate(route, params) {
          navCalls.push({ route, params });
        },
        getParent: () => ({ canGoBack: () => false, goBack() {} }),
      },
      expectedStoreId: "store-1",
      initialState: {
        status: "empty",
        storeId: "store-1",
        orders: [],
        meta: {
          page: 1,
          page_size: 20,
          total_items: 0,
          total_pages: 0,
          has_next: false,
          has_previous: false,
        },
        requestId: "r-0",
      },
    }),
    runtime,
    "dash-nav",
  );
  const manageBtn = collectNodes(
    dashTree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Open shopkeeper product management screen",
  )[0];
  assert.ok(manageBtn);
  manageBtn.props.onPress();
  assert.deepEqual(navCalls[0], {
    route: "ShopkeeperProducts",
    params: { expectedStoreId: "store-1" },
  });

  const skStack = StackRouter({
    initialRouteName: "ShopkeeperTabs",
    screens: { ShopkeeperTabs: {}, ShopkeeperProducts: {} },
  });
  const stackOpts = {
    routeNames: ["ShopkeeperTabs", "ShopkeeperProducts"],
    routeParamList: { ShopkeeperTabs: undefined, ShopkeeperProducts: undefined },
    routeGetIdList: {},
  };
  const pushed = skStack.getStateForAction(
    skStack.getInitialState(stackOpts),
    StackActions.push("ShopkeeperProducts", { expectedStoreId: "store-1" }),
    stackOpts,
  );
  assert.equal(pushed.routes[1]?.name, "ShopkeeperProducts");

  const screenProps = {
    navigation: { canGoBack: () => true, goBack() {} },
    expectedStoreId: "store-1",
    initialState: {
      status: "ready",
      storeId: "store-1",
      categories: CATEGORIES,
      products: INITIAL_PRODUCTS,
      meta: {
        page: 1,
        page_size: 50,
        total_items: 1,
        total_pages: 1,
        has_next: false,
        has_previous: false,
      },
      requestId: "r-prod",
    },
    createProduct: async ({ input }) => ({
      status: "saved",
      product: {
        id: "prod-2",
        store_id: "store-1",
        category_id: input.categoryId,
        category_name_en: "Oil & Ghee",
        category_name_hi: "तेल और घी",
        name_en: input.nameEn,
        name_hi: input.nameHi,
        default_unit: input.defaultUnit,
        is_active: input.isActive,
        is_available: true,
        created_at: "2026-12-12T08:10:00Z",
        updated_at: "2026-12-12T08:10:00Z",
      },
      requestId: "r-create",
    }),
    toggleProductActive: async ({ productId, isActive }) => ({
      status: "saved",
      product: {
        ...(productId === "prod-1"
          ? INITIAL_PRODUCTS[0]
          : {
              id: "prod-2",
              store_id: "store-1",
              category_id: "cat-2",
              category_name_en: "Oil & Ghee",
              category_name_hi: "तेल और घी",
              name_en: "Mustard Oil",
              name_hi: "सरसों तेल",
              default_unit: "litre",
              is_available: true,
              created_at: "2026-12-12T08:10:00Z",
              updated_at: "2026-12-12T08:10:00Z",
            }),
        is_active: isActive,
      },
      requestId: "r-toggle",
    }),
  };

  let tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, screenProps),
    runtime,
    "prod-main",
  );
  let text = collectTexts(tree).join(" | ");
  assert.equal(text.includes("Chakki Atta"), true);
  assert.equal(text.includes("Unit: kg"), true);
  assert.equal(text.includes("ACTIVE"), true);
  assert.equal(text.includes("₹"), false);
  assert.equal(collectNodes(tree, (n) => n.type === "Image").length, 0);

  // Open + Add New Product form and validate empty submission check
  const addBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("+ Add New Product"),
  )[0];
  addBtn.props.onPress();
  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, screenProps),
    runtime,
    "prod-main",
  );

  const saveEmptyBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Product"),
  )[0];
  await saveEmptyBtn.props.onPress();
  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, screenProps),
    runtime,
    "prod-main",
  );
  assert.equal(
    collectTexts(tree).join(" ").includes("Please enter the English product name."),
    true,
  );

  // Fill form inputs + select second category + unit chip + Save Product
  const inputs = collectNodes(tree, (n) => n.type === "TextInput");
  inputs[0].props.onChangeText("Mustard Oil");
  inputs[1].props.onChangeText("सरसों तेल");
  const litreChip = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").trim() === "litre",
  )[0];
  litreChip.props.onPress();

  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, screenProps),
    runtime,
    "prod-main",
  );
  const saveValidBtn = collectNodes(
    tree,
    (n) => n.type === "Pressable" && collectTexts(n).join("").includes("Save Product"),
  )[0];
  await saveValidBtn.props.onPress();

  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, screenProps),
    runtime,
    "prod-main",
  );
  text = collectTexts(tree).join(" | ");
  assert.equal(text.includes("Mustard Oil"), true);
  assert.equal(text.includes("Added Mustard Oil to your store catalog."), true);

  // Deactivate Chakki Atta -> INACTIVE badge updates from server
  const deactBtn = collectNodes(
    tree,
    (n) =>
      n.type === "Pressable" &&
      n.props?.accessibilityLabel === "Deactivate Chakki Atta",
  )[0];
  await deactBtn.props.onPress();

  tree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, screenProps),
    runtime,
    "prod-main",
  );
  text = collectTexts(tree).join(" | ");
  assert.equal(text.includes("INACTIVE"), true);

  // Hindi language rendering parity
  setLanguage("hi");
  const hiTree = renderTree(
    React.createElement(ShopkeeperProductManagementScreen, screenProps),
    runtime,
    "prod-main",
  );
  const hiText = collectTexts(hiTree).join(" | ");
  assert.equal(hiText.includes("उत्पाद प्रबंधन"), true);
  assert.equal(hiText.includes("चक्की आटा"), true);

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
    localization.enTranslations.shopkeeperProducts,
    localization.hiTranslations.shopkeeperProducts,
  );

  delete globalThis.__SK_PROD_HOOKS__;
  delete globalThis.__SK_PROD_LANG_CTX__;
});
