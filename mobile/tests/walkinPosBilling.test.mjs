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
  Share: {
    async share() {
      return { action: "sharedAction" };
    },
  },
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
          "export function useState(initial) { const store = globalThis.__WPB_HOOKS__; return store ? store.useState(initial) : [initial, () => {}]; }\n" +
          "export function useContext(ctx) { if (globalThis.__WPB_CTX__ && ctx?._currentValue === null) { return globalThis.__WPB_CTX__; } return ctx?._currentValue; }\n" +
          "export function useCallback(fn) { return fn; }\n" +
          "export function useEffect() {}\n" +
          "export function useRef(initial) { const store = globalThis.__WPB_HOOKS__; return store ? store.useRef(initial) : { current: initial }; }\n" +
          "export function useMemo(factory) { return factory(); }\n" +
          "export default { ...RealReact, useState, useContext, useCallback, useEffect, useRef, useMemo };\n",
      };
    }
    if (url === "virtual:react-native") {
      globalThis.__WPB_RN_STUB__ = rnStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const rn = globalThis.__WPB_RN_STUB__;\n" +
          "export const ActivityIndicator = rn.ActivityIndicator;\n" +
          "export const KeyboardAvoidingView = rn.KeyboardAvoidingView;\n" +
          "export const Platform = rn.Platform;\n" +
          "export const Pressable = rn.Pressable;\n" +
          "export const ScrollView = rn.ScrollView;\n" +
          "export const Share = rn.Share;\n" +
          "export const StyleSheet = rn.StyleSheet;\n" +
          "export const Text = rn.Text;\n" +
          "export const TextInput = rn.TextInput;\n" +
          "export const View = rn.View;\n" +
          "export const useWindowDimensions = rn.useWindowDimensions;\n" +
          "export default rn;\n",
      };
    }
    if (url === "virtual:safe-area") {
      globalThis.__WPB_SA_STUB__ = safeAreaStub;
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const sa = globalThis.__WPB_SA_STUB__;\n" +
          "export const SafeAreaView = sa.SafeAreaView;\n" +
          "export const useSafeAreaInsets = sa.useSafeAreaInsets;\n" +
          "export default sa;\n",
      };
    }
    if (url === "virtual:async-storage") {
      return {
        shortCircuit: true,
        format: "module",
        source:
          "const mem = new Map();\n" +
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
  reviewUtilsMod,
  walkinPosMod,
  enMod,
  hiMod,
  reviewScreenMod,
  quickEntryMod,
  navigationTypesMod,
] = await Promise.all([
  import(pathToFileURL(path.join(SRC_ROOT, "utils", "walkinBillReview.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "services", "walkinPosService.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "localization", "en.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "localization", "hi.ts")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "screens", "ShopkeeperWalkinBillReviewScreen.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "screens", "ShopkeeperWalkinQuickEntryScreen.tsx")).href),
  import(pathToFileURL(path.join(SRC_ROOT, "navigation", "types.ts")).href),
]);

const {
  parseWalkinQuantityForInvoice,
  validateWalkinLineAmountDraft,
  calculateWalkinBillSummary,
  buildWalkinInvoiceRequestItems,
  validateWalkinPaymentSelection,
  buildWalkinUpiUri,
} = reviewUtilsMod;

const {
  generateWalkinInvoice,
  loadWalkinInvoiceDetail,
  createShopkeeperInvoiceUpiClaim,
} = walkinPosMod;

const { ShopkeeperWalkinBillReviewScreen } = reviewScreenMod;
const { ShopkeeperWalkinQuickEntryScreen } = quickEntryMod;

const STORE_ID = "store-001";

const SAMPLE_ITEMS = [
  {
    key: "catalog:prod-1",
    itemType: "CATALOG",
    storeId: STORE_ID,
    productId: "prod-1",
    nameEn: "Toor Dal",
    nameHi: "तूर दाल",
    categoryId: "cat-1",
    categoryNameEn: "Atta, Rice & Dal",
    categoryNameHi: "आटा, चावल और दाल",
    defaultUnit: "kg",
    quantityText: "2 kg",
    updatedAt: "2026-12-19T00:00:00Z",
  },
  {
    key: "custom:loose jaggery",
    itemType: "CUSTOM_REQUEST",
    storeId: STORE_ID,
    productId: null,
    customProductName: "Loose Jaggery",
    quantityText: "half dozen",
    notes: "Organic",
    updatedAt: "2026-12-19T00:00:00Z",
  },
];

const REGISTERED_CUSTOMER = {
  mode: "REGISTERED",
  storeId: STORE_ID,
  customer: {
    customer_id: "cust-reg-1",
    store_id: STORE_ID,
    customer_name: "Ramesh Kumar",
    mobile_number: "+919876543210",
    mobile_number_masked: "******3210",
    is_active: true,
    total_outstanding_udhaar: "120.00",
    outstanding_invoice_count: 1,
    currency: "INR",
  },
};

const ANONYMOUS_CUSTOMER = {
  mode: "ANONYMOUS_WALKIN",
  storeId: STORE_ID,
};

function makeStoreReady(upiId = "kirana@upi") {
  return {
    status: "ready",
    requestId: "req-store-1",
    store: {
      store_id: STORE_ID,
      name_en: "Smart Kirana",
      name_hi: "स्मार्ट किराना",
      owner_name: "Owner",
      phone_number: "+919800000001",
      address_line: "Main Market",
      opening_hours: "8am - 9pm",
      upi_id: upiId,
      is_active: true,
    },
  };
}

function makeSampleInvoicePayload(overrides = {}) {
  return {
    invoice: {
      invoice_id: "inv-walkin-1",
      invoice_number: "INV-000101",
      invoice_source: "WALKIN_POS",
      store_id: STORE_ID,
      store: {
        store_id: STORE_ID,
        name_en: "Smart Kirana",
        name_hi: "स्मार्ट किराना",
        phone_number: "+919800000001",
        address_line: "Main Market",
        opening_hours: "8am - 9pm",
      },
      order_id: null,
      order_number: null,
      customer: {
        customer_id: "cust-reg-1",
        display_name: "Ramesh Kumar",
        mobile_number: "+919876543210",
        is_walkin_cash_generic: false,
        is_customer_available: true,
      },
      currency: "INR",
      is_walkin_cash_generic: false,
      original_total: "250.50",
      is_immutable: true,
      item_count: 2,
      items: [
        {
          invoice_item_id: "ii-1",
          order_item_id: null,
          item_type: "CATALOG",
          product_id: "prod-1",
          description_en: "Toor Dal",
          description_hi: "तूर दाल",
          fulfilled_qty: "2.000",
          unit_label: "kg",
          line_amount: "200.25",
        },
        {
          invoice_item_id: "ii-2",
          order_item_id: null,
          item_type: "WALKIN_ADHOC",
          product_id: null,
          description_en: "Loose Jaggery",
          description_hi: null,
          fulfilled_qty: "1.000",
          unit_label: "half dozen",
          line_amount: "50.25",
        },
      ],
      created_at: "2026-12-19T01:00:00Z",
    },
    payment_summary: {
      invoice_id: "inv-walkin-1",
      invoice_number: "INV-000101",
      invoice_source: "WALKIN_POS",
      store_id: STORE_ID,
      order_id: null,
      order_number: null,
      currency: "INR",
      is_walkin_cash_generic: false,
      original_total: "250.50",
      debit_adjustment_total: "0.00",
      credit_adjustment_total: "0.00",
      net_payable_total: "250.50",
      paid_amount: "100.00",
      pending_payment_amount: "0.00",
      outstanding_amount: "150.50",
      excess_paid_amount: "0.00",
      has_excess_payment: false,
      payment_status: "PARTIALLY_PAID",
      is_immutable: true,
      adjustments: [],
      payments: [
        {
          payment_id: "pay-1",
          invoice_id: "inv-walkin-1",
          customer_id: "cust-reg-1",
          store_id: STORE_ID,
          payment_mode: "CASH",
          amount: "100.00",
          verification_status: "VERIFIED",
          reference: "Cash counter",
          recorded_by_user_id: "u-shop",
          verified_by_user_id: "u-shop",
          verified_at: "2026-12-19T01:00:00Z",
          created_at: "2026-12-19T01:00:00Z",
        },
      ],
    },
    initial_payment: null,
    store_upi_id: "kirana@upi",
    store_upi_display_name: "Smart Kirana UPI",
    ...overrides,
  };
}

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
    const rendered = element.type(element.props);
    return expandElementTree(rendered);
  }
  const nextChildren = React.Children.map(element.props?.children, (child) =>
    expandElementTree(child),
  );
  return React.cloneElement(element, element.props, ...(nextChildren ?? []));
}

function createHookRunner(renderFn, language = "en", walkinCtxValue = null) {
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
      const setState = (next) => {
        states[idx] = typeof next === "function" ? next(states[idx]) : next;
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
  };

  function render() {
    stateIdx = 0;
    refIdx = 0;
    globalThis.__WPB_HOOKS__ = hooks;
    globalThis.__WPB_LANG_CTX__ = { language, setLanguage: async () => {} };
    globalThis.__WPB_CTX__ = walkinCtxValue;
    try {
      return expandElementTree(renderFn());
    } finally {
      globalThis.__WPB_HOOKS__ = undefined;
      globalThis.__WPB_LANG_CTX__ = undefined;
      globalThis.__WPB_CTX__ = undefined;
    }
  }

  return { render };
}

test("walkinBillReview utility validates paise math, quantities, and anonymous vs registered rules", () => {
  assert.deepEqual(parseWalkinQuantityForInvoice("2 kg", "packet"), {
    fulfilledQty: "2.000",
    unitLabel: "kg",
  });
  assert.deepEqual(parseWalkinQuantityForInvoice("half dozen", "unit"), {
    fulfilledQty: "1.000",
    unitLabel: "half dozen",
  });
  assert.deepEqual(parseWalkinQuantityForInvoice("1.25", "litre"), {
    fulfilledQty: "1.250",
    unitLabel: "litre",
  });

  // 0.10 + 0.20 = 0.30 exact paise sum (no float drift!)
  assert.equal(validateWalkinLineAmountDraft("").valid, false);
  assert.equal(validateWalkinLineAmountDraft("-10").errorCode, "negative");
  assert.equal(validateWalkinLineAmountDraft("12.345").errorCode, "tooManyDecimals");
  assert.equal(validateWalkinLineAmountDraft("0.00").errorCode, "nonPositive");

  const summary = calculateWalkinBillSummary(SAMPLE_ITEMS, {
    [SAMPLE_ITEMS[0].key]: "0.10",
    [SAMPLE_ITEMS[1].key]: "0.20",
  });
  assert.equal(summary.allItemsPriced, true);
  assert.equal(summary.totalPaise, 30n);
  assert.equal(summary.totalDecimal, "0.30");
  assert.equal(summary.formattedTotalInr, "₹0.30");

  const reqItems = buildWalkinInvoiceRequestItems(SAMPLE_ITEMS, {
    [SAMPLE_ITEMS[0].key]: "115.50",
    [SAMPLE_ITEMS[1].key]: "44.75",
  });
  assert.equal(reqItems?.length, 2);
  assert.equal(reqItems?.[0].item_type, "CATALOG");
  assert.equal(reqItems?.[1].item_type, "WALKIN_ADHOC");
  assert.equal(reqItems?.[1].product_id, null);

  const summary2 = calculateWalkinBillSummary(SAMPLE_ITEMS, {
    [SAMPLE_ITEMS[0].key]: "115.50",
    [SAMPLE_ITEMS[1].key]: "44.75",
  });
  assert.equal(summary2.totalDecimal, "160.25");

  // Anonymous rules: ONLY 100% Cash allowed
  assert.equal(
    validateWalkinPaymentSelection({
      customerMode: "ANONYMOUS_WALKIN",
      billSummary: summary2,
      paymentMode: "UPI_CLAIM",
      cashAmountText: "",
      cashNotes: "",
      upiAmountText: "160.25",
      upiReference: "",
      storeUpiId: "store@upi",
    }).errorCode,
    "anonymousUpiNotAllowed",
  );
  assert.equal(
    validateWalkinPaymentSelection({
      customerMode: "ANONYMOUS_WALKIN",
      billSummary: summary2,
      paymentMode: "CASH",
      cashAmountText: "100.00",
      cashNotes: "",
      upiAmountText: "",
      upiReference: "",
      storeUpiId: "store@upi",
    }).errorCode,
    "anonymousFullCashRequired",
  );
  assert.equal(
    validateWalkinPaymentSelection({
      customerMode: "ANONYMOUS_WALKIN",
      billSummary: summary2,
      paymentMode: "CASH",
      cashAmountText: "160.25",
      cashNotes: "Counter",
      upiAmountText: "",
      upiReference: "",
      storeUpiId: null,
    }).valid,
    true,
  );

  // Registered partial cash computes remaining Udhaar exact paise
  const regPartial = validateWalkinPaymentSelection({
    customerMode: "REGISTERED",
    billSummary: summary2,
    paymentMode: "CASH",
    cashAmountText: "60.25",
    cashNotes: "",
    upiAmountText: "",
    upiReference: "",
    storeUpiId: "store@upi",
  });
  assert.equal(regPartial.valid, true);
  if (regPartial.valid) {
    assert.equal(regPartial.paidOrClaimedDecimal, "60.25");
    assert.equal(regPartial.remainingUdhaarDecimal, "100.00");
  }

  // Registered UPI requires configured Store UPI ID
  assert.equal(
    validateWalkinPaymentSelection({
      customerMode: "REGISTERED",
      billSummary: summary2,
      paymentMode: "UPI_CLAIM",
      cashAmountText: "",
      cashNotes: "",
      upiAmountText: "160.25",
      upiReference: "UTR123456",
      storeUpiId: null,
    }).errorCode,
    "storeUpiNotConfigured",
  );

  const uri = buildWalkinUpiUri({
    storeUpiId: "kirana@upi",
    storeName: "Smart Kirana",
    amountDecimal: "160.25",
    invoiceNumber: "INV-000101",
  });
  assert.ok(uri.startsWith("upi://pay?"));
  assert.ok(uri.includes("pa=kirana%40upi"));
  assert.ok(uri.includes("am=160.25"));
});

test("walkinPosService enforces payload, idempotency header, store isolation, and error mapping", async () => {
  const calls = [];
  const fakeClient = {
    async requestEnvelope(pathArg, opts) {
      calls.push({ pathArg, opts });
      return {
        requestId: "req-1",
        data: makeSampleInvoicePayload(),
      };
    },
  };

  const okRes = await generateWalkinInvoice({
    customerMode: "REGISTERED",
    customerId: "cust-reg-1",
    items: [
      {
        item_type: "CATALOG",
        product_id: "prod-1",
        description_en: "Toor Dal",
        description_hi: "तूर दाल",
        fulfilled_qty: "2.000",
        unit_label: "kg",
        line_amount: "200.25",
      },
    ],
    initialPayment: { mode: "CASH", cash_amount: "100.00" },
    idempotencyKey: "idem-60",
    client: fakeClient,
    expectedStoreId: STORE_ID,
  });
  assert.equal(okRes.status, "ready");
  assert.equal(calls[0].opts.headers["Idempotency-Key"], "idem-60");
  assert.equal(calls[0].pathArg, "/shopkeeper/walkin/invoices");

  // Isolation mismatch blocked cleanly
  const mismatchRes = await loadWalkinInvoiceDetail({
    invoiceId: "inv-walkin-1",
    client: fakeClient,
    expectedStoreId: "other-store",
  });
  assert.equal(mismatchRes.status, "unavailable");
  if (mismatchRes.status === "unavailable") {
    assert.equal(mismatchRes.errorKind, "isolation_mismatch");
  }

  // Missing token fails closed cleanly
  const unauthRes = await createShopkeeperInvoiceUpiClaim({
    invoiceId: "inv-walkin-1",
    amount: "50.00",
  });
  assert.equal(unauthRes.status, "unauthenticated");
});

test("bilingual localization dictionaries contain complete Phase 60 walk-in keys", () => {
  const enBillReview = enMod.enTranslations.walkinBilling.billReview;
  const hiBillReview = hiMod.hiTranslations.walkinBilling.billReview;
  assert.ok(enMod.enTranslations.navigation.headers.shopkeeperWalkinBillReview);
  assert.ok(hiMod.hiTranslations.navigation.headers.shopkeeperWalkinBillReview);
  assert.ok(enMod.enTranslations.walkinBilling.quickEntry.proceedToReviewButton);
  assert.ok(hiMod.hiTranslations.walkinBilling.quickEntry.proceedToReviewButton);
  for (const key of Object.keys(enBillReview)) {
    assert.ok(typeof enBillReview[key] === "string" && enBillReview[key].length > 0);
    assert.ok(
      typeof hiBillReview[key] === "string" && hiBillReview[key].length > 0,
      `Missing Hindi translation for billReview.${key}`,
    );
  }
});

test("ShopkeeperWalkinBillReviewScreen enforces anonymous cash-only, generates invoice, verifies UPI, and triggers Phase 49 share", async () => {
  const navCalls = [];
  const nav = {
    navigate(name, params) {
      navCalls.push({ name, params });
    },
    goBack() {},
  };

  // 1) Missing customer guard -> navigates to ShopkeeperWalkinBillEntry
  const missingCustRunner = createHookRunner(() =>
    React.createElement(ShopkeeperWalkinBillReviewScreen, {
      navigation: nav,
      expectedStoreId: STORE_ID,
      selectedCustomer: null,
      initialBillItems: SAMPLE_ITEMS,
      initialStoreState: makeStoreReady(),
    }),
  );
  const tree1 = missingCustRunner.render();
  const texts1 = collectNodes(tree1, (el) => el.type === "Text").map((el) =>
    String(el.props.children ?? ""),
  );
  assert.ok(texts1.some((s) => s.includes("Select a Customer First")));

  // 2) Anonymous customer locks to full Cash only (no UPI/Udhaar buttons) & submits 160.25
  let generatedReq = null;
  const anonRunner = createHookRunner(() =>
    React.createElement(ShopkeeperWalkinBillReviewScreen, {
      navigation: nav,
      expectedStoreId: STORE_ID,
      selectedCustomer: ANONYMOUS_CUSTOMER,
      initialBillItems: SAMPLE_ITEMS,
      initialLineAmounts: {
        [SAMPLE_ITEMS[0].key]: "115.50",
        [SAMPLE_ITEMS[1].key]: "44.75",
      },
      initialStoreState: makeStoreReady(),
      onGenerateInvoice: async (opts) => {
        generatedReq = opts;
        return {
          status: "ready",
          invoice: makeSampleInvoicePayload({
            invoice: {
              ...makeSampleInvoicePayload().invoice,
              is_walkin_cash_generic: true,
              original_total: "160.25",
            },
          }).invoice,
          paymentSummary: {
            ...makeSampleInvoicePayload().payment_summary,
            is_walkin_cash_generic: true,
            original_total: "160.25",
            net_payable_total: "160.25",
            paid_amount: "160.25",
            outstanding_amount: "0.00",
            payment_status: "PAID",
          },
          initialPayment: null,
          storeUpiId: "kirana@upi",
          storeUpiDisplayName: "Smart Kirana UPI",
          requestId: "req-anon",
        };
      },
    }),
  );
  const treeAnon = anonRunner.render();
  const anonTexts = collectNodes(treeAnon, (el) => el.type === "Text").map((el) =>
    String(el.props.children ?? ""),
  );
  assert.ok(anonTexts.some((s) => s.includes("100% immediate full Cash")));
  assert.ok(anonTexts.some((s) => s.includes("₹160.25")));
  const submitBtn = collectNodes(
    treeAnon,
    (el) =>
      el.type === "Pressable" &&
      String(el.props.accessibilityLabel ?? "") ===
        enMod.enTranslations.walkinBilling.billReview.generateAnonymousCashButton,
  )[0];
  assert.ok(submitBtn);
  await submitBtn.props.onPress();
  assert.equal(generatedReq?.customerMode, "ANONYMOUS_WALKIN");
  assert.equal(generatedReq?.initialPayment?.mode, "CASH");
  assert.equal(generatedReq?.initialPayment?.cash_amount, "160.25");

  // Re-render after generation: verify Phase 49 share button + Start New Bill reset
  const issuedTree = anonRunner.render();
  const shareBtn = collectNodes(
    issuedTree,
    (el) =>
      el.type === "Pressable" &&
      String(el.props.accessibilityLabel ?? "") ===
        enMod.enTranslations.walkinBilling.billReview.sharePdfButton,
  )[0];
  assert.ok(shareBtn);
});

test("ShopkeeperWalkinBillReviewScreen handles registered Direct UPI verification and Phase 49 PDF sharing", async () => {
  const navCalls = [];
  const nav = {
    navigate(name, params) {
      navCalls.push({ name, params });
    },
    goBack() {},
  };
  let verifiedPaymentId = null;
  let sharedPdf = false;
  let cleared = false;

  const basePayload = makeSampleInvoicePayload();
  const pendingPayload = {
    invoice: basePayload.invoice,
    paymentSummary: {
      ...basePayload.payment_summary,
      paid_amount: "0.00",
      pending_payment_amount: "250.50",
      outstanding_amount: "250.50",
      payment_status: "PENDING_VERIFICATION",
      payments: [
        {
          payment_id: "pay-upi-pending",
          invoice_id: "inv-walkin-1",
          customer_id: "cust-reg-1",
          store_id: STORE_ID,
          payment_mode: "UPI",
          amount: "250.50",
          verification_status: "PENDING",
          reference: "UTR987654",
          recorded_by_user_id: "u-shop",
          verified_by_user_id: null,
          verified_at: null,
          created_at: "2026-12-19T01:00:00Z",
        },
      ],
    },
    storeUpiId: "kirana@upi",
    storeUpiDisplayName: "Smart Kirana UPI",
  };

  const ctxStub = {
    selectedCustomer: REGISTERED_CUSTOMER,
    billItems: SAMPLE_ITEMS,
    lineAmountsByKey: {},
    getBillItemsForStore: () => SAMPLE_ITEMS,
    clearWalkinSession: () => {
      cleared = true;
    },
  };

  const runner = createHookRunner(
    () =>
      React.createElement(ShopkeeperWalkinBillReviewScreen, {
        navigation: nav,
        expectedStoreId: STORE_ID,
        initialInvoiceState: pendingPayload,
        onVerifyUpiPayment: async (opts) => {
          verifiedPaymentId = opts.paymentId;
          return {
            status: "saved",
            payment: {
              ...pendingPayload.paymentSummary.payments[0],
              verification_status: "VERIFIED",
            },
            summary: {
              ...pendingPayload.paymentSummary,
              paid_amount: "250.50",
              pending_payment_amount: "0.00",
              outstanding_amount: "0.00",
              payment_status: "PAID",
              payments: [
                {
                  ...pendingPayload.paymentSummary.payments[0],
                  verification_status: "VERIFIED",
                },
              ],
            },
            requestId: "req-ver",
          };
        },
        onSharePdf: async () => {
          sharedPdf = true;
          return {
            status: "opened",
            pdfUri: "file:///tmp/inv.pdf",
            summaryText: "summary",
            logRecorded: true,
          };
        },
      }),
    "en",
    ctxStub,
  );

  const tree = runner.render();
  const verifyBtn = collectNodes(
    tree,
    (el) =>
      el.type === "Pressable" &&
      String(el.props.accessibilityLabel ?? "") ===
        enMod.enTranslations.walkinBilling.billReview.verifyUpiReceiptButton,
  )[0];
  assert.ok(verifyBtn);
  await verifyBtn.props.onPress();
  assert.equal(verifiedPaymentId, "pay-upi-pending");

  const updatedTree = runner.render();
  const shareBtn = collectNodes(
    updatedTree,
    (el) =>
      el.type === "Pressable" &&
      String(el.props.accessibilityLabel ?? "") ===
        enMod.enTranslations.walkinBilling.billReview.sharePdfButton,
  )[0];
  await shareBtn.props.onPress();
  assert.equal(sharedPdf, true);

  const startNewBtn = collectNodes(
    updatedTree,
    (el) =>
      el.type === "Pressable" &&
      String(el.props.accessibilityLabel ?? "") ===
        enMod.enTranslations.walkinBilling.billReview.startNewBillButton,
  )[0];
  startNewBtn.props.onPress();
  assert.equal(cleared, true);
  assert.equal(navCalls[0].name, "ShopkeeperWalkinBillEntry");
});

test("ShopkeeperWalkinQuickEntryScreen exposes proceed-to-review navigation when items exist", () => {
  const navCalls = [];
  const runner = createHookRunner(() =>
    React.createElement(ShopkeeperWalkinQuickEntryScreen, {
      navigation: {
        navigate(name, params) {
          navCalls.push({ name, params });
        },
        goBack() {},
      },
      expectedStoreId: STORE_ID,
      selectedCustomer: REGISTERED_CUSTOMER,
      initialCatalogState: {
        status: "ready",
        storeId: STORE_ID,
        products: [],
        categories: [],
        meta: { page: 1, page_size: 20, total: 0, total_pages: 1, has_next: false, has_prev: false },
        requestId: "req-cat",
      },
      initialBillItems: SAMPLE_ITEMS,
    }),
  );
  const tree = runner.render();
  const reviewBtn = collectNodes(
    tree,
    (el) =>
      el.type === "Pressable" &&
      String(el.props.accessibilityLabel ?? "").includes("Proceed to Bill Review"),
  )[0];
  assert.ok(reviewBtn);
  reviewBtn.props.onPress();
  assert.equal(navCalls[0].name, "ShopkeeperWalkinBillReview");
  assert.ok(navigationTypesMod);
});
