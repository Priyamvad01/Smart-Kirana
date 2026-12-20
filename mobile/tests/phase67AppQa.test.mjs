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
          Platform: {
            OS: "android",
            select: (opts) => opts.android ?? opts.default,
          },
          useWindowDimensions: () => ({ width: 412, height: 915 }),
        };
      }
      if (id === "@react-native-async-storage/async-storage") {
        return { default: { getItem: async () => null, setItem: async () => {} } };
      }
      if (id === "react-native-safe-area-context") {
        return {
          useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
        };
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

function flatten(obj, prefix = "", acc = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      flatten(v, key, acc);
    } else {
      acc[key] = v;
    }
  }
  return acc;
}

function walkFiles(dir, matcher) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...walkFiles(full, matcher));
    } else if (matcher(full)) {
      out.push(full);
    }
  }
  return out;
}

test("Phase 67 localization audit: complete EN/HI parity, placeholders, and zero missing t() keys", () => {
  const { enTranslations } = loadTsModule("src/localization/en.ts");
  const { hiTranslations } = loadTsModule("src/localization/hi.ts");

  const enFlat = flatten(enTranslations);
  const hiFlat = flatten(hiTranslations);
  const enKeys = Object.keys(enFlat);
  const hiKeys = Object.keys(hiFlat);

  assert.ok(enKeys.length >= 1300, `Expected rich dictionary, got ${enKeys.length}`);
  assert.equal(enKeys.length, hiKeys.length, "EN and HI key counts must match exactly");

  const missingInHi = enKeys.filter((k) => !(k in hiFlat));
  const extraInHi = hiKeys.filter((k) => !(k in enFlat));
  assert.deepEqual(missingInHi, [], `Missing keys in hi.ts: ${missingInHi.join(", ")}`);
  assert.deepEqual(extraInHi, [], `Extra keys in hi.ts: ${extraInHi.join(", ")}`);

  const getPlaceholders = (s) =>
    [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(",");

  for (const key of enKeys) {
    assert.equal(typeof enFlat[key], "string", `en.${key} must be a string`);
    assert.equal(typeof hiFlat[key], "string", `hi.${key} must be a string`);
    assert.ok(enFlat[key].trim().length > 0, `en.${key} must be non-empty`);
    assert.ok(hiFlat[key].trim().length > 0, `hi.${key} must be non-empty`);
    assert.equal(
      getPlaceholders(enFlat[key]),
      getPlaceholders(hiFlat[key]),
      `Placeholder mismatch for ${key}: EN=${enFlat[key]} vs HI=${hiFlat[key]}`,
    );
  }

  // Ensure every literal t("...") call in src/ maps to a real key
  const srcFiles = walkFiles(path.join(ROOT, "src"), (p) => /\.(ts|tsx)$/.test(p));
  const missingCalls = [];
  for (const file of srcFiles) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/\bt\(\s*["']([a-zA-Z0-9_.]+)["']/g)) {
      if (!(match[1] in enFlat)) {
        missingCalls.push(`${path.relative(ROOT, file)} -> ${match[1]}`);
      }
    }
  }
  assert.deepEqual(missingCalls, [], `Missing t() keys: ${missingCalls.join(", ")}`);
});

test("Phase 67 Android compatibility & app config hygiene", () => {
  const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, "app.json"), "utf8"));
  assert.equal(appJson.expo.name, "Smart Kirana");
  assert.deepEqual(appJson.expo.platforms, ["android"]);
  assert.equal(appJson.expo.android.package, "com.smartkirana.app");
  assert.ok(appJson.expo.plugins.includes("expo-sharing"));
  assert.ok(appJson.expo.plugins.includes("expo-notifications"));
  assert.equal(appJson.expo.android.googleServicesFile, undefined);

  // Confirm app.config.js never crashes without local google-services.json
  const appConfigFn = require(path.join(ROOT, "app.config.js"));
  const resolved = appConfigFn({ config: appJson.expo });
  assert.equal(resolved.android.package, "com.smartkirana.app");

  // Confirm zero iOS-only APIs, zero deprecated RN SafeAreaView, zero console.log in src/
  const srcFiles = walkFiles(path.join(ROOT, "src"), (p) => /\.(ts|tsx)$/.test(p));
  const violations = [];
  for (const file of srcFiles) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    if (/ActionSheetIOS|DatePickerIOS|InputAccessoryView/.test(text)) {
      violations.push(`${rel}: iOS-only API`);
    }
    if (/import\s+\{[^}]*\bSafeAreaView\b[^}]*\}\s+from\s+["']react-native["']/.test(text)) {
      violations.push(`${rel}: deprecated SafeAreaView from react-native`);
    }
    if (/\bconsole\.log\(/.test(text)) {
      violations.push(`${rel}: console.log statement`);
    }
    if (/behavior=["']padding["']/.test(text)) {
      violations.push(`${rel}: unconditional iOS KeyboardAvoidingView behavior="padding"`);
    }
  }
  assert.deepEqual(violations, [], `Android hygiene violations:\n${violations.join("\n")}`);

  // Confirm Android KeyboardAvoidingView uses behavior="height"
  const screenContainer = fs.readFileSync(
    path.join(ROOT, "src/components/ScreenContainer.tsx"),
    "utf8",
  );
  assert.match(screenContainer, /Platform\.OS\s*===\s*"android"\s*\?\s*"height"/);
});

test("Phase 67 customer catalog enforces zero images and zero customer-visible prices", () => {
  const screenFiles = walkFiles(path.join(ROOT, "src/screens"), (p) => /\.tsx$/.test(p));
  for (const file of screenFiles) {
    const text = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    assert.ok(!/<Image\b/.test(text), `${rel} must not render product images`);
    if (rel.includes("Customer")) {
      assert.ok(
        !/internal_reference_price/.test(text),
        `${rel} must never reference shopkeeper internal_reference_price`,
      );
    }
  }

  const { sanitizeCatalogProduct } = loadTsModule("src/services/customerCatalogService.ts");
  const clean = sanitizeCatalogProduct({
    id: "prod-1",
    store_id: "store-1",
    category_id: "cat-1",
    name_en: "Aashirvaad Shudh Chakki Atta 5kg Family Pack Long Name",
    name_hi: "आशीर्वाद शुद्ध चक्की आटा 5 किलो फैमिली पैक",
    default_unit: "kg",
    is_available: true,
    is_active: true,
    internal_reference_price: "250.00",
    price: "260.00",
    image_url: "https://example.com/atta.png",
  });
  assert.ok(clean !== null);
  assert.equal("internal_reference_price" in clean, false);
  assert.equal("price" in clean, false);
  assert.equal("image_url" in clean, false);
  assert.equal("imageUrl" in clean, false);
});

test("Phase 67 bilingual quantity, BigInt paise math, long-name PDF escaping, and responsive widths", () => {
  const { validateProductQuantityDraft } = loadTsModule("src/utils/quantity.ts");
  for (const [qty, unit] of [
    ["5", "kg"],
    ["2", "litre"],
    ["3", "packets"],
    ["500", "gram"],
    ["2", "dozen"],
  ]) {
    const res = validateProductQuantityDraft({ quantityText: qty, unitText: unit });
    assert.equal(res.isValid, true, `Expected valid quantity ${qty} ${unit}`);
  }
  assert.equal(validateProductQuantityDraft({ quantityText: "   ", unitText: "kg" }).isValid, false);
  assert.equal(validateProductQuantityDraft({ quantityText: "5", unitText: "   " }).isValid, false);
  assert.equal(validateProductQuantityDraft({ quantityText: "0", unitText: "kg" }).isValid, false);
  assert.equal(validateProductQuantityDraft({ quantityText: "-2", unitText: "kg" }).isValid, false);

  // BigInt paise math avoids JS float drift (0.10 + 0.20 === 0.30)
  const { parseMonetaryStringToPaise, formatPaiseToDecimal } = loadTsModule("src/utils/money.ts");
  const a = parseMonetaryStringToPaise("0.10");
  const b = parseMonetaryStringToPaise("0.20");
  assert.notEqual(a, null);
  assert.notEqual(b, null);
  assert.equal(formatPaiseToDecimal(a + b), "0.30");

  // Responsive layout across compact (320dp), regular (412dp), and tablet (768dp)
  const { getScreenSizeCategory, getResponsiveMetrics } = loadTsModule("src/theme/responsive.ts");
  assert.equal(getScreenSizeCategory(320), "compact");
  assert.equal(getScreenSizeCategory(412), "regular");
  assert.equal(getScreenSizeCategory(768), "tablet");
  const tablet = getResponsiveMetrics({ width: 768, height: 1024 });
  assert.ok(tablet.contentMaxWidth < 768);

  // PDF HTML escaping handles long Hindi + hostile HTML characters cleanly
  const { buildInvoicePdfHtml } = loadTsModule("src/utils/invoicePdf.ts");
  const html = buildInvoicePdfHtml(
    {
      invoice_id: "inv-1",
      invoice_number: "INV-000099",
      order_id: "ord-1",
      order_number: "ORD-000099",
      customer: {
        display_name: "राम प्रसाद <script>alert(1)</script> शर्मा",
        mobile_number: "+919876543210",
        is_walkin_cash_generic: false,
      },
      original_total: "150.00",
      created_at: "2026-12-20T10:00:00Z",
      store: {
        store_id: "store-1",
        name_en: "Smart Kirana & General Store",
        name_hi: "स्मार्ट किराना & जनरल स्टोर",
        phone_number: "+919876500000",
        address_line: "Main Market Road, Block B",
        opening_hours: "8 AM - 9 PM",
      },
      items: [
        {
          invoice_item_id: "item-1",
          order_item_id: "oi-1",
          item_type: "CATALOG",
          product_id: "p-1",
          description_en: "Very Long Bilingual Product Name For Layout Safety Check",
          description_hi: "बहुत लंबा हिंदी उत्पाद नाम लेआउट सुरक्षा जांच",
          fulfilled_qty: "5.000",
          unit_label: "kg",
          line_amount: "150.00",
        },
      ],
    },
    "hi",
  );
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("बहुत लंबा हिंदी उत्पाद नाम"));
});

test("Phase 67 walk-in quick entry category chips expose TalkBack selected state", () => {
  const src = fs.readFileSync(
    path.join(ROOT, "src/screens/ShopkeeperWalkinQuickEntryScreen.tsx"),
    "utf8",
  );
  assert.match(src, /accessibilityState=\{\{\s*selected:\s*selectedCategoryId\s*===\s*"ALL"\s*\}\}/);
  assert.match(src, /accessibilityState=\{\{\s*selected:\s*isSelected\s*\}\}/);
});
