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
          "export function useState(initial) { return globalThis.__SK_UNREAD_HOOKS__ ? globalThis.__SK_UNREAD_HOOKS__.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) {\n" +
          "  if (globalThis.__SK_UNREAD_LANG_CTX__ && ctx?._currentValue && 'language' in ctx._currentValue) return globalThis.__SK_UNREAD_LANG_CTX__;\n" +
          "  return ctx?._currentValue;\n" +
          "}\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect(fn, deps) { if (globalThis.__SK_UNREAD_HOOKS__?.useEffect) return globalThis.__SK_UNREAD_HOOKS__.useEffect(fn, deps); }\n" +
          "export function useRef(initial) { return globalThis.__SK_UNREAD_HOOKS__?.useRef ? globalThis.__SK_UNREAD_HOOKS__.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const ActivityIndicator = globalThis.__SK_UNREAD_RN__.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = globalThis.__SK_UNREAD_RN__.KeyboardAvoidingView;\n" +
          "export const Platform = globalThis.__SK_UNREAD_RN__.Platform;\n" +
          "export const Pressable = globalThis.__SK_UNREAD_RN__.Pressable;\n" +
          "export const ScrollView = globalThis.__SK_UNREAD_RN__.ScrollView;\n" +
          "export const StyleSheet = globalThis.__SK_UNREAD_RN__.StyleSheet;\n" +
          "export const Text = globalThis.__SK_UNREAD_RN__.Text;\n" +
          "export const TextInput = globalThis.__SK_UNREAD_RN__.TextInput;\n" +
          "export const View = globalThis.__SK_UNREAD_RN__.View;\n" +
          "export const useWindowDimensions = globalThis.__SK_UNREAD_RN__.useWindowDimensions;\n",
      };
    }
    if (url === "virtual:safe-area") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const SafeAreaView = globalThis.__SK_UNREAD_SAFE_AREA__.SafeAreaView;\n" +
          "export const useSafeAreaInsets = globalThis.__SK_UNREAD_SAFE_AREA__.useSafeAreaInsets;\n",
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

globalThis.__SK_UNREAD_RN__ = rnStub;
globalThis.__SK_UNREAD_SAFE_AREA__ = safeAreaStub;

const services = await import("../src/services/index.ts");
const localization = await import("../src/localization/index.ts");
const { ShopkeeperOrderDashboardScreen } = await import(
  "../src/screens/ShopkeeperOrderDashboardScreen.tsx"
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
  globalThis.__SK_UNREAD_LANG_CTX__ = {
    language,
    isHydrated: true,
    setLanguage: async () => {},
    t: localization.createTranslator(language),
  };
}

function makeDashboardNav() {
  return {
    navigate() {},
    getParent: () => ({ canGoBack: () => false, goBack() {} }),
  };
}

const SAMPLE_ORDERS = [
  {
    order_id: "ord-2",
    order_number: "ORD-000002",
    store_id: "store-1",
    customer_display_name: "Asha Devi",
    item_count: 3,
    created_at: "2026-12-12T10:30:00+00:00",
  },
  {
    order_id: "ord-1",
    order_number: "ORD-000001",
    store_id: "store-1",
    customer_display_name: "Ramesh Verma",
    item_count: 1,
    created_at: "2026-12-12T09:00:00+00:00",
  },
];

const SAMPLE_NOTIFICATIONS = [
  {
    notification_id: "notif-2",
    store_id: "store-1",
    recipient_user_id: "shop-1",
    notification_type: "NEW_ORDER",
    reference_type: "ORDER",
    reference_id: "ord-2",
    order_number: "ORD-000002",
    title_en: "New Order ORD-000002",
    title_hi: "नया ऑर्डर ORD-000002",
    body_en: "New customer order",
    body_hi: "नया ग्राहक ऑर्डर",
    is_read: false,
    read_at: null,
    created_at: "2026-12-12T10:30:00+00:00",
  },
  {
    notification_id: "notif-1",
    store_id: "store-1",
    recipient_user_id: "shop-1",
    notification_type: "NEW_ORDER",
    reference_type: "ORDER",
    reference_id: "ord-1",
    order_number: "ORD-000001",
    title_en: "New Order ORD-000001",
    title_hi: "नया ऑर्डर ORD-000001",
    body_en: "New customer order",
    body_hi: "नया ग्राहक ऑर्डर",
    is_read: true,
    read_at: "2026-12-12T09:10:00+00:00",
    created_at: "2026-12-12T09:00:00+00:00",
  },
];

test("Phase 41 unread notification service validates store isolation and mark-read actions", async () => {
  const unauthRes = await services.loadShopkeeperNotifications({
    tokenProvider: services.createNullTokenProvider(),
  });
  assert.equal(unauthRes.status, "unauthenticated");
  assert.equal(unauthRes.reason, "missing_token");

  const capturedRequests = [];
  const client = services.createApiClient({
    baseUrl: "http://10.0.2.2:8000/api/v1",
    tokenProvider: services.createVolatileTokenProvider("shopkeeper-jwt"),
    fetchFn: async (url, init) => {
      capturedRequests.push({ url, method: init?.method });
      if (url.endsWith("/shopkeeper/notifications/read-all")) {
        return new Response(
          JSON.stringify({
            success: true,
            message: "All read",
            data: { store_id: "store-1", marked_count: 1, unread_count: 0 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/shopkeeper/notifications/notif-2/read")) {
        return new Response(
          JSON.stringify({
            success: true,
            message: "Read",
            data: {
              notification_id: "notif-2",
              store_id: "store-1",
              recipient_user_id: "shop-1",
              notification_type: "NEW_ORDER",
              reference_type: "ORDER",
              reference_id: "ord-2",
              order_number: "ORD-000002",
              is_read: true,
              read_at: "2026-12-12T10:35:00+00:00",
              unread_count: 0,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          message: "OK",
          data: {
            store_id: "store-1",
            unread_count: 1,
            notifications: [
              ...SAMPLE_NOTIFICATIONS,
              {
                notification_id: "notif-foreign",
                store_id: "store-other",
                recipient_user_id: "shop-other",
                notification_type: "NEW_ORDER",
                reference_type: "ORDER",
                reference_id: "ord-other",
                order_number: "ORD-999999",
                title_en: "Foreign",
                title_hi: "अन्य",
                body_en: "Foreign",
                body_hi: "अन्य",
                is_read: false,
                read_at: null,
                created_at: "2026-12-12T10:30:00+00:00",
              },
            ],
          },
          meta: {
            page: 1,
            page_size: 100,
            total_items: 2,
            total_pages: 1,
            has_next: false,
            has_previous: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  const listRes = await services.loadShopkeeperNotifications({
    client,
    expectedStoreId: "store-1",
    unreadOnly: true,
  });
  assert.equal(listRes.status, "ready");
  assert.equal(listRes.unreadCount, 1);
  assert.equal(listRes.notifications.length, 2);
  assert.equal(capturedRequests[0].url.includes("unread_only=true"), true);

  const unreadMap = services.indexUnreadOrderNotifications(
    listRes.notifications,
    "store-1",
  );
  assert.equal(unreadMap.size, 1);
  assert.equal(unreadMap.get("ord-2")?.notification_id, "notif-2");

  const mismatchRes = await services.loadShopkeeperNotifications({
    client,
    expectedStoreId: "store-999",
  });
  assert.equal(mismatchRes.status, "unavailable");
  assert.equal(mismatchRes.errorKind, "invalid_response");

  const oneRes = await services.markShopkeeperNotificationRead({
    client,
    notificationId: "notif-2",
    expectedStoreId: "store-1",
  });
  assert.equal(oneRes.status, "updated");
  assert.equal(oneRes.isRead, true);
  assert.equal(oneRes.unreadCount, 0);

  const allRes = await services.markAllShopkeeperNotificationsRead({
    client,
    expectedStoreId: "store-1",
  });
  assert.equal(allRes.status, "updated");
  assert.equal(allRes.markedCount, 1);
  assert.equal(allRes.unreadCount, 0);
});

test("ShopkeeperOrderDashboardScreen renders unread badges, supports per-card & bulk Mark as Read, and unread filtering", async () => {
  setLanguage("en");
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_UNREAD_HOOKS__ = runtime;

  const initialOrdersState = {
    status: "ready",
    storeId: "store-1",
    orders: SAMPLE_ORDERS,
    meta: {
      page: 1,
      page_size: 20,
      total_items: 2,
      total_pages: 1,
      has_next: false,
      has_previous: false,
    },
    requestId: "req-orders",
  };
  const initialNotificationsState = {
    status: "ready",
    storeId: "store-1",
    unreadCount: 1,
    notifications: SAMPLE_NOTIFICATIONS,
    meta: {
      page: 1,
      page_size: 100,
      total_items: 1,
      total_pages: 1,
      has_next: false,
      has_previous: false,
    },
    requestId: "req-notifs",
  };

  let markReadCalls = 0;
  const props = {
    navigation: makeDashboardNav(),
    expectedStoreId: "store-1",
    initialState: initialOrdersState,
    initialNotificationsState,
    markNotificationRead: async ({ notificationId }) => {
      markReadCalls += 1;
      assert.equal(notificationId, "notif-2");
      return {
        status: "updated",
        notificationId: "notif-2",
        storeId: "store-1",
        referenceId: "ord-2",
        orderNumber: "ORD-000002",
        isRead: true,
        readAt: "2026-12-12T10:35:00+00:00",
        unreadCount: 0,
        requestId: "req-mark",
      };
    },
  };

  let tree = renderTree(React.createElement(ShopkeeperOrderDashboardScreen, props), runtime);
  let textJoined = collectTexts(tree).join(" | ");
  assert.equal(textJoined.includes("1 UNREAD"), true);
  assert.equal(textJoined.includes("NEW / UNREAD"), true);
  assert.equal(textJoined.includes("Mark All as Read"), true);

  // Switch filter to Unread Only -> only ORD-000002 should remain visible.
  let pressables = collectNodes(tree, (n) => n.type === "Pressable");
  const unreadFilterBtn = pressables.find((btn) =>
    collectTexts(btn).join("").includes("Unread Only (1)"),
  );
  assert.ok(unreadFilterBtn);
  unreadFilterBtn.props.onPress();

  tree = renderTree(React.createElement(ShopkeeperOrderDashboardScreen, props), runtime);
  textJoined = collectTexts(tree).join(" | ");
  assert.equal(textJoined.includes("ORD-000002"), true);
  assert.equal(textJoined.includes("ORD-000001"), false);

  // Mark ORD-000002 as read -> backend unreadCount=0 updates header and transitions Unread filter cleanly.
  pressables = collectNodes(tree, (n) => n.type === "Pressable");
  const markOneBtn = pressables.find((btn) =>
    collectTexts(btn).join("").includes("Mark as Read"),
  );
  assert.ok(markOneBtn);
  const rawStyle = markOneBtn.props.style;
  const evaluatedStyle =
    typeof rawStyle === "function" ? rawStyle({ pressed: false }) : rawStyle;
  const styleArr = (Array.isArray(evaluatedStyle) ? evaluatedStyle : [evaluatedStyle]).flat(
    Infinity,
  );
  assert.equal(
    styleArr.some((s) => s && typeof s === "object" && s.minHeight >= 48),
    true,
  );
  await markOneBtn.props.onPress();
  assert.equal(markReadCalls, 1);

  tree = renderTree(React.createElement(ShopkeeperOrderDashboardScreen, props), runtime);
  textJoined = collectTexts(tree).join(" | ");
  assert.equal(textJoined.includes("ALL READ"), true);
  assert.equal(textJoined.includes("No Unread Orders"), true);
  assert.equal(textJoined.includes("Order ORD-000002 marked as read."), true);

  // Switch back to All Orders -> both orders still rendered, without NEW badge.
  pressables = collectNodes(tree, (n) => n.type === "Pressable");
  const showAllBtn = pressables.find((btn) =>
    collectTexts(btn).join("").includes("Show All Orders"),
  );
  assert.ok(showAllBtn);
  showAllBtn.props.onPress();

  tree = renderTree(React.createElement(ShopkeeperOrderDashboardScreen, props), runtime);
  textJoined = collectTexts(tree).join(" | ");
  assert.equal(textJoined.includes("ORD-000002"), true);
  assert.equal(textJoined.includes("ORD-000001"), true);
  assert.equal(textJoined.includes("NEW / UNREAD"), false);
});

test("ShopkeeperOrderDashboardScreen supports Mark All as Read, failure safety, and Hindi localization", async () => {
  setLanguage("hi");
  const runtime = createKeyedHookRuntime();
  globalThis.__SK_UNREAD_HOOKS__ = runtime;

  const initialOrdersState = {
    status: "ready",
    storeId: "store-1",
    orders: SAMPLE_ORDERS,
    meta: {
      page: 1,
      page_size: 20,
      total_items: 2,
      total_pages: 1,
      has_next: false,
      has_previous: false,
    },
    requestId: "req-orders",
  };
  const initialNotificationsState = {
    status: "ready",
    storeId: "store-1",
    unreadCount: 1,
    notifications: SAMPLE_NOTIFICATIONS,
    meta: {
      page: 1,
      page_size: 100,
      total_items: 1,
      total_pages: 1,
      has_next: false,
      has_previous: false,
    },
    requestId: "req-notifs",
  };

  let shouldFailBulk = true;
  const props = {
    navigation: makeDashboardNav(),
    expectedStoreId: "store-1",
    initialState: initialOrdersState,
    initialNotificationsState,
    markAllNotificationsRead: async () => {
      if (shouldFailBulk) {
        return {
          status: "unavailable",
          errorKind: "network",
          message: "Network timeout while updating notifications.",
          requestId: null,
        };
      }
      return {
        status: "updated",
        storeId: "store-1",
        markedCount: 1,
        unreadCount: 0,
        requestId: "req-all",
      };
    },
  };

  let tree = renderTree(React.createElement(ShopkeeperOrderDashboardScreen, props), runtime);
  let textJoined = collectTexts(tree).join(" | ");
  assert.equal(textJoined.includes("1 अपठित"), true);
  assert.equal(textJoined.includes("नया / अपठित"), true);
  assert.equal(textJoined.includes("सभी पढ़े हुए चिह्नित करें"), true);

  // Trigger failing Mark All -> unread state must NOT flip locally.
  let pressables = collectNodes(tree, (n) => n.type === "Pressable");
  let markAllBtn = pressables.find((btn) =>
    collectTexts(btn).join("").includes("सभी पढ़े हुए चिह्नित करें"),
  );
  assert.ok(markAllBtn);
  await markAllBtn.props.onPress();

  tree = renderTree(React.createElement(ShopkeeperOrderDashboardScreen, props), runtime);
  textJoined = collectTexts(tree).join(" | ");
  assert.equal(textJoined.includes("1 अपठित"), true);
  assert.equal(textJoined.includes("Network timeout while updating notifications."), true);

  // Trigger succeeding Mark All -> updates to ALL READ cleanly.
  shouldFailBulk = false;
  pressables = collectNodes(tree, (n) => n.type === "Pressable");
  markAllBtn = pressables.find((btn) =>
    collectTexts(btn).join("").includes("सभी पढ़े हुए चिह्नित करें"),
  );
  assert.ok(markAllBtn);
  await markAllBtn.props.onPress();

  tree = renderTree(React.createElement(ShopkeeperOrderDashboardScreen, props), runtime);
  textJoined = collectTexts(tree).join(" | ");
  assert.equal(textJoined.includes("सभी पढ़े गए"), true);
  assert.equal(textJoined.includes("1 नई ऑर्डर सूचना(ओं) को पढ़ा हुआ चिह्नित किया गया।"), true);
  assert.equal(textJoined.includes("नया / अपठित"), false);

  for (const key of Object.keys(localization.enTranslations.shopkeeperOrders.unread)) {
    assert.ok(localization.enTranslations.shopkeeperOrders.unread[key].trim().length > 0);
    assert.ok(localization.hiTranslations.shopkeeperOrders.unread[key].trim().length > 0);
  }
});
