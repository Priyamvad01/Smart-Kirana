import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES } from "@/constants";
import { enTranslations } from "@/localization/en";
import { hiTranslations } from "@/localization/hi";
import type {
  LanguageOptionMeta,
  TranslateFn,
  TranslationDictionary,
  TranslationKey,
  TranslationParams,
} from "@/localization/types";
import type { SupportedLanguage } from "@/types";
import type {
  SaveShoppingListErrorCode,
  ShoppingListMutationErrorCode,
  UseSavedListErrorCode,
} from "@/utils";

const DICTIONARIES: Readonly<Record<SupportedLanguage, TranslationDictionary>> = {
  en: enTranslations,
  hi: hiTranslations,
};

export const LANGUAGE_OPTIONS: ReadonlyArray<LanguageOptionMeta> = [
  {
    code: "en",
    nativeLabel: enTranslations.common.language.enName,
    shortCode: enTranslations.common.language.enShort,
  },
  {
    code: "hi",
    nativeLabel: hiTranslations.common.language.hiName,
    shortCode: hiTranslations.common.language.hiShort,
  },
];

/**
 * Validate and normalize an arbitrary persisted or external language value.
 */
export function normalizeSupportedLanguage(value: unknown): SupportedLanguage | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(normalized)
    ? (normalized as SupportedLanguage)
    : null;
}

function getNestedValue(dictionary: unknown, keyPath: string): string | null {
  const segments = keyPath.split(".");
  let current: unknown = dictionary;
  for (const segment of segments) {
    if (typeof current !== "object" || current === null || !(segment in current)) {
      return null;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return typeof current === "string" ? current : null;
}

function formatTemplate(template: string, params?: TranslationParams): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_fullMatch, token: string) => {
    const replacement = params[token];
    return replacement !== undefined ? String(replacement) : `{{${token}}}`;
  });
}

/**
 * Look up a localized string with fallback to English when a key is missing in the active bundle.
 */
export function resolveTranslation(
  language: SupportedLanguage,
  key: TranslationKey | (string & {}),
  params?: TranslationParams,
): string {
  const activeDict = DICTIONARIES[language] ?? DICTIONARIES[DEFAULT_LANGUAGE];
  const primaryMatch = getNestedValue(activeDict, key);
  if (primaryMatch !== null) {
    return formatTemplate(primaryMatch, params);
  }

  const fallbackMatch = getNestedValue(DICTIONARIES[DEFAULT_LANGUAGE], key);
  if (fallbackMatch !== null) {
    return formatTemplate(fallbackMatch, params);
  }

  return key;
}

/**
 * Return a bound translator function for a given language.
 */
export function createTranslator(language: SupportedLanguage): TranslateFn {
  return (key, params) => resolveTranslation(language, key, params);
}

export function getTranslationDictionary(language: SupportedLanguage): TranslationDictionary {
  return DICTIONARIES[language] ?? DICTIONARIES[DEFAULT_LANGUAGE];
}

/**
 * Shared mapper turning shopping-list / quantity mutation errors into localized translation keys.
 */
export function getShoppingListMutationErrorKey(
  errorCode: ShoppingListMutationErrorCode,
): TranslationKey {
  switch (errorCode) {
    case "EMPTY_QUANTITY":
      return "quantity.errors.emptyQuantity";
    case "INVALID_QUANTITY":
      return "quantity.errors.invalidQuantity";
    case "EMPTY_UNIT":
      return "quantity.errors.emptyUnit";
    case "UNIT_TOO_LONG":
      return "quantity.errors.unitTooLong";
    case "PRODUCT_UNAVAILABLE":
      return "addProduct.unavailableError";
    case "INVALID_PRODUCT":
      return "addProduct.invalidProductError";
    case "ITEM_NOT_FOUND":
      return "shoppingList.editRemove.itemNotFoundError";
    case "EMPTY_CUSTOM_NAME":
      return "customRequest.emptyNameError";
    case "CUSTOM_NAME_TOO_LONG":
      return "customRequest.nameTooLongError";
    case "NOTES_TOO_LONG":
      return "customRequest.notesTooLongError";
  }
}

/**
 * Shared mapper turning saved-list snapshot/reuse errors into localized translation keys.
 */
export function getSavedListErrorKey(
  errorCode: SaveShoppingListErrorCode | UseSavedListErrorCode,
): TranslationKey {
  switch (errorCode) {
    case "EMPTY_SHOPPING_LIST":
      return "savedLists.emptyListSaveError";
    case "SAVED_LIST_NAME_TOO_LONG":
      return "savedLists.nameTooLongError";
    case "SAVED_LIST_NOT_FOUND":
      return "savedLists.notFoundError";
  }
}
