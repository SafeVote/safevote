// Locales of this surface. Add a translation beside `en`. See README.md.
import { createI18n, type I18n } from "./index.ts";
import { en } from "./locales/en/organizer.ts";

export const i18n: I18n<typeof en> = createI18n({ en });
