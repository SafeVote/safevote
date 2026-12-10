import { createI18n, type I18n } from "./index.ts";
import { en } from "./locales/en/compare.ts";

// The standalone verifier does not read site storage.
export const i18n: I18n<typeof en> = createI18n({ en }, { locale: "en" });
