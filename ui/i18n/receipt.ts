import { createI18n, type I18n } from "./index.ts";
import { en } from "./locales/en/receipt.ts";
import { es } from "./locales/es/receipt.ts";

export const receiptCatalogues: { readonly en: typeof en; readonly es: typeof es } = { en, es };
export type ReceiptMessages = I18n<typeof en>;

// Explicit even on first load. The file works offline without site storage.
export function receiptMessages(locale = "en"): ReceiptMessages {
  return createI18n(receiptCatalogues, { locale, pseudo: false });
}
