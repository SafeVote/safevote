import { createI18n, type I18n } from "./index.ts";
import { en } from "./locales/en/compare.ts";
import { es } from "./locales/es/compare.ts";

export const compareCatalogues: { readonly en: typeof en; readonly es: typeof es } = { en, es };
export type CompareMessages = I18n<typeof en>;

// The standalone verifier starts in English without reading site storage.
export function compareMessages(locale = "en"): CompareMessages {
  return createI18n(compareCatalogues, { locale, pseudo: false });
}
