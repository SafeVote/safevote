import { createI18n, type I18n } from "./index.ts";
import { en } from "./locales/en/voter.ts";
import { es } from "./locales/es/voter.ts";

export const voterCatalogues: { readonly en: typeof en; readonly es: typeof es } = { en, es };
export type VoterMessages = I18n<typeof en>;

// The language lasts only for this page. The signed ballot is never a catalogue.
export function voterMessages(locale = "en"): VoterMessages {
  return createI18n(voterCatalogues, { locale, pseudo: false });
}
