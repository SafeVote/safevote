import { en as organizerWords } from "../../ui/i18n/locales/en/organizer.ts";
import { en as voterWords } from "../../ui/i18n/locales/en/voter.ts";

// The protocol adds a last choice to every contest that leaves it blank, and
// names it in English. Each page shows that choice in the reader's language,
// from its catalogue. A new locale adds its catalogues to this list.
const blankNames = ["Leave blank", voterWords["ballot.blank"], organizerWords["ballot.blank"]];
// What a text spells: its letters and digits, whatever the case, accents, spacing or punctuation.
const spelling = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const blankSpellings = new Set(blankNames.map(spelling));
/** Whether a choice spells a name of the blank choice. A voter would be shown that choice twice. */
export function readsAsBlank(choice: string): boolean {
  return blankSpellings.has(spelling(choice));
}
