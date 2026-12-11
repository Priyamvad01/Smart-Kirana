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
          "export function useState(initial) { return [initial, () => {}]; }\n" +
          "export function useContext(ctx) { if (globalThis.__CATALOG_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__CATALOG_LANG_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { return { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__CATALOG_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__CATALOG_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__CATALOG_RN__.Platform;\n" +
          "export const Pressable = globalThis.__CATALOG_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__CATALOG_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__CATALOG_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__CATALOG_RN__.Text;\n" +
          "export const TextInput = globalThis.__CATALOG_RN__.TextInput;\n" +
          "export const View = globalThis.__CATALOG_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__CATALOG_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__CATALOG_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__CATALOG_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__CATALOG_RN__ = rnStub;
globalThis.__CATALOG_SAFE_AREA__ = safeAreaStub;

const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
const { CustomerCatalogScreen } = await import("../src/screens/CustomerCatalogScreen.tsx");

function renderTree(element) {
  if (element === null || element === undefined || typeof element === "boolean") {
    return null;
  }
  if (typeof element === "string" || typeof element === "number") {
    return element;
  }
  if (Array.isArray(element)) {
    return element.map(renderTree);
  }
  if (typeof element.type === "function") {
    return renderTree(element.type(element.props));
  }
  return {
    type: element.type,
    props: element.props,
    children: renderTree(element.props?.children),
  };
}

function collectTextInline(node) {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(collectTextInline).join("");
  }
  return collectTextInline(node.children);
}

function collectStrings(node, acc = []) {
  if (node === null || node === undefined || typeof node === "boolean") {
    return acc;
  }
  if (typeof node === "string" || typeof node === "number") {
    acc.push(String(node));
    return acc;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectStrings(item, acc);
    }
    return acc;
  }
  if (node.type === "Text") {
    acc.push(collectTextInline(node.children));
    return acc;
  }
  collectStrings(node.children, acc);
  return acc;
}

function findNodes(node, predicate, acc = []) {
  if (!node || typeof node !== "object") {
    return acc;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      findNodes(item, predicate, acc);
    }
    return acc;
  }
  if (predicate(node)) {
    acc.push(node);
  }
  findNodes(node.children, predicate, acc);
  return acc;
}

const STORE_ID = "01950000-0000-7000-8000-000000000010";
const OTHER_STORE_ID = "01950000-0000-7000-8000-000000000099";

test("APPROVED_CATALOG_CATEGORIES defines all 9 approved categories in canonical bilingual order", () => {
  const enList = services.getLocalizedApprovedCategoryList("en");
  const hiList = services.getLocalizedApprovedCategoryList("hi");

  assert.deepEqual(
    enList.map((c) => c.label),
    [
      "Atta, Rice & Dal",
      "Oil & Ghee",
      "Spices",
      "Snacks & Biscuits",
      "Dairy Products",
      "Beverages",
      "Personal Care",
      "Household",
      "Others",
    ],
  );
  assert.equal(hiList.length, 9);
  assert.equal(hiList[0]?.label, "आटा, चावल और दाल");
  assert.equal(hiList[8]?.label, "अन्य");
});

test("sanitizeCatalogProduct strips internal prices/images cleanly and resolveBilingualLabel handles missing fields", () => {
  const dirtyRaw = {
    id: "prod-1",
    store_id: STORE_ID,
    category_id: "cat-1",
    name_en: "Whole Wheat Atta",
    name_hi: "गेहूँ आटा",
    default_unit: "kg",
    internal_reference_price: "285.00",
    price: 290,
    image_url: "https://example.com/atta.png",
    is_available: true,
    is_active: true,
  };

  const sanitized = services.sanitizeCatalogProduct(dirtyRaw);
  assert.ok(sanitized);
  assert.equal(sanitized.name_en, "Whole Wheat Atta");
  assert.equal(sanitized.name_hi, "गेहूँ आटा");
  assert.ok(!("internal_reference_price" in sanitized));
  assert.ok(!("price" in sanitized));
  assert.ok(!("image_url" in sanitized));

  assert.deepEqual(services.resolveBilingualLabel("Whole Wheat Atta", "गेहूँ आटा", "hi"), {
    primary: "गेहूँ आटा",
    secondary: "Whole Wheat Atta",
  });
  assert.deepEqual(services.resolveBilingualLabel("Masala Tea", "", "hi"), {
    primary: "Masala Tea",
    secondary: null,
  });
  assert.deepEqual(services.resolveBilingualLabel("", "नमक", "en"), {
    primary: "नमक",
    secondary: null,
  });
});

test("loadCustomerCatalog requires auth by default, connects to /customer/catalog, and isolates store payloads without prices", async () => {
  const defaultRes = await services.loadCustomerCatalog();
  assert.equal(defaultRes.status, "unauthenticated");
  assert.equal(defaultRes.reason, "missing_token");

  const apiClient = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("test-token"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          message: "Catalog retrieved.",
          data: {
            store_id: STORE_ID,
            categories: [
              {
                id: "cat-oil",
                store_id: STORE_ID,
                name_en: "Oil & Ghee",
                name_hi: "तेल और घी",
                sort_order: 2,
                is_system_seeded: true,
                is_active: true,
              },
              {
                id: "cat-atta",
                store_id: STORE_ID,
                name_en: "Atta, Rice & Dal",
                name_hi: "आटा, चावल और दाल",
                sort_order: 1,
                is_system_seeded: true,
                is_active: true,
              },
              {
                id: "cat-other-store",
                store_id: OTHER_STORE_ID,
                name_en: "Spices",
                name_hi: "मसाले",
                sort_order: 3,
                is_system_seeded: true,
                is_active: true,
              },
            ],
            products: [
              {
                id: "p-oil",
                store_id: STORE_ID,
                category_id: "cat-oil",
                name_en: "Mustard Oil",
                name_hi: "सरसों तेल",
                default_unit: "litre",
                internal_reference_price: "180.00",
                image_url: "https://example.com/oil.jpg",
                is_available: true,
                is_active: true,
              },
              {
                id: "p-other-store",
                store_id: OTHER_STORE_ID,
                category_id: "cat-other-store",
                name_en: "Turmeric",
                name_hi: "हल्दी",
                default_unit: "packet",
                is_available: true,
                is_active: true,
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json", "X-Request-ID": "req-cat-1" } },
      ),
  });

  const readyRes = await services.loadCustomerCatalog({
    client: apiClient,
    endpointPath: "/customer/catalog",
    expectedStoreId: STORE_ID,
  });
  assert.equal(readyRes.status, "ready");
  assert.equal(readyRes.categories.length, 2);
  assert.equal(readyRes.products.length, 1);
  assert.equal(readyRes.products[0]?.name_en, "Mustard Oil");

  const offlineClient = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async () => {
      throw new TypeError("Network error");
    },
  });
  const offlineRes = await services.loadCustomerCatalog({
    client: offlineClient,
    endpointPath: "/customer/catalog",
  });
  assert.equal(offlineRes.status, "unavailable");
  assert.equal(offlineRes.reason, "network");
});

test("CustomerCatalogScreen renders api_not_implemented empty/category view cleanly without fake products, prices, or images", () => {
  const navCalls = [];
  const navigation = {
    navigate(route) {
      navCalls.push(route);
    },
  };

  const tree = renderTree(
    React.createElement(CustomerCatalogScreen, {
      navigation,
      initialState: {
        status: "unavailable",
        reason: "api_not_implemented",
        message: "Catalog API missing.",
        requestId: null,
      },
    }),
  );

  const text = collectStrings(tree).join(" | ");
  assert.ok(text.includes("Product Catalog"));
  assert.ok(text.includes("Catalog Endpoint Not Available"));
  assert.ok(text.includes("Prices and product images are omitted for customers."));
  assert.ok(text.includes("Atta, Rice & Dal"));
  assert.ok(text.includes("Others"));
  assert.ok(!text.includes("₹"));

  const images = findNodes(tree, (node) => node.type === "Image");
  assert.equal(images.length, 0);

  const homeBtn = findNodes(
    tree,
    (node) =>
      node.type === "Pressable" &&
      node.props?.accessibilityLabel === "Return to Home Tab",
  )[0];
  assert.ok(homeBtn);
  homeBtn.props.onPress();
  assert.deepEqual(navCalls, ["CustomerHomePlaceholder"]);
});

test("CustomerCatalogScreen renders categorized bilingual catalog in Hindi & English with zero prices/images and supports ErrorState retry", () => {
  let retryCount = 0;
  const navigation = { navigate() {} };

  const readyCategories = [
    {
      id: "cat-oil",
      store_id: STORE_ID,
      name_en: "Oil & Ghee",
      name_hi: "तेल और घी",
      sort_order: 2,
      is_system_seeded: true,
      is_active: true,
    },
    {
      id: "cat-atta",
      store_id: STORE_ID,
      name_en: "Atta, Rice & Dal",
      name_hi: "आटा, चावल और दाल",
      sort_order: 1,
      is_system_seeded: true,
      is_active: true,
    },
  ];
  const readyProducts = [
    {
      id: "p-oil",
      store_id: STORE_ID,
      category_id: "cat-oil",
      name_en: "Mustard Oil",
      name_hi: "सरसों तेल",
      default_unit: "litre",
      is_available: false,
      is_active: true,
    },
    {
      id: "p-atta",
      store_id: STORE_ID,
      category_id: "cat-atta",
      name_en: "Chakki Atta",
      name_hi: "चक्की आटा",
      default_unit: "kg",
      is_available: true,
      is_active: true,
    },
  ];

  globalThis.__CATALOG_LANG_CTX__ = {
    language: "hi",
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: localization.createTranslator("hi"),
  };

  try {
    const readyTree = renderTree(
      React.createElement(CustomerCatalogScreen, {
        navigation,
        expectedStoreId: STORE_ID,
        initialState: {
          status: "ready",
          storeId: STORE_ID,
          categories: readyCategories,
          products: readyProducts,
          requestId: "req-ready",
        },
      }),
    );

    const hiText = collectStrings(readyTree).join(" | ");
    assert.ok(hiText.includes("उत्पाद सूची"));
    assert.ok(hiText.includes("आटा, चावल और दाल"));
    assert.ok(hiText.includes("तेल और घी"));
    assert.ok(hiText.includes("चक्की आटा"));
    assert.ok(hiText.includes("सरसों तेल"));
    assert.ok(hiText.includes("उपलब्ध"));
    assert.ok(hiText.includes("स्टॉक समाप्त"));
    assert.ok(!hiText.includes("₹"));
    assert.equal(findNodes(readyTree, (node) => node.type === "Image").length, 0);

    // Approved category sort places Atta before Oil even when API array reversed them.
    assert.ok(hiText.indexOf("आटा, चावल और दाल") < hiText.indexOf("तेल और घी"));
  } finally {
    delete globalThis.__CATALOG_LANG_CTX__;
  }

  const errorTree = renderTree(
    React.createElement(CustomerCatalogScreen, {
      navigation,
      loadCatalog: async () => {
        retryCount += 1;
        return {
          status: "unavailable",
          reason: "network",
          message: "Network timeout.",
          requestId: null,
        };
      },
      initialState: {
        status: "unavailable",
        reason: "network",
        message: "Network timeout.",
        requestId: null,
      },
    }),
  );

  const errText = collectStrings(errorTree).join(" | ");
  assert.ok(errText.includes("Catalog Unavailable"));
  assert.ok(errText.includes("Network timeout."));

  const retryBtn = findNodes(
    errorTree,
    (node) =>
      node.type === "Pressable" &&
      collectStrings(node).some((s) => s.includes("Retry")),
  )[0];
  assert.ok(retryBtn);
  retryBtn.props.onPress();
  assert.equal(retryCount, 1);
});

test("filterAndGroupCatalogProducts supports English/Hindi partial, case-insensitive, whitespace-normalized, and combined category filtering", () => {
  const categories = [
    {
      id: "c-atta",
      store_id: STORE_ID,
      name_en: "Atta, Rice & Dal",
      name_hi: "आटा, चावल और दाल",
      sort_order: 1,
      is_system_seeded: true,
      is_active: true,
    },
    {
      id: "c-oil",
      store_id: STORE_ID,
      name_en: "Oil & Ghee",
      name_hi: "तेल और घी",
      sort_order: 2,
      is_system_seeded: true,
      is_active: true,
    },
    {
      id: "c-other",
      store_id: OTHER_STORE_ID,
      name_en: "Spices",
      name_hi: "मसाले",
      sort_order: 3,
      is_system_seeded: true,
      is_active: true,
    },
  ];
  const products = [
    {
      id: "p-atta",
      store_id: STORE_ID,
      category_id: "c-atta",
      name_en: "Whole Wheat Chakki Atta",
      name_hi: "संपूर्ण चक्की आटा",
      default_unit: "kg",
      is_available: true,
      is_active: true,
    },
    {
      id: "p-rice",
      store_id: STORE_ID,
      category_id: "c-atta",
      name_en: "Basmati Rice",
      name_hi: "बासमती चावल",
      default_unit: "kg",
      is_available: true,
      is_active: true,
    },
    {
      id: "p-oil",
      store_id: STORE_ID,
      category_id: "c-oil",
      name_en: "Mustard Oil",
      name_hi: "सरसों तेल",
      default_unit: "litre",
      is_available: true,
      is_active: true,
    },
    {
      id: "p-cross-store",
      store_id: OTHER_STORE_ID,
      category_id: "c-other",
      name_en: "Turmeric Powder",
      name_hi: "हल्दी पाउडर",
      default_unit: "packet",
      is_available: true,
      is_active: true,
    },
  ];

  // Case-insensitive + extra whitespace partial English query
  const enPartial = services.filterAndGroupCatalogProducts(categories, products, {
    searchQuery: "  wHeAt   atta ",
    selectedCategory: "ALL",
    language: "en",
    expectedStoreId: STORE_ID,
  });
  assert.equal(enPartial.totalMatchingItems, 1);
  assert.equal(enPartial.sections[0]?.products[0]?.displayName.primary, "Whole Wheat Chakki Atta");

  // Hindi Devanagari partial query
  const hiPartial = services.filterAndGroupCatalogProducts(categories, products, {
    searchQuery: "  चाव ",
    selectedCategory: "ALL",
    language: "hi",
    expectedStoreId: STORE_ID,
  });
  assert.equal(hiPartial.totalMatchingItems, 1);
  assert.equal(hiPartial.sections[0]?.products[0]?.displayName.primary, "बासमती चावल");

  // Individual category filter without query
  const oilOnly = services.filterAndGroupCatalogProducts(categories, products, {
    searchQuery: "",
    selectedCategory: "oil_ghee",
    language: "en",
    expectedStoreId: STORE_ID,
  });
  assert.equal(oilOnly.totalMatchingItems, 1);
  assert.equal(oilOnly.sections[0]?.title, "Oil & Ghee");

  // Combined search + category mismatch returns empty cleanly
  const combinedEmpty = services.filterAndGroupCatalogProducts(categories, products, {
    searchQuery: "rice",
    selectedCategory: "oil_ghee",
    language: "en",
    expectedStoreId: STORE_ID,
  });
  assert.equal(combinedEmpty.totalMatchingItems, 0);
  assert.equal(combinedEmpty.hasActiveFilters, true);

  // Store isolation never leaks OTHER_STORE_ID items
  const allStoreRes = services.filterAndGroupCatalogProducts(categories, products, {
    searchQuery: "turmeric",
    selectedCategory: "ALL",
    language: "en",
    expectedStoreId: STORE_ID,
  });
  assert.equal(allStoreRes.totalMatchingItems, 0);
});

test("CustomerCatalogScreen disables search/filter smoothly when API pending and renders filtered empty + Clear/Reset controls when ready", () => {
  const navigation = { navigate() {} };

  const pendingTree = renderTree(
    React.createElement(CustomerCatalogScreen, {
      navigation,
      initialState: {
        status: "unavailable",
        reason: "api_not_implemented",
        message: "API missing.",
        requestId: null,
      },
    }),
  );
  const pendingText = collectStrings(pendingTree).join(" | ");
  assert.ok(
    pendingText.includes(
      "Search and category filtering are unavailable until the customer catalog API is connected.",
    ),
  );
  assert.ok(!pendingText.includes("No Matching Products"));

  const pendingInput = findNodes(pendingTree, (n) => n.type === "TextInput")[0];
  assert.ok(pendingInput);
  assert.equal(pendingInput.props.editable, false);

  const categories = [
    {
      id: "cat-atta",
      store_id: STORE_ID,
      name_en: "Atta, Rice & Dal",
      name_hi: "आटा, चावल और दाल",
      sort_order: 1,
      is_system_seeded: true,
      is_active: true,
    },
  ];
  const products = [
    {
      id: "p-atta",
      store_id: STORE_ID,
      category_id: "cat-atta",
      name_en: "Chakki Atta",
      name_hi: "चक्की आटा",
      default_unit: "kg",
      is_available: true,
      is_active: true,
    },
  ];

  // Active search + category combination yielding zero matches shows Clear Search, Selected Category, and Reset Filters
  const filteredEmptyTree = renderTree(
    React.createElement(CustomerCatalogScreen, {
      navigation,
      expectedStoreId: STORE_ID,
      initialSearchQuery: "coffee",
      initialSelectedCategory: "beverages",
      initialState: {
        status: "ready",
        storeId: STORE_ID,
        categories,
        products,
        requestId: "req-filter",
      },
    }),
  );

  const emptyFilterText = collectStrings(filteredEmptyTree).join(" | ");
  assert.ok(emptyFilterText.includes("Selected: Beverages"));
  assert.ok(emptyFilterText.includes("Showing 0 matching items"));
  assert.ok(emptyFilterText.includes("No Matching Products"));

  const clearBtn = findNodes(
    filteredEmptyTree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Clear search query",
  )[0];
  const resetButtons = findNodes(
    filteredEmptyTree,
    (n) => n.type === "Pressable" && n.props?.accessibilityLabel === "Reset Filters",
  );
  assert.ok(clearBtn, "Clear search button should render when searchQuery is non-empty");
  assert.ok(resetButtons.length >= 1, "Reset Filters control should render when filters are active");

  // Hindi UI switching updates category indicator and search/filter labels cleanly without translating query
  globalThis.__CATALOG_LANG_CTX__ = {
    language: "hi",
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: localization.createTranslator("hi"),
  };
  try {
    const hiFilterTree = renderTree(
      React.createElement(CustomerCatalogScreen, {
        navigation,
        expectedStoreId: STORE_ID,
        initialSearchQuery: "atta",
        initialSelectedCategory: "atta_rice_dal",
        initialState: {
          status: "ready",
          storeId: STORE_ID,
          categories,
          products,
          requestId: "req-hi-filter",
        },
      }),
    );
    const hiText = collectStrings(hiFilterTree).join(" | ");
    assert.ok(hiText.includes("उत्पाद खोजें"));
    assert.ok(hiText.includes("सभी श्रेणियाँ"));
    assert.ok(hiText.includes("चयनित श्रेणी: आटा, चावल और दाल"));
    assert.ok(hiText.includes("1 मिलते उत्पाद दिखाए जा रहे हैं"));
    const hiInput = findNodes(hiFilterTree, (n) => n.type === "TextInput")[0];
    assert.equal(hiInput?.props.value, "atta");
  } finally {
    delete globalThis.__CATALOG_LANG_CTX__;
  }
});
