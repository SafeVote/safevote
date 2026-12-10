import { englishBlank } from "../../ui/i18n/blank-labels.ts";

// Reserve the fixed protocol spelling even if the English label changes.
// Add each new translation here without importing whole catalogues.
const blankNames = ["Leave blank", englishBlank];
// What a text spells: its letters and digits, whatever the case, accents, spacing or punctuation.
const spelling = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
/** Whether a choice spells a name of the blank choice. A voter would be shown that choice twice. */
export function readsAsBlank(choice: string): boolean {
  const normalized = spelling(choice);
  return blankNames.some((name) => spelling(name) === normalized);
}
