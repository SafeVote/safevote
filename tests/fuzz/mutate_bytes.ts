// Edits to the finished file: framing, line endings, encodings and stray bytes.
// None of them needs a key, and none leaves a valid record valid.
import type { Change, Mutation } from "./doc.ts";
import type { Rng } from "./prng.ts";

type Bytes = Uint8Array<ArrayBuffer>;
const LF = 10;
const ascii = (text: string): Bytes => new Uint8Array(Buffer.from(text, "latin1"));
const join = (...parts: readonly Uint8Array[]): Bytes => new Uint8Array(Buffer.concat(parts));
const splice = (bytes: Uint8Array, at: number, remove: number, insert: Uint8Array): Bytes =>
  join(bytes.subarray(0, at), insert, bytes.subarray(at + remove));
const reject = (note: string): Change => ({ note, effect: "reject" });

/** The offset where each line of the file begins. */
function lineStarts(bytes: Uint8Array): number[] {
  const starts = [0];
  for (const [index, byte] of bytes.entries())
    if (byte === LF && index + 1 < bytes.length) starts.push(index + 1);
  return starts;
}
/** The offset just past a line's last byte, where its LF sits if it has one. */
function lineEnd(bytes: Uint8Array, start: number): number {
  const end = bytes.indexOf(LF, start);
  return end < 0 ? bytes.length : end;
}
const structural = new Set(Array.from('[],"', (c) => c.charCodeAt(0)));

// Lines are chosen evenly, so the short rows get as many edits as the long ones.
// Half the offsets sit on a bracket, comma or quote, or just after one.
function spot(bytes: Uint8Array, rng: Rng): { line: number; offset: number } {
  const starts = lineStarts(bytes),
    line = rng.below(starts.length),
    start = starts[line] ?? 0,
    end = lineEnd(bytes, start);
  if (end === start) return { line, offset: start };
  if (rng.chance(1, 2)) {
    for (let attempt = 0; attempt < 64; attempt++) {
      const offset = start + rng.below(end - start);
      if (structural.has(bytes[offset] ?? 0))
        return { line, offset: Math.min(end, offset + rng.below(2)) };
    }
  }
  return { line, offset: start + rng.below(end - start) };
}
const describe = (bytes: Uint8Array, at: { line: number; offset: number }): string =>
  `byte ${at.offset} of ${bytes.length} (row ${at.line})`;
const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

const strays: readonly (readonly [string, readonly number[]])[] = [
  ["NUL", [0]],
  ["DEL", [0x7f]],
  ["a lone continuation byte 80", [0x80]],
  ["the invalid byte ff", [0xff]],
  ["a truncated two-byte sequence c3", [0xc3]],
  ["é as UTF-8", [0xc3, 0xa9]],
  ["a no-break space as UTF-8", [0xc2, 0xa0]],
  ["a UTF-8 encoded surrogate ed a0 80", [0xed, 0xa0, 0x80]],
  ["an overlong slash c0 af", [0xc0, 0xaf]],
  ["an overlong slash e0 80 af", [0xe0, 0x80, 0xaf]],
  ["a code point past U+10FFFF", [0xf4, 0x90, 0x80, 0x80]],
  ["U+FFFD", [0xef, 0xbf, 0xbd]],
  ["U+2028 line separator", [0xe2, 0x80, 0xa8]],
  ["an emoji", [0xf0, 0x9f, 0x97, 0xb3]],
  ["a fullwidth digit one", [0xef, 0xbc, 0x91]],
  ["a vertical tab", [0x0b]],
  ["a form feed", [0x0c]],
  ["an escape character", [0x1b]],
  ["a quote", [0x22]],
  ["a backslash", [0x5c]],
  ["an opening bracket", [0x5b]],
  ["a closing bracket", [0x5d]],
  ["a comma", [0x2c]],
  ["a zero digit", [0x30]],
  ["a lowercase f", [0x66]],
];
const alphabet = ascii('0123456789abcdefABCDEFxgz"[],-._ ');

const tiny: readonly (readonly [string, string])[] = [
  ["an empty file", ""],
  ["a single LF", "\n"],
  ["a bare opening bracket", "[\n"],
  ["a bare closing bracket", "]\n"],
  ["an unterminated string", '"\n'],
  ["a single space", " "],
  ["two LFs", "\n\n"],
  ["the word null", "null\n"],
  ["an empty array row", "[]\n"],
  ["an empty object row", "{}\n"],
  ["an empty string row", '""\n'],
  ["a lone comma", ",\n"],
  ["a lone minus sign", "-\n"],
  ["the digit one", "1\n"],
  ["an array holding a comma", "[,]\n"],
  ["a NUL and LF", "\0\n"],
  ["the byte ff and LF", "\u00ff\n"],
];

/** How many tiny files the shrinker's `tiny-file` edit can name. */
export const tinyFiles: number = tiny.length;

export const byteMutations: readonly Mutation[] = [
  {
    name: "truncate",
    level: "bytes",
    weight: 10,
    apply(doc, rng) {
      const bytes = doc.bytes,
        starts = lineStarts(bytes);
      const variant = rng.below(5);
      let cut: number, note: string;
      if (variant === 0) {
        cut = bytes.length - 1;
        note = "remove the final LF";
      } else if (variant === 1) {
        const line = rng.below(starts.length);
        cut = starts[line] ?? 0;
        note = `keep only the first ${line} complete rows`;
      } else if (variant === 2) {
        const line = rng.below(starts.length);
        cut = lineEnd(bytes, starts[line] ?? 0);
        note = `end the file after row ${line} without its LF`;
      } else if (variant === 3) {
        const at = spot(bytes, rng);
        cut = at.offset;
        note = "cut the file at " + describe(bytes, at);
      } else {
        const start = starts.at(-1) ?? 0;
        cut = start + rng.below(Math.max(1, bytes.length - start));
        note = `cut the last row at byte ${cut - start}`;
      }
      if (cut >= bytes.length) return null;
      doc.bytes = bytes.slice(0, cut);
      return reject(note);
    },
  },
  {
    name: "final-newline",
    level: "bytes",
    weight: 4,
    apply(doc, rng) {
      const [note, tail] = rng.pick([
        ["a second LF", "\n"],
        ["CR LF", "\r\n"],
        ["a space", " "],
        ["a space and LF", " \n"],
        ["a NUL", "\0"],
        ["a tab and LF", "\t\n"],
        ["an empty array row", "[]\n"],
      ] as const);
      doc.bytes = join(doc.bytes, ascii(tail));
      return reject(`append ${note} after the final LF`);
    },
  },
  {
    name: "line-endings",
    level: "bytes",
    weight: 4,
    apply(doc, rng) {
      const ending = rng.pick(["\r\n", "\r", "\n\r", "\r\r\n"]),
        starts = lineStarts(doc.bytes),
        only = rng.chance(1, 2) ? rng.below(starts.length) : -1;
      const parts: Uint8Array[] = [];
      let line = 0,
        from = 0;
      for (const [index, byte] of doc.bytes.entries()) {
        if (byte !== LF) continue;
        const changed = only < 0 || only === line;
        parts.push(doc.bytes.subarray(from, index), ascii(changed ? ending : "\n"));
        from = index + 1;
        line++;
      }
      parts.push(doc.bytes.subarray(from));
      doc.bytes = join(...parts);
      return reject(
        `end ${only < 0 ? "every row" : "row " + only} with ${JSON.stringify(ending)} instead of LF`,
      );
    },
  },
  {
    name: "blank-line",
    level: "bytes",
    weight: 4,
    apply(doc, rng) {
      const starts = [...lineStarts(doc.bytes), doc.bytes.length],
        line = rng.below(starts.length),
        [what, text] = rng.pick([
          ["an empty line", "\n"],
          ["a line holding one space", " \n"],
          ["a line holding a tab", "\t\n"],
          ["a line holding CR", "\r\n"],
        ] as const);
      doc.bytes = splice(doc.bytes, starts[line] ?? 0, 0, ascii(text));
      return reject(`insert ${what} before row ${line}`);
    },
  },
  {
    name: "byte-order-mark",
    level: "bytes",
    weight: 3,
    apply(doc, rng) {
      const starts = lineStarts(doc.bytes),
        line = rng.chance(2, 3) ? 0 : rng.below(starts.length),
        [what, mark] = rng.pick([
          ["a UTF-8 byte order mark", [0xef, 0xbb, 0xbf]],
          ["a UTF-16 little-endian byte order mark", [0xff, 0xfe]],
          ["a UTF-16 big-endian byte order mark", [0xfe, 0xff]],
        ] as const);
      doc.bytes = splice(doc.bytes, starts[line] ?? 0, 0, Uint8Array.from(mark));
      return reject(`put ${what} before row ${line}`);
    },
  },
  {
    name: "space-padding",
    level: "bytes",
    weight: 3,
    apply(doc, rng) {
      const starts = lineStarts(doc.bytes),
        line = rng.below(starts.length),
        start = starts[line] ?? 0,
        leading = rng.chance(1, 2),
        [what, pad] = rng.pick([
          ["a space", " "],
          ["a tab", "\t"],
          ["two spaces", "  "],
          ["a CR", "\r"],
        ] as const);
      const at = leading ? start : lineEnd(doc.bytes, start);
      doc.bytes = splice(doc.bytes, at, 0, ascii(pad));
      return reject(`put ${what} ${leading ? "before" : "after"} row ${line}`);
    },
  },
  {
    name: "insert-bytes",
    level: "bytes",
    weight: 9,
    apply(doc, rng) {
      const at = spot(doc.bytes, rng),
        [what, stray] = rng.pick(strays);
      doc.bytes = splice(doc.bytes, at.offset, 0, Uint8Array.from(stray));
      return reject(`insert ${what} at ${describe(doc.bytes, at)}`);
    },
  },
  {
    name: "flip-bit",
    level: "bytes",
    weight: 6,
    apply(doc, rng) {
      if (!doc.bytes.length) return null;
      const at = spot(doc.bytes, rng),
        offset = Math.min(at.offset, doc.bytes.length - 1),
        bit = rng.below(8),
        bytes = doc.bytes.slice();
      bytes[offset] = (bytes[offset] ?? 0) ^ (1 << bit);
      doc.bytes = bytes;
      return reject(`flip bit ${bit} at ${describe(bytes, { ...at, offset })}`);
    },
  },
  {
    name: "delete-byte",
    level: "bytes",
    weight: 5,
    apply(doc, rng) {
      if (!doc.bytes.length) return null;
      if (rng.chance(1, 4)) {
        // Joining two rows by removing the LF between them.
        const feeds = lineStarts(doc.bytes)
          .slice(1)
          .map((start) => start - 1);
        if (!feeds.length) return null;
        const at = rng.pick(feeds);
        doc.bytes = splice(doc.bytes, at, 1, new Uint8Array());
        return reject(`delete the LF at byte ${at}`);
      }
      const at = spot(doc.bytes, rng),
        offset = Math.min(at.offset, doc.bytes.length - 1);
      doc.bytes = splice(doc.bytes, offset, 1, new Uint8Array());
      return reject(`delete ${describe(doc.bytes, { ...at, offset })}`);
    },
  },
  {
    name: "swap-bytes",
    level: "bytes",
    weight: 3,
    apply(doc, rng) {
      for (let attempt = 0; attempt < 16; attempt++) {
        const at = spot(doc.bytes, rng),
          a = doc.bytes[at.offset],
          b = doc.bytes[at.offset + 1];
        if (a === undefined || b === undefined || a === b) continue;
        doc.bytes = splice(doc.bytes, at.offset, 2, Uint8Array.of(b, a));
        return reject(`swap the two bytes at ${describe(doc.bytes, at)}`);
      }
      return null;
    },
  },
  {
    name: "replace-byte",
    level: "bytes",
    weight: 5,
    apply(doc, rng) {
      for (let attempt = 0; attempt < 16; attempt++) {
        const at = spot(doc.bytes, rng),
          old = doc.bytes[at.offset],
          byte = rng.pick([...alphabet]);
        if (old === undefined || old === byte) continue;
        doc.bytes = splice(doc.bytes, at.offset, 1, Uint8Array.of(byte));
        return reject(
          `replace ${JSON.stringify(String.fromCharCode(old))} with ${JSON.stringify(String.fromCharCode(byte))} at ${describe(doc.bytes, at)}`,
        );
      }
      return null;
    },
  },
  {
    name: "span",
    level: "bytes",
    weight: 3,
    apply(doc, rng) {
      const at = spot(doc.bytes, rng),
        length = 1 + rng.below(64),
        span = doc.bytes.slice(at.offset, at.offset + length);
      if (!span.length) return null;
      if (rng.chance(1, 2)) {
        doc.bytes = splice(doc.bytes, at.offset, 0, span);
        return reject(`repeat ${span.length} bytes at ${describe(doc.bytes, at)}`);
      }
      doc.bytes = splice(doc.bytes, at.offset, span.length, new Uint8Array());
      return reject(`delete ${span.length} bytes at ${describe(doc.bytes, at)}`);
    },
  },
  {
    name: "oversize-line",
    level: "bytes",
    weight: 3,
    apply(doc, rng) {
      const size = rng.pick([1048575, 1048576, 1048577, 1048578, 2097153]),
        // At the front the verifiers refuse before any arithmetic. At the back they must first recount.
        front = rng.chance(5, 6),
        where = front ? "prepend" : "append";
      let row: Bytes, what: string;
      if (rng.chance(1, 3)) {
        // Compact canonical JSON of exactly this size: both parsers must read all of it.
        const [name, unit] = rng.pick([
            ["empty arrays", "[],"],
            ["empty strings", '"",'],
            ["arrays nested eleven deep", "[[[[[[[[[[[]]]]]]]]]]],"],
            ["one-letter strings", '"a",'],
          ] as const),
          count = Math.floor((size - 4) / unit.length);
        row = ascii(`[${unit.repeat(count)}"${"x".repeat(size - 4 - count * unit.length)}"]`);
        what = `a canonical row of ${size} bytes holding ${count} ${name}`;
      } else {
        const [name, fill] = rng.pick([
          ["spaces", 0x20],
          ["zero digits", 0x30],
          ["opening brackets", 0x5b],
          ["quotes", 0x22],
          ["letters", 0x61],
          ["commas", 0x2c],
        ] as const);
        row = new Uint8Array(size).fill(fill);
        what = `a row of ${size} ${name}`;
      }
      doc.bytes = front ? join(row, ascii("\n"), doc.bytes) : join(doc.bytes, row, ascii("\n"));
      return reject(`${where} ${what}`);
    },
  },
  {
    name: "pad-row",
    level: "bytes",
    weight: 1,
    apply(doc, rng) {
      // A real row stretched past the per-row limit with JSON whitespace.
      const size = rng.pick([1048576, 1048577]),
        end = lineEnd(doc.bytes, 0),
        pad = Math.max(1, size - end);
      doc.bytes = splice(doc.bytes, end, 0, new Uint8Array(pad).fill(0x20));
      return reject(`pad the header to ${end + pad} bytes with trailing spaces`);
    },
  },
  {
    name: "nul-padding",
    level: "bytes",
    weight: 2,
    apply(doc, rng) {
      const count = rng.pick([1, 2, 512, 4096]),
        front = rng.chance(1, 3),
        pad = new Uint8Array(count);
      doc.bytes = front ? join(pad, doc.bytes) : join(doc.bytes, pad);
      return reject(`${front ? "prepend" : "append"} ${count} NUL bytes`);
    },
  },
  {
    name: "utf-16",
    level: "bytes",
    weight: 1,
    apply(doc, rng) {
      const mark = rng.chance(1, 2),
        text = Buffer.from(doc.bytes).toString("latin1");
      doc.bytes = join(
        Uint8Array.from(mark ? [0xff, 0xfe] : []),
        new Uint8Array(Buffer.from(text, "utf16le")),
      );
      return reject(
        `re-encode the file as UTF-16LE ${mark ? "with" : "without"} a byte order mark`,
      );
    },
  },
  {
    name: "hollow",
    level: "bytes",
    weight: 2,
    apply(doc, rng) {
      const [what, text] = rng.pick(tiny);
      doc.bytes = ascii(text);
      return reject(`replace the whole file with ${what}`);
    },
  },
  {
    name: "concatenate",
    level: "bytes",
    weight: 2,
    apply(doc, rng) {
      const own = rng.chance(1, 2),
        other = own
          ? doc.bytes
          : new Uint8Array(Buffer.from(doc.donor.rows.map((row) => row + "\n").join(""), "utf8"));
      doc.bytes = join(doc.bytes, other);
      return reject(
        own ? "append a second copy of the record" : `append the record of ${doc.donor.name}`,
      );
    },
  },
  {
    name: "header-bytes",
    level: "bytes",
    weight: 3,
    apply(doc, rng) {
      // Any byte of the header is pinned, so a changed one must be refused.
      const end = lineEnd(doc.bytes, 0);
      if (end < 2) return null;
      const offset = rng.below(end),
        old = doc.bytes[offset] ?? 0,
        byte = rng.pick([...alphabet].filter((candidate) => candidate !== old));
      doc.bytes = splice(doc.bytes, offset, 1, Uint8Array.of(byte));
      return reject(
        `replace header byte ${offset} (${hexOf(Uint8Array.of(old))}) with ${hexOf(Uint8Array.of(byte))}`,
      );
    },
  },
  {
    // For the shrinker: the tiny file the salt names, in place of the record.
    name: "tiny-file",
    level: "bytes",
    weight: 0,
    apply(doc, _rng, salt) {
      const [what, text] = tiny[salt % tiny.length] ?? ["an empty file", ""];
      doc.bytes = ascii(text);
      return reject(`replace the whole file with ${what}`);
    },
  },
  {
    // For the shrinker: only the row the salt names, with its LF if it had one.
    name: "only-row",
    level: "bytes",
    weight: 0,
    apply(doc, _rng, salt) {
      const starts = lineStarts(doc.bytes),
        start = starts[salt];
      if (start === undefined || starts.length < 2) return null;
      doc.bytes = doc.bytes.slice(start, starts[salt + 1] ?? doc.bytes.length);
      return reject(`keep only row ${salt} of the file`);
    },
  },
];
