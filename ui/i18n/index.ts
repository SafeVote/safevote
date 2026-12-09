// A dependency-free message layer for the classic-script bundles. English is
// the source catalogue. Its keys and placeholders are checked by TypeScript,
// and all plural, number, date and list grammar comes from the platform Intl.

/** The plural categories of `Intl.PluralRules`. Every plural message needs `other`. */
export type PluralForms = {
  readonly other: string;
  readonly zero?: string;
  readonly one?: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
};
/** Plain text, or one text per plural category selected by the `count` parameter. */
export type Message = string | PluralForms;
export type Catalogue = Readonly<Record<string, Message>>;
/** A locale must define exactly the keys of the source catalogue. */
export type Translation<Base extends Catalogue> = { readonly [Key in keyof Base]: Message };

/** `{name, style}` placeholders and the value each style formats. */
type Styles = {
  /** Medium date and short time, for example “9 Dec 2026, 15:04”. */
  datetime: Date;
  /** Medium date. */
  date: Date;
  /** Medium date and time to the second, for example “9 Dec 2026, 15:04:05”. */
  timestamp: Date;
  number: number;
  /** “A, B and C”. */
  list: readonly string[];
  /** “A, B or C”. */
  choice: readonly string[];
};
type Trim<S extends string> = S extends ` ${infer Rest}`
  ? Trim<Rest>
  : S extends `${infer Rest} `
    ? Trim<Rest>
    : S;
type Slot<Inner extends string> = Inner extends `${infer Name},${infer Style}`
  ? { [Key in Trim<Name>]: Trim<Style> extends keyof Styles ? Styles[Trim<Style>] : never }
  : { [Key in Trim<Inner>]: string | number };
type Slots<Text extends string> = string extends Text
  ? Record<string, Value>
  : Text extends `${string}{${infer Inner}}${infer Rest}`
    ? Slot<Inner> & Slots<Rest>
    : unknown;
type Intersect<Union> = (Union extends unknown ? (value: Union) => void : never) extends (
  value: infer All,
) => void
  ? All
  : never;
/** The parameters one message needs. `unknown` when it has none. */
export type Params<M extends Message> = M extends string
  ? Slots<M>
  : M extends PluralForms
    ? { count: number } & Intersect<Slots<Extract<M[keyof M], string>>>
    : never;
type TagNames<Text extends string> = string extends Text
  ? string
  : Text extends `${string}<${infer Name}>${string}</${infer Close}>${infer Rest}`
    ? (Name extends Close ? Name : never) | TagNames<Rest>
    : never;
/** The `<tag>…</tag>` names one message uses. */
export type Tags<M extends Message> = M extends string
  ? TagNames<M>
  : M extends PluralForms
    ? TagNames<Extract<M[keyof M], string>>
    : never;

export type Value = string | number | Date | readonly string[];
type Arguments<M extends Message> = keyof Params<M> extends never ? [] : [params: Params<M>];
export type Direction = "ltr" | "rtl";

export type I18n<Base extends Catalogue> = {
  /** The catalogue in use, for example `en` or `en-XA`. Reflected in `<html lang>`. */
  readonly locale: string;
  /** The tag given to `Intl`, which keeps a reader’s region such as `en-GB`. */
  readonly formatLocale: string;
  readonly direction: Direction;
  /** Format one message. A missing key or parameter is a compile error. */
  readonly t: <Key extends keyof Base & string>(
    key: Key,
    ...params: Arguments<Base[Key]>
  ) => string;
  /**
   * Format a message whose `<tag>…</tag>` spans become elements. Each wrapper
   * receives the translated text of its span.
   */
  readonly rich: <Key extends keyof Base & string, Node>(
    key: Key,
    wrap: { readonly [Tag in Tags<Base[Key]>]: (text: string) => Node },
    ...params: Arguments<Base[Key]>
  ) => (string | Node)[];
  /**
   * Format a message chosen at run time, such as one keyed by a server error
   * code. Returns `undefined` for an unknown key so the caller picks a fallback.
   */
  readonly lookup: (key: string) => string | undefined;
};

export type Options = {
  /** An explicit choice. It wins over the stored preference and the browser list. */
  readonly locale?: string;
  /** Used when nothing requested is available. Defaults to `en`. */
  readonly fallback?: string;
  /** Add the `en-XA` and `en-XB` layout-testing locales. Defaults to true. */
  readonly pseudo?: boolean;
};

const storageKey = "sv.locale";
/** Accented and about a third longer, to expose clipped or concatenated text. */
export const pseudoLocale = "en-XA";
/** The same text laid out right to left, to expose physical CSS. */
export const pseudoBidiLocale = "en-XB";

const rtlScripts: ReadonlySet<string> = new Set([
  "Adlm",
  "Arab",
  "Hebr",
  "Mand",
  "Nkoo",
  "Rohg",
  "Syrc",
  "Thaa",
]);

/** Text direction from the locale’s likely script. */
export function directionOf(locale: string): Direction {
  if (locale === pseudoBidiLocale) return "rtl";
  try {
    const script = new Intl.Locale(locale).maximize().script;
    return script !== undefined && rtlScripts.has(script) ? "rtl" : "ltr";
  } catch (error) {
    // Intl rejects a malformed tag with RangeError. Treat it as left to right.
    if (error instanceof RangeError) return "ltr";
    throw error;
  }
}

const language = (tag: string): string => tag.toLowerCase().split("-")[0] ?? "";

/** Whether `Intl` accepts the tag. A browser setting can hold a malformed one. */
function wellFormed(tag: string): boolean {
  try {
    return Intl.getCanonicalLocales(tag).length === 1;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

/**
 * Choose the first requested locale that is available. An exact tag wins,
 * then a shared language, so `fr-CA` can use `fr` and `pt` can use `pt-BR`.
 */
export function negotiate(
  available: readonly string[],
  requested: readonly string[],
  fallback: string,
): string {
  for (const tag of requested) {
    const exact = available.find((have) => have.toLowerCase() === tag.toLowerCase());
    if (exact !== undefined) return exact;
    const related = available.find((have) => !isPseudo(have) && language(have) === language(tag));
    if (related !== undefined) return related;
  }
  return fallback;
}
const isPseudo = (tag: string): boolean => tag === pseudoLocale || tag === pseudoBidiLocale;

/** The reader’s saved locale, if this browser allows site storage. */
export function storedLocale(): string | undefined {
  try {
    return globalThis.localStorage?.getItem(storageKey) ?? undefined;
  } catch {
    // Storage is blocked in some private, sandboxed and file:// contexts and
    // missing in some embedded web views. Any failure means no saved choice.
    return undefined;
  }
}

/**
 * Save an explicit locale, or clear it with `undefined`. Reload the page to
 * apply it. Returns false when the browser refuses site storage.
 */
export function storeLocale(locale: string | undefined): boolean {
  try {
    if (locale === undefined) globalThis.localStorage.removeItem(storageKey);
    else globalThis.localStorage.setItem(storageKey, locale);
    return true;
  } catch {
    // The same contexts as above, and a full quota. The choice was not saved.
    return false;
  }
}

const accents: Readonly<Record<string, string>> = {
  a: "á",
  c: "ç",
  d: "ð",
  e: "é",
  g: "ĝ",
  h: "ĥ",
  i: "í",
  j: "ĵ",
  k: "ķ",
  l: "ļ",
  n: "ñ",
  o: "ö",
  r: "ŕ",
  s: "š",
  t: "ţ",
  u: "ü",
  w: "ŵ",
  y: "ý",
  z: "ž",
  A: "Å",
  C: "Ç",
  D: "Ð",
  E: "É",
  G: "Ĝ",
  H: "Ĥ",
  I: "Î",
  J: "Ĵ",
  K: "Ķ",
  L: "Ļ",
  N: "Ñ",
  O: "Ö",
  R: "Ŕ",
  S: "Š",
  T: "Ţ",
  U: "Û",
  W: "Ŵ",
  Y: "Ý",
  Z: "Ž",
};
// Placeholders and tags must survive untouched.
const protectedSpan = /(\{[^}]*\}|<\/?[A-Za-z][\w-]*>)/;

function pseudoText(text: string): string {
  const accented = text
    .split(protectedSpan)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(/[A-Za-z]/g, (letter) => accents[letter] ?? letter),
    )
    .join("");
  // Translations commonly run a third longer than English.
  const padding = "·".repeat(Math.ceil(text.replace(/\{[^}]*\}|<[^>]*>/g, "").length / 3));
  return "[" + accented + (padding ? " " + padding : "") + "]";
}

/** Derive a pseudo-translation with the keys and placeholders of the source catalogue. */
export function pseudo(base: Catalogue): Catalogue {
  const result: Record<string, Message> = {};
  for (const [key, message] of Object.entries(base)) {
    if (typeof message === "string") {
      result[key] = pseudoText(message);
      continue;
    }
    const forms: Record<string, string> = {};
    for (const [category, text] of Object.entries(message)) forms[category] = pseudoText(text);
    result[key] = { ...forms, other: pseudoText(message.other) };
  }
  return result;
}

type Formatters = {
  readonly plural: Intl.PluralRules;
  readonly number: Intl.NumberFormat;
  readonly datetime: Intl.DateTimeFormat;
  readonly date: Intl.DateTimeFormat;
  readonly timestamp: Intl.DateTimeFormat;
  readonly list: Intl.ListFormat;
  readonly choice: Intl.ListFormat;
};

function formatters(locale: string): Formatters {
  return {
    plural: new Intl.PluralRules(locale),
    number: new Intl.NumberFormat(locale),
    datetime: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
    date: new Intl.DateTimeFormat(locale, { dateStyle: "medium" }),
    // Every date style names the month. An all-numeric date reads as a different
    // day to a reader who expects the other order of day and month.
    timestamp: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" }),
    list: new Intl.ListFormat(locale, { type: "conjunction" }),
    choice: new Intl.ListFormat(locale, { type: "disjunction" }),
  };
}

const slot = /\{\s*([A-Za-z]\w*)\s*(?:,\s*([a-z]+)\s*)?\}/g;
const span = /<([A-Za-z][\w-]*)>(.*?)<\/\1>/gs;
/** The message text without its tags. */
const plain = (source: string): string => source.replace(span, "$2");

function formatValue(
  value: Value | undefined,
  style: string | undefined,
  intl: Formatters,
): string {
  if (value === undefined) return "";
  if (value instanceof Date) {
    // Intl throws on an out-of-range time. Show the platform’s own “Invalid Date”.
    if (Number.isNaN(value.getTime())) return String(value);
    const format = style === "date" || style === "timestamp" ? intl[style] : intl.datetime;
    return format.format(value);
  }
  if (typeof value === "number") return intl.number.format(value);
  if (typeof value === "string") return value;
  return (style === "choice" ? intl.choice : intl.list).format(value);
}

function isParams(value: unknown): value is Readonly<Record<string, Value>> {
  return typeof value === "object" && value !== null;
}

/**
 * Build the message functions for one surface. `catalogues.en` is the source.
 * Every other entry must translate each of its keys.
 */
export function createI18n<const Base extends Catalogue>(
  catalogues: { readonly en: Base } & Readonly<Record<string, Translation<Base>>>,
  options: Options = {},
): I18n<Base> {
  const fallback = options.fallback ?? "en";
  const available = Object.keys(catalogues);
  if (options.pseudo !== false) available.push(pseudoLocale, pseudoBidiLocale);
  const explicit = options.locale ?? storedLocale();
  const browser = globalThis.navigator?.languages ?? [];
  const locale = negotiate(
    available,
    explicit === undefined ? browser : [explicit, ...browser],
    fallback,
  );
  const active: Catalogue = isPseudo(locale)
    ? pseudo(catalogues.en)
    : (catalogues[locale] ?? catalogues.en);
  // Keep the reader’s regional formats when they share the catalogue’s language.
  const regional = browser.find((tag) => language(tag) === language(locale) && wellFormed(tag));
  const formatLocale = isPseudo(locale) ? "en" : (regional ?? locale);
  const intl = formatters(formatLocale);
  const direction = directionOf(locale);
  const root = globalThis.document?.documentElement;
  if (root) {
    root.lang = locale;
    root.dir = direction;
  }

  /** The message text for this key and count, before any value is inserted. */
  function template(key: string, params: Readonly<Record<string, Value>>): string | undefined {
    if (!Object.hasOwn(active, key)) return undefined;
    const message: Message | undefined = active[key];
    if (message === undefined) return undefined;
    if (typeof message === "string") return message;
    const count = params["count"];
    const category = typeof count === "number" ? intl.plural.select(count) : "other";
    return message[category] ?? message.other;
  }
  function fill(source: string, params: Readonly<Record<string, Value>>): string {
    return source.replace(slot, (_match, name: string, style: string | undefined) =>
      formatValue(params[name], style, intl),
    );
  }
  // Tags are read from the catalogue text only. A value is inserted afterwards
  // and stays literal, so a title containing `<link>` or `{name}` cannot add a
  // span or a placeholder.
  function chosen(
    key: string,
    params: readonly unknown[],
  ): [source: string, values: Readonly<Record<string, Value>>] {
    const first = params[0];
    const values = isParams(first) ? first : {};
    // The key type guarantees presence. An untyped caller still sees the key.
    return [template(key, values) ?? key, values];
  }

  return {
    locale,
    formatLocale,
    direction,
    t: (key, ...params) => {
      const [source, values] = chosen(key, params);
      return fill(plain(source), values);
    },
    rich<Key extends keyof Base & string, Node>(
      key: Key,
      wrap: { readonly [Tag in Tags<Base[Key]>]: (text: string) => Node },
      ...params: Arguments<Base[Key]>
    ): (string | Node)[] {
      const wrappers: Readonly<Record<string, ((text: string) => Node) | undefined>> = wrap;
      const [source, values] = chosen(key, params);
      const parts: (string | Node)[] = [];
      let end = 0;
      for (const match of source.matchAll(span)) {
        const [outer, tag = "", inner = ""] = match;
        if (match.index > end) parts.push(fill(source.slice(end, match.index), values));
        const wrapper = wrappers[tag];
        const label = fill(inner, values);
        parts.push(wrapper ? wrapper(label) : label);
        end = match.index + outer.length;
      }
      if (end < source.length) parts.push(fill(source.slice(end), values));
      return parts;
    },
    lookup: (key) => {
      const source = template(key, {});
      return source === undefined ? undefined : fill(plain(source), {});
    },
  };
}
