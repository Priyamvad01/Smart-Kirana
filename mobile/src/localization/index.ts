export { enTranslations } from "./en";
export { hiTranslations } from "./hi";
export {
  LANGUAGE_PREFERENCE_STORAGE_KEY,
  createAsyncStorageLanguageAdapter,
  createMemoryLanguageStorage,
  loadPersistedLanguage,
  savePersistedLanguage,
} from "./storage";
export type { LanguageStorageAdapter } from "./storage";
export {
  LANGUAGE_OPTIONS,
  createTranslator,
  getSavedListErrorKey,
  getShoppingListMutationErrorKey,
  getTranslationDictionary,
  normalizeSupportedLanguage,
  resolveTranslation,
} from "./translator";
export type {
  LanguageOptionMeta,
  TranslateFn,
  TranslationDictionary,
  TranslationKey,
  TranslationParams,
} from "./types";
