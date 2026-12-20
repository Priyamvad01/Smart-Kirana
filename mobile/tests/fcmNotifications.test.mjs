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

const openSettingsCalls = [];
const rnStub = {
  ActivityIndicator: makeStub("ActivityIndicator"),
  KeyboardAvoidingView: makeStub("KeyboardAvoidingView"),
  Linking: {
    async openSettings() {
      openSettingsCalls.push("openSettings");
    },
  },
  Platform: {
    OS: "android",
    select(spec) {
      return spec.android ?? spec.default;
    },
  },
  Pressable: makeStub("Pressable"),
  ScrollView: makeStub("ScrollView"),
  StyleSheet: {
    hairlineWidth: 1,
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

const memStorage = new Map();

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
    if (specifier === "@react-navigation/native") {
      return { shortCircuit: true, url: "virtual:react-navigation-native" };
    }
    if (specifier === "@react-navigation/native-stack") {
      return { shortCircuit: true, url: "virtual:react-navigation-stack" };
    }
    if (specifier === "@react-navigation/bottom-tabs") {
      return { shortCircuit: true, url: "virtual:react-navigation-tabs" };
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
          "export function useState(initial) { const store = globalThis.__FCM_HOOKS__; return store ? store.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) { return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { const store = globalThis.__FCM_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__FCM_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__FCM_RN_STUB__;\n" +
          "export const ActivityIndicator = rn.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = rn.KeyboardAvoidingView;\n" +
          "export const Linking = rn.Linking;\n" +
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
      globalThis.__FCM_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__FCM_SA_STUB__;\n" +
          "export const SafeAreaView = sa.SafeAreaView;\n" +
          "export const useSafeAreaInsets = sa.useSafeAreaInsets;\n" +
          "export default sa;\n",
      };
    }
    if (
      url === "virtual:react-navigation-native" ||
      url === "virtual:react-navigation-stack" ||
      url === "virtual:react-navigation-tabs"
    ) {
      return {
        shortCircuit: true,
        format: "module",
        source:
          'import React from "real:react";\n' +
          "const stubComp = (name) => (props) => React.createElement(name, props, props?.children);\n" +
          'export const NavigationContainer = stubComp("NavigationContainer");\n' +
          "export function createNavigationContainerRef() { return { isReady: () => true, navigate: () => {} }; }\n" +
          'export function createNativeStackNavigator() { return { Navigator: stubComp("StackNavigator"), Screen: stubComp("StackScreen") }; }\n' +
          'export function createBottomTabNavigator() { return { Navigator: stubComp("TabNavigator"), Screen: stubComp("TabScreen") }; }\n',
      };
    }
    if (url === "virtual:async-storage") {
      globalThis.__FCM_MEM_STORAGE__ = memStorage;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const mem = globalThis.__FCM_MEM_STORAGE__;\n" +
          "export default {\n" +
          "  async getItem(k) { return mem.get(k) ?? null; },\n" +
          "  async setItem(k, v) { mem.set(k, v); },\n" +
          "  async removeItem(k) { mem.delete(k); },\n" +
          "};\n",
      };
    }
    if (url.startsWith(pathToFileURL(SRC_ROOT).href)) {
      const filePath = fileURLToPath(url);
      const sourceText = fs.readFileSync(filePath, "utf8");
      const compiled = ts.transpileModule(sourceText, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
        fileName: filePath,
      });
      return {
        shortCircuit: true,
        format: "module",
        source: compiled.outputText,
      };
    }
    return nextLoad(url, context);
  },
});

const [
  fcmUtilsMod,
  fcmServiceMod,
  bannerMod,
  enMod,
  hiMod,
  rootNavMod,
] = await Promise.all([
  import(pathToFileURL(path.join(SRC_ROOT, "utils", "fcmNotifications.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "services", "fcmNotificationService.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "components", "NotificationPermissionBanner.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "localization", "en.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "localization", "hi.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "navigation", "RootNavigator.tsx")).href),
]);

const {
  parsePushNotificationPayload,
  resolveNotificationNavigationTarget,
  shouldPromptForNotificationPermission,
} = fcmUtilsMod;

const {
  syncFcmDeviceTokenForSession,
  clearFcmDeviceTokenOnLogout,
  registerFcmDeviceToken,
  configureAndroidNotificationsRuntime,
} = fcmServiceMod;

const { NotificationPermissionBanner } = bannerMod;
const { dispatchNotificationNavigation } = rootNavMod;

function collectNodes(node, pred, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, pred, acc);
    return acc;
  }
  if (React.isValidElement(node)) {
    if (pred(node)) acc.push(node);
    collectNodes(node.props?.children, pred, acc);
  }
  return acc;
}

function expandElementTree(element) {
  if (!element || typeof element !== "object" || Array.isArray(element)) return element;
  if (!React.isValidElement(element)) return element;
  if (typeof element.type === "function") {
    return expandElementTree(element.type(element.props));
  }
  const nextChildren = React.Children.map(element.props?.children, (child) =>
    expandElementTree(child),
  );
  return React.cloneElement(element, element.props, ...(nextChildren ?? []));
}

function createHookRunner(renderFn) {
  const states = [];
  const refs = [];
  let stateIdx = 0;
  let refIdx = 0;
  const hooks = {
    useState(initial) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === "function" ? initial() : initial;
      }
      return [
        states[idx],
        (next) => {
          states[idx] = typeof next === "function" ? next(states[idx]) : next;
        },
      ];
    },
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
  };
  return {
    render() {
      stateIdx = 0;
      refIdx = 0;
      globalThis.__FCM_HOOKS__ = hooks;
      try {
        return expandElementTree(renderFn());
      } finally {
        globalThis.__FCM_HOOKS__ = undefined;
      }
    },
  };
}

test("fcmNotifications validates payloads, enforces role/store isolation, and maps fallback routes safely", () => {
  const STORE_ID = "store-alpha-01";

  // 1. Invalid / missing payload ignored cleanly
  assert.equal(parsePushNotificationPayload(null), null);
  assert.equal(parsePushNotificationPayload({ event_type: "UNKNOWN", store_id: STORE_ID }), null);

  // 2. Store mismatch and role mismatch blocked
  assert.deepEqual(
    resolveNotificationNavigationTarget({
      rawData: {
        event_type: "NEW_ORDER",
        store_id: "store-other-99",
        order_id: "ord-123",
      },
      currentRole: "SHOPKEEPER",
      expectedStoreId: STORE_ID,
    }),
    { status: "ignore", reason: "store_mismatch" },
  );

  assert.deepEqual(
    resolveNotificationNavigationTarget({
      rawData: {
        event_type: "INVOICE_GENERATED",
        store_id: STORE_ID,
        invoice_id: "inv-123",
      },
      currentRole: "SHOPKEEPER",
      expectedStoreId: STORE_ID,
    }),
    { status: "ignore", reason: "role_mismatch" },
  );

  // 3. Valid NEW_ORDER navigates Shopkeeper -> ShopkeeperOrderDetails; missing orderId falls back safely
  const shopTarget = resolveNotificationNavigationTarget({
    rawData: {
      event_type: "NEW_ORDER",
      store_id: STORE_ID,
      order_id: "ord-555",
      order_number: "ORD-000555",
    },
    currentRole: "SHOPKEEPER",
    expectedStoreId: STORE_ID,
  });
  assert.equal(shopTarget.status, "navigate_shopkeeper");

  const shopFallback = resolveNotificationNavigationTarget({
    rawData: { event_type: "NEW_ORDER", store_id: STORE_ID },
    currentRole: "SHOPKEEPER",
    expectedStoreId: STORE_ID,
  });
  assert.equal(shopFallback.status, "fallback_shopkeeper");

  // 4. Valid INVOICE_GENERATED -> CustomerPayment; PAYMENT_RECORDED -> CustomerPaymentHistory
  const invTarget = resolveNotificationNavigationTarget({
    rawData: {
      event_type: "INVOICE_GENERATED",
      store_id: STORE_ID,
      invoice_id: "inv-888",
      invoice_number: "INV-000888",
    },
    currentRole: "CUSTOMER",
    expectedStoreId: STORE_ID,
  });
  assert.equal(invTarget.status, "navigate_customer_payment");

  const payTarget = resolveNotificationNavigationTarget({
    rawData: {
      event_type: "PAYMENT_RECORDED",
      store_id: STORE_ID,
      invoice_id: "inv-888",
      payment_id: "pay-111",
    },
    currentRole: "CUSTOMER",
    expectedStoreId: STORE_ID,
  });
  assert.equal(payTarget.status, "navigate_customer_history");

  // 5. Permission prompt never nags once denied or OS-blocked
  assert.equal(
    shouldPromptForNotificationPermission({
      uiState: "undetermined",
      hasPromptedBefore: false,
      canAskAgain: true,
    }),
    true,
  );
  assert.equal(
    shouldPromptForNotificationPermission({
      uiState: "denied",
      hasPromptedBefore: true,
      canAskAgain: true,
    }),
    false,
  );
  assert.equal(
    shouldPromptForNotificationPermission({
      uiState: "blocked_os",
      hasPromptedBefore: false,
      canAskAgain: false,
    }),
    false,
  );
});

test("fcmNotificationService syncs token, avoids duplicates, handles rotation, missing Firebase config, and logout deactivation", async () => {
  memStorage.clear();
  const requests = [];
  const fakeClient = {
    async requestEnvelope(pathArg, opts) {
      requests.push({ pathArg, opts });
      return {
        requestId: "req-fcm-1",
        data: {
          token_id: "tok-row-1",
          store_id: "store-1",
          user_id: "user-1",
          role: "CUSTOMER",
          fcm_token_masked: `****${String(opts.body.fcm_token).slice(-8)}`,
          is_active: pathArg.includes("unregister") ? false : true,
        },
      };
    },
  };

  let currentPushToken = "fcm_android_live_token_initial_12345678";
  let currentPerm = { status: "granted", canAskAgain: true };
  let handlerConfigured = false;
  let channelConfigured = false;

  const adapter = {
    async getPermissionsAsync() {
      return currentPerm;
    },
    async requestPermissionsAsync() {
      return currentPerm;
    },
    async getDevicePushTokenAsync() {
      return { type: "android", data: currentPushToken };
    },
    setNotificationHandler() {
      handlerConfigured = true;
    },
    async setNotificationChannelAsync() {
      channelConfigured = true;
    },
  };

  await configureAndroidNotificationsRuntime(adapter);
  assert.equal(handlerConfigured, true);
  assert.equal(channelConfigured, true);

  // First sync registers token
  const res1 = await syncFcmDeviceTokenForSession({
    userId: "user-1",
    storeId: "store-1",
    requestPermissionIfUndetermined: false,
    adapter,
    client: fakeClient,
  });
  assert.equal(res1.status, "registered");
  assert.equal(requests.length, 1);

  // Second sync with same user/store/token skips duplicate API call
  const res2 = await syncFcmDeviceTokenForSession({
    userId: "user-1",
    storeId: "store-1",
    requestPermissionIfUndetermined: false,
    adapter,
    client: fakeClient,
  });
  assert.equal(res2.status, "already_synced");
  assert.equal(requests.length, 1);

  // Token refresh forwards previous_fcm_token for deactivation
  currentPushToken = "fcm_android_live_token_rotated_99887766";
  const res3 = await syncFcmDeviceTokenForSession({
    userId: "user-1",
    storeId: "store-1",
    requestPermissionIfUndetermined: false,
    adapter,
    client: fakeClient,
  });
  assert.equal(res3.status, "registered");
  assert.equal(
    requests[1].opts.body.previous_fcm_token,
    "fcm_android_live_token_initial_12345678",
  );

  // Logout deactivates stored token
  await clearFcmDeviceTokenOnLogout({
    client: fakeClient,
    expectedStoreId: "store-1",
  });
  assert.equal(requests[2].pathArg, "/notifications/device-tokens/unregister");
  assert.equal(requests[2].opts.body.fcm_token, currentPushToken);

  // Missing Firebase config handled gracefully
  const unconfigured = await syncFcmDeviceTokenForSession({
    userId: "user-1",
    storeId: "store-1",
    requestPermissionIfUndetermined: false,
    adapter: {
      async getPermissionsAsync() {
        return { status: "granted", canAskAgain: true };
      },
      async requestPermissionsAsync() {
        return { status: "granted", canAskAgain: true };
      },
      async getDevicePushTokenAsync() {
        throw new Error("Default FirebaseApp is not initialized");
      },
    },
    client: fakeClient,
  });
  assert.equal(unconfigured.status, "firebase_unconfigured");

  // Unauthenticated client fails closed cleanly
  const unauthRes = await registerFcmDeviceToken({
    fcmToken: currentPushToken,
  });
  assert.equal(unauthRes.status, "unauthenticated");
});

test("NotificationPermissionBanner handles undetermined opt-in, denied guidance, OS-blocked settings, and bilingual copy", async () => {
  for (const key of Object.keys(enMod.enTranslations.notifications)) {
    assert.ok(enMod.enTranslations.notifications[key].length > 0);
    assert.ok(hiMod.hiTranslations.notifications[key].length > 0);
  }

  let syncCalled = 0;
  const undeterminedRunner = createHookRunner(() =>
    React.createElement(NotificationPermissionBanner, {
      role: "CUSTOMER",
      userId: "u-1",
      storeId: "s-1",
      initialPermissionState: "undetermined",
      onSyncSession: async () => {
        syncCalled += 1;
        return {
          status: "permission_denied",
          permissionState: "denied",
          message: "Denied",
        };
      },
    }),
  );

  const tree1 = undeterminedRunner.render();
  const enableBtn = collectNodes(
    tree1,
    (el) =>
      el.type === "Pressable" &&
      String(el.props.accessibilityLabel ?? "") ===
        enMod.enTranslations.notifications.enableButton,
  )[0];
  assert.ok(enableBtn);
  await enableBtn.props.onPress();
  assert.equal(syncCalled, 1);

  // Denied state transitions to Open Android Settings without re-prompting button
  const tree2 = undeterminedRunner.render();
  const settingsBtn = collectNodes(
    tree2,
    (el) =>
      el.type === "Pressable" &&
      String(el.props.accessibilityLabel ?? "") ===
        enMod.enTranslations.notifications.openSettingsButton,
  )[0];
  assert.ok(settingsBtn);
  openSettingsCalls.length = 0;
  await settingsBtn.props.onPress();
  assert.deepEqual(openSettingsCalls, ["openSettings"]);
});

test("dispatchNotificationNavigation routes notification taps and safe fallback screens accurately", () => {
  const navCalls = [];
  let fallbackTriggered = false;
  const navRef = {
    isReady: () => true,
    navigate(name, params) {
      navCalls.push({ name, params });
    },
  };

  assert.equal(
    dispatchNotificationNavigation({
      rawData: {
        event_type: "NEW_ORDER",
        store_id: "store-1",
        order_id: "ord-1",
        order_number: "ORD-000001",
      },
      currentRole: "SHOPKEEPER",
      expectedStoreId: "store-1",
      navigation: navRef,
    }),
    true,
  );
  assert.equal(navCalls[0].name, "ShopkeeperFlow");
  assert.equal(navCalls[0].params.screen, "ShopkeeperOrderDetails");

  assert.equal(
    dispatchNotificationNavigation({
      rawData: {
        event_type: "INVOICE_GENERATED",
        store_id: "store-1",
      },
      currentRole: "CUSTOMER",
      expectedStoreId: "store-1",
      navigation: navRef,
      onFallbackNotice: () => {
        fallbackTriggered = true;
      },
    }),
    true,
  );
  assert.equal(fallbackTriggered, true);
  assert.equal(navCalls[1].name, "CustomerFlow");
  assert.equal(navCalls[1].params.params.screen, "CustomerOrdersPlaceholder");
});
