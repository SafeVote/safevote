// Locales of this surface. Add a translation beside `en`. See README.md.
import { createI18n, type I18n } from "./index.ts";
import { en } from "./locales/en/organizer.ts";
import { es } from "./locales/es/organizer.ts";

export const organizerCatalogues: { readonly en: typeof en; readonly es: typeof es } = { en, es };
export const i18n: I18n<typeof en> = createI18n(organizerCatalogues);
