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
  Linking: { async openSettings() {} },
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
          "export function useState(initial) { const store = globalThis.__NC_HOOKS__; return store ? store.useState(initial) : [typeof initial === 'function' ? initial() : initial, () => {}]; }\n" +
          "export function useContext(ctx) { return ctx?._currentValue; }\n" +
          "export function useCallback(fn, deps) { const store = globalThis.__NC_HOOKS__; return store?.useCallback ? store.useCallback(fn, deps) : fn; }\n" +
          "export function useEffect(fn, deps) { const store = globalThis.__NC_HOOKS__; if (store?.useEffect) return store.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { const store = globalThis.__NC_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory, deps) { const store = globalThis.__NC_HOOKS__; return store?.useMemo ? store.useMemo(factory, deps) : factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__NC_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__NC_RN_STUB__;\n" +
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
      globalThis.__NC_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__NC_SA_STUB__;\n" +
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
      globalThis.__NC_MEM_STORAGE__ = memStorage;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const mem = globalThis.__NC_MEM_STORAGE__;\n" +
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
  utilsMod,
  serviceMod,
  badgeMod,
  centerViewMod,
  custScreenMod,
  shopScreenMod,
  custDashMod,
  langCtxMod,
  notifCtxMod,
  locMod,
  enMod,
  hiMod,
] = await Promise.all([
  import(pathToFileURL(path.join(SRC_ROOT, "utils", "notificationCenter.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "services", "notificationsCenterService.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "components", "UnreadNotificationBadge.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "components", "NotificationCenterView.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "screens", "CustomerNotificationCenterScreen.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "screens", "ShopkeeperNotificationCenterScreen.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "screens", "CustomerDashboardScreen.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "contexts", "LanguageContext.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "contexts", "NotificationCenterContext.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "localization", "translator.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "localization", "en.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "localization", "hi.ts")).href),
]);

const {
  formatUnreadBadgeCount,
  mergePaginatedNotifications,
  resolveNotificationLocalizedCopy,
  mapNotificationCenterItemToTarget,
} = utilsMod;
const {
  buildNotificationListEndpointPath,
  buildNotificationUnreadCountEndpointPath,
  buildNotificationMarkReadPath,
  buildNotificationReadAllPath,
  loadNotificationsList,
  loadUnreadNotificationCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} = serviceMod;
const { UnreadNotificationBadge } = badgeMod;
const { NotificationCenterView } = centerViewMod;
const { resolveCustomerNotificationRouteAction } = custScreenMod;
const { resolveShopkeeperNotificationRouteAction } = shopScreenMod;
const { CustomerDashboardScreen } = custDashMod;
const { LanguageContext } = langCtxMod;
const { NotificationCenterContext } = notifCtxMod;
const { createTranslator } = locMod;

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

function collectText(node, acc = []) {
  if (typeof node === "string" || typeof node === "number") {
    acc.push(String(node));
    return acc;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, acc);
    return acc;
  }
  if (React.isValidElement(node)) {
    collectText(node.props?.children, acc);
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

function createStatefulHookRunner(renderFn) {
  const states = [];
  const refs = [];
  const memos = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let effectIdx = 0;

  function depsChanged(prevDeps, nextDeps) {
    if (!prevDeps || !nextDeps || prevDeps.length !== nextDeps.length) {
      return true;
    }
    return nextDeps.some((d, i) => !Object.is(d, prevDeps[i]));
  }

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
    useMemo(factory, deps) {
      const idx = memoIdx++;
      const prev = memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        memos[idx] = { value: factory(), deps };
      }
      return memos[idx].value;
    },
    useCallback(fn, deps) {
      const idx = memoIdx++;
      const prev = memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        memos[idx] = { value: fn, deps };
      }
      return memos[idx].value;
    },
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        effects[idx] = { pendingFn: fn, deps, cleanup: prev?.cleanup };
      }
    },
  };

  async function render() {
    stateIdx = 0;
    refIdx = 0;
    memoIdx = 0;
    effectIdx = 0;
    globalThis.__NC_HOOKS__ = hooks;
    let tree;
    try {
      tree = expandElementTree(renderFn());
    } finally {
      globalThis.__NC_HOOKS__ = undefined;
    }

    for (let i = 0; i < effects.length; i += 1) {
      const entry = effects[i];
      if (entry?.pendingFn) {
        const fn = entry.pendingFn;
        entry.pendingFn = null;
        if (typeof entry.cleanup === "function") {
          entry.cleanup();
        }
        entry.cleanup = fn();
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    return tree;
  }

  return { render };
}

function setActiveLanguage(language) {
  LanguageContext._currentValue = {
    language,
    isHydrated: true,
    isSaving: false,
    setLanguage: async () => {},
    toggleLanguage: async () => {},
    t: createTranslator(language),
  };
}

const STORE_ID = "11111111-1111-7111-8111-111111111111";

function makeSampleNotification(overrides = {}) {
  return {
    notification_id: "notif-1",
    store_id: STORE_ID,
    recipient_user_id: "user-cust-1",
    notification_type: "INVOICE_GENERATED",
    reference_type: "INVOICE",
    reference_id: "inv-1",
    order_id: "ord-1",
    order_number: "ORD-2026-0001",
    invoice_id: "inv-1",
    invoice_number: "INV-2026-0001",
    title_en: "Invoice INV-2026-0001 Ready",
    title_hi: "इनवॉइस INV-2026-0001 तैयार है",
    body_en: "Total payable ₹245.00 for your Kirana order.",
    body_hi: "आपके किराना ऑर्डर का कुल बिल ₹245.00 है।",
    is_read: false,
    read_at: null,
    created_at: "2026-12-19T10:15:00+05:30",
    ...overrides,
  };
}

test("Unread count formatter and UnreadNotificationBadge enforce 0-hidden, 99+ cap, and bilingual labels", () => {
  assert.equal(formatUnreadBadgeCount(0), null);
  assert.equal(formatUnreadBadgeCount(-5), null);
  assert.equal(formatUnreadBadgeCount(1), "1");
  assert.equal(formatUnreadBadgeCount(99), "99");
  assert.equal(formatUnreadBadgeCount(100), "99+");
  assert.equal(formatUnreadBadgeCount(245), "99+");

  // Hidden pill when count is 0
  setActiveLanguage("en");
  const zeroTree = expandElementTree(
    React.createElement(UnreadNotificationBadge, {
      unreadCount: 0,
      testID: "badge-zero",
      onPress: () => {},
    }),
  );
  assert.equal(
    collectNodes(zeroTree, (n) => n.props?.testID === "badge-zero-count").length,
    0,
  );
  assert.equal(
    collectNodes(zeroTree, (n) => n.props?.testID === "badge-zero")[0].props.accessibilityLabel,
    "Notifications, no unread alerts",
  );

  // Displays exact 14 and caps >99 as 99+
  const normalTree = expandElementTree(
    React.createElement(UnreadNotificationBadge, {
      unreadCount: 14,
      testID: "badge-14",
      onPress: () => {},
    }),
  );
  assert.equal(
    collectText(collectNodes(normalTree, (n) => n.props?.testID === "badge-14-count")[0]).join(""),
    "14",
  );

  // Hindi label & 99+ cap
  setActiveLanguage("hi");
  const overflowHiTree = expandElementTree(
    React.createElement(UnreadNotificationBadge, {
      unreadCount: 120,
      testID: "badge-hi",
      onPress: () => {},
    }),
  );
  assert.equal(
    collectText(collectNodes(overflowHiTree, (n) => n.props?.testID === "badge-hi-count")[0]).join(""),
    "99+",
  );
  const fullTextHi = collectText(overflowHiTree).join(" ");
  assert.ok(fullTextHi.includes("सूचनाएं"));
  setActiveLanguage("en");
});

test("Notification service builders, pagination deduplication, and API integration enforce store isolation", async () => {
  assert.equal(buildNotificationListEndpointPath("CUSTOMER"), "/customer/notifications");
  assert.equal(buildNotificationListEndpointPath("SHOPKEEPER"), "/shopkeeper/notifications");
  assert.equal(
    buildNotificationUnreadCountEndpointPath("CUSTOMER"),
    "/customer/notifications/unread-count",
  );
  assert.equal(
    buildNotificationMarkReadPath("SHOPKEEPER", "n-42"),
    "/shopkeeper/notifications/n-42/read",
  );
  assert.equal(buildNotificationReadAllPath("CUSTOMER"), "/customer/notifications/read-all");

  // Pagination merge preserves newest order without duplicate IDs
  const n1 = makeSampleNotification({ notification_id: "n-1" });
  const n2 = makeSampleNotification({ notification_id: "n-2" });
  const n3 = makeSampleNotification({ notification_id: "n-3" });
  const merged = mergePaginatedNotifications([n1, n2], [n2, n3]);
  assert.deepEqual(
    merged.map((item) => item.notification_id),
    ["n-1", "n-2", "n-3"],
  );

  // Reject cross-store data safely
  const mismatchClient = {
    async requestEnvelope() {
      return {
        success: true,
        data: {
          store_id: "99999999-9999-7999-8999-999999999999",
          unread_count: 3,
          notifications: [],
        },
        meta: { page: 1, page_size: 20, total_items: 0, total_pages: 0, has_next: false, has_previous: false },
        requestId: "req-1",
      };
    },
  };
  const mismatched = await loadNotificationsList({
    role: "CUSTOMER",
    expectedStoreId: STORE_ID,
    client: mismatchClient,
    tokenProvider: async () => "jwt-token",
  });
  assert.equal(mismatched.status, "unavailable");
  assert.equal(mismatched.errorKind, "invalid_response");

  // Valid customer list, unread count, mark one, mark all
  const validClient = {
    async requestEnvelope(url, init) {
      if (url.startsWith("/customer/notifications/unread-count")) {
        return {
          success: true,
          data: {
            store_id: STORE_ID,
            recipient_user_id: "user-cust-1",
            unread_count: 5,
          },
          requestId: "req-cnt",
        };
      }
      if (url === "/customer/notifications/n-1/read" && init?.method === "POST") {
        return {
          success: true,
          data: {
            notification_id: "n-1",
            store_id: STORE_ID,
            is_read: true,
            read_at: "2026-12-19T11:00:00+05:30",
            unread_count: 4,
          },
          requestId: "req-read-one",
        };
      }
      if (url === "/customer/notifications/read-all" && init?.method === "POST") {
        return {
          success: true,
          data: {
            store_id: STORE_ID,
            marked_count: 4,
            unread_count: 0,
          },
          requestId: "req-read-all",
        };
      }
      return {
        success: true,
        data: {
          store_id: STORE_ID,
          unread_count: 1,
          notifications: [n1],
        },
        meta: { page: 1, page_size: 20, total_items: 1, total_pages: 1, has_next: false, has_previous: false },
        requestId: "req-list",
      };
    },
  };

  const countRes = await loadUnreadNotificationCount({
    role: "CUSTOMER",
    expectedStoreId: STORE_ID,
    client: validClient,
    tokenProvider: async () => "jwt-token",
  });
  assert.equal(countRes.status, "ready");
  assert.equal(countRes.unreadCount, 5);

  const markOneRes = await markNotificationAsRead({
    role: "CUSTOMER",
    notificationId: "n-1",
    expectedStoreId: STORE_ID,
    client: validClient,
    tokenProvider: async () => "jwt-token",
  });
  assert.equal(markOneRes.status, "updated");
  assert.equal(markOneRes.unreadCount, 4);

  const markAllRes = await markAllNotificationsAsRead({
    role: "CUSTOMER",
    expectedStoreId: STORE_ID,
    client: validClient,
    tokenProvider: async () => "jwt-token",
  });
  assert.equal(markAllRes.status, "updated");
  assert.equal(markAllRes.markedCount, 4);
  assert.equal(markAllRes.unreadCount, 0);
});

test("NotificationCenterView handles loading, error+retry, filtering, EN/HI, mark-read double-tap guard, mark-all, pagination, and safe tap navigation", async () => {
  setActiveLanguage("en");
  const contextUpdates = [];
  NotificationCenterContext._currentValue = {
    unreadCount: 2,
    activeRole: "CUSTOMER",
    activeStoreId: STORE_ID,
    isSyncingUnread: false,
    setUnreadCountFromServer: (opts) => contextUpdates.push(opts),
    refreshUnreadCount: async () => null,
    resetNotificationCount: () => {},
  };

  let failFirstLoad = true;
  let markOneCalls = 0;
  let resolveSlowMark = null;
  const navigationTargets = [];

  const page1Items = [
    makeSampleNotification({
      notification_id: "cust-unread-1",
      notification_type: "INVOICE_GENERATED",
      is_read: false,
    }),
    makeSampleNotification({
      notification_id: "cust-read-2",
      notification_type: "PAYMENT_RECORDED",
      reference_type: "PAYMENT",
      reference_id: "pay-2",
      is_read: true,
      read_at: "2026-12-19T09:00:00+05:30",
      title_en: "Payment Received",
      title_hi: "भुगतान प्राप्त हुआ",
      body_en: "Cash payment of ₹245.00 verified.",
      body_hi: "₹245.00 का नकद भुगतान सत्यापित।",
    }),
  ];
  const page2Items = [
    makeSampleNotification({
      notification_id: "cust-unread-1",
      is_read: false,
    }),
    makeSampleNotification({
      notification_id: "cust-page2-3",
      notification_type: "PAYMENT_RECORDED",
      reference_type: "PAYMENT",
      reference_id: "pay-3",
      is_read: false,
      title_en: "Second Installment Confirmed",
      title_hi: "दूसरी किस्त की पुष्टि",
    }),
  ];

  const loadListFn = async ({ page, readStatus }) => {
    if (failFirstLoad) {
      return {
        status: "unavailable",
        errorKind: "network",
        message: "Offline right now",
        requestId: null,
      };
    }
    if (readStatus === "READ") {
      return {
        status: "ready",
        storeId: STORE_ID,
        unreadCount: 2,
        notifications: [],
        meta: { page: 1, page_size: 20, total_items: 0, total_pages: 1, has_next: false, has_previous: false },
        requestId: "req-read-empty",
      };
    }
    if (page === 2) {
      return {
        status: "ready",
        storeId: STORE_ID,
        unreadCount: 2,
        notifications: page2Items,
        meta: { page: 2, page_size: 20, total_items: 3, total_pages: 2, has_next: false, has_previous: true },
        requestId: "req-p2",
      };
    }
    return {
      status: "ready",
      storeId: STORE_ID,
      unreadCount: 2,
      notifications: page1Items,
      meta: { page: 1, page_size: 20, total_items: 3, total_pages: 2, has_next: true, has_previous: false },
      requestId: "req-p1",
    };
  };

  const markReadFn = async ({ notificationId }) => {
    markOneCalls += 1;
    await new Promise((resolve) => {
      resolveSlowMark = resolve;
    });
    return {
      status: "updated",
      notificationId,
      storeId: STORE_ID,
      isRead: true,
      readAt: "2026-12-19T12:00:00+05:30",
      unreadCount: 1,
      requestId: "req-mark-one",
    };
  };

  const markAllReadFn = async () => ({
    status: "updated",
    storeId: STORE_ID,
    markedCount: 1,
    unreadCount: 0,
    requestId: "req-mark-all",
  });

  const runner = createStatefulHookRunner(() =>
    React.createElement(NotificationCenterView, {
      role: "CUSTOMER",
      expectedStoreId: STORE_ID,
      onNavigateTarget: (target, item) => navigationTargets.push({ target, item }),
      loadListFn,
      markReadFn,
      markAllReadFn,
    }),
  );

  // Initial render triggers load -> fails -> renders ErrorState
  await runner.render();
  const errorTree = await runner.render();
  assert.ok(collectNodes(errorTree, (n) => n.props?.testID === "notification-center-error").length > 0);
  const errorComp = collectNodes(errorTree, (n) => n.props?.testID === "notification-center-error")[0];

  // Retry succeeds
  failFirstLoad = false;
  const retryButton = collectNodes(errorComp, (n) => typeof n.props?.onPress === "function")[0];
  retryButton.props.onPress();
  await runner.render();
  const readyTree = await runner.render();

  const listTextEn = collectText(readyTree).join(" ");
  assert.ok(listTextEn.includes("Invoice INV-2026-0001 Ready"));
  assert.ok(listTextEn.includes("Payment Received"));
  assert.equal(contextUpdates.at(-1)?.unreadCount, 2);

  // Only unread card displays Mark Read button; read card does not
  assert.equal(
    collectNodes(readyTree, (n) => n.props?.testID === "notification-mark-read-cust-unread-1").length,
    1,
  );
  assert.equal(
    collectNodes(readyTree, (n) => n.props?.testID === "notification-mark-read-cust-read-2").length,
    0,
  );

  // Load More pagination merges and deduplicates
  const loadMoreBtn = collectNodes(readyTree, (n) => n.props?.testID === "notification-center-load-more")[0];
  assert.ok(loadMoreBtn);
  loadMoreBtn.props.onPress();
  await runner.render();
  const pagedTree = await runner.render();
  assert.equal(collectNodes(pagedTree, (n) => n.props?.testID === "notification-card-cust-unread-1").length, 1);
  assert.equal(collectNodes(pagedTree, (n) => n.props?.testID === "notification-card-cust-page2-3").length, 1);

  // Switch to Hindi and verify localized notification text renders without English-only lock-in
  setActiveLanguage("hi");
  const hiTree = await runner.render();
  const hiText = collectText(hiTree).join(" ");
  assert.ok(hiText.includes("इनवॉइस INV-2026-0001 तैयार है"));
  assert.ok(hiText.includes("दूसरी किस्त की पुष्टि"));
  setActiveLanguage("en");

  // Rapid double-tap Mark Read triggers only 1 network request
  const markOneBtn = collectNodes(pagedTree, (n) => n.props?.testID === "notification-mark-read-cust-unread-1")[0];
  const pA = markOneBtn.props.onPress();
  const pB = markOneBtn.props.onPress();
  resolveSlowMark();
  await Promise.all([pA, pB]);
  assert.equal(markOneCalls, 1);
  const afterMarkOneTree = await runner.render();
  assert.equal(contextUpdates.at(-1)?.unreadCount, 1);

  // Tapping card navigates safely to CustomerPayment
  const pressCard = collectNodes(afterMarkOneTree, (n) => n.props?.testID === "notification-card-press-cust-unread-1")[0];
  await pressCard.props.onPress();
  assert.equal(navigationTargets.length, 1);
  assert.equal(navigationTargets[0].target.status, "navigate_customer_payment");
  assert.equal(navigationTargets[0].target.params.invoiceId, "inv-1");

  // Mark All Read clears remaining unread count to 0
  const markAllBtn = collectNodes(afterMarkOneTree, (n) => n.props?.testID === "notification-center-mark-all-button")[0];
  await markAllBtn.props.onPress();
  await runner.render();
  assert.equal(contextUpdates.at(-1)?.unreadCount, 0);

  // Switching to READ filter shows emptyReadTitle cleanly
  const readFilterBtn = collectNodes(afterMarkOneTree, (n) => n.props?.testID === "notification-filter-read")[0];
  readFilterBtn.props.onPress();
  await runner.render();
  const emptyReadTree = await runner.render();
  assert.ok(collectNodes(emptyReadTree, (n) => n.props?.testID === "notification-center-empty").length > 0);
  assert.ok(collectText(emptyReadTree).join(" ").includes("No Read Notifications Yet"));

  NotificationCenterContext._currentValue = null;
});

test("Notification route mappers enforce role boundaries and safe fallback when reference ID is missing", () => {
  // Customer INVOICE_GENERATED with valid ID -> CustomerPayment
  const invTarget = mapNotificationCenterItemToTarget(
    makeSampleNotification(),
    "CUSTOMER",
    STORE_ID,
  );
  assert.deepEqual(resolveCustomerNotificationRouteAction(invTarget), {
    screen: "CustomerPayment",
    params: {
      invoiceId: "inv-1",
      invoiceNumber: "INV-2026-0001",
      expectedStoreId: STORE_ID,
    },
    usedFallback: false,
  });

  // Malformed item missing reference/invoice falls back cleanly to CustomerTabs -> Orders overview
  const missingInvTarget = mapNotificationCenterItemToTarget(
    makeSampleNotification({ invoice_id: null, reference_id: "", order_id: null }),
    "CUSTOMER",
    STORE_ID,
  );
  assert.deepEqual(resolveCustomerNotificationRouteAction(missingInvTarget), {
    screen: "CustomerTabs",
    params: { screen: "CustomerOrdersPlaceholder" },
    usedFallback: true,
  });

  // Shopkeeper NEW_ORDER -> ShopkeeperOrderDetails; missing order_id -> ShopkeeperTabs -> Orders overview
  const shopValidTarget = mapNotificationCenterItemToTarget(
    makeSampleNotification({
      notification_type: "NEW_ORDER",
      reference_type: "ORDER",
      reference_id: "ord-77",
      order_id: "ord-77",
      order_number: "ORD-2026-0077",
      invoice_id: null,
      invoice_number: null,
    }),
    "SHOPKEEPER",
    STORE_ID,
  );
  assert.deepEqual(resolveShopkeeperNotificationRouteAction(shopValidTarget), {
    screen: "ShopkeeperOrderDetails",
    params: {
      orderId: "ord-77",
      orderNumber: "ORD-2026-0077",
      expectedStoreId: STORE_ID,
    },
    usedFallback: false,
  });

  const shopMissingTarget = mapNotificationCenterItemToTarget(
    makeSampleNotification({
      notification_type: "NEW_ORDER",
      reference_type: "ORDER",
      reference_id: "",
      order_id: null,
      invoice_id: null,
    }),
    "SHOPKEEPER",
    STORE_ID,
  );
  assert.deepEqual(resolveShopkeeperNotificationRouteAction(shopMissingTarget), {
    screen: "ShopkeeperTabs",
    params: { screen: "ShopkeeperOrdersPlaceholder" },
    usedFallback: true,
  });
});

test("CustomerDashboardScreen displays unread badge only when authenticated and preserves EN/HI text", () => {
  setActiveLanguage("en");
  NotificationCenterContext._currentValue = {
    unreadCount: 3,
    activeRole: "CUSTOMER",
    activeStoreId: STORE_ID,
    isSyncingUnread: false,
    setUnreadCountFromServer: () => {},
    refreshUnreadCount: async () => 3,
    resetNotificationCount: () => {},
  };

  const guestTree = expandElementTree(
    React.createElement(CustomerDashboardScreen, {
      navigation: { navigate: () => {}, getParent: () => null },
      initialState: {
        status: "unauthenticated",
        reason: "missing_token",
        message: "Sign in required",
      },
    }),
  );
  assert.equal(
    collectNodes(guestTree, (n) => n.props?.testID === "customer-notifications-badge").length,
    0,
  );

  const navCalls = [];
  const authedTree = expandElementTree(
    React.createElement(CustomerDashboardScreen, {
      navigation: {
        navigate: (...args) => navCalls.push(args),
        getParent: () => null,
      },
      initialState: {
        status: "ready",
        profile: {
          user_id: "u-cust-1",
          customer_id: "c-1",
          store_id: STORE_ID,
          full_name: "Asha Devi",
          mobile_number: "+919876543210",
          preferred_language: "hi",
          is_active: true,
          store: {
            store_id: STORE_ID,
            name_en: "Sharma Kirana",
            name_hi: "शर्मा किराना",
            is_active: true,
            address_line_1: "Main Bazaar",
            city: "Jaipur",
            state: "RJ",
            pincode: "302001",
            phone_number: "+919876500000",
          },
        },
      },
    }),
  );
  const badgeNodes = collectNodes(
    authedTree,
    (n) => n.props?.testID === "customer-notifications-badge",
  );
  assert.equal(badgeNodes.length, 1);
  assert.equal(
    collectText(collectNodes(badgeNodes[0], (n) => n.props?.testID === "customer-notifications-badge-count")[0]).join(""),
    "3",
  );
  badgeNodes[0].props.onPress();
  assert.deepEqual(navCalls[0], [
    "CustomerNotifications",
    { expectedStoreId: STORE_ID },
  ]);

  NotificationCenterContext._currentValue = null;
});

test("Localization dictionary keeps notificationCenter keys aligned between English and Hindi", () => {
  const enKeys = Object.keys(enMod.enTranslations.notificationCenter).sort();
  const hiKeys = Object.keys(hiMod.hiTranslations.notificationCenter).sort();
  assert.deepEqual(enKeys, hiKeys);
  assert.equal(enMod.enTranslations.navigation.headers.notifications, "Notifications");
  assert.equal(hiMod.hiTranslations.navigation.headers.notifications, "सूचनाएं");

  const localized = resolveNotificationLocalizedCopy(makeSampleNotification(), "hi");
  assert.equal(localized.title, "इनवॉइस INV-2026-0001 तैयार है");
});
