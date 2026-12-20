import type {
  ShopkeeperInvoice,
  ShopkeeperInvoiceItem,
  ShopkeeperInvoiceStoreInfo,
} from "@/services/shopkeeperOrdersService";
import type { SupportedLanguage } from "@/types";

export interface ResolvedInvoiceStoreHeader {
  readonly primaryName: string;
  readonly secondaryName: string | null;
  readonly phoneNumber: string | null;
  readonly addressLine: string | null;
  readonly openingHours: string | null;
}

export interface ResolvedInvoiceCustomerHeader {
  readonly displayName: string;
  readonly mobileNumber: string | null;
  readonly isWalkinCashGeneric: boolean;
}

const INR_FORMATTER = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function trimToNull(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Format an already-validated decimal string into Indian Rupee display (e.g. ₹1,250.50).
 */
export function formatInvoiceInrAmount(amountText: string): string {
  const numeric = Number(amountText);
  if (!Number.isFinite(numeric)) {
    return `₹${amountText}`;
  }
  return `₹${INR_FORMATTER.format(numeric)}`;
}

/**
 * Format an ISO invoice timestamp into a readable EN/HI date-time label for PDF & WhatsApp summary.
 */
export function formatInvoiceIssuedDate(
  isoTimestamp: string,
  language: SupportedLanguage,
): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp;
  }
  const locale = language === "hi" ? "hi-IN" : "en-IN";
  try {
    return parsed.toLocaleString(locale, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return parsed.toISOString();
  }
}

/**
 * Escape HTML-sensitive characters so bilingual product names or notes cannot break receipt markup.
 */
export function escapeInvoiceHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Resolve truthful store metadata for the receipt without fabricating missing address or phone fields.
 */
export function resolveInvoiceStoreHeader(
  store: ShopkeeperInvoiceStoreInfo | null | undefined,
  language: SupportedLanguage,
): ResolvedInvoiceStoreHeader {
  const nameEn = trimToNull(store?.name_en);
  const nameHi = trimToNull(store?.name_hi);
  const defaultBrand = language === "hi" ? "स्मार्ट किराना" : "Smart Kirana";

  let primaryName = defaultBrand;
  let secondaryName: string | null = null;
  if (language === "hi") {
    primaryName = nameHi ?? nameEn ?? defaultBrand;
    if (nameHi && nameEn && nameHi !== nameEn) {
      secondaryName = nameEn;
    }
  } else {
    primaryName = nameEn ?? nameHi ?? defaultBrand;
    if (nameEn && nameHi && nameEn !== nameHi) {
      secondaryName = nameHi;
    }
  }

  return {
    primaryName,
    secondaryName,
    phoneNumber: trimToNull(store?.phone_number),
    addressLine: trimToNull(store?.address_line),
    openingHours: trimToNull(store?.opening_hours),
  };
}

/**
 * Resolve truthful customer details, handling generic walk-in or omitted mobile numbers gracefully.
 */
export function resolveInvoiceCustomerHeader(
  invoice: ShopkeeperInvoice,
  language: SupportedLanguage,
): ResolvedInvoiceCustomerHeader {
  const rawName = trimToNull(invoice.customer.display_name);
  const walkinFallback =
    language === "hi" ? "वॉक-इन नकद ग्राहक" : "Walk-in Cash Customer";
  const genericFallback = language === "hi" ? "ग्राहक" : "Customer";

  let displayName: string;
  if (invoice.is_walkin_cash_generic) {
    displayName =
      !rawName || rawName === "Customer" || rawName === "Walk-in Cash Customer"
        ? walkinFallback
        : rawName;
  } else {
    displayName =
      !rawName || rawName === "Customer" ? genericFallback : rawName;
  }

  return {
    displayName,
    mobileNumber: invoice.is_walkin_cash_generic
      ? null
      : trimToNull(invoice.customer.mobile_number),
    isWalkinCashGeneric: invoice.is_walkin_cash_generic,
  };
}

function resolveItemTitleParts(
  item: ShopkeeperInvoiceItem,
  language: SupportedLanguage,
): { readonly primary: string; readonly secondary: string | null } {
  const enName = item.description_en.trim();
  const hiName = trimToNull(item.description_hi);
  if (language === "hi" && hiName) {
    return {
      primary: hiName,
      secondary: hiName !== enName ? enName : null,
    };
  }
  return {
    primary: enName,
    secondary: hiName && hiName !== enName ? hiName : null,
  };
}

/**
 * Build a concise, truthful WhatsApp-ready bill summary containing invoice number, context, item count, and total.
 */
export function buildInvoiceSummaryText(
  invoice: ShopkeeperInvoice,
  language: SupportedLanguage,
): string {
  const storeInfo = resolveInvoiceStoreHeader(invoice.store, language);
  const customerInfo = resolveInvoiceCustomerHeader(invoice, language);
  const formattedDate = formatInvoiceIssuedDate(invoice.created_at, language);
  const formattedTotal = formatInvoiceInrAmount(invoice.original_total);
  const orderNumber = trimToNull(invoice.order_number);

  const lines: string[] = [];
  if (language === "hi") {
    lines.push(`${storeInfo.primaryName} — बिल / इनवॉइस`);
    lines.push(`इनवॉइस नं.: ${invoice.invoice_number}`);
    lines.push(`दिनांक: ${formattedDate}`);
    if (orderNumber) {
      lines.push(`ऑर्डर नं.: ${orderNumber}`);
    }
    lines.push(
      customerInfo.mobileNumber
        ? `ग्राहक: ${customerInfo.displayName} (${customerInfo.mobileNumber})`
        : `ग्राहक: ${customerInfo.displayName}`,
    );
    lines.push(`कुल वस्तुएं: ${invoice.item_count}`);
    lines.push(`कुल देय राशि: ${formattedTotal}`);
    if (storeInfo.phoneNumber) {
      lines.push(`स्टोर संपर्क: ${storeInfo.phoneNumber}`);
    }
    lines.push("संलग्न PDF इनवॉइस देखें।");
  } else {
    lines.push(`${storeInfo.primaryName} — Invoice Summary`);
    lines.push(`Invoice No: ${invoice.invoice_number}`);
    lines.push(`Date: ${formattedDate}`);
    if (orderNumber) {
      lines.push(`Order No: ${orderNumber}`);
    }
    lines.push(
      customerInfo.mobileNumber
        ? `Customer: ${customerInfo.displayName} (${customerInfo.mobileNumber})`
        : `Customer: ${customerInfo.displayName}`,
    );
    lines.push(`Items: ${invoice.item_count}`);
    lines.push(`Final Total: ${formattedTotal}`);
    if (storeInfo.phoneNumber) {
      lines.push(`Store Contact: ${storeInfo.phoneNumber}`);
    }
    lines.push("Please check the attached PDF invoice.");
  }

  return lines.join("\n");
}

/**
 * Build a clean, printable HTML receipt for on-device PDF generation via expo-print.
 */
export function buildInvoicePdfHtml(
  invoice: ShopkeeperInvoice,
  language: SupportedLanguage,
): string {
  const storeInfo = resolveInvoiceStoreHeader(invoice.store, language);
  const customerInfo = resolveInvoiceCustomerHeader(invoice, language);
  const issuedDate = formatInvoiceIssuedDate(invoice.created_at, language);
  const totalText = formatInvoiceInrAmount(invoice.original_total);
  const orderNumber = trimToNull(invoice.order_number);

  const labels =
    language === "hi"
      ? {
          docTitle: `इनवॉइस ${invoice.invoice_number}`,
          invoiceHeading: "अंतिम कर-रहित किराना बिल / इनवॉइस",
          invoiceNumber: "इनवॉइस नंबर",
          invoiceDate: "दिनांक एवं समय",
          orderNumber: "ऑर्डर नंबर",
          customerSection: "ग्राहक विवरण",
          customerName: "नाम",
          customerMobile: "मोबाइल नंबर",
          mobileUnavailable: "उपलब्ध नहीं",
          colIndex: "#",
          colDescription: "वस्तु विवरण",
          colQty: "मात्रा",
          colAmount: "राशि (₹)",
          itemCountLabel: "कुल वस्तुएं",
          finalTotalLabel: "अंतिम कुल राशि",
          footerNote:
            "यह मूल अपरिवर्तनीय इनवॉइस की प्रति है। कृपया किसी भी प्रश्न के लिए दुकान से संपर्क करें।",
          phoneLabel: "फ़ोन",
          hoursLabel: "समय",
        }
      : {
          docTitle: `Invoice ${invoice.invoice_number}`,
          invoiceHeading: "FINAL INVOICE / BILL RECEIPT",
          invoiceNumber: "Invoice No.",
          invoiceDate: "Date & Time",
          orderNumber: "Order No.",
          customerSection: "Customer Details",
          customerName: "Name",
          customerMobile: "Mobile No.",
          mobileUnavailable: "Not available",
          colIndex: "#",
          colDescription: "Item Description",
          colQty: "Qty",
          colAmount: "Amount (INR)",
          itemCountLabel: "Total Items",
          finalTotalLabel: "Final Invoice Total",
          footerNote:
            "Original immutable invoice snapshot generated by Smart Kirana.",
          phoneLabel: "Phone",
          hoursLabel: "Hours",
        };

  const itemRowsHtml = invoice.items
    .map((item, idx) => {
      const titleParts = resolveItemTitleParts(item, language);
      const qtyUnit = `${item.fulfilled_qty} ${item.unit_label}`;
      const lineAmount = formatInvoiceInrAmount(item.line_amount);
      return `
        <tr>
          <td class="col-num">${idx + 1}</td>
          <td class="col-desc">
            <div class="item-primary">${escapeInvoiceHtml(titleParts.primary)}</div>
            ${
              titleParts.secondary
                ? `<div class="item-secondary">${escapeInvoiceHtml(titleParts.secondary)}</div>`
                : ""
            }
          </td>
          <td class="col-qty">${escapeInvoiceHtml(qtyUnit)}</td>
          <td class="col-amt">${escapeInvoiceHtml(lineAmount)}</td>
        </tr>
      `;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeInvoiceHtml(labels.docTitle)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 18mm 14mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 16px;
      color: #1F2937;
      background-color: #FFFFFF;
      font-family: "Noto Sans Devanagari", "Kohinoor Devanagari", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.45;
    }
    .receipt {
      max-width: 680px;
      margin: 0 auto;
      border: 1px solid #D1D5DB;
      border-radius: 10px;
      padding: 20px;
    }
    .store-header {
      text-align: center;
      border-bottom: 2px solid #166534;
      padding-bottom: 12px;
      margin-bottom: 14px;
    }
    .store-name {
      margin: 0;
      font-size: 22px;
      font-weight: 700;
      color: #166534;
    }
    .store-name-alt {
      margin: 2px 0 0;
      font-size: 15px;
      font-weight: 600;
      color: #374151;
    }
    .store-meta {
      margin: 4px 0 0;
      font-size: 12px;
      color: #4B5563;
    }
    .doc-badge {
      display: inline-block;
      margin-top: 8px;
      padding: 4px 10px;
      border-radius: 999px;
      background-color: #ECFDF5;
      color: #166534;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.4px;
    }
    .meta-grid {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 14px;
    }
    .meta-card {
      flex: 1 1 240px;
      background-color: #F9FAFB;
      border: 1px solid #E5E7EB;
      border-radius: 8px;
      padding: 10px 12px;
    }
    .meta-title {
      margin: 0 0 6px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      color: #6B7280;
    }
    .meta-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin: 3px 0;
      font-size: 12px;
    }
    .meta-label {
      color: #4B5563;
    }
    .meta-value {
      font-weight: 700;
      color: #111827;
      text-align: right;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 6px;
    }
    th {
      background-color: #F3F4F6;
      color: #111827;
      font-size: 12px;
      font-weight: 700;
      padding: 8px 6px;
      border-top: 1px solid #D1D5DB;
      border-bottom: 1px solid #D1D5DB;
      text-align: left;
    }
    td {
      padding: 8px 6px;
      border-bottom: 1px solid #E5E7EB;
      vertical-align: top;
      font-size: 12.5px;
    }
    .col-num {
      width: 32px;
      text-align: center;
      color: #6B7280;
    }
    .col-qty {
      width: 110px;
      text-align: right;
      white-space: nowrap;
      color: #374151;
    }
    th.col-qty, th.col-amt {
      text-align: right;
    }
    .col-amt {
      width: 115px;
      text-align: right;
      font-weight: 700;
      white-space: nowrap;
      color: #111827;
    }
    .item-primary {
      font-weight: 600;
      color: #111827;
    }
    .item-secondary {
      font-size: 11px;
      color: #6B7280;
      margin-top: 2px;
    }
    .totals-box {
      margin-top: 14px;
      padding: 12px;
      background-color: #ECFDF5;
      border: 1px solid #A7F3D0;
      border-radius: 8px;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin: 2px 0;
    }
    .totals-sub {
      font-size: 12px;
      color: #374151;
    }
    .totals-main {
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1px solid #A7F3D0;
      font-size: 16px;
      font-weight: 700;
      color: #166534;
    }
    .footer-note {
      margin-top: 14px;
      padding-top: 10px;
      border-top: 1px dashed #D1D5DB;
      text-align: center;
      font-size: 11px;
      color: #6B7280;
    }
  </style>
</head>
<body>
  <div class="receipt">
    <header class="store-header">
      <h1 class="store-name">${escapeInvoiceHtml(storeInfo.primaryName)}</h1>
      ${
        storeInfo.secondaryName
          ? `<p class="store-name-alt">${escapeInvoiceHtml(storeInfo.secondaryName)}</p>`
          : ""
      }
      ${
        storeInfo.addressLine
          ? `<p class="store-meta">${escapeInvoiceHtml(storeInfo.addressLine)}</p>`
          : ""
      }
      ${
        storeInfo.phoneNumber
          ? `<p class="store-meta">${escapeInvoiceHtml(labels.phoneLabel)}: ${escapeInvoiceHtml(storeInfo.phoneNumber)}</p>`
          : ""
      }
      ${
        storeInfo.openingHours
          ? `<p class="store-meta">${escapeInvoiceHtml(labels.hoursLabel)}: ${escapeInvoiceHtml(storeInfo.openingHours)}</p>`
          : ""
      }
      <span class="doc-badge">${escapeInvoiceHtml(labels.invoiceHeading)}</span>
    </header>

    <section class="meta-grid">
      <div class="meta-card">
        <div class="meta-row">
          <span class="meta-label">${escapeInvoiceHtml(labels.invoiceNumber)}</span>
          <span class="meta-value">${escapeInvoiceHtml(invoice.invoice_number)}</span>
        </div>
        <div class="meta-row">
          <span class="meta-label">${escapeInvoiceHtml(labels.invoiceDate)}</span>
          <span class="meta-value">${escapeInvoiceHtml(issuedDate)}</span>
        </div>
        ${
          orderNumber
            ? `<div class="meta-row">
          <span class="meta-label">${escapeInvoiceHtml(labels.orderNumber)}</span>
          <span class="meta-value">${escapeInvoiceHtml(orderNumber)}</span>
        </div>`
            : ""
        }
      </div>

      <div class="meta-card">
        <h2 class="meta-title">${escapeInvoiceHtml(labels.customerSection)}</h2>
        <div class="meta-row">
          <span class="meta-label">${escapeInvoiceHtml(labels.customerName)}</span>
          <span class="meta-value">${escapeInvoiceHtml(customerInfo.displayName)}</span>
        </div>
        <div class="meta-row">
          <span class="meta-label">${escapeInvoiceHtml(labels.customerMobile)}</span>
          <span class="meta-value">${escapeInvoiceHtml(customerInfo.mobileNumber ?? labels.mobileUnavailable)}</span>
        </div>
      </div>
    </section>

    <table>
      <thead>
        <tr>
          <th class="col-num">${escapeInvoiceHtml(labels.colIndex)}</th>
          <th class="col-desc">${escapeInvoiceHtml(labels.colDescription)}</th>
          <th class="col-qty">${escapeInvoiceHtml(labels.colQty)}</th>
          <th class="col-amt">${escapeInvoiceHtml(labels.colAmount)}</th>
        </tr>
      </thead>
      <tbody>
        ${itemRowsHtml}
      </tbody>
    </table>

    <section class="totals-box">
      <div class="totals-row totals-sub">
        <span>${escapeInvoiceHtml(labels.itemCountLabel)}</span>
        <span>${invoice.item_count}</span>
      </div>
      <div class="totals-row totals-main">
        <span>${escapeInvoiceHtml(labels.finalTotalLabel)}</span>
        <span>${escapeInvoiceHtml(totalText)}</span>
      </div>
    </section>

    <footer class="footer-note">
      ${escapeInvoiceHtml(labels.footerNote)}
    </footer>
  </div>
</body>
</html>`;
}
