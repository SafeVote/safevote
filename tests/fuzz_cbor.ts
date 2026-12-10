// A deterministic differential fuzzer for the encoding of format 2. The Lean
// executable and tests/reference/cbor.ts read the same bytes under the same limits and
// must give the same answer: the same value, or the same refusal code. One
// integer seed fixes every case. Run `make build` first.
//
//   node tests/fuzz_cbor.ts                          seed 1, 20,000 cases
//   node tests/fuzz_cbor.ts --seeds 1,2,3 --cases 500000
//   node tests/fuzz_cbor.ts --seed 3 --case 1741     one case again, in full
//
// A case is a value written by the TypeScript encoder, or a row in the shape of
// the example structures, or bytes that were never a value, then up to three
// edits of the bytes, and an entry and limits to read them under. Where the
// fuzzer knows what an unedited value must get, both answers must be that too.
import { parseArgs } from "node:util";
import {
  decodePrefix,
  encode,
  isPlain,
  isToken,
  type Limits,
  type Value,
} from "./reference/cbor.ts";
import { answer, askLean, hex, render, request, type Entry } from "./cbor/lines.ts";
import { ballotHeader, credential, definition } from "./cbor/rows.ts";
import { rngFor, type Rng } from "./fuzz/prng.ts";

/** One input for both codecs. */
interface Case {
  entry: Entry;
  limits: Limits;
  bytes: Uint8Array<ArrayBuffer>;
  /** The answer the fuzzer itself expects, where it knows one. */
  belief: string | undefined;
  /** How the bytes were made: the kind of value and each edit. */
  notes: string[];
}

const most: Limits = { depth: 1 << 20, size: 1 << 28 };
const edges = [
  0n,
  1n,
  23n,
  24n,
  255n,
  256n,
  65535n,
  65536n,
  0xffffffffn,
  0x100000000n,
  0x1fffffffffffffn,
  0x20000000000000n,
  0x20000000000001n,
  0x7fffffffffffffffn,
  0x8000000000000000n,
  0xffffffffffffffffn,
];
// Characters at the ends of each length of UTF-8 and of each range the text rules name.
const corners = [
  0x00, 0x09, 0x0a, 0x1f, 0x20, 0x7e, 0x7f, 0x80, 0x85, 0x9f, 0xa0, 0x7ff, 0x800, 0x2028, 0xd7ff,
  0xe000, 0xfeff, 0xfffd, 0xffff, 0x10000, 0x1f5f3, 0x10ffff,
];
const tokenBytes = "ABCXYZabcxyz0123456789-._:";
// First bytes worth meeting: each major type at each form of argument.
const heads = [
  0x00, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x1f, 0x20, 0x38, 0x3f, 0x40, 0x41, 0x57, 0x58, 0x59,
  0x5a, 0x5b, 0x5c, 0x5f, 0x60, 0x61, 0x77, 0x78, 0x79, 0x7a, 0x7b, 0x7e, 0x7f, 0x80, 0x81, 0x97,
  0x98, 0x99, 0x9a, 0x9b, 0x9d, 0x9f, 0xa0, 0xa1, 0xbf, 0xc0, 0xd8, 0xdf, 0xe0, 0xf4, 0xf5, 0xf6,
  0xf7, 0xf8, 0xf9, 0xfa, 0xfb, 0xff,
];
// Pieces of text that are almost UTF-8, and a few that are.
const fragments = [
  "80",
  "bf",
  "c0",
  "c080",
  "c1bf",
  "c2",
  "c280",
  "c285",
  "dfbf",
  "e0",
  "e08080",
  "e09fbf",
  "e0a080",
  "e282",
  "ed9fbf",
  "eda080",
  "edbfbf",
  "ee8080",
  "efbbbf",
  "efbfbf",
  "f0808080",
  "f08fbfbf",
  "f0908080",
  "f09f98",
  "f48fbfbf",
  "f4908080",
  "f5808080",
  "f8",
  "ff",
  "00",
  "0a",
  "7f",
].map((digits) => Uint8Array.from(Buffer.from(digits, "hex")));

function integer(rng: Rng): bigint {
  return rng.chance(1, 3) ? rng.pick(edges) : rng.bits(rng.between(0, 64));
}

function character(rng: Rng): number {
  switch (rng.weighted([0, 1, 2, 3, 4, 5, 6], (kind) => [40, 12, 4, 3, 12, 12, 8][kind] ?? 0)) {
    case 0:
      return rng.between(0x20, 0x7e);
    case 1:
      return tokenBytes.charCodeAt(rng.below(tokenBytes.length));
    case 2:
      return rng.below(0x20);
    case 3:
      return rng.between(0x80, 0x9f);
    case 4:
      return rng.between(0xa0, 0x7ff);
    case 5: {
      const point = rng.between(0x800, 0xffff);
      return point >= 0xd800 && point < 0xe000 ? point - 0x800 : point;
    }
    default:
      return rng.chance(1, 2) ? rng.pick(corners) : rng.between(0x10000, 0x10ffff);
  }
}

function text(rng: Rng): string {
  // A token, or something one character away from one, about one time in four.
  if (rng.chance(1, 4)) {
    const length = rng.pick([1, 2, 5, 13, 23, 24, 63, 64, 65, 70]);
    let token = "";
    for (let i = 0; i < length; i++) token += tokenBytes[rng.below(tokenBytes.length)] ?? "a";
    return rng.chance(1, 6) ? token + String.fromCodePoint(character(rng)) : token;
  }
  const length = rng.weighted([0, 1, 2, 3, 4], (kind) => [2, 12, 8, 3, 1][kind] ?? 0);
  const count = [0, rng.between(1, 6), rng.between(7, 30), rng.between(31, 120), 300][length] ?? 0;
  return String.fromCodePoint(...Array.from({ length: count }, () => character(rng)));
}

function blob(rng: Rng): Uint8Array {
  const length = rng.weighted([0, 1, 4, 23, 24, 32, 64, 255, 256, 300, 65535, 65536, 70000], (n) =>
    n > 60000 ? 1 : n > 200 ? 20 : 200,
  );
  return rng.bytes(length < 8 ? length : rng.chance(1, 2) ? length : rng.below(length + 1));
}

/** A random value of at most `depth` levels that spends at most `budget.left` items. */
function value(rng: Rng, depth: number, budget: { left: number }): Value {
  budget.left -= 1;
  const kind = rng.weighted(
    [0, 1, 2, 3],
    (k) => [30, 15, 25, depth > 0 && budget.left > 0 ? 30 : 0][k] ?? 0,
  );
  if (kind === 0) return integer(rng);
  if (kind === 1) return blob(rng);
  if (kind === 2) return text(rng);
  const count = rng.weighted([0, 1, 2, 3, 5, 23, 24, 25, 256], (n) =>
    n > 100 ? 1 : n > 20 ? 6 : 40,
  );
  const items: Value[] = [];
  for (let i = 0; i < count && budget.left > 0; i++) items.push(value(rng, depth - 1, budget));
  // A long array of small integers when the items ran out before the count did.
  while (items.length < count) items.push(BigInt(rng.below(30)));
  return items;
}

const depthOf = (item: Value): number =>
  typeof item === "bigint" || typeof item === "string" || item instanceof Uint8Array
    ? 0
    : 1 + item.reduce((deepest, inner) => Math.max(deepest, depthOf(inner)), 0);

function written(item: Value): Uint8Array<ArrayBuffer> {
  const done = encode(most, item);
  if (!done.ok) throw Error(`unencodable: ${done.code}`);
  return done.bytes;
}

const joined = (...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** One edit of the bytes, named for the report. */
function edit(rng: Rng, bytes: Uint8Array<ArrayBuffer>): [string, Uint8Array<ArrayBuffer>] {
  const at = bytes.length > 0 ? rng.below(bytes.length) : 0;
  const filler = (): Uint8Array =>
    rng.chance(1, 3)
      ? Uint8Array.of(rng.pick(heads))
      : rng.chance(1, 2)
        ? rng.pick(fragments)
        : rng.bytes(rng.between(1, 4));
  const kind = rng.weighted(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    (k) => [14, 14, 10, 10, 10, 10, 12, 8, 6, 6][k] ?? 0,
  );
  switch (kind) {
    case 0: {
      const out = bytes.slice();
      out[at] = (out[at] ?? 0) ^ (1 << rng.below(8));
      return ["flip", out];
    }
    case 1: {
      const out = bytes.slice();
      out[at] = rng.chance(2, 3) ? rng.pick(heads) : rng.below(256);
      return ["set", out];
    }
    case 2:
      return ["insert", joined(bytes.subarray(0, at), filler(), bytes.subarray(at))];
    case 3:
      return [
        "delete",
        joined(
          bytes.subarray(0, at),
          bytes.subarray(Math.min(bytes.length, at + rng.between(1, 8))),
        ),
      ];
    case 4:
      return ["truncate", bytes.slice(0, at)];
    case 5:
      return ["append", joined(bytes, filler())];
    case 6: {
      // A head in a longer form than its argument needs, if `at` is a head.
      // The argument keeps its value: it moves out of the first byte, or gets
      // as many zero bytes in front of it as it has bytes.
      const first = bytes[at] ?? 0,
        info = first & 31;
      const wider =
        info < 24
          ? [first - info + 24, info]
          : info < 27
            ? [first + 1, ...Array.from({ length: 1 << (info - 24) }, () => 0)]
            : [first];
      return [
        "widen",
        joined(bytes.subarray(0, at), Uint8Array.from(wider), bytes.subarray(at + 1)),
      ];
    }
    case 7: {
      const out = bytes.slice();
      out[at] = ((out[at] ?? 0) + (rng.chance(1, 2) ? 1 : 255)) & 255;
      return ["bump", out];
    }
    case 8: {
      const to = Math.min(bytes.length, at + rng.between(1, 12));
      const where = rng.below(bytes.length + 1);
      return [
        "repeat",
        joined(bytes.subarray(0, where), bytes.subarray(at, to), bytes.subarray(where)),
      ];
    }
    default: {
      // A text item with a piece of almost-UTF-8 in it, wherever that lands.
      const piece = rng.pick(fragments);
      return [
        "text",
        joined(
          bytes.subarray(0, at),
          Uint8Array.of(0x60 + piece.length),
          piece,
          bytes.subarray(at),
        ),
      ];
    }
  }
}

/** A limit: most often `far`, and otherwise at or around `n`, where the refusals begin. */
const near = (rng: Rng, n: number, far: number): number =>
  Math.max(
    0,
    rng.weighted([far, n, n - 1, n + 1, n >> 1, 0, 1], (choice) =>
      choice === far ? 40 : choice === n ? 6 : 2,
    ),
  );

/** Case `index` under `seed`. Equal arguments give equal cases on every machine. */
function caseOf(seed: number, index: number): Case {
  const rng = rngFor(seed, "cbor", index);
  const notes: string[] = [];
  const entry: Entry = rng.weighted(
    ["item", "prefix", "token", "text"] as const,
    (name) => ({ item: 55, prefix: 25, token: 8, text: 12 })[name],
  );
  let subject: Value | undefined;
  let bytes: Uint8Array<ArrayBuffer>;
  // A token or a text is looked for where there is most often a text to find.
  const base =
    (entry === "token" || entry === "text") && rng.chance(2, 3)
      ? 2
      : rng.weighted([0, 1, 2, 3, 4], (kind) => [45, 15, 15, 10, 15][kind] ?? 0);
  if (base === 0) {
    subject = value(rng, rng.pick([0, 1, 2, 3, 4, 8]), { left: rng.pick([1, 4, 12, 40, 120]) });
    notes.push("value");
  } else if (base === 1) {
    subject =
      rng.below(3) === 0
        ? definition(rng, rng.below(4))
        : rng.chance(1, 2)
          ? credential(rng, rng.pick([32, 1344]))
          : ballotHeader(rng, rng.bytes(32), rng.pick([64, 2484]));
    notes.push("row");
  } else if (base === 2) {
    subject = text(rng);
    notes.push("text");
  } else if (base === 3) {
    // Arrays inside each other around the depths that the limits are drawn from.
    subject = rng.chance(1, 2) ? [] : integer(rng);
    const levels = rng.pick([1, 2, 3, 15, 16, 17, 40, 63, 64, 65]);
    for (let i = 0; i < levels; i++) subject = rng.chance(1, 5) ? [subject, 0n] : [subject];
    notes.push("nest");
  } else notes.push("bytes");
  if (subject === undefined) {
    bytes = rng.chance(1, 2)
      ? rng.bytes(rng.below(24))
      : Uint8Array.from(
          Array.from({ length: rng.between(1, 12) }, () =>
            rng.chance(1, 2) ? rng.pick(heads) : rng.below(256),
          ),
        );
  } else bytes = written(subject);
  const size = bytes.length;
  const depth = subject === undefined ? 0 : depthOf(subject);
  // What follows the item when it is read from the front of a longer input.
  if (entry === "prefix" && rng.chance(3, 4)) {
    bytes = joined(
      bytes,
      rng.chance(1, 2) ? written(value(rng, 2, { left: 6 })) : rng.bytes(rng.between(1, 6)),
    );
    notes.push("more");
  }
  const steps = rng.weighted([0, 1, 2, 3], (count) => [30, 45, 18, 7][count] ?? 0);
  for (let i = 0; i < steps; i++) {
    const [name, edited] = edit(rng, bytes);
    bytes = edited;
    notes.push(name);
  }
  const limits: Limits = {
    depth: near(rng, depth, rng.pick([16, 64, 1000])),
    size: near(rng, steps > 0 ? bytes.length : size, 1 << 22),
  };
  let belief: string | undefined;
  if (subject !== undefined && steps === 0) {
    const accepted = `accept ${size} ${render(subject)}`;
    if (entry === "prefix") {
      // The whole item lies within the limit, so nothing after it is looked at.
      if (limits.size >= size) belief = depth > limits.depth ? "refuse encoding.depth" : accepted;
    } else if (size > limits.size) belief = "refuse encoding.size";
    else if (depth > limits.depth) belief = "refuse encoding.depth";
    else if (entry === "item") belief = accepted;
    else if (typeof subject !== "string") belief = "refuse schema.type";
    else if (entry === "token") belief = isToken(subject) ? accepted : "refuse encoding.token";
    else belief = isPlain(subject) ? accepted : "refuse encoding.control-char";
    // The encoder refuses under the limits exactly what the decoder would.
    const again = encode(limits, subject);
    if (again.ok !== (size <= limits.size && depth <= limits.depth))
      throw Error(`encoder-limits: seed ${seed} case ${index}`);
  }
  return { entry, limits, bytes, belief, notes };
}

/** The TypeScript answer, and a complaint if what it accepted is not what the encoder writes. */
function mine(found: Case): [string, string | undefined] {
  let answered: string;
  try {
    answered = answer(found.entry, found.limits, found.bytes);
  } catch (error) {
    return ["fault", `TypeScript threw ${String(error)}`];
  }
  if (!answered.startsWith("accept ")) return [answered, undefined];
  const read = decodePrefix(found.limits, found.bytes);
  if (!read.ok) return [answered, "the front of an accepted input is refused"];
  const used = found.bytes.subarray(0, found.bytes.length - read.rest.length);
  const again = encode(found.limits, read.value);
  return [
    answered,
    again.ok && hex(again.bytes) === hex(used)
      ? undefined
      : "the bytes accepted are not the encoding of the value read",
  ];
}

const { values } = parseArgs({
  options: {
    seeds: { type: "string", default: "1" },
    cases: { type: "string", default: "20000" },
    seed: { type: "string" },
    case: { type: "string" },
  },
});
const count = (digits: string, what: string): number => {
  if (!/^\d{1,9}$/.test(digits)) throw Error(`${what} is not a count: ${digits}`);
  return Number(digits);
};

if (values.seed !== undefined || values.case !== undefined) {
  const found = caseOf(count(values.seed ?? "1", "--seed"), count(values.case ?? "0", "--case"));
  const line = request(found.entry, found.limits, found.bytes);
  const [typescript, complaint] = mine(found);
  const [lean] = askLean([line]);
  console.log(
    [
      `made by     ${found.notes.join(", ")}`,
      `request     ${line}`,
      `belief      ${found.belief ?? "none"}`,
      `Lean        ${lean}`,
      `TypeScript  ${typescript}${complaint === undefined ? "" : ` (${complaint})`}`,
    ].join("\n"),
  );
  const agreed = lean === typescript && complaint === undefined && (found.belief ?? lean) === lean;
  if (!agreed) process.exitCode = 1;
} else {
  const seeds = values.seeds.split(",").map((digits) => count(digits, "--seeds"));
  const cases = count(values.cases, "--cases");
  const tally = new Map<string, number>();
  const failures: string[] = [];
  let ran = 0;
  for (const seed of seeds)
    for (let from = 0; from < cases; from += 5000) {
      const batch = Array.from({ length: Math.min(5000, cases - from) }, (_, i) =>
        caseOf(seed, from + i),
      );
      const lean = askLean(batch.map((found) => request(found.entry, found.limits, found.bytes)));
      for (const [i, found] of batch.entries()) {
        const [typescript, complaint] = mine(found);
        const problem =
          lean[i] !== typescript
            ? `Lean says ${lean[i]?.slice(0, 120)} and TypeScript says ${typescript.slice(0, 120)}`
            : found.belief !== undefined && found.belief !== typescript
              ? `both say ${typescript.slice(0, 120)} and the fuzzer expected ${found.belief.slice(0, 120)}`
              : complaint;
        if (problem !== undefined)
          failures.push(
            `node tests/fuzz_cbor.ts --seed ${seed} --case ${from + i}\n    ${problem}`,
          );
        const kind = typescript.startsWith("accept ") ? `accept ${found.entry}` : typescript;
        tally.set(kind, (tally.get(kind) ?? 0) + 1);
        ran += 1;
      }
    }
  const table = [...tally.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([kind, times]) => `  ${String(times).padStart(9)}  ${kind}`);
  console.log(
    `${ran} inputs under ${seeds.length === 1 ? "seed" : "seeds"} ${seeds.join(", ")}:\n${table.join("\n")}`,
  );
  // A campaign of any size meets every answer there is to meet.
  const expected = [
    "accept item",
    "accept prefix",
    "accept token",
    "accept text",
    "refuse encoding.truncated",
    "refuse encoding.trailing",
    "refuse encoding.not-shortest",
    "refuse encoding.indefinite",
    "refuse encoding.reserved",
    "refuse encoding.bad-utf8",
    "refuse encoding.major-type",
    "refuse encoding.depth",
    "refuse encoding.size",
    "refuse encoding.control-char",
    "refuse encoding.token",
    "refuse schema.type",
  ];
  if (ran >= 2000)
    for (const kind of expected)
      if (!tally.has(kind)) failures.push(`no input got the answer: ${kind}`);
  for (const kind of tally.keys())
    if (!expected.includes(kind)) failures.push(`an answer nobody should give: ${kind}`);
  if (failures.length > 0) {
    console.error(
      `${failures.length} failures. The first of them:\n${failures.slice(0, 12).join("\n")}`,
    );
    process.exitCode = 1;
  } else console.log("Lean and TypeScript gave the same answer to every input.");
}
