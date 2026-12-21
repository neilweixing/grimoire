import { useEffect, useMemo, type ReactNode } from "react";
import { createContext, useContext } from "react";
import { useUserPreferences } from "../settings/preferences";
import { en, zh, type TranslationKey } from "./domains";

export type { TranslationKey };
export type TranslationParams = Record<string, string | number>;

const interpolate = (value: string, params?: TranslationParams) =>
  params
    ? value.replace(/\{(\w+)\}/g, (match, name: string) =>
        name in params ? String(params[name]) : match,
      )
    : value;

export type Translate = (
  key: TranslationKey,
  params?: TranslationParams,
) => string;

export type Locale = "zh" | "en";
const dictionaries = { en, zh };
const I18nContext = createContext<{
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: Translate;
}>({
  locale: "zh",
  setLocale: (_locale: Locale) => {},
  t: (key, params) => interpolate(zh[key], params),
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const { preferences, update } = useUserPreferences();
  const locale = preferences.language;
  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  }, [locale]);
  const value = useMemo(() => {
    const dictionary = dictionaries[locale];
    return {
      locale,
      setLocale: (next: Locale) => {
        void update({ language: next });
      },
      t: (key: TranslationKey, params?: TranslationParams) =>
        interpolate(dictionary[key], params),
    };
  }, [locale, update]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
export const useI18n = () => useContext(I18nContext);
