import { createI18n, type I18n } from "./index.ts";
import { en } from "./locales/en/voter.ts";
import { es } from "./locales/es/voter.ts";

export const voterCatalogues: { readonly en: typeof en; readonly es: typeof es } = { en, es };
export type VoterMessages = I18n<typeof en>;

// The language lasts only for this page. The signed ballot is never a catalogue.
export function voterMessages(locale = "en"): VoterMessages {
  return createI18n(voterCatalogues, { locale, pseudo: false });
}

// The supervisor prints these instructions before any private assignment.
// Only the running voter site's public origin is needed.
export function voterInvitation(locale: keyof typeof voterCatalogues, site: string): string {
  const { t } = voterMessages(locale);
  return [
    t("invitation.site", { site }),
    t("warning"),
    t("invitation.open", {
      language: t("languageName"),
      code: t("code"),
      assignment: t("assignment"),
    }),
    t("invitation.sign"),
  ].join("\n");
}
