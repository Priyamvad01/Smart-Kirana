import { useLanguage, type LanguageContextValue } from "@/contexts/LanguageContext";

/**
 * Hook returning centralized Smart Kirana localization state and `t(key, params)` lookup.
 */
export function useTranslation(): LanguageContextValue {
  return useLanguage();
}
