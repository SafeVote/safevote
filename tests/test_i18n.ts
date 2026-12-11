// The shared browser message layer. Runs under Node with no build.
import assert from "node:assert/strict";
import {
  createI18n,
  directionOf,
  negotiate,
  pseudo,
  pseudoBidiLocale,
  pseudoLocale,
  type Catalogue,
  type Params,
  type Tags,
} from "../ui/i18n/index.ts";
import { en as devMessages } from "../ui/i18n/locales/en/dev.ts";
import { organizerCatalogues } from "../ui/i18n/organizer.ts";
import { compareCatalogues, compareMessages } from "../ui/i18n/compare.ts";
import { ruleCatalogues } from "../ui/i18n/rules.ts";
import { voterCatalogues, voterInvitation, voterMessages } from "../ui/i18n/voter.ts";
import { receiptCatalogues, receiptMessages } from "../ui/i18n/receipt.ts";

const en = {
  greeting: "Hello {name}.",
  closes: "Voting closes {stop, date}.",
  voters: { one: "{count} voter", other: "{count} voters" },
  signed: "Signed by {who, list}.",
  either: "Choose {options, choice}.",
  accepted: "Accepted {time, timestamp}.",
  invite: "Open it, or <link>get your code for {title}</link> first.",
} as const;

const i = createI18n({ en }, { locale: "en", pseudo: false });
assert.equal(i.locale, "en");
assert.equal(i.direction, "ltr");

// Values, plurals, dates and lists use the platform's own grammar.
assert.equal(i.t("greeting", { name: "Ada" }), "Hello Ada.");
assert.equal(i.t("voters", { count: 1 }), "1 voter");
assert.equal(i.t("voters", { count: 2 }), "2 voters");
assert.equal(
  i.t("voters", { count: 1234 }),
  new Intl.NumberFormat(i.formatLocale).format(1234) + " voters",
);
const stop = new Date(Date.UTC(2026, 11, 9, 12));
assert.equal(
  i.t("closes", { stop }),
  "Voting closes " +
    new Intl.DateTimeFormat(i.formatLocale, { dateStyle: "medium" }).format(stop) +
    ".",
);
const people = ["Ada", "Grace", "Edsger"];
assert.equal(
  i.t("signed", { who: people }),
  "Signed by " + new Intl.ListFormat(i.formatLocale, { type: "conjunction" }).format(people) + ".",
);
assert.equal(
  i.t("either", { options: people }),
  "Choose " + new Intl.ListFormat(i.formatLocale, { type: "disjunction" }).format(people) + ".",
);

// A timestamp names the month, so the order of day and month cannot be misread.
const accepted = i.t("accepted", { time: stop });
assert.equal(
  accepted,
  "Accepted " +
    new Intl.DateTimeFormat(i.formatLocale, { dateStyle: "medium", timeStyle: "medium" }).format(
      stop,
    ) +
    ".",
);
assert.match(accepted, /\p{L}{3}/u);
assert.doesNotMatch(accepted, /\d+[/.-]\d+[/.-]\d+/);
// An out-of-range time is shown as the platform names it. Formatting never throws.
assert.equal(i.t("closes", { stop: new Date(Number.NaN) }), "Voting closes Invalid Date.");

// A browser can report a malformed language tag. It is skipped, not passed to Intl.
const reported = Object.getOwnPropertyDescriptor(globalThis.navigator, "languages");
Object.defineProperty(globalThis.navigator, "languages", {
  configurable: true,
  value: ["en-", "en-us@posix", "en-GB", "en-US"],
});
try {
  const regional = createI18n({ en }, { locale: "en", pseudo: false });
  assert.equal(regional.formatLocale, "en-GB");
  assert.equal(regional.t("voters", { count: 2 }), "2 voters");
} finally {
  if (reported) Object.defineProperty(globalThis.navigator, "languages", reported);
  else Reflect.deleteProperty(globalThis.navigator, "languages");
}

// A tagged span reaches its wrapper as translated text. Plain formatting drops the tags.
const link = (text: string): { link: string } => ({ link: text });
assert.deepEqual(i.rich("invite", { link }, { title: "Cedar County" }), [
  "Open it, or ",
  { link: "get your code for Cedar County" },
  " first.",
]);
assert.equal(
  i.t("invite", { title: "Cedar County" }),
  "Open it, or get your code for Cedar County first.",
);

// Tags and placeholders come from the catalogue only. A value that looks like
// either one, such as an election title, stays literal text.
assert.equal(i.t("greeting", { name: "<link>x</link> {name}" }), "Hello <link>x</link> {name}.");
assert.deepEqual(i.rich("invite", { link }, { title: "</link><link>y" }), [
  "Open it, or ",
  { link: "get your code for </link><link>y" },
  " first.",
]);

// Keys built from a server code go through `lookup`, which never reaches the prototype.
assert.equal(i.lookup("invite"), "Open it, or get your code for  first.");
for (const key of ["missing", "constructor", "toString", "__proto__", "hasOwnProperty"])
  assert.equal(i.lookup(key), undefined, key);

// An exact tag wins, then a shared language, then the fallback.
assert.equal(negotiate(["en", "fr", "fr-CA"], ["fr-CA"], "en"), "fr-CA");
assert.equal(negotiate(["en", "fr"], ["fr-CA", "en"], "en"), "fr");
assert.equal(negotiate(["en", "pt-BR"], ["pt"], "en"), "pt-BR");
assert.equal(negotiate(["pt-BR"], ["pt-br"], "en"), "pt-BR");
assert.equal(negotiate(["en"], ["de"], "en"), "en");
// A pseudo-locale is only ever chosen by its exact tag.
assert.equal(negotiate([pseudoLocale, "en"], ["en-GB"], "fallback"), "en");
assert.equal(negotiate([pseudoLocale], ["en-GB"], "fallback"), "fallback");
assert.equal(createI18n({ en }, { locale: "zz", pseudo: false }).locale, "en");

for (const tag of ["ar", "he", "fa", "ur", pseudoBidiLocale]) assert.equal(directionOf(tag), "rtl");
for (const tag of ["en", "ja", "ru", pseudoLocale, "not a tag"])
  assert.equal(directionOf(tag), "ltr");

// The pseudo-locales keep every key, placeholder and tag, and flip direction for en-XB.
const accented = createI18n({ en }, { locale: pseudoLocale });
assert.equal(accented.locale, pseudoLocale);
assert.equal(accented.direction, "ltr");
const padded = accented.t("greeting", { name: "Ada" });
assert(padded.startsWith("[") && padded.endsWith("]") && padded.includes("Ada"));
assert.notEqual(padded, i.t("greeting", { name: "Ada" }));
assert.deepEqual(accented.rich("invite", { link }, { title: "Ada" }).length, 3);
const mirrored = createI18n({ en }, { locale: pseudoBidiLocale });
assert.equal(mirrored.direction, "rtl");
assert.equal(mirrored.t("voters", { count: 1 }), accented.t("voters", { count: 1 }));

// Each standalone catalogue: well-formed tags, a plural fallback, and a pseudo
// translation that preserves each placeholder and tag.
const marks = (text: string): string[] =>
  (text.match(/\{[^}]*\}|<\/?[A-Za-z][\w-]*>/g) ?? []).toSorted();
const unpaired = (text: string): boolean =>
  /<\/?[A-Za-z][\w-]*>/.test(text.replace(/<([A-Za-z][\w-]*)>(.*?)<\/\1>/gs, "$2"));
const multilingual: Record<string, Record<string, Catalogue> & { en: Catalogue }> = {
  organizer: organizerCatalogues,
  compare: compareCatalogues,
  receipt: receiptCatalogues,
  voter: voterCatalogues,
  rules: ruleCatalogues,
};
const shipped: Record<string, Catalogue> = { dev: devMessages };
for (const [surface, catalogues] of Object.entries(multilingual)) {
  for (const [locale, catalogue] of Object.entries(catalogues))
    shipped[surface + "-" + locale] = catalogue;
}
for (const [surface, catalogue] of Object.entries(shipped)) {
  const derived = pseudo(catalogue);
  assert.deepEqual(Object.keys(derived), Object.keys(catalogue), surface);
  for (const [key, message] of Object.entries(catalogue)) {
    const where = surface + ":" + key;
    const other = derived[key];
    if (typeof message === "string") {
      assert(typeof other === "string", where);
      assert(!unpaired(message), where);
      assert.deepEqual(marks(other), marks(message), where);
      continue;
    }
    assert(typeof other === "object", where);
    assert.deepEqual(Object.keys(other).toSorted(), Object.keys(message).toSorted(), where);
    for (const [category, text] of Object.entries(message)) {
      assert(!unpaired(text), where);
      // Each plural form may omit the count, so compare form by form.
      const twin: string | undefined = Object.entries(other).find(
        ([name]) => name === category,
      )?.[1];
      assert(typeof twin === "string", where);
      assert.deepEqual(marks(twin), marks(text), where);
    }
  }
}

// Compare actual translations as well as the pseudo-locale. Keep each
// parameter, style and tag, even if the sentence puts them in a new order.
function checkedMarks(text: string) {
  assert(text.trim());
  assert(!/[{}<>]/.test(text.replace(/\{[^}]*\}|<\/?[A-Za-z][\w-]*>/g, "")));
  return marks(text);
}
function catalogueMarks(catalogue: Catalogue) {
  return Object.fromEntries(
    Object.entries(catalogue).map(([key, message]) => [
      key,
      typeof message === "string"
        ? checkedMarks(message)
        : Object.fromEntries(
            Object.entries(message).map(([form, text]) => [form, checkedMarks(text)]),
          ),
    ]),
  );
}
for (const [surface, catalogues] of Object.entries(multilingual)) {
  const source = catalogueMarks(catalogues.en);
  for (const [locale, catalogue] of Object.entries(catalogues))
    assert.deepEqual(catalogueMarks(catalogue), source, surface + "-" + locale);
}
for (const [locale, catalogue] of Object.entries(compareCatalogues)) {
  const messages = compareMessages(locale);
  assert.equal(messages.locale, locale);
  const format = new Intl.NumberFormat(messages.formatLocale);
  for (const count of [0, 1, 2, 12345]) {
    const expected = catalogue["report.entries"][count === 1 ? "one" : "other"];
    assert(expected);
    assert.equal(
      messages.t("report.entries", { count }),
      expected.replace("{count}", format.format(count)),
    );
  }
  const signed = new Intl.DateTimeFormat(messages.formatLocale, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(stop);
  assert.equal(messages.t("report.time", { time: stop }), signed);
  assert.equal(
    messages.t("source.local", { time: stop }),
    catalogue["source.local"].replace("{time, timestamp}", signed),
  );
  assert.equal(
    messages.t("window.policy", { now: "1800000022", age: 10, skew: 0 }),
    catalogue["window.policy"]
      .replace("{now}", "1800000022")
      .replace("{age}", "10")
      .replace("{skew}", "0"),
  );
}
for (const locale of Object.keys(receiptCatalogues)) {
  const messages = receiptMessages(locale);
  assert.equal(messages.locale, locale);
  const formatted = new Intl.NumberFormat(messages.formatLocale).format(2);
  const parts = messages.rich("revision", { strong: (value) => ({ value }) }, { revision: 2 });
  assert.deepEqual(
    parts.filter((part) => typeof part !== "string"),
    [{ value: formatted }],
  );
}
const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
let touches = 0;
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  get() {
    touches++;
    return undefined;
  },
});
try {
  const site = "http://127.0.0.1:23001";
  for (const locale of ["en", "es"] as const) {
    const invitation = voterInvitation(locale, site);
    const messages = voterCatalogues[locale];
    assert.equal(invitation.split(site).length, 2);
    for (const label of [
      messages.languageName,
      messages.code,
      messages.assignment,
      messages.warning,
    ])
      assert(invitation.includes(label), locale + " invitation missing " + label);
    assert(!invitation.includes("{"));
    assert(!/[0-9a-f]{64}|\.json|\.sqlite/i.test(invitation));
  }
  assert.equal(voterMessages().locale, "en");
  assert.equal(voterMessages("es-US").locale, "es");
  assert.equal(voterMessages("en-GB").locale, "en");
  assert.equal(compareMessages().locale, "en");
  assert.equal(compareMessages("es-AR").locale, "es");
  assert.equal(compareMessages("en-GB").locale, "en");
  assert.equal(receiptMessages().locale, "en");
  assert.equal(receiptMessages("es-MX").locale, "es");
  assert.equal(receiptMessages("en-US").locale, "en");
  assert.equal(touches, 0);
} finally {
  if (storage) Object.defineProperty(globalThis, "localStorage", storage);
  else Reflect.deleteProperty(globalThis, "localStorage");
}

// Compile-time checks. Each line fails `make typecheck` if the message types loosen.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const proofs = [
  true satisfies Same<Params<"Hello {name}.">, { name: string | number }>,
  true satisfies Same<Params<"Voting closes {stop, date}.">, { stop: Date }>,
  true satisfies Same<Params<"Signed by {who, list}.">, { who: readonly string[] }>,
  true satisfies Params<(typeof en)["voters"]> extends { count: number } ? true : false,
  true satisfies Same<keyof Params<"No placeholders here.">, never>,
  true satisfies Same<Tags<"Open it, or <link>get your code</link> first.">, "link">,
  true satisfies Same<Tags<"Plain text.">, never>,
];
assert(proofs.every(Boolean));

console.log(
  "Messages format with typed parameters, plural and list grammar, literal values and pseudo-locales.",
);
