import {
  recordShopkeeperInvoiceShareLog,
  type RecordShopkeeperInvoiceShareLogOptions,
  type ShopkeeperAndroidShareOutcome,
  type ShopkeeperInvoice,
  type ShopkeeperInvoiceShareLogResult,
} from "@/services/shopkeeperOrdersService";
import type { TokenProvider } from "@/services/tokenProvider";
import type { SupportedLanguage } from "@/types";
import { buildInvoicePdfHtml, buildInvoiceSummaryText } from "@/utils";

export interface InvoicePrintAdapter {
  printToFileAsync(options: { readonly html: string }): Promise<{ readonly uri: string }>;
  printAsync(options: { readonly html: string }): Promise<void>;
}

export interface InvoiceSharingAdapter {
  isAvailableAsync(): Promise<boolean>;
  shareAsync(
    url: string,
    options?: {
      readonly mimeType?: string;
      readonly dialogTitle?: string;
      readonly UTI?: string;
    },
  ): Promise<void>;
}

export interface InvoiceTextShareAdapter {
  share(content: {
    readonly message: string;
    readonly title?: string;
  }): Promise<{ readonly action: string }>;
}

export interface ShareInvoicePdfOptions {
  readonly invoice: ShopkeeperInvoice;
  readonly language: SupportedLanguage;
  readonly dialogTitle?: string;
  readonly expectedStoreId?: string;
  readonly tokenProvider?: TokenProvider;
  readonly printAdapter?: InvoicePrintAdapter;
  readonly sharingAdapter?: InvoiceSharingAdapter;
  readonly recordShareLog?: (
    options: RecordShopkeeperInvoiceShareLogOptions,
  ) => Promise<ShopkeeperInvoiceShareLogResult>;
}

export interface PreviewInvoicePdfOptions {
  readonly invoice: ShopkeeperInvoice;
  readonly language: SupportedLanguage;
  readonly printAdapter?: InvoicePrintAdapter;
}

export interface ShareInvoiceSummaryTextOptions {
  readonly invoice: ShopkeeperInvoice;
  readonly language: SupportedLanguage;
  readonly title?: string;
  readonly expectedStoreId?: string;
  readonly tokenProvider?: TokenProvider;
  readonly textShareAdapter?: InvoiceTextShareAdapter;
  readonly recordShareLog?: (
    options: RecordShopkeeperInvoiceShareLogOptions,
  ) => Promise<ShopkeeperInvoiceShareLogResult>;
}

export type InvoiceShareOutcomeResult =
  | {
      readonly status: "opened";
      readonly pdfUri: string | null;
      readonly summaryText: string;
      readonly logRecorded: boolean;
    }
  | {
      readonly status: "cancelled";
      readonly pdfUri: string | null;
      readonly summaryText: string;
      readonly logRecorded: boolean;
    }
  | {
      readonly status: "unavailable";
      readonly message: string;
      readonly summaryText: string;
      readonly logRecorded: boolean;
    }
  | {
      readonly status: "failed";
      readonly stage: "pdf" | "share";
      readonly message: string;
      readonly summaryText: string;
      readonly logRecorded: boolean;
    };

export type InvoicePdfPreviewResult =
  | { readonly status: "opened" }
  | { readonly status: "cancelled" }
  | { readonly status: "failed"; readonly message: string };

async function getDefaultPrintAdapter(): Promise<InvoicePrintAdapter> {
  const ExpoPrint = await import("expo-print");
  return {
    printToFileAsync: (options) => ExpoPrint.printToFileAsync(options),
    printAsync: (options) => ExpoPrint.printAsync(options),
  };
}

async function getDefaultSharingAdapter(): Promise<InvoiceSharingAdapter> {
  const ExpoSharing = await import("expo-sharing");
  return {
    isAvailableAsync: () => ExpoSharing.isAvailableAsync(),
    shareAsync: (url, options) => ExpoSharing.shareAsync(url, options),
  };
}

async function getDefaultTextShareAdapter(): Promise<InvoiceTextShareAdapter> {
  const { Share } = await import("react-native");
  return {
    share: (content) => Share.share(content),
  };
}

export function isShareCancellationError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const maybeRecord = error as { readonly code?: unknown; readonly message?: unknown };
  const code = typeof maybeRecord.code === "string" ? maybeRecord.code : "";
  const message = typeof maybeRecord.message === "string" ? maybeRecord.message : "";
  return (
    code === "ERR_SHARING_CANCELLED" ||
    code === "ERR_PRINT_CANCELLED" ||
    /cancel|dismiss/i.test(message)
  );
}

async function tryRecordShareAttempt(
  invoice: ShopkeeperInvoice,
  shareOutcome: ShopkeeperAndroidShareOutcome,
  options: {
    readonly expectedStoreId?: string;
    readonly tokenProvider?: TokenProvider;
    readonly recordShareLog?: (
      args: RecordShopkeeperInvoiceShareLogOptions,
    ) => Promise<ShopkeeperInvoiceShareLogResult>;
  },
): Promise<boolean> {
  const recorder = options.recordShareLog ?? recordShopkeeperInvoiceShareLog;
  try {
    const result = await recorder({
      invoiceId: invoice.invoice_id,
      shareOutcome,
      expectedStoreId: options.expectedStoreId ?? invoice.store_id,
      tokenProvider: options.tokenProvider,
    });
    return result.status === "recorded";
  } catch {
    // Share-attempt logging must never crash or block Android Share Sheet UX.
    return false;
  }
}

/**
 * Generate an on-device PDF invoice using expo-print and open Android's native Share Sheet
 * via expo-sharing so the shopkeeper can pick WhatsApp or another compatible app.
 */
export async function shareInvoicePdfViaAndroidSheet(
  options: ShareInvoicePdfOptions,
): Promise<InvoiceShareOutcomeResult> {
  const summaryText = buildInvoiceSummaryText(options.invoice, options.language);
  const html = buildInvoicePdfHtml(options.invoice, options.language);
  const sharingAdapter = options.sharingAdapter ?? (await getDefaultSharingAdapter());

  let isAvailable = false;
  try {
    isAvailable = await sharingAdapter.isAvailableAsync();
  } catch {
    isAvailable = false;
  }

  if (!isAvailable) {
    const logRecorded = await tryRecordShareAttempt(
      options.invoice,
      "UNAVAILABLE",
      options,
    );
    return {
      status: "unavailable",
      message: "Native file sharing is not available on this device.",
      summaryText,
      logRecorded,
    };
  }

  const printAdapter = options.printAdapter ?? (await getDefaultPrintAdapter());
  let pdfUri: string | null = null;
  try {
    const fileResult = await printAdapter.printToFileAsync({ html });
    if (!fileResult || typeof fileResult.uri !== "string" || fileResult.uri.trim() === "") {
      throw new Error("Generated PDF file path was empty.");
    }
    pdfUri = fileResult.uri.trim();
  } catch (error) {
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : "Unable to generate PDF invoice file.";
    return {
      status: "failed",
      stage: "pdf",
      message,
      summaryText,
      logRecorded: false,
    };
  }

  const dialogTitle =
    options.dialogTitle?.trim() ||
    (options.language === "hi"
      ? `इनवॉइस साझा करें — ${options.invoice.invoice_number}`
      : `Share Invoice — ${options.invoice.invoice_number}`);

  try {
    await sharingAdapter.shareAsync(pdfUri, {
      mimeType: "application/pdf",
      dialogTitle,
      UTI: "com.adobe.pdf",
    });
    const logRecorded = await tryRecordShareAttempt(
      options.invoice,
      "SHARE_SHEET_OPENED",
      options,
    );
    return {
      status: "opened",
      pdfUri,
      summaryText,
      logRecorded,
    };
  } catch (error) {
    if (isShareCancellationError(error)) {
      const logRecorded = await tryRecordShareAttempt(
        options.invoice,
        "CANCELLED",
        options,
      );
      return {
        status: "cancelled",
        pdfUri,
        summaryText,
        logRecorded,
      };
    }

    const logRecorded = await tryRecordShareAttempt(
      options.invoice,
      "SHARE_FAILED",
      options,
    );
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : "Unable to open Android share sheet.";
    return {
      status: "failed",
      stage: "share",
      message,
      summaryText,
      logRecorded,
    };
  }
}

/**
 * Open Android's native print/PDF preview dialog via expo-print for the generated receipt.
 */
export async function previewInvoicePdfDocument(
  options: PreviewInvoicePdfOptions,
): Promise<InvoicePdfPreviewResult> {
  const html = buildInvoicePdfHtml(options.invoice, options.language);
  const printAdapter = options.printAdapter ?? (await getDefaultPrintAdapter());
  try {
    await printAdapter.printAsync({ html });
    return { status: "opened" };
  } catch (error) {
    if (isShareCancellationError(error)) {
      return { status: "cancelled" };
    }
    return {
      status: "failed",
      message:
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : "Unable to preview invoice PDF.",
    };
  }
}

/**
 * Share the concise bilingual bill summary text through Android's Share Sheet (useful companion for WhatsApp).
 */
export async function shareInvoiceSummaryTextViaSheet(
  options: ShareInvoiceSummaryTextOptions,
): Promise<InvoiceShareOutcomeResult> {
  const summaryText = buildInvoiceSummaryText(options.invoice, options.language);
  const textShareAdapter =
    options.textShareAdapter ?? (await getDefaultTextShareAdapter());
  const title =
    options.title?.trim() ||
    (options.language === "hi"
      ? `बिल सारांश — ${options.invoice.invoice_number}`
      : `Bill Summary — ${options.invoice.invoice_number}`);

  try {
    const response = await textShareAdapter.share({
      message: summaryText,
      title,
    });
    if (response.action === "dismissedAction") {
      const logRecorded = await tryRecordShareAttempt(
        options.invoice,
        "CANCELLED",
        options,
      );
      return {
        status: "cancelled",
        pdfUri: null,
        summaryText,
        logRecorded,
      };
    }

    const logRecorded = await tryRecordShareAttempt(
      options.invoice,
      "SHARE_SHEET_OPENED",
      options,
    );
    return {
      status: "opened",
      pdfUri: null,
      summaryText,
      logRecorded,
    };
  } catch (error) {
    if (isShareCancellationError(error)) {
      const logRecorded = await tryRecordShareAttempt(
        options.invoice,
        "CANCELLED",
        options,
      );
      return {
        status: "cancelled",
        pdfUri: null,
        summaryText,
        logRecorded,
      };
    }
    const logRecorded = await tryRecordShareAttempt(
      options.invoice,
      "SHARE_FAILED",
      options,
    );
    return {
      status: "failed",
      stage: "share",
      message:
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : "Unable to share bill summary.",
      summaryText,
      logRecorded,
    };
  }
}
