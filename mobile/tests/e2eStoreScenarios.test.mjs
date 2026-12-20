import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

function loadTsModule(relPath) {
  const fullPath = path.resolve(ROOT, relPath);
  const source = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", transpiled);
  fn(
    mod.exports,
    (id) => {
      if (id === "react-native") {
        return {
          Platform: { OS: "android", select: (opts) => opts.android ?? opts.default },
          useWindowDimensions: () => ({ width: 412, height: 915 }),
        };
      }
      if (id === "@react-native-async-storage/async-storage") {
        return { default: { getItem: async () => null, setItem: async () => {} } };
      }
      if (id === "react-native-safe-area-context") {
        return { useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) };
      }
      if (id.startsWith("@/")) {
        const mapped = path.join("src", id.slice(2));
        for (const ext of [".ts", ".tsx", "/index.ts"]) {
          const candidate = path.resolve(ROOT, mapped + ext);
          if (fs.existsSync(candidate)) {
            return loadTsModule(path.relative(ROOT, candidate));
          }
        }
      }
      if (id.startsWith("./") || id.startsWith("../")) {
        const base = path.resolve(path.dirname(fullPath), id);
        for (const ext of ["", ".ts", ".tsx", "/index.ts"]) {
          if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) {
            return loadTsModule(path.relative(ROOT, base + ext));
          }
        }
      }
      return require(id);
    },
    mod,
  );
  return mod.exports;
}

test("Phase 68 mobile E2E: shopping list -> custom request -> edit -> order payload (zero prices)", () => {
  const {
    addCatalogProductToShoppingList,
    addCustomProductRequestToShoppingList,
    updateShoppingListItemQuantity,
    getShoppingListItemsForStore,
  } = loadTsModule("src/utils/shoppingList.ts");
  const { buildOrderSubmissionPayload } = loadTsModule("src/services/orderSubmissionService.ts");

  let items = [];
  const added1 = addCatalogProductToShoppingList(items, {
    productId: "prod-atta",
    storeId: "store-a",
    nameEn: "Sharbati Atta",
    nameHi: "शरबती आटा",
    quantityText: "5",
    unitText: "kg",
  });
  assert.equal(added1.ok, true);
  items = added1.items;

  const added2 = addCustomProductRequestToShoppingList(items, {
    storeId: "store-a",
    customerId: "cust-a",
    customProductName: "धनिया पत्ती",
    quantityText: "2",
    unitText: "bundle",
    notes: "Fresh only",
  });
  assert.equal(added2.ok, true);
  items = added2.items;

  const edited = updateShoppingListItemQuantity(items, {
    key: added1.item.key,
    expectedStoreId: "store-a",
    quantityText: "4.5",
    unitText: "kg",
  });
  assert.equal(edited.ok, true);
  items = edited.items;

  const itemsA = getShoppingListItemsForStore(items, "store-a");
  const itemsB = getShoppingListItemsForStore(items, "store-b");
  assert.equal(itemsA.length, 2);
  assert.equal(itemsB.length, 0);

  const built = buildOrderSubmissionPayload(itemsA, { expectedStoreId: "store-a" });
  assert.equal(built.ok, true);
  assert.equal(built.payload.store_id, "store-a");
  assert.equal(built.payload.items.length, 2);
  assert.equal("price" in built.payload.items[0], false);
  assert.equal("internal_reference_price" in built.payload.items[0], false);
});

test("Phase 68 mobile E2E: walk-in POS anonymous cash-only vs registered partial + BigInt paise math", () => {
  const {
    parseWalkinQuantityForInvoice,
    calculateWalkinBillSummary,
    validateWalkinPaymentSelection,
  } = loadTsModule("src/utils/walkinBillReview.ts");

  const qtyParsed = parseWalkinQuantityForInvoice("2.5 kg");
  assert.equal(qtyParsed.fulfilledQty, "2.500");
  assert.equal(qtyParsed.unitLabel, "kg");

  const anonItems = [
    {
      key: "i1",
      storeId: "store-a",
      itemType: "CUSTOM_COUNTER",
      productId: null,
      customProductName: "Sugar",
      quantityText: "2 kg",
    },
    {
      key: "i2",
      storeId: "store-a",
      itemType: "CUSTOM_COUNTER",
      productId: null,
      customProductName: "Salt",
      quantityText: "1 pack",
    },
  ];
  const anonSummary = calculateWalkinBillSummary(anonItems, {
    i1: "88.50",
    i2: "21.50",
  });
  assert.equal(anonSummary.allItemsPriced, true);
  assert.equal(anonSummary.totalDecimal, "110.00");

  // Anonymous partial cash rejected
  const anonPartial = validateWalkinPaymentSelection({
    customerMode: "ANONYMOUS_WALKIN",
    billSummary: anonSummary,
    paymentMode: "CASH",
    cashAmountText: "50.00",
    cashNotes: "",
    upiAmountText: "",
    upiReference: "",
    storeUpiId: "store@upi",
  });
  assert.equal(anonPartial.valid, false);
  assert.equal(anonPartial.errorCode, "anonymousFullCashRequired");

  // Anonymous UPI rejected
  const anonUpi = validateWalkinPaymentSelection({
    customerMode: "ANONYMOUS_WALKIN",
    billSummary: anonSummary,
    paymentMode: "UPI_CLAIM",
    cashAmountText: "",
    cashNotes: "",
    upiAmountText: "110.00",
    upiReference: "UTR123456",
    storeUpiId: "store@upi",
  });
  assert.equal(anonUpi.valid, false);
  assert.equal(anonUpi.errorCode, "anonymousUpiNotAllowed");

  // Anonymous full cash accepted
  const anonFull = validateWalkinPaymentSelection({
    customerMode: "ANONYMOUS_WALKIN",
    billSummary: anonSummary,
    paymentMode: "CASH",
    cashAmountText: "110.00",
    cashNotes: "",
    upiAmountText: "",
    upiReference: "",
    storeUpiId: "store@upi",
  });
  assert.equal(anonFull.valid, true);

  // Registered partial cash accepted
  const regPartial = validateWalkinPaymentSelection({
    customerMode: "REGISTERED",
    billSummary: anonSummary,
    paymentMode: "CASH",
    cashAmountText: "60.00",
    cashNotes: "",
    upiAmountText: "",
    upiReference: "",
    storeUpiId: "store@upi",
  });
  assert.equal(regPartial.valid, true);
});

test("Phase 68 mobile E2E: notification center store-isolation rejects cross-store payloads", async () => {
  const { loadNotificationsList } = loadTsModule(
    "src/services/notificationsCenterService.ts",
  );
  const fakeApiClient = {
    hasToken: () => true,
    requestEnvelope: async () => ({
      success: true,
      message: "ok",
      data: {
        store_id: "store-b",
        notifications: [],
        unread_count: 3,
      },
      meta: {
        page: 1,
        page_size: 20,
        total_items: 0,
        total_pages: 1,
        has_next: false,
        has_previous: false,
      },
    }),
  };

  const res = await loadNotificationsList({
    client: fakeApiClient,
    tokenProvider: { getAccessToken: async () => "test-jwt-token" },
    role: "SHOPKEEPER",
    expectedStoreId: "store-a",
    page: 1,
    pageSize: 20,
    readStatus: "ALL",
  });
  assert.equal(res.status, "unavailable");
});
