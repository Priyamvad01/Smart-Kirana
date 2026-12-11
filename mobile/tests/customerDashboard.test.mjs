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
    return globalThis.__DASHBOARD_DIMENSIONS__ ?? { width: 390, height: 844, scale: 3, fontScale: 1 };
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
          "export function useContext(ctx) { if (globalThis.__DASHBOARD_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__DASHBOARD_LANG_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { return { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:async-storage") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export default { getItem: async () => null, setItem: async () => {} };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__DASHBOARD_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__DASHBOARD_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__DASHBOARD_RN__.Platform;\n" +
          "export const Pressable = globalThis.__DASHBOARD_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__DASHBOARD_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__DASHBOARD_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__DASHBOARD_RN__.Text;\n" +
          "export const TextInput = globalThis.__DASHBOARD_RN__.TextInput;\n" +
          "export const View = globalThis.__DASHBOARD_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__DASHBOARD_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__DASHBOARD_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__DASHBOARD_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__DASHBOARD_RN__ = rnStub;
globalThis.__DASHBOARD_SAFE_AREA__ = safeAreaStub;

const services = await import("../src/services/index.ts");
const dashboardMod = await import("../src/screens/CustomerDashboardScreen.tsx");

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

const VALID_CUSTOMER_PROFILE = {
  user_id: "01950000-0000-7000-8000-000000000001",
  customer_id: "01950000-0000-7000-8000-000000000002",
  store_id: "01950000-0000-7000-8000-000000000003",
  role: "CUSTOMER",
  full_name: "Ananya Sharma",
  mobile_number: "+919876543210",
  preferred_language: "hi",
  is_active: true,
  created_at: "2026-12-11T09:00:00Z",
  updated_at: "2026-12-11T09:00:00Z",
  store: {
    store_id: "01950000-0000-7000-8000-000000000003",
    name_en: "Smart Kirana",
    name_hi: "स्मार्ट किराना",
    phone_number: "+919811112222",
    address_line: "12 Market Road, Jaipur",
    opening_hours: "7:00 AM - 9:30 PM",
    is_active: true,
  },
};

test("loadCustomerDashboardProfile returns explicit unauthenticated state without token and avoids mocking", async () => {
  const result = await services.loadCustomerDashboardProfile();
  assert.equal(result.status, "unauthenticated");
  assert.equal(result.reason, "missing_token");
  assert.equal(result.requestId, null);
  assert.ok(!("profile" in result));
});

test("loadCustomerDashboardProfile maps 200 profile, 401/403 auth errors, malformed payloads, and network outages cleanly", async () => {
  const clientOk = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("test-jwt"),
    fetchFn: async (_url, init) => {
      assert.equal(init?.headers?.Authorization, "Bearer test-jwt");
      return new Response(
        JSON.stringify({
          success: true,
          message: "Customer profile retrieved successfully.",
          data: VALID_CUSTOMER_PROFILE,
          meta: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json", "X-Request-ID": "req-200" } },
      );
    },
  });

  const okRes = await services.loadCustomerDashboardProfile({ client: clientOk });
  assert.equal(okRes.status, "ready");
  assert.equal(okRes.requestId, "req-200");
  assert.equal(okRes.profile.full_name, "Ananya Sharma");
  assert.equal(okRes.profile.store.name_en, "Smart Kirana");
  assert.equal(okRes.profile.store.name_hi, "स्मार्ट किराना");

  const client401 = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: false,
          message: "Authentication required.",
          data: null,
          error: { code: "UNAUTHORIZED", details: null },
        }),
        { status: 401, headers: { "Content-Type": "application/json", "X-Request-ID": "req-401" } },
      ),
  });
  const unauthRes = await services.loadCustomerDashboardProfile({ client: client401 });
  assert.equal(unauthRes.status, "unauthenticated");
  assert.equal(unauthRes.reason, "unauthorized");
  assert.equal(unauthRes.requestId, "req-401");

  const client403 = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: false,
          message: "Customer role required.",
          data: null,
          error: { code: "FORBIDDEN", details: null },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
  });
  const forbiddenRes = await services.loadCustomerDashboardProfile({ client: client403 });
  assert.equal(forbiddenRes.status, "unauthenticated");
  assert.equal(forbiddenRes.reason, "forbidden");

  const clientBadPayload = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          message: "Invalid role payload",
          data: { ...VALID_CUSTOMER_PROFILE, role: "SHOPKEEPER" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });
  const invalidRes = await services.loadCustomerDashboardProfile({ client: clientBadPayload });
  assert.equal(invalidRes.status, "unavailable");
  assert.equal(invalidRes.errorKind, "invalid_response");

  const clientOffline = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    fetchFn: async () => {
      throw new TypeError("Failed to connect");
    },
  });
  const offlineRes = await services.loadCustomerDashboardProfile({ client: clientOffline });
  assert.equal(offlineRes.status, "unavailable");
  assert.equal(offlineRes.errorKind, "network");
});

test("CustomerDashboardScreen renders polite empty store state when unauthenticated with zero hardcoded customer/store details", () => {
  const navCalls = [];
  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    getParent() {
      return { canGoBack: () => true, goBack: () => navCalls.push({ route: "__BACK__" }) };
    },
  };

  const tree = renderTree(
    React.createElement(dashboardMod.CustomerDashboardScreen, {
      navigation,
      initialState: {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in to load your profile.",
        requestId: null,
      },
    }),
  );

  const text = collectStrings(tree).join(" | ");
  assert.ok(text.includes("Smart Kirana"));
  assert.ok(text.includes("Welcome to Smart Kirana"));
  assert.ok(text.includes("Store Details Not Loaded"));
  assert.ok(!text.includes("Ananya Sharma"));
  assert.ok(!text.includes("+9198"));

  for (const feature of dashboardMod.CUSTOMER_DASHBOARD_FEATURES) {
    assert.ok(text.includes(feature.titleEn), `Missing English title: ${feature.titleEn}`);
  }
});

test("CustomerDashboardScreen renders real customer greeting and store info when authenticated and routes strictly inside CustomerNavigator", () => {
  const navCalls = [];
  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    getParent() {
      return { canGoBack: () => false, goBack: () => {} };
    },
  };

  const tree = renderTree(
    React.createElement(dashboardMod.CustomerDashboardScreen, {
      navigation,
      initialState: {
        status: "ready",
        profile: VALID_CUSTOMER_PROFILE,
        requestId: "req-ready",
      },
    }),
  );

  const text = collectStrings(tree).join(" | ");
  assert.ok(text.includes("Welcome, Ananya Sharma"));
  assert.ok(text.includes("12 Market Road, Jaipur"));
  assert.ok(text.includes("+919811112222"));
  assert.ok(text.includes("7:00 AM - 9:30 PM"));

  const featureButtons = findNodes(
    tree,
    (node) =>
      node.type === "Pressable" &&
      node.props?.accessibilityRole === "button" &&
      typeof node.props?.onPress === "function" &&
      typeof node.props?.accessibilityLabel === "string" &&
      node.props.accessibilityLabel.includes(" - "),
  );
  assert.equal(featureButtons.length, 5);
  assert.ok(text.includes("Start Shopping"));
  assert.ok(text.includes("Orders & Account"));
  for (const btn of featureButtons) {
    btn.props.onPress();
  }

  assert.deepEqual(
    navCalls.map((call) => call.route),
    [
      "CustomerCatalogPlaceholder",
      "CustomerShoppingList",
      "CustomerSavedLists",
      "CustomerOrdersPlaceholder",
      "CustomerRoutePlaceholder",
    ],
  );
  assert.ok(
    navCalls.every((call) => !String(call.route).includes("Shopkeeper")),
    "Customer dashboard must never route to Shopkeeper screens",
  );
});

test("CustomerDashboardScreen renders ErrorState when backend is unavailable and wires Retry action", () => {
  let retryCount = 0;
  const navigation = {
    navigate() {},
    getParent() {
      return undefined;
    },
  };

  const tree = renderTree(
    React.createElement(dashboardMod.CustomerDashboardScreen, {
      navigation,
      loadProfile: async () => {
        retryCount += 1;
        return {
          status: "unavailable",
          errorKind: "network",
          message: "Unable to reach server.",
          requestId: null,
        };
      },
      initialState: {
        status: "unavailable",
        errorKind: "network",
        message: "Unable to reach server.",
        requestId: null,
      },
    }),
  );

  const text = collectStrings(tree).join(" | ");
  assert.ok(text.includes("Store Information Unavailable"));
  assert.ok(text.includes("Unable to reach server."));

  const retryButton = findNodes(
    tree,
    (node) =>
      node.type === "Pressable" &&
      collectStrings(node).some((s) => s.includes("Retry")),
  )[0];
  assert.ok(retryButton);
  retryButton.props.onPress();
  assert.equal(retryCount, 1);
});

test("buildStoreInformationDisplay & loadCustomerDashboardProfile handle missing/inactive store fields without fabricating data", async () => {
  const incompleteDisplay = services.buildStoreInformationDisplay({
    store_id: "01950000-0000-7000-8000-000000000003",
    name_en: "Smart Kirana",
    name_hi: null,
    phone_number: null,
    address_line: "   ",
    opening_hours: null,
    is_active: false,
  });

  assert.equal(incompleteDisplay.nameEn, "Smart Kirana");
  assert.equal(incompleteDisplay.hasNameHi, false);
  assert.ok(incompleteDisplay.nameHi.includes("unavailable"));
  assert.equal(incompleteDisplay.hasAddress, false);
  assert.ok(incompleteDisplay.addressLine.includes("Address unavailable"));
  assert.equal(incompleteDisplay.hasPhoneNumber, false);
  assert.ok(incompleteDisplay.phoneNumber.includes("Contact number unavailable"));
  assert.equal(incompleteDisplay.hasOpeningHours, false);
  assert.ok(incompleteDisplay.openingHours.includes("Opening hours not configured"));
  assert.equal(incompleteDisplay.statusLabel, "INACTIVE");
  assert.equal(incompleteDisplay.statusTone, "warning");

  const incompleteDisplayHi = services.buildStoreInformationDisplay(
    {
      store_id: "01950000-0000-7000-8000-000000000003",
      name_en: "Smart Kirana",
      name_hi: null,
      phone_number: null,
      address_line: "   ",
      opening_hours: null,
      is_active: false,
    },
    "hi",
  );
  assert.equal(incompleteDisplayHi.statusLabel, "निष्क्रिय / बंद");
  assert.ok(incompleteDisplayHi.addressLine.includes("पता उपलब्ध नहीं"));

  const unknownStatusDisplay = services.buildStoreInformationDisplay({
    store_id: "01950000-0000-7000-8000-000000000003",
    name_en: "Smart Kirana",
    name_hi: "स्मार्ट किराना",
    phone_number: "+919811112222",
    address_line: "Main Road",
    opening_hours: "8 AM - 8 PM",
    is_active: null,
  });
  assert.equal(unknownStatusDisplay.statusLabel, "STATUS UNAVAILABLE");
  assert.equal(unknownStatusDisplay.statusTone, "neutral");

  const clientIncomplete = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("test-jwt"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          message: "Customer profile retrieved successfully.",
          data: {
            ...VALID_CUSTOMER_PROFILE,
            store: {
              store_id: VALID_CUSTOMER_PROFILE.store.store_id,
              name_en: "Smart Kirana",
              name_hi: "",
              phone_number: null,
              address_line: "  ",
              opening_hours: null,
              is_active: false,
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });

  const loaded = await services.loadCustomerDashboardProfile({ client: clientIncomplete });
  assert.equal(loaded.status, "ready");
  assert.equal(loaded.profile.store.name_hi, null);
  assert.equal(loaded.profile.store.phone_number, null);
  assert.equal(loaded.profile.store.address_line, null);
  assert.equal(loaded.profile.store.opening_hours, null);
  assert.equal(loaded.profile.store.is_active, false);
});

test("CustomerDashboardScreen renders missing store field notices, inactive store warning, and blocks overlapping refresh calls", async () => {
  let resolvePending;
  let callCount = 0;
  const navigation = {
    navigate() {},
    getParent() {
      return undefined;
    },
  };

  const tree = renderTree(
    React.createElement(dashboardMod.CustomerDashboardScreen, {
      navigation,
      loadProfile: () => {
        callCount += 1;
        return new Promise((resolve) => {
          resolvePending = resolve;
        });
      },
      initialState: {
        status: "ready",
        requestId: "req-incomplete",
        profile: {
          ...VALID_CUSTOMER_PROFILE,
          store: {
            store_id: VALID_CUSTOMER_PROFILE.store.store_id,
            name_en: "Smart Kirana",
            name_hi: null,
            phone_number: null,
            address_line: null,
            opening_hours: null,
            is_active: false,
          },
        },
      },
    }),
  );

  const text = collectStrings(tree).join(" | ");
  assert.ok(text.includes("Smart Kirana"));
  assert.ok(text.includes("Hindi name unavailable"));
  assert.ok(text.includes("Address unavailable"));
  assert.ok(text.includes("Contact number unavailable"));
  assert.ok(text.includes("Opening hours not configured"));
  assert.ok(text.includes("INACTIVE"));
  assert.ok(text.includes("Store is currently marked inactive."));

  const refreshBtn = findNodes(
    tree,
    (node) =>
      node.type === "Pressable" &&
      node.props?.accessibilityLabel === "Refresh Store Information",
  )[0];
  assert.ok(refreshBtn);

  // Rapid double-tap while first request is still pending must only invoke loadProfile once.
  refreshBtn.props.onPress();
  refreshBtn.props.onPress();
  assert.equal(callCount, 1);

  resolvePending?.({
    status: "ready",
    profile: VALID_CUSTOMER_PROFILE,
    requestId: "req-done",
  });
  await Promise.resolve();

  // Subsequent refresh after completion is allowed cleanly.
  refreshBtn.props.onPress();
  assert.equal(callCount, 2);
});

test("CustomerDashboardScreen switches live to Hindi (Devanagari) while keeping customer & store values untranslated and navigation working", () => {
  const navCalls = [];
  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    getParent() {
      return { canGoBack: () => false, goBack: () => {} };
    },
  };

  const localizationModPromise = import("../src/localization/index.ts");
  return localizationModPromise.then(({ createTranslator }) => {
    globalThis.__DASHBOARD_LANG_CTX__ = {
      language: "hi",
      isHydrated: true,
      isSaving: false,
      setLanguage: async () => {},
      toggleLanguage: async () => {},
      t: createTranslator("hi"),
    };

    try {
      const tree = renderTree(
        React.createElement(dashboardMod.CustomerDashboardScreen, {
          navigation,
          initialState: {
            status: "ready",
            profile: VALID_CUSTOMER_PROFILE,
            requestId: "req-hi",
          },
        }),
      );

      const text = collectStrings(tree).join(" | ");
      assert.ok(text.includes("स्मार्ट किराना"));
      assert.ok(text.includes("नमस्ते, Ananya Sharma"));
      assert.ok(text.includes("किराना स्टोर विवरण"));
      assert.ok(text.includes("12 Market Road, Jaipur"));
      assert.ok(text.includes("+919811112222"));
      assert.ok(text.includes("उत्पाद सूची देखें"));
      assert.ok(text.includes("मेरे ऑर्डर"));

      const featureButtons = findNodes(
        tree,
        (node) =>
          node.type === "Pressable" &&
          node.props?.accessibilityRole === "button" &&
          typeof node.props?.onPress === "function" &&
          typeof node.props?.accessibilityLabel === "string" &&
          node.props.accessibilityLabel.includes(" - "),
      );
      assert.equal(featureButtons.length, 5);
      for (const btn of featureButtons) {
        btn.props.onPress();
      }
      assert.deepEqual(
        navCalls.map((call) => call.route),
        [
          "CustomerCatalogPlaceholder",
          "CustomerShoppingList",
          "CustomerSavedLists",
          "CustomerOrdersPlaceholder",
          "CustomerRoutePlaceholder",
        ],
      );
    } finally {
      delete globalThis.__DASHBOARD_LANG_CTX__;
    }
  });
});
