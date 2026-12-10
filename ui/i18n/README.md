# Messages and locales

Browser messages live in [locales](locales/) or directly in the registry files listed below. English is the source and the only shipped locale. The [message layer](index.ts) has no dependencies, is bundled into each classic script and works from `file://`.

| Surface | Source catalogue | Registry | Used by |
| --- | --- | --- | --- |
| Format 2 voter site | [view.tsx](../format2-voter/view.tsx) | In the view | [Voter site](../format2-voter/README.md) |
| Older voter site | [locales/en/voter.ts](locales/en/voter.ts) | [voter.ts](voter.ts) | [remote/client.tsx](../../remote/client.tsx) |
| Organizer dashboard and account sign-up | [locales/en/organizer.ts](locales/en/organizer.ts) | [organizer.ts](organizer.ts) | [remote/organizer/organizer.tsx](../../remote/organizer/organizer.tsx) |
| Organizer actions | [operation.tsx](../../remote/organizer/operation.tsx) | In the view | [Action panel](../../remote/organizer/operation-host.tsx) |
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
   import type { en } from "../en/voter.ts";
   export const fr: Translation<typeof en> = { … };
   ```

2. Register it beside English in the surface registry: `createI18n({ en, fr })`.
3. Keep every placeholder and tag of the English message. Add plural categories the language needs, such as `few` and `many`. A plain English string may become a plural object when the target language inflects it.
4. For the older voter site, put the translations of `ballot.blank` in [the shared labels](blank-labels.ts), use them in the catalogues and reserve each spelling in [the registrar](../../remote/control/blank.ts). Keep page catalogues out of the registrar. Run `node tests/test_control.ts` to check the registrar.
5. Run `make check web` for Format 2. Run `make wasm-practice-test` for the offline ballot and `make legacy-web` for the older voter site. Check organizer messages with `node tests/test_i18n.ts` and `node tests/test_organizer.ts`. Keep the dynamic `review.*` states and the service’s `error.*` responses covered. Run the browser tests, then review each surface in the new locale and in `en-XA`.

## How a locale is chosen

The first available match wins: an explicit `createI18n(…, { locale })` option, then the tag saved by `storeLocale(tag)` under the `sv.locale` site-storage key, then `navigator.languages`, then English. An exact tag beats a shared language, so `fr-CA` falls back to `fr`. The choice is fixed when the page loads. To switch, call `storeLocale` and reload. Nothing is stored unless a page calls `storeLocale`.

The result is written to `<html lang dir>`. Dates and numbers keep the reader’s region when it shares the catalogue’s language, so an `en-GB` browser reads English messages with British dates.

## Test layout without a translation

Two pseudo-locales are derived from English at run time. `en-XA` accents every letter and pads each message by a third, which exposes clipped, hard-coded and concatenated text. `en-XB` is the same text with `dir="rtl"`, which exposes physical CSS. In the browser console run `localStorage.setItem("sv.locale", "en-XA")` and reload. Remove the key to return to English.

## Not yet covered

Three things are still English only. Each `index.html` holds its page title, the sentence shown when JavaScript is off and, on the organizer page, the words of the frame until its script replaces them. [remote/platform.ts](../../remote/platform.ts) writes the choice label “Leave blank” into every ballot, though the older voter page uses its own catalogue for that label. Server-side validation messages are not translated.
