// Edits to one row's JSON text: encodings that a lenient parser would read as
// the same value, and tokens the format forbids. Compact canonical JSON is the
// only accepted spelling, so none of these leaves a valid record valid.
import type { Change, Doc, Mutation } from "./doc.ts";
import type { Rng } from "./prng.ts";

interface Token {
  start: number;
  end: number;
  /** The text between the quotes. */
  content: string;
}
const reject = (note: string): Change => ({ note, effect: "reject" });
const tokens = (line: string): Token[] =>
  Array.from(line.matchAll(/"([^"]*)"/g), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    content: match[1] ?? "",
  }));
const positions = (line: string, characters: string): number[] =>
  Array.from(line, (c, index) => (characters.includes(c) ? index : -1)).filter((i) => i >= 0);
const put = (line: string, start: number, end: number, text: string): string =>
  line.slice(0, start) + text + line.slice(end);
const brief = (text: string): string =>
  JSON.stringify(text.length > 24 ? text.slice(0, 10) + "…" + text.slice(-6) : text);

// One row, chosen evenly, and a way to write it back if it really changed.
function pickLine(
  doc: Doc,
  rng: Rng,
): { index: number; line: string; commit: (text: string, note: string) => Change | null } | null {
  if (!doc.lines.length) return null;
  const index = rng.below(doc.lines.length),
    line = doc.lines[index] ?? "";
  return {
    index,
    line,
    commit: (text, note) => {
      if (text === line) return null;
      doc.lines[index] = text;
      return reject(`row ${index}: ${note}`);
    },
  };
}
// A token of the row, preferring a canonical decimal when `decimal` is set.
function pickToken(line: string, rng: Rng, decimal = false): Token | null {
  const all = tokens(line),
    numbers = all.filter((token) => /^(0|[1-9][0-9]{0,9})$/.test(token.content)),
    pool = decimal && numbers.length ? numbers : all;
  return pool.length ? rng.pick(pool) : null;
}
// The end of the array that opens at `start`.
function closing(line: string, start: number): number {
  let depth = 0,
    quoted = false;
  for (let i = start; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === "[") depth++;
    else if (!quoted && c === "]" && --depth === 0) return i + 1;
  }
  return line.length;
}

const spaces: readonly (readonly [string, string])[] = [
  ["a space", " "],
  ["a tab", "\t"],
  ["a CR", "\r"],
  ["an LF", "\n"],
  ["a form feed", "\f"],
  ["a vertical tab", "\v"],
  ["a no-break space", " "],
  ["a line separator U+2028", " "],
  ["a zero-width no-break space U+FEFF", "﻿"],
];
const homoglyphs: Readonly<Record<string, string>> = {
  a: "а",
  c: "с",
  e: "е",
  "0": "０",
  "1": "١",
  "2": "२",
  "7": "\u{1d7df}",
};

export const textMutations: readonly Mutation[] = [
  {
    name: "json-whitespace",
    level: "text",
    weight: 7,
    apply(doc, rng) {
      const row = pickLine(doc, rng);
      if (!row) return null;
      const [what, space] = rng.pick(spaces),
        marks = positions(row.line, "[],");
      const at = rng.chance(1, 5)
        ? rng.pick([0, row.line.length])
        : rng.pick(marks.length ? marks : [0]) + rng.below(2);
      return row.commit(put(row.line, at, at, space), `insert ${what} at column ${at}`);
    },
  },
  {
    name: "json-escape",
    level: "text",
    weight: 7,
    apply(doc, rng) {
      const row = pickLine(doc, rng),
        token = row && pickToken(row.line, rng);
      if (!row || !token) return null;
      if (token.content && rng.chance(2, 3)) {
        const at = rng.below(token.content.length),
          code = token.content.charCodeAt(at).toString(16).padStart(4, "0"),
          escape = "\\u" + (rng.chance(1, 2) ? code : code.toUpperCase());
        const text = token.content.slice(0, at) + escape + token.content.slice(at + 1);
        return row.commit(
          put(row.line, token.start + 1, token.end - 1, text),
          `write character ${at} of ${brief(token.content)} as ${escape}`,
        );
      }
      const extra = rng.pick([
        "\\n",
        "\\t",
        "\\/",
        "\\\\",
        '\\"',
        "\\u0000",
        "\\u0020",
        "\\ud800",
        "\\udc00\\ud800",
        "\\ud83d\\uddf3",
        "\\x41",
        "\\u12",
        "\\",
      ]);
      return row.commit(
        put(row.line, token.end - 1, token.end - 1, extra),
        `append the escape ${extra} to ${brief(token.content)}`,
      );
    },
  },
  {
    name: "json-number",
    level: "text",
    weight: 7,
    apply(doc, rng) {
      const row = pickLine(doc, rng),
        token = row && pickToken(row.line, rng, true);
      if (!row || !token) return null;
      const n = /^[0-9]{1,10}$/.test(token.content) ? token.content : "1";
      const literal = rng.pick([
        n,
        n + ".0",
        n + "e0",
        n + "E+0",
        "+" + n,
        "0" + n,
        "-" + n,
        "-0",
        "0x" + Number(n).toString(16),
        n + "n",
        "1e400",
        "NaN",
        "Infinity",
        "." + n,
        n + ".",
        "4294967296",
        "9007199254740993",
        "18446744073709551616",
      ]);
      return row.commit(
        put(row.line, token.start, token.end, literal),
        `write the string ${brief(token.content)} as the bare token ${literal}`,
      );
    },
  },
  {
    name: "json-literal",
    level: "text",
    weight: 5,
    apply(doc, rng) {
      const row = pickLine(doc, rng);
      if (!row) return null;
      const literal = rng.pick([
        "true",
        "false",
        "null",
        "{}",
        '{"a":"b"}',
        '{"a":"1","a":"2"}',
        "[]",
        '""',
        "undefined",
        "'x'",
        "[[]]",
        '[""]',
      ]);
      const opens = positions(row.line, "["),
        token = pickToken(row.line, rng);
      if (opens.length && (!token || rng.chance(1, 2))) {
        const start = rng.pick(opens);
        return row.commit(
          put(row.line, start, closing(row.line, start), literal),
          `replace the array at column ${start} with ${literal}`,
        );
      }
      if (!token) return null;
      return row.commit(
        put(row.line, token.start, token.end, literal),
        `replace ${brief(token.content)} with ${literal}`,
      );
    },
  },
  {
    name: "json-nesting",
    level: "text",
    weight: 5,
    apply(doc, rng) {
      const row = pickLine(doc, rng);
      if (!row) return null;
      const variant = rng.below(4),
        depth = rng.pick(variant < 2 ? [1, 2, 3, 11, 12, 13] : [1, 12, 13, 64, 1000, 100000]);
      const token = pickToken(row.line, rng);
      if (variant === 0 && token)
        return row.commit(
          put(
            row.line,
            token.start,
            token.end,
            "[".repeat(depth) + row.line.slice(token.start, token.end) + "]".repeat(depth),
          ),
          `wrap ${brief(token.content)} in ${depth} arrays`,
        );
      if (variant === 1)
        return row.commit(
          "[".repeat(depth) + row.line + "]".repeat(depth),
          `wrap the row in ${depth} arrays`,
        );
      if (variant === 2)
        return row.commit(
          "[".repeat(depth) + row.line,
          `put ${depth} unmatched opening brackets before the row`,
        );
      return row.commit(
        row.line + "]".repeat(depth),
        `put ${depth} unmatched closing brackets after the row`,
      );
    },
  },
  {
    name: "json-long-string",
    level: "text",
    weight: 4,
    apply(doc, rng) {
      const row = pickLine(doc, rng),
        token = row && pickToken(row.line, rng);
      if (!row || !token) return null;
      const length = rng.pick([616, 617, 618, 619, 1024, 65536, 1048574, 1048577]),
        fill = rng.pick(["0", "a", "f", "-"]);
      if (rng.chance(1, 2) && token.content.length < length)
        return row.commit(
          put(row.line, token.end - 1, token.end - 1, fill.repeat(length - token.content.length)),
          `extend ${brief(token.content)} to ${length} characters with ${fill}`,
        );
      return row.commit(
        put(row.line, token.start + 1, token.end - 1, fill.repeat(length)),
        `replace ${brief(token.content)} with ${length} times ${fill}`,
      );
    },
  },
  {
    name: "json-object",
    level: "text",
    weight: 3,
    apply(doc, rng) {
      const row = pickLine(doc, rng);
      if (!row) return null;
      const all = tokens(row.line),
        first = all[0];
      const [what, text] = rng.pick([
        ["an object holding the row", `{"row":${row.line}}`],
        ["an object with the row under two equal keys", `{"0":${row.line},"0":${row.line}}`],
        [
          "an object keyed by position",
          `{"0":${first ? row.line.slice(first.start, first.end) : '""'},"1":${row.line}}`,
        ],
        ["a string holding the row", JSON.stringify(row.line)],
        ["the row without its outer brackets", row.line.slice(1, -1)],
      ] as const);
      return row.commit(text, `rewrite the row as ${what}`);
    },
  },
  {
    name: "json-trailing",
    level: "text",
    weight: 4,
    apply(doc, rng) {
      const row = pickLine(doc, rng);
      if (!row) return null;
      const [what, tail] = rng.pick([
        ["a comma", ","],
        ["a closing bracket", "]"],
        ["an empty array", "[]"],
        ["a comment", "//x"],
        ["a hash", "#"],
        ["a semicolon", ";"],
        ["a second copy of the row", row.line],
        ["a comma and a second copy of the row", "," + row.line],
        ["the word null", "null"],
        ["an empty string", '""'],
      ] as const);
      return row.commit(row.line + tail, `append ${what} on the same line`);
    },
  },
  {
    name: "json-quotes",
    level: "text",
    weight: 4,
    apply(doc, rng) {
      const row = pickLine(doc, rng),
        token = row && pickToken(row.line, rng);
      if (!row || !token) return null;
      const [what, text] = rng.pick([
        ["in single quotes", `'${token.content}'`],
        ["without its opening quote", `${token.content}"`],
        ["without its closing quote", `"${token.content}`],
        ["without quotes", token.content],
        ["with a doubled opening quote", `""${token.content}"`],
        ["in typographic quotes", `“${token.content}”`],
        ["in backticks", "`" + token.content + "`"],
      ] as const);
      return row.commit(
        put(row.line, token.start, token.end, text),
        `write ${brief(token.content)} ${what}`,
      );
    },
  },
  {
    name: "json-commas",
    level: "text",
    weight: 4,
    apply(doc, rng) {
      const row = pickLine(doc, rng);
      if (!row) return null;
      const commas = positions(row.line, ","),
        closes = positions(row.line, "]"),
        opens = positions(row.line, "[");
      const variant = rng.below(5);
      if (variant === 0 && closes.length) {
        const at = rng.pick(closes);
        return row.commit(put(row.line, at, at, ","), `add a trailing comma at column ${at}`);
      }
      if (variant === 1 && opens.length) {
        const at = rng.pick(opens) + 1;
        return row.commit(put(row.line, at, at, ","), `add a leading comma at column ${at}`);
      }
      if (!commas.length) return null;
      const at = rng.pick(commas),
        [what, text] = rng.pick([
          ["delete", ""],
          ["double", ",,"],
          ["replace with a semicolon", ";"],
          ["replace with a colon", ":"],
          ["replace with a fullwidth comma", "，"],
        ] as const);
      return row.commit(put(row.line, at, at + 1, text), `${what} the comma at column ${at}`);
    },
  },
  {
    name: "json-unicode",
    level: "text",
    weight: 6,
    apply(doc, rng) {
      const row = pickLine(doc, rng),
        token = row && pickToken(row.line, rng);
      if (!row || !token) return null;
      const swaps = Array.from(token.content, (c, index) => ({ index, glyph: homoglyphs[c] }));
      const swap = rng.pick(swaps.length ? swaps : [{ index: 0, glyph: undefined }]);
      if (swap.glyph !== undefined && rng.chance(2, 3))
        return row.commit(
          put(row.line, token.start + 1 + swap.index, token.start + 2 + swap.index, swap.glyph),
          `replace character ${swap.index} of ${brief(token.content)} with the look-alike U+${(swap.glyph.codePointAt(0) ?? 0).toString(16)}`,
        );
      const [what, extra] = rng.pick([
        ["a zero-width space", "​"],
        ["a soft hyphen", "­"],
        ["a zero-width no-break space", "﻿"],
        ["a combining acute accent", "́"],
        ["é", "é"],
        ["an astral character", "\u{1f5f3}"],
        ["a right-to-left override", "‮"],
      ] as const);
      const at = token.start + 1 + rng.below(token.content.length + 1);
      return row.commit(
        put(row.line, at, at, extra),
        `insert ${what} into ${brief(token.content)}`,
      );
    },
  },
  {
    name: "json-case",
    level: "text",
    weight: 3,
    apply(doc, rng) {
      const row = pickLine(doc, rng);
      if (!row) return null;
      const lettered = tokens(row.line).filter((token) => /[a-z]/.test(token.content));
      if (!lettered.length) return null;
      const token = rng.pick(lettered);
      if (rng.chance(1, 2))
        return row.commit(
          put(row.line, token.start + 1, token.end - 1, token.content.toUpperCase()),
          `write ${brief(token.content)} in upper case`,
        );
      const letters = positions(token.content, "abcdefghijklmnopqrstuvwxyz"),
        at = rng.pick(letters);
      return row.commit(
        put(
          row.line,
          token.start + 1 + at,
          token.start + 2 + at,
          (token.content[at] ?? "").toUpperCase(),
        ),
        `write character ${at} of ${brief(token.content)} in upper case`,
      );
    },
  },
];
