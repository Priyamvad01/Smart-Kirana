import AsyncStorage from "@react-native-async-storage/async-storage";

import { DEFAULT_LANGUAGE } from "@/constants";
import { normalizeSupportedLanguage } from "@/localization/translator";
import type { SupportedLanguage } from "@/types";

/**
 * Non-sensitive UI preference key only. Never store tokens, PINs, or secrets here.
 */
export const LANGUAGE_PREFERENCE_STORAGE_KEY = "smart_kirana.preferences.language";

export interface LanguageStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/**
 * Default React Native AsyncStorage preference adapter.
 */
export function createAsyncStorageLanguageAdapter(): LanguageStorageAdapter {
  return {
    getItem: (key) => AsyncStorage.getItem(key),
    setItem: (key, value) => AsyncStorage.setItem(key, value),
  };
}

/**
 * In-memory preference storage helper for tests or isolated harnesses.
 */
export function createMemoryLanguageStorage(initialValue: string | null = null): LanguageStorageAdapter & {
  readSync(): string | null;
} {
  let storedValue: string | null = initialValue;
  return {
    async getItem(key) {
      return key === LANGUAGE_PREFERENCE_STORAGE_KEY ? storedValue : null;
    },
    async setItem(key, value) {
      if (key === LANGUAGE_PREFERENCE_STORAGE_KEY) {
        storedValue = value;
      }
    },
    readSync() {
      return storedValue;
    },
  };
}

/**
 * Restore the persisted app language, falling back safely to English (`en`) when unset or corrupt.
 */
export async function loadPersistedLanguage(
  storage: LanguageStorageAdapter = createAsyncStorageLanguageAdapter(),
): Promise<SupportedLanguage> {
  try {
    const rawValue = await storage.getItem(LANGUAGE_PREFERENCE_STORAGE_KEY);
    return normalizeSupportedLanguage(rawValue) ?? DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

/**
 * Persist only a validated language preference without throwing on storage failures.
 */
export async function savePersistedLanguage(
  language: SupportedLanguage,
  storage: LanguageStorageAdapter = createAsyncStorageLanguageAdapter(),
): Promise<boolean> {
  const validLanguage = normalizeSupportedLanguage(language);
  if (!validLanguage) {
    return false;
  }
  try {
    await storage.setItem(LANGUAGE_PREFERENCE_STORAGE_KEY, validLanguage);
    return true;
  } catch {
    return false;
  }
}
