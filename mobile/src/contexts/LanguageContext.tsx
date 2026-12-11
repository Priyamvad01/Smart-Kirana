import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { DEFAULT_LANGUAGE } from "@/constants";
import {
  createAsyncStorageLanguageAdapter,
  createTranslator,
  loadPersistedLanguage,
  normalizeSupportedLanguage,
  savePersistedLanguage,
  type LanguageStorageAdapter,
  type TranslateFn,
} from "@/localization";
import type { SupportedLanguage } from "@/types";

export interface LanguageContextValue {
  readonly language: SupportedLanguage;
  readonly isHydrated: boolean;
  readonly isSaving: boolean;
  readonly setLanguage: (language: SupportedLanguage) => Promise<void>;
  readonly toggleLanguage: () => Promise<void>;
  readonly t: TranslateFn;
}

const DEFAULT_CONTEXT_VALUE: LanguageContextValue = {
  language: DEFAULT_LANGUAGE,
  isHydrated: false,
  isSaving: false,
  setLanguage: async () => {},
  toggleLanguage: async () => {},
  t: createTranslator(DEFAULT_LANGUAGE),
};

export const LanguageContext = createContext<LanguageContextValue>(DEFAULT_CONTEXT_VALUE);

export interface LanguageProviderProps {
  readonly children: React.ReactNode;
  readonly initialLanguage?: SupportedLanguage;
  readonly storage?: LanguageStorageAdapter;
}

/**
 * Centralized application language provider persisting UI preference (never tokens or secrets)
 * and updating visible UI immediately when the user switches between English (`en`) and Hindi (`hi`).
 */
export function LanguageProvider({
  children,
  initialLanguage,
  storage,
}: LanguageProviderProps): React.JSX.Element {
  const validatedInitial = normalizeSupportedLanguage(initialLanguage) ?? DEFAULT_LANGUAGE;
  const [language, setLanguageState] = useState<SupportedLanguage>(validatedInitial);
  const [isHydrated, setIsHydrated] = useState<boolean>(initialLanguage !== undefined);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const hasUserSelectedRef = useRef<boolean>(false);

  const storageAdapter = useMemo(
    () => storage ?? createAsyncStorageLanguageAdapter(),
    [storage],
  );

  useEffect(() => {
    if (initialLanguage !== undefined) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const restored = await loadPersistedLanguage(storageAdapter);
      if (!cancelled && !hasUserSelectedRef.current) {
        setLanguageState(restored);
        setIsHydrated(true);
      } else if (!cancelled) {
        setIsHydrated(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialLanguage, storageAdapter]);

  const setLanguage = useCallback(
    async (nextLanguage: SupportedLanguage): Promise<void> => {
      const normalized = normalizeSupportedLanguage(nextLanguage);
      if (!normalized) {
        return;
      }
      hasUserSelectedRef.current = true;
      setLanguageState(normalized);
      setIsSaving(true);
      try {
        await savePersistedLanguage(normalized, storageAdapter);
      } finally {
        setIsSaving(false);
      }
    },
    [storageAdapter],
  );

  const toggleLanguage = useCallback(async (): Promise<void> => {
    const next: SupportedLanguage = language === "en" ? "hi" : "en";
    await setLanguage(next);
  }, [language, setLanguage]);

  const t = useMemo(() => createTranslator(language), [language]);

  const contextValue = useMemo<LanguageContextValue>(
    () => ({
      language,
      isHydrated,
      isSaving,
      setLanguage,
      toggleLanguage,
      t,
    }),
    [language, isHydrated, isSaving, setLanguage, toggleLanguage, t],
  );

  return (
    <LanguageContext.Provider value={contextValue}>
      {children}
    </LanguageContext.Provider>
  );
}

/**
 * Access active language state, setter, toggle, and translation function.
 */
export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
