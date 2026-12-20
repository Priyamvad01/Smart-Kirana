import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CommonActions, StackRouter } from "@react-navigation/routers";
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
          "export function useState(initial) { const store = globalThis.__WCR_HOOKS__; return store ? store.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) { if (globalThis.__WCR_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) { return globalThis.__WCR_LANG_CTX__; } if (globalThis.__WCR_CTX__ && ctx?._currentValue === null) { return globalThis.__WCR_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { const store = globalThis.__WCR_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:async-storage") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export default { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__WCR_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__WCR_RN_STUB__;\n" +
          "export const ActivityIndicator = rn.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = rn.KeyboardAvoidingView;\n" +
          "export const Platform = rn.Platform;\n" +
          "export const Pressable = rn.Pressable;\n" +
          "export const ScrollView = rn.ScrollView;\n" +
          "export const StyleSheet = rn.StyleSheet;\n" +
          "export const Text = rn.Text;\n" +
          "export const TextInput = rn.TextInput;\n" +
          "export const View = rn.View;\n" +
          "export const useWindowDimensions = rn.useWindowDimensions;\n" +
          "export default rn;\n",
      };
    }
    if (url === "virtual:safe-area") {
      globalThis.__WCR_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__WCR_SA_STUB__;\n" +
          "export const SafeAreaView = sa.SafeAreaView;\n" +
          "export const useSafeAreaInsets = sa.useSafeAreaInsets;\n" +
          "export default sa;\n",
      };
    }
    if (url.startsWith("file://") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
      const filePath = fileURLToPath(url);
      const src = fs.readFileSync(filePath, "utf8");
      const out = ts.transpileModule(src, {
        fileName: filePath,
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
      });
      return { shortCircuit: true, format: "module", source: out.outputText };
    }
    return nextLoad(url, context);
  },
});

function createKeyedHookRuntime() {
  const scopes = new Map();
  let stateIdx = 0;
  let refIdx = 0;
  return {
    run(key, fn) {
      let scope = scopes.get(key);
      if (!scope) {
        scope = { states: [], refs: [] };
        scopes.set(key, scope);
      }
      const boundScope = scope;
      stateIdx = 0;
      refIdx = 0;
      globalThis.__WCR_HOOKS__ = {
        useState(initial) {
          const idx = stateIdx++;
          if (!(idx in boundScope.states)) {
            boundScope.states[idx] = typeof initial === "function" ? initial() : initial;
          }
          const setter = (next) => {
            boundScope.states[idx] =
              typeof next === "function" ? next(boundScope.states[idx]) : next;
          };
          return [boundScope.states[idx], setter];
        },
        useRef(initial) {
          const idx = refIdx++;
          if (!(idx in boundScope.refs)) {
            boundScope.refs[idx] = { current: initial };
          }
          return boundScope.refs[idx];
        },
      };
      try {
        return fn();
      } finally {
        globalThis.__WCR_HOOKS__ = undefined;
      }
    },
  };
}

function renderTreeKeyed(element, runtime, key) {
  return runtime.run(key, () => renderElement(element));
}

function renderElement(node) {
  if (node === null || node === undefined || typeof node === "boolean") return null;
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(renderElement);
  if (typeof node.type === "function") return renderElement(node.type(node.props));
  return {
    type: node.type,
    props: node.props ?? {},
    children: renderElement(node.props?.children),
  };
}

function collectNodes(tree, predicate, out = []) {
  if (!tree) return out;
  if (Array.isArray(tree)) {
    for (const item of tree) collectNodes(item, predicate, out);
    return out;
  }
  if (typeof tree === "object") {
    if (predicate(tree)) out.push(tree);
    collectNodes(tree.children, predicate, out);
  }
  return out;
}

function collectText(tree) {
  const parts = [];
  function walk(node) {
    if (node === null || node === undefined) return;
    if (typeof node === "string" || typeof node === "number") {
      parts.push(String(node));
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node === "object") walk(node.children);
  }
  walk(tree);
  return parts.join(" | ");
}

const wbSvc = await import("../src/services/walkinBillingService.ts");
const apiMod = await import("../src/services/apiClient.ts");
const tokenMod = await import("../src/services/tokenProvider.ts");
const locMod = await import("../src/localization/index.ts");
const entryMod = await import("../src/screens/ShopkeeperWalkinBillEntryScreen.tsx");
const regMod = await import("../src/screens/ShopkeeperWalkinCustomerRegisterScreen.tsx");

const STORE_ID = "store-p58-1";

test("Phase 58 registration service validators, OTP dispatch, duplicate/OTP failure mapping, and auto selection work safely", async () => {
  assert.equal(wbSvc.validateWalkinRegistrationName("  A  "), null);
  assert.equal(wbSvc.validateWalkinRegistrationName("  Ramesh   Verma "), "Ramesh Verma");
  assert.equal(wbSvc.normalizeAndValidateIndianMobileInput("5123456789"), null);
  assert.equal(wbSvc.normalizeAndValidateIndianMobileInput("09823456789"), "+919823456789");
  assert.equal(wbSvc.validateWalkinOtpInput("12345"), null);
  assert.equal(wbSvc.validateWalkinOtpInput("482910"), "482910");
  assert.equal(wbSvc.validateWalkinPinInput("123"), null);
  assert.equal(wbSvc.validateWalkinPinInput("4321"), "4321");

  // Unauthenticated OTP call
  const missingTok = await wbSvc.requestWalkinCustomerRegistrationOtp({
    mobileNumber: "9823456789",
  });
  assert.equal(missingTok.status, "unauthenticated");

  // Duplicate mobile 409 handling
  const dupClient = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: false,
          message: "A customer account with this mobile number is already registered in this store.",
          data: null,
          error: {
            code: "CONFLICT",
            details: null,
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
  });
  const dupRes = await wbSvc.requestWalkinCustomerRegistrationOtp({
    client: dupClient,
    mobileNumber: "9811112222",
    expectedStoreId: STORE_ID,
  });
  assert.equal(dupRes.status, "duplicate_customer");

  // Valid OTP dispatch + store mismatch check
  const otpClient = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          message: "ok",
          data: {
            store_id: STORE_ID,
            mobile_number_masked: "+91******6789",
            delivery_channel: "WHATSAPP",
            delivery_status: "SENT",
            expires_in_seconds: 300,
            dev_mock_otp: null,
          },
          meta: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });
  const otpOk = await wbSvc.requestWalkinCustomerRegistrationOtp({
    client: otpClient,
    mobileNumber: "9823456789",
    expectedStoreId: STORE_ID,
  });
  assert.equal(otpOk.status, "ready");
  assert.equal(otpOk.otpInfo.delivery_channel, "WHATSAPP");

  const otpMismatch = await wbSvc.requestWalkinCustomerRegistrationOtp({
    client: otpClient,
    mobileNumber: "9823456789",
    expectedStoreId: "other-store",
  });
  assert.equal(otpMismatch.status, "unavailable");
  assert.equal(otpMismatch.errorKind, "isolation_mismatch");

  // PIN mismatch rejected locally without HTTP call
  const mismatchPin = await wbSvc.registerWalkinCustomerWithOtp({
    fullName: "Meera Nair",
    mobileNumber: "9823456789",
    otpCode: "482910",
    pin: "4321",
    confirmPin: "9999",
    preferredLanguage: "hi",
  });
  assert.equal(mismatchPin.status, "invalid_input");
  assert.equal(mismatchPin.field, "confirm_pin");

  // Wrong OTP mapped to otp_failed
  const badOtpClient = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: false,
          message: "Invalid verification OTP.",
          data: null,
          error: {
            code: "INVALID_OTP",
            details: { attempts_remaining: 2 },
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
  });
  const badOtpRes = await wbSvc.registerWalkinCustomerWithOtp({
    client: badOtpClient,
    fullName: "Meera Nair",
    mobileNumber: "9823456789",
    otpCode: "482910",
    pin: "4321",
    confirmPin: "4321",
    preferredLanguage: "hi",
  });
  assert.equal(badOtpRes.status, "otp_failed");
  assert.equal(badOtpRes.attemptsRemaining, 2);

  // Successful registration returns 201 and auto-built REGISTERED selection
  const regClient = apiMod.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: tokenMod.createVolatileTokenProvider("shop-jwt"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          message: "created",
          data: {
            user_id: "user-58",
            customer_id: "cust-58",
            store_id: STORE_ID,
            role: "CUSTOMER",
            customer_name: "Meera Nair",
            mobile_number: "+919823456789",
            mobile_number_masked: "+91******6789",
            preferred_language: "hi",
            is_active: true,
            total_outstanding_udhaar: "0.00",
            outstanding_invoice_count: 0,
            currency: "INR",
            registered_at: "2026-12-19T01:30:00Z",
          },
          meta: null,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
  });
  const regOk = await wbSvc.registerWalkinCustomerWithOtp({
    client: regClient,
    fullName: "Meera Nair",
    mobileNumber: "9823456789",
    otpCode: "482910",
    pin: "4321",
    confirmPin: "4321",
    preferredLanguage: "hi",
    expectedStoreId: STORE_ID,
  });
  assert.equal(regOk.status, "ready");
  assert.equal(regOk.selection.mode, "REGISTERED");
  assert.equal(regOk.selection.customer.customer_id, "cust-58");
});

test("Phase 58 UI covers navigation from search, OTP+PIN registration, duplicate fallback, auto-selection persistence, and EN/HI copy", async () => {
  const runtime = createKeyedHookRuntime();
  const navCalls = [];
  const navigation = {
    navigate(route, params) {
      navCalls.push({ route, params });
    },
    goBack() {
      navCalls.push({ route: "goBack" });
    },
  };

  let ctxSelection = null;
  globalThis.__WCR_CTX__ = {
    get selectedCustomer() {
      return ctxSelection;
    },
    selectCustomer(next, expected) {
      if (expected && next.storeId !== expected) return false;
      ctxSelection = next;
      return true;
    },
    clearSelectedCustomer() {
      ctxSelection = null;
    },
  };

  try {
    // 1. Entry screen navigates to ShopkeeperWalkinCustomerRegister with numeric search prefill
    const renderEntry = () =>
      renderTreeKeyed(
        React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
          navigation,
          expectedStoreId: STORE_ID,
          initialSearchState: {
            status: "ready",
            storeId: STORE_ID,
            query: null,
            normalizedMobile: null,
            customers: [],
            meta: {
              page: 1,
              page_size: 20,
              total_items: 0,
              total_pages: 0,
              has_next: false,
              has_previous: false,
            },
            requestId: "r-empty",
          },
        }),
        runtime,
        "wcr-entry",
      );

    let entryTree = renderEntry();
    assert.ok(collectText(entryTree).includes("Register New Customer"));
    assert.equal(ctxSelection, null); // Empty search does not auto-create or select customer

    const regBtn = collectNodes(
      entryTree,
      (n) =>
        n.type === "Pressable" &&
        collectText(n).includes("Register New Customer"),
    )[0];
    assert.ok(regBtn);
    regBtn.props.onPress();
    assert.equal(navCalls[0].route, "ShopkeeperWalkinCustomerRegister");
    assert.equal(navCalls[0].params.expectedStoreId, STORE_ID);

    // 2. Duplicate customer notice directs cleanly back to Customer Search
    const dupTree = renderTreeKeyed(
      React.createElement(regMod.ShopkeeperWalkinCustomerRegisterScreen, {
        navigation,
        expectedStoreId: STORE_ID,
        initialOtpState: {
          status: "duplicate_customer",
          normalizedMobile: "+919811112222",
          message: "Already registered.",
          requestId: "r-dup",
        },
      }),
      runtime,
      "wcr-dup",
    );
    const dupText = collectText(dupTree);
    assert.ok(dupText.includes("Customer Account Already Exists"));
    assert.ok(dupText.includes("Back to Customer Search"));

    // 3. Complete OTP request + Registration + Automatic selection inside WalkinBillingContext
    const selectedCallbacks = [];
    const regKey = "wcr-flow";
    const renderReg = () =>
      renderTreeKeyed(
        React.createElement(regMod.ShopkeeperWalkinCustomerRegisterScreen, {
          navigation,
          route: {
            key: "reg",
            name: "ShopkeeperWalkinCustomerRegister",
            params: { expectedStoreId: STORE_ID, prefillMobile: "9823456789" },
          },
          expectedStoreId: STORE_ID,
          onRegisteredAndSelected: (sel) => selectedCallbacks.push(sel),
          requestOtp: async () => ({
            status: "ready",
            normalizedMobile: "+919823456789",
            otpInfo: {
              store_id: STORE_ID,
              mobile_number_masked: "+91******6789",
              delivery_channel: "MOCK",
              delivery_status: "SENT",
              expires_in_seconds: 300,
              dev_mock_otp: "482910",
            },
            requestId: "r-otp",
          }),
          registerCustomer: async () => ({
            status: "ready",
            customer: {
              user_id: "user-58",
              customer_id: "cust-58",
              store_id: STORE_ID,
              role: "CUSTOMER",
              customer_name: "Meera Nair",
              mobile_number: "+919823456789",
              mobile_number_masked: "+91******6789",
              preferred_language: "hi",
              is_active: true,
              total_outstanding_udhaar: "0.00",
              outstanding_invoice_count: 0,
              currency: "INR",
              registered_at: "2026-12-19T01:30:00Z",
            },
            selection: {
              mode: "REGISTERED",
              storeId: STORE_ID,
              customer: {
                customer_id: "cust-58",
                store_id: STORE_ID,
                customer_name: "Meera Nair",
                mobile_number: "+919823456789",
                mobile_number_masked: "+91******6789",
                is_active: true,
                total_outstanding_udhaar: "0.00",
                outstanding_invoice_count: 0,
                currency: "INR",
              },
            },
            requestId: "r-reg",
          }),
        }),
        runtime,
        regKey,
      );

    let regTree = renderReg();
    const inputsBefore = collectNodes(regTree, (n) => n.type === "TextInput");
    inputsBefore[0].props.onChangeText("Meera Nair"); // full name
    const langHiBtn = collectNodes(
      regTree,
      (n) => n.type === "Pressable" && collectText(n).includes("हिन्दी (HI)"),
    )[0];
    langHiBtn.props.onPress();
    regTree = renderReg();
    const sendOtpBtn = collectNodes(
      regTree,
      (n) =>
        n.type === "Pressable" &&
        collectText(n).includes("Send Verification OTP"),
    )[0];
    await sendOtpBtn.props.onPress();

    regTree = renderReg();
    const afterOtpText = collectText(regTree);
    assert.ok(afterOtpText.includes("Local Dev Mock OTP: 482910"));

    const inputsAfterOtp = collectNodes(regTree, (n) => n.type === "TextInput");
    inputsAfterOtp[2].props.onChangeText("482910"); // otp
    inputsAfterOtp[3].props.onChangeText("4321"); // pin
    inputsAfterOtp[4].props.onChangeText("4321"); // confirm pin
    regTree = renderReg();

    const submitBtn = collectNodes(
      regTree,
      (n) =>
        n.type === "Pressable" &&
        collectText(n).includes("Verify OTP & Register Customer"),
    )[0];
    await submitBtn.props.onPress();

    regTree = renderReg();
    const doneText = collectText(regTree);
    assert.ok(doneText.includes("Customer Registered & Selected"));
    assert.ok(doneText.includes("Meera Nair"));
    assert.ok(doneText.includes("+919823456789"));
    assert.equal(selectedCallbacks.length, 1);
    assert.equal(ctxSelection?.mode, "REGISTERED");
    assert.equal(ctxSelection?.customer.customer_id, "cust-58");

    // 4. Returning to Entry screen automatically renders Selected Customer Summary from WalkinBillingContext!
    // Wait: renderEntry uses Entry's hook runtime key, let's check using a fresh Entry render reading shared ctxSelection
    const entrySyncedText = collectText(
      renderTreeKeyed(
        React.createElement(entryMod.ShopkeeperWalkinBillEntryScreen, {
          navigation,
          expectedStoreId: STORE_ID,
          initialSearchState: {
            status: "ready",
            storeId: STORE_ID,
            query: null,
            normalizedMobile: null,
            customers: [],
            meta: {
              page: 1,
              page_size: 20,
              total_items: 0,
              total_pages: 0,
              has_next: false,
              has_previous: false,
            },
            requestId: "r-synced",
          },
        }),
        runtime,
        "wcr-entry-synced",
      ),
    );
    assert.ok(entrySyncedText.includes("Selected Customer for This Bill"));
    assert.ok(entrySyncedText.includes("Meera Nair"));
    assert.ok(entrySyncedText.includes("+919823456789"));

    // 5. Hindi localization check
    globalThis.__WCR_LANG_CTX__ = {
      language: "hi",
      isHydrated: true,
      isSaving: false,
      setLanguage: async () => {},
      toggleLanguage: async () => {},
      t: locMod.createTranslator("hi"),
    };
    const hiRegText = collectText(renderReg());
    assert.ok(hiRegText.includes("नया ग्राहक पंजीकृत करें"));
    assert.ok(hiRegText.includes("ग्राहक पंजीकृत और चयनित हो गया"));

    // 6. StackRouter route check
    const stack = StackRouter({
      initialRouteName: "ShopkeeperTabs",
      screens: {
        ShopkeeperTabs: {},
        ShopkeeperWalkinBillEntry: {},
        ShopkeeperWalkinCustomerRegister: {},
      },
    });
    const sOpts = {
      routeNames: [
        "ShopkeeperTabs",
        "ShopkeeperWalkinBillEntry",
        "ShopkeeperWalkinCustomerRegister",
      ],
      routeParamList: {
        ShopkeeperTabs: undefined,
        ShopkeeperWalkinBillEntry: undefined,
        ShopkeeperWalkinCustomerRegister: undefined,
      },
      routeGetIdList: {},
    };
    let sState = stack.getStateForAction(
      stack.getInitialState(sOpts),
      CommonActions.navigate("ShopkeeperWalkinCustomerRegister", {
        expectedStoreId: STORE_ID,
        prefillMobile: "9823456789",
      }),
      sOpts,
    );
    assert.equal(
      sState?.routes[sState.routes.length - 1]?.name,
      "ShopkeeperWalkinCustomerRegister",
    );
  } finally {
    delete globalThis.__WCR_CTX__;
    delete globalThis.__WCR_LANG_CTX__;
  }
});
