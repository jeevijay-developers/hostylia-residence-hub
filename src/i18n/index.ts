import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";

/**
 * English only (owner decision D-EN, 2026-12-08): there is no second locale,
 * no language switcher and no locale cookie. The i18next plumbing stays so
 * every screen keeps using t() keys from en.json.
 */
export type AppLocale = "en";

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    resources: {
      en: { translation: en },
    },
    lng: "en",
    fallbackLng: "en",
    supportedLngs: ["en"],
    interpolation: { escapeValue: false },
    returnNull: false,
  });
}

export default i18n;
