// Deterministic CBOR for format 2: RFC 8949 under the rules of its section 4.2,
// cut down to the four major types of chapter 2 of the specification
// (docs/spec/02-encoding.md), which are unsigned integers, byte strings, text
// strings and arrays. Every value has exactly one encoding and the decoder
// accepts nothing else.
//
// SafeVote/Cbor.lean is the same codec in Lean, and SafeVote/Cbor/Theorems.lean
// proves those two properties of it. tests/test_cbor.ts and tests/fuzz_cbor.ts
// hold this file against the Lean executable input by input.
//
// The only thing this file asks of its host is TextDecoder, so it runs in the
// browsers the clients support and in Node.

/**
 * The data model. A `bigint` is an unsigned integer below 2^64, a `Uint8Array`
 * is a byte string, a `string` is a text string and an array is an array. A
 * string is a value only if it is well-formed, which means that it has no
 * surrogate without its pair.
 */
export type Value = bigint | Uint8Array | string | readonly Value[];

/**
 * What one item may cost: how deeply its arrays nest and how many bytes its
 * encoding has. A value that is not an array has depth 0 and an array of such
 * values has depth 1. Both limits are whole numbers from 0 to 2^53 - 1, and
 * every function here throws `limits-out-of-range` for anything else.
 */
export interface Limits {
  readonly depth: number;
  readonly size: number;
}

/**
 * Why bytes were refused, under the name every implementation prints.
 *
 * - `encoding.truncated`: the input ends inside an item.
 * - `encoding.trailing`: bytes follow the one item the input should be.
 * - `encoding.not-shortest`: an argument is longer than its value needs.
 * - `encoding.indefinite`: additional information 31 in one of the four major types.
 * - `encoding.reserved`: additional information 28, 29 or 30 in one of the four major types.
 * - `encoding.bad-utf8`: a text string that is not well-formed UTF-8.
 * - `encoding.major-type`: a major type outside the four, whatever its low bits. That is a
 *   negative integer, a map, a tag, a float or a simple value such as `false` or `null`.
 * - `encoding.depth`: arrays nested deeper than the limit.
 * - `encoding.size`: an item longer than the limit.
 *
 * `encode` uses four of them for a value that has no encoding within the
 * limits: see there.
 */
export type Refusal =
  | "encoding.truncated"
  | "encoding.trailing"
  | "encoding.not-shortest"
  | "encoding.indefinite"
  | "encoding.reserved"
  | "encoding.bad-utf8"
  | "encoding.major-type"
  | "encoding.depth"
  | "encoding.size";

/** The answer when there is no value to give. */
export interface Refused {
  readonly ok: false;
  readonly code: Refusal;
}
/** What `decode` answers. */
export type Decoded = { readonly ok: true; readonly value: Value } | Refused;
/** What `decodeFrom` answers: the item and the position after it. */
export type DecodedFrom =
  | { readonly ok: true; readonly value: Value; readonly next: number }
  | Refused;
/** What `decodePrefix` answers: the item and the bytes after it, as a view of the input. */
export type DecodedPrefix =
  | { readonly ok: true; readonly value: Value; readonly rest: Uint8Array }
  | Refused;
/** What `encode` answers. */
export type Encoded = { readonly ok: true; readonly bytes: Uint8Array<ArrayBuffer> } | Refused;

const refused = (code: Refusal): Refused => ({ ok: false, code });
const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;
function check(limits: Limits): void {
  if (!isCount(limits.depth) || !isCount(limits.size)) throw Error("limits-out-of-range");
}

/** The byte at `at`, or zero outside the input. No caller reads outside it. */
const byte = (bytes: Uint8Array, at: number): number => bytes[at] ?? 0;
/** The four bytes from `at` as one number, most significant first. */
const word = (bytes: Uint8Array, at: number): number =>
  ((byte(bytes, at) << 24) |
    (byte(bytes, at + 1) << 16) |
    (byte(bytes, at + 2) << 8) |
    byte(bytes, at + 3)) >>>
  0;

/**
 * Whether the bytes from `from` up to `to` are well-formed UTF-8, by table 3-7
 * of the Unicode Standard: the shortest form of each scalar value and nothing
 * else, so no surrogate and nothing above U+10FFFF.
 */
function wellFormed(bytes: Uint8Array, from: number, to: number): boolean {
  let at = from;
  while (at < to) {
    const lead = byte(bytes, at);
    if (lead < 0x80) {
      at += 1;
      continue;
    }
    // How many bytes follow the lead byte, and the range of the first of them,
    // which four lead bytes narrow to keep out longer forms, surrogates and
    // values above U+10FFFF.
    let more = 1,
      low = 0x80,
      high = 0xbf;
    if (lead < 0xc2 || lead > 0xf4) return false;
    if (lead >= 0xf0) {
      more = 3;
      if (lead === 0xf0) low = 0x90;
      else if (lead === 0xf4) high = 0x8f;
    } else if (lead >= 0xe0) {
      more = 2;
      if (lead === 0xe0) low = 0xa0;
      else if (lead === 0xed) high = 0x9f;
    }
    if (to - at <= more) return false;
    const second = byte(bytes, at + 1);
    if (second < low || second > high) return false;
    for (let i = 2; i <= more; i++) if ((byte(bytes, at + i) & 0xc0) !== 0x80) return false;
    at += more + 1;
  }
  return true;
}

// Strict, so that a text this file took for well-formed and the host does not
// is an exception and never a changed string. The byte order mark is a character
// like any other.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * One item that starts at `pos`, and the position after it. The item may nest
 * arrays `limits.depth` deep and take `limits.size` bytes. If it would need
 * more bytes the answer is `encoding.size` when the input has more and
 * `encoding.truncated` when it has not. Reading rows one after another is
 * calling this with the position the last call returned.
 *
 * The first byte of an item decides, in this order: a major type outside the
 * four is refused whatever its low bits, then additional information 28 to 30
 * as reserved and 31 as an indefinite length, and then the argument is read. A
 * byte string in the value is a copy, so the value does not change with the input.
 *
 * Throws `position-out-of-range` unless `pos` is a whole number from 0 to 2^53 - 1.
 */
export function decodeFrom(limits: Limits, bytes: Uint8Array, pos: number): DecodedFrom {
  check(limits);
  if (!isCount(pos)) throw Error("position-out-of-range");
  const stop = Math.min(bytes.length, pos + limits.size);
  const short = refused(pos + limits.size < bytes.length ? "encoding.size" : "encoding.truncated");
  // The arrays that are still being read, outermost first, each with the
  // number of items it still lacks.
  const open: { items: Value[]; lacks: number }[] = [];
  let at = pos;
  for (;;) {
    if (stop <= at) return short;
    const first = byte(bytes, at);
    const major = first >> 5,
      info = first & 31;
    if (major === 1 || major >= 5) return refused("encoding.major-type");
    if (info >= 28) return refused(info === 31 ? "encoding.indefinite" : "encoding.reserved");
    // The argument as `high * 2^32 + low`. As one number it is exact below
    // 2^53, which is more than any length or count that the input can satisfy.
    let high = 0,
      low = info,
      next = at + 1;
    if (info >= 24) {
      const width = 1 << (info - 24);
      if (stop < next + width) return short;
      if (info === 24) low = byte(bytes, next);
      else if (info === 25) low = (byte(bytes, next) << 8) | byte(bytes, next + 1);
      else if (info === 26) low = word(bytes, next);
      else {
        high = word(bytes, next);
        low = word(bytes, next + 4);
      }
      const least = info === 24 ? 24 : info === 25 ? 256 : 65536;
      if (info === 27 ? high === 0 : low < least) return refused("encoding.not-shortest");
      next += width;
    }
    const n = high * 4294967296 + low;
    let value: Value;
    if (major === 0) {
      value = high === 0 ? BigInt(low) : (BigInt(high) << 32n) | BigInt(low);
      at = next;
    } else if (major === 4) {
      if (open.length >= limits.depth) return refused("encoding.depth");
      at = next;
      if (n > 0) {
        // Every item takes a byte, so a count beyond the input runs into `stop`.
        open.push({ items: [], lacks: n });
        continue;
      }
      value = [];
    } else {
      if (stop < next + n) return short;
      at = next + n;
      if (major === 2) value = new Uint8Array(bytes.subarray(next, at));
      else if (wellFormed(bytes, next, at)) value = utf8.decode(bytes.subarray(next, at));
      else return refused("encoding.bad-utf8");
    }
    // The value is an item of the innermost open array, and may be its last.
    for (;;) {
      const inner = open[open.length - 1];
      if (inner === undefined) return { ok: true, value, next: at };
      inner.items.push(value);
      inner.lacks -= 1;
      if (inner.lacks > 0) break;
      open.pop();
      value = inner.items;
    }
  }
}

/** One item from the front of the input, and the bytes after it. */
export function decodePrefix(limits: Limits, bytes: Uint8Array): DecodedPrefix {
  const found = decodeFrom(limits, bytes, 0);
  return found.ok ? { ok: true, value: found.value, rest: bytes.subarray(found.next) } : found;
}

/**
 * The one item that is the whole input. An input longer than the limit is
 * refused before any of it is read.
 */
export function decode(limits: Limits, bytes: Uint8Array): Decoded {
  check(limits);
  if (limits.size < bytes.length) return refused("encoding.size");
  const found = decodeFrom(limits, bytes, 0);
  if (!found.ok) return found;
  return found.next < bytes.length
    ? refused("encoding.trailing")
    : { ok: true, value: found.value };
}

/** How many bytes of UTF-8 the text takes, or -1 if it has a surrogate without its pair. */
function utf8Length(text: string): number {
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) length += 1;
    else if (unit < 0x800) length += 2;
    else if (unit < 0xd800 || unit > 0xdfff) length += 3;
    else {
      // A high surrogate and the low one after it are one character of four bytes.
      const pair = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (unit > 0xdbff || pair < 0xdc00 || pair > 0xdfff) return -1;
      length += 4;
      i += 1;
    }
  }
  return length;
}

/** Writes well-formed text as UTF-8 from `at` and returns the position after it. */
function writeText(out: Uint8Array, at: number, text: string): number {
  let to = at;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) out[to++] = unit;
    else if (unit < 0x800) {
      out[to++] = 0xc0 | (unit >> 6);
      out[to++] = 0x80 | (unit & 0x3f);
    } else if (unit < 0xd800 || unit > 0xdfff) {
      out[to++] = 0xe0 | (unit >> 12);
      out[to++] = 0x80 | ((unit >> 6) & 0x3f);
      out[to++] = 0x80 | (unit & 0x3f);
    } else {
      i += 1;
      const point = 0x10000 + ((unit - 0xd800) << 10) + (text.charCodeAt(i) - 0xdc00);
      out[to++] = 0xf0 | (point >> 18);
      out[to++] = 0x80 | ((point >> 12) & 0x3f);
      out[to++] = 0x80 | ((point >> 6) & 0x3f);
      out[to++] = 0x80 | (point & 0x3f);
    }
  }
  return to;
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/**
 * The encoding of a value, if the value has one that `decode` accepts under
 * the same limits. The answer is then the only bytes that decode to the value.
 *
 * What is refused is named as the decoder would name the nearest thing in CBOR:
 *
 * - `encoding.major-type`: an integer below 0 or above 2^64 - 1, or anything that
 *   is not a `bigint`, a `Uint8Array`, a string or an array, such as a number,
 *   `null` or an object. A cast can let those past the type.
 * - `encoding.bad-utf8`: a string with a surrogate that has no pair.
 * - `encoding.depth`: arrays nested deeper than `limits.depth`. An array that
 *   contains itself ends here.
 * - `encoding.size`: an encoding of more than `limits.size` bytes.
 */
export function encode(limits: Limits, value: Value): Encoded {
  check(limits);
  let out = new Uint8Array(Math.min(limits.size, 256));
  let length = 0;
  /** Makes room for `count` more bytes unless the limit forbids them. */
  const room = (count: number): boolean => {
    const needed = length + count;
    if (needed > limits.size) return false;
    if (needed > out.length) {
      const grown = new Uint8Array(Math.min(limits.size, Math.max(needed, out.length * 2)));
      grown.set(out.subarray(0, length));
      out = grown;
    }
    return true;
  };
  /** Writes the four bytes of `n`, most significant first. */
  const number = (n: number): void => {
    out[length++] = n >>> 24;
    out[length++] = (n >>> 16) & 255;
    out[length++] = (n >>> 8) & 255;
    out[length++] = n & 255;
  };
  /** Writes a head: the major type and the argument `high * 2^32 + low` in its shortest form. */
  const head = (major: number, high: number, low: number): boolean => {
    const top = major << 5;
    if (high > 0) {
      if (!room(9)) return false;
      out[length++] = top | 27;
      number(high);
      number(low);
    } else if (low >= 65536) {
      if (!room(5)) return false;
      out[length++] = top | 26;
      number(low);
    } else if (low >= 256) {
      if (!room(3)) return false;
      out[length++] = top | 25;
      out[length++] = low >>> 8;
      out[length++] = low & 255;
    } else if (low >= 24) {
      if (!room(2)) return false;
      out[length++] = top | 24;
      out[length++] = low;
    } else {
      if (!room(1)) return false;
      out[length++] = top | low;
    }
    return true;
  };
  /** Writes the head of a string or an array of `n` bytes or items. */
  const sized = (major: number, n: number): boolean =>
    head(major, Math.floor(n / 4294967296), n % 4294967296);
  // The arrays that are still being written, outermost first, each with the
  // count its head announced and the position of its next item.
  const open: { items: readonly unknown[]; count: number; at: number }[] = [];
  let current: unknown = value;
  for (;;) {
    if (typeof current === "bigint") {
      if (current < 0n || current > 0xffffffffffffffffn) return refused("encoding.major-type");
      const fits =
        current <= 0xffffffffn
          ? head(0, 0, Number(current))
          : head(0, Number(current >> 32n), Number(current & 0xffffffffn));
      if (!fits) return refused("encoding.size");
    } else if (typeof current === "string") {
      const n = utf8Length(current);
      if (n < 0) return refused("encoding.bad-utf8");
      if (!sized(3, n) || !room(n)) return refused("encoding.size");
      length = writeText(out, length, current);
    } else if (current instanceof Uint8Array) {
      const n = current.length;
      if (!sized(2, n) || !room(n)) return refused("encoding.size");
      out.set(current, length);
      length += n;
    } else if (isList(current)) {
      if (open.length >= limits.depth) return refused("encoding.depth");
      const count = current.length;
      if (!sized(4, count)) return refused("encoding.size");
      open.push({ items: current, count, at: 0 });
    } else return refused("encoding.major-type");
    // The next item of the innermost open array that still has one.
    for (;;) {
      const inner = open[open.length - 1];
      if (inner === undefined) return { ok: true, bytes: out.slice(0, length) };
      if (inner.at < inner.count) {
        current = inner.items[inner.at++];
        break;
      }
      open.pop();
    }
  }
}

/**
 * Whether a text is a token of chapter 2: 1 to 64 characters, each an ASCII
 * letter or digit or one of `-`, `.`, `_` and `:`. The type of a row, a value of
 * an enumeration and the id of an element are tokens. A text that should be one
 * and is not is refused as `encoding.token`.
 */
export function isToken(text: string): boolean {
  return /^[A-Za-z0-9._:-]{1,64}$/.test(text);
}

/**
 * Whether a text has no C0 or C1 control character, which are U+0000 to U+001F
 * and U+0080 to U+009F. A text that may have none and has one is refused as
 * `encoding.control-char`.
 */
export function isPlain(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x20 || (unit >= 0x80 && unit < 0xa0)) return false;
  }
  return true;
}
