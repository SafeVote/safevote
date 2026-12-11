# Messages and locales

Browser messages live in [locales](locales/) or directly in the registry files listed below. English is the source language. The [organizer dashboard](locales/es/organizer.ts), [voter site](locales/es/voter.ts) and offline [receipt](locales/es/receipt.ts) and [comparison](locales/es/compare.ts) checkers also ship in Spanish. The [message layer](index.ts) has no dependencies, is bundled into each classic script and works from `file://`.

| Surface | Source catalogue | Registry | Used by |
| --- | --- | --- | --- |
| Format 2 voter site and [poll invitations](../../docs/organizer.md#run-a-complete-format-2-test-election) | [locales/en/voter.ts](locales/en/voter.ts) | [voter.ts](voter.ts) | [Voter site](../format2-voter/README.md) |
| Organizer dashboard and account sign-up | [locales/en/organizer.ts](locales/en/organizer.ts) | [organizer.ts](organizer.ts) | [remote/organizer/organizer.tsx](../../remote/organizer/organizer.tsx) |
| Organizer actions | [locales/en/organizer.ts](locales/en/organizer.ts) | [organizer.ts](organizer.ts) | [Action panel](../../remote/organizer/operation-host.tsx) |
| Offline practice ballot | [draft.ts](draft.ts) | [draft.ts](draft.ts) | [draft/view.tsx](../draft/view.tsx) |
| Offline receipt | [locales/en/receipt.ts](locales/en/receipt.ts) | [receipt.ts](receipt.ts) | [receipt/view.tsx](../receipt/view.tsx) |
| Offline comparison | [locales/en/compare.ts](locales/en/compare.ts) | [compare.ts](compare.ts) | [compare/view.tsx](../compare/view.tsx) |
| Developer rehearsal | [locales/en/dev.ts](locales/en/dev.ts) | [dev.ts](dev.ts) | [scripts/dev/app.tsx](../../scripts/dev/app.tsx) |

## Write a message

Keys are stable, dot-separated identifiers. Change the text freely and keep the key. A key under `error.` ends in the wire error code, so `error.bad-key` is shown for the code `bad-key`.

```ts
"mark.closes": "Voting closes {stop, datetime}.",
"result.voters": { one: "{count} voter", other: "{count} voters" },
"link.body": "Run <strong>{command}</strong> in the project folder and open the full link printed in the terminal.",
```

| Form | Meaning |
| --- | --- |
| `{name}` | A string, or a number formatted by `Intl.NumberFormat`. Pass an identifier as a string to keep it unformatted. |
| `{name, datetime}`, `{name, date}`, `{name, timestamp}` | A `Date` formatted by `Intl.DateTimeFormat`: date and time to the minute, date alone, or date and time to the second. Each names the month, so the order of day and month cannot be misread. |
| `{name, list}`, `{name, choice}` | A string array joined by `Intl.ListFormat` as “A, B and C” or “A, B or C”. |
| `{ one: …, other: … }` | One text per `Intl.PluralRules` category of the `count` parameter. `other` is required. |
| `<tag>…</tag>` | A span the caller wraps in an element with `rich`. |

Write whole sentences. Never join translated fragments with `+`, because word order and inflection differ between languages.

```ts
const { t, rich, lookup } = i18n;
t("mark.closes", { stop: new Date(election.stop * 1000) });
rich("link.body", { strong: (text) => <strong>{text}</strong> }, { command: "make dev" });
lookup("error." + code) ?? t("error.fallback");
```

TypeScript rejects an unknown key, a missing or misspelled parameter, a parameter of the wrong type and a missing `rich` wrapper. `lookup` is the one untyped door, for keys built from a server code. It returns `undefined` when the key is absent.

## Add a locale

1. Copy each `locales/en/<surface>.ts` to `locales/<tag>/<surface>.ts`, using a BCP 47 tag such as `fr` or `pt-BR`. Export the translation with its type so a missing key fails `make typecheck`:

   ```ts
   import type { Translation } from "../../index.ts";
   import type { en } from "../en/organizer.ts";
   export const fr: Translation<typeof en> = { … };
   ```

2. Register it beside English in the surface registry: `createI18n({ en, fr })`.
3. Keep every placeholder and tag of the English message. Add plural categories the language needs, such as `few` and `many`. A plain English string may become a plural object when the target language inflects it.
4. Run `make check web` for Format 2. Run `make wasm-practice-test` for the offline ballot and `make poll-test` for the voter and organizer sites. Check organizer messages with `node tests/test_i18n.ts` and `node tests/test_organizer.ts`. Keep the dynamic `review.*` states and the service’s `error.*` responses covered. Run the browser tests, then review each surface in the new locale and in `en-XA`.

## How a locale is chosen

The voter site and the offline receipt and comparison checkers start in English. Their [**English** and **Español** buttons](../components/language-switch.tsx) switch the catalogue, page language and title without reloading or reading site storage. The selected files and the last result stay in place. On the voter site the signed title, question and answer choices keep their original wording. Changing languages preserves a draft or an active submission. Each host owns the language choice, so the session and verifier see the same inputs in either language.

The organizer follows the saved site preference or the browser’s language at page load. The scheduled review shows the localized date and time in UTC beside its exact ISO timestamp. Supplied titles, questions, voter IDs and codes retain their original text in both languages.

Run `node tests/test_i18n.ts` to compare the keys, placeholders, formatting styles and tags of the English and Spanish catalogues. The tests also check singular and plural entry counts, formatted dates and literal POSIX seconds in the comparison report.

By default, `createI18n` first checks its explicit `locale` option. Without that option it reads the tag saved by `storeLocale(tag)` under the `sv.locale` site-storage key. If no match is available it tries `navigator.languages` and falls back to English. An exact tag beats a shared language, so `fr-CA` falls back to `fr`. On these pages the choice is fixed when the page loads. To switch, call `storeLocale` and reload. Nothing is stored unless a page calls `storeLocale`.

The result is written to `<html lang dir>`. Dates and numbers keep the reader’s region when it shares the catalogue’s language, so an `en-GB` browser reads English messages with British dates.

## Test layout without a translation

Two pseudo-locales are derived from English at run time. `en-XA` accents every letter and pads each message by a third, which exposes clipped, hard-coded and concatenated text. `en-XB` is the same text with `dir="rtl"`, which exposes physical CSS. In the browser console run `localStorage.setItem("sv.locale", "en-XA")` and reload. Remove the key to return to English.

## Not yet covered

Page titles and fallback text in each `index.html` are in English until a script replaces them. Some standalone tools select English explicitly. Native file pickers follow the browser or operating system language. Server-side validation messages are not translated.
