// The encoding of format 2. tests/reference/cbor.ts is held against the vectors of
// examples/sv2/encoding and against the Lean executable, which answers for the
// same inputs through `safevote-diagnostics cbor`. The two must say the same thing about
// every input, down to the value and the refusal code. Run `make build` first.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  decode,
  decodeFrom,
  decodePrefix,
  encode,
  isPlain,
  isToken,
  type Limits,
  type Refusal,
  type Value,
} from "./reference/cbor.ts";
import { answer, askLean, executable, hex, isEntry, render, request, unhex } from "./cbor/lines.ts";
import { generate } from "./cbor/generate.ts";
import { ballotHeader, credential, definition } from "./cbor/rows.ts";
import { rngFor } from "./fuzz/prng.ts";

const roomy: Limits = { depth: 16, size: 65536 };
let compared = 0;

/** A request line as its parts. */
function parse(line: string): { entry: string; limits: Limits; bytes: Uint8Array<ArrayBuffer> } {
  const [entry, depth, size, digits = "", ...more] = line.split(" ");
  if (
    entry === undefined ||
    depth === undefined ||
    size === undefined ||
    more.length > 0 ||
    !/^\d+$/.test(depth) ||
    !/^\d+$/.test(size)
  )
    throw Error(`unreadable-request: ${line}`);
  return { entry, limits: { depth: Number(depth), size: Number(size) }, bytes: unhex(digits) };
}

/**
 * Puts requests to both codecs and requires one answer to each. Whatever is
 * accepted must also be exactly what the encoder writes for the value read.
 */
function agree(what: string, requests: readonly string[]): string[] {
  const lean = askLean(requests);
  return requests.map((line, i) => {
    const { entry, limits, bytes } = parse(line);
    assert(isEntry(entry), `${what}: ${line}`);
    const mine = answer(entry, limits, bytes);
    if (mine !== lean[i])
      assert.fail(`${what}: ${line}\n  TypeScript: ${mine}\n  Lean:       ${lean[i]}`);
    if (mine.startsWith("accept ")) {
      const found = decodePrefix(limits, bytes);
      assert(found.ok, line);
      const used = bytes.subarray(0, bytes.length - found.rest.length);
      const again = encode(limits, found.value);
      assert(again.ok && hex(again.bytes) === hex(used), `${what}: not the encoding: ${line}`);
    }
    compared += 1;
    return mine;
  });
}

const encoded = (value: Value, limits: Limits = roomy): Uint8Array<ArrayBuffer> => {
  const done = encode(limits, value);
  if (!done.ok) throw Error(`unencodable: ${done.code}`);
  return done.bytes;
};
const joined = (parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const refusal = (code: Refusal): { ok: false; code: Refusal } => ({ ok: false, code });
/**
 * Anything at all in the place of a value. The encoder is told by its type what
 * it is given, and a caller that got its data elsewhere can be wrong about it.
 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the test hands the encoder what its type forbids
const stray = (value: unknown): Value => value as Value;
const depthOf = (value: Value): number =>
  typeof value === "bigint" || typeof value === "string" || value instanceof Uint8Array
    ? 0
    : 1 + value.reduce((most, item) => Math.max(most, depthOf(item)), 0);

// ---------------------------------------------------------------------------
// The vectors: both codecs give the recorded answer to every request.
const vectors: { at: number; request: string; expected: string }[] = [];
{
  const text = readFileSync(
    new URL("../examples/sv2/encoding/vectors.txt", import.meta.url),
    "utf8",
  );
  assert.equal(generate(), text, "regenerated CBOR corpus differs from vectors.txt");
  let pending: { at: number; request: string } | undefined;
  for (const [index, line] of text.split("\n").entries()) {
    if (line === "" || line.startsWith("#")) continue;
    if (pending === undefined) pending = { at: index + 1, request: line };
    else {
      vectors.push({ ...pending, expected: line });
      pending = undefined;
    }
  }
  assert.equal(pending, undefined, "the last request of the vectors has no answer");
}
const recorded = agree(
  "vector",
  vectors.map((vector) => vector.request),
);
for (const [i, vector] of vectors.entries())
  assert.equal(recorded[i], vector.expected, `vectors.txt line ${vector.at}: ${vector.request}`);
// Every refusal an implementer has to tell apart is in the vectors, and every type.
for (const code of [
  "encoding.truncated",
  "encoding.trailing",
  "encoding.not-shortest",
  "encoding.indefinite",
  "encoding.reserved",
  "encoding.bad-utf8",
  "encoding.major-type",
  "encoding.depth",
  "encoding.size",
  "encoding.control-char",
  "encoding.token",
  "schema.type",
])
  assert(recorded.includes("refuse " + code), `no vector is refused as ${code}`);
for (const start of ["0", "h'", '"', "["])
  assert(
    recorded.some((line) => /^accept \d+ /.test(line) && line.split(" ")[2]?.startsWith(start)),
    `no vector is accepted as a value that starts with ${start}`,
  );

// Each input of the vectors again under limits around its own depth and size.
{
  const requests = new Set<string>();
  for (const vector of vectors) {
    const { bytes } = parse(vector.request);
    for (const entry of ["item", "prefix"])
      for (const depth of [0, 1, 2, 3, 15, 16, 17])
        for (const size of [0, 1, bytes.length - 1, bytes.length, bytes.length + 1, 65536])
          if (size >= 0) requests.add(request(entry, { depth, size }, bytes));
  }
  agree("vector under other limits", [...requests]);
}

// ---------------------------------------------------------------------------
// Hand-written first refusals for competing faults. These expectations are
// independent of both decoders and of the generated vector corpus. Each case
// checks identical bytes through the whole-item and prefix entry points.
{
  const size = "refuse encoding.size";
  const cut = "refuse encoding.truncated";
  const depth = "refuse encoding.depth";
  const shortest = "refuse encoding.not-shortest";
  const utf8 = "refuse encoding.bad-utf8";
  const major = "refuse encoding.major-type";
  const extra = "refuse encoding.trailing";
  const indefinite = "refuse encoding.indefinite";
  const reserved = "refuse encoding.reserved";
  const cases: readonly [number, number, string, string, string][] = [
    // Even an illegal major type with an indefinite head needs a readable first byte.
    [0, 0, "ff", size, size],
    [0, 1, "ff00", size, major],
    [0, 2, "ff00", major, major],
    // Reserved and indefinite heads precede depth and child inspection.
    [0, 2, "9cfe", reserved, reserved],
    [0, 1, "9ffe", size, indefinite],
    // Argument availability, then shortest form, then depth or payload.
    [0, 2, "9900", cut, cut],
    [0, 2, "990000ff", size, size],
    [0, 3, "990000ff", size, shortest],
    [0, 4, "990000ff", shortest, shortest],
    [0, 3, "7801ff", shortest, shortest],
    [0, 3, "5801ff", shortest, shortest],
    // The text begins with invalid UTF-8, but its declared end comes first.
    [0, 2, "62ff", cut, cut],
    [0, 2, "62ffff", size, size],
    [0, 3, "62ffffff", size, utf8],
    [0, 4, "62ffffff", utf8, utf8],
    // Overlong encodings, a surrogate, and a scalar above U+10FFFF each
    // precede trailing bytes when the declared text is fully available.
    [1, 4, "62c0afff", utf8, utf8],
    [1, 5, "63eda080ff", utf8, utf8],
    [1, 6, "64f4908080ff", utf8, utf8],
    [1, 4, "64f4908080ff", size, size],
    // Identical contents under the byte-string major type are opaque.
    [0, 2, "42ff", cut, cut],
    [0, 3, "42ffffff", size, "accept 3 h'ffff'"],
    [0, 4, "42ffffff", extra, "accept 3 h'ffff'"],
    // Exhausted depth precedes an absent or malformed child.
    [0, 1, "81", depth, depth],
    [1, 1, "81", cut, cut],
    [1, 3, "8181ff", depth, depth],
    [2, 3, "8181ff", major, major],
    // First failure wins after the preceding siblings, even inside a nested array.
    [2, 6, "82008261ffff", utf8, utf8],
    [2, 6, "820082ff61ff", major, major],
    [2, 4, "82008261ffff", size, size],
    [1, 6, "82008261ffff", depth, depth],
    // A complete prefix can leave malformed bytes untouched.
    [1, 2, "80ff", extra, "accept 1 []"],
    [1, 1, "80ff", size, "accept 1 []"],
  ];
  const requests = cases.flatMap(([d, s, bytes]) => [
    `item ${d} ${s} ${bytes}`,
    `prefix ${d} ${s} ${bytes}`,
  ]);
  assert.deepEqual(
    agree("competing CBOR faults", requests),
    cases.flatMap(([, , , whole, prefix]) => [whole, prefix]),
  );
}

// ---------------------------------------------------------------------------
// Heads: every first byte before a choice of bytes that may follow it, and every
// boundary of the argument in every form that can hold it.
{
  const requests: string[] = [];
  const tails = [
    "",
    "00",
    "17",
    "18",
    "ff",
    "0000",
    "00ff",
    "0100",
    "ffff",
    "00000000",
    "0000ffff",
    "00010000",
    "ffffffff",
    "0000000000000000",
    "00000000ffffffff",
    "0000000100000000",
    "ffffffffffffffff",
    "6161616161616161616161",
  ];
  for (let first = 0; first < 256; first++)
    for (const tail of tails)
      for (const entry of ["item", "prefix"])
        requests.push(
          `${entry} 4 64 ${first.toString(16).padStart(2, "0")}${tail}`,
          `${entry} 0 5 ${first.toString(16).padStart(2, "0")}${tail}`,
        );
  const forms = [
    [24, 1],
    [25, 2],
    [26, 4],
    [27, 8],
  ] as const;
  const boundaries = [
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
  for (const major of [0, 2, 3, 4])
    for (const n of boundaries) {
      const heads: string[] =
        n < 24n ? [(major * 32 + Number(n)).toString(16).padStart(2, "0")] : [];
      for (const [info, width] of forms)
        if (n < 256n ** BigInt(width))
          heads.push(
            (major * 32 + info).toString(16).padStart(2, "0") +
              n.toString(16).padStart(2 * width, "0"),
          );
      // What the head announces follows it when that is short, and nothing does otherwise.
      const content = major === 0 || n > 300n ? "" : (major === 3 ? "61" : "00").repeat(Number(n));
      for (const head of heads)
        requests.push(
          `item 4 1024 ${head}${content}`,
          `item 4 1024 ${head}`,
          `prefix 4 1024 ${head}00`,
        );
    }
  agree("head", requests);
}

// ---------------------------------------------------------------------------
// Text. Every Unicode scalar value is written by the encoder and read by both.
{
  const requests: string[] = [];
  for (let block = 0; block < 0x110000; block += 256) {
    if (block >= 0xd800 && block < 0xe000) continue;
    const text = String.fromCodePoint(...Array.from({ length: 256 }, (_, i) => block + i));
    const bytes = encoded(text);
    assert.deepEqual(decode(roomy, bytes), { ok: true, value: text });
    assert.equal(hex(bytes.subarray(3)), Buffer.from(text, "utf8").toString("hex"));
    requests.push(request("item", roomy, bytes));
  }
  for (const answered of agree("scalar values", requests)) assert(answered.startsWith("accept "));
}
// Byte sequences of one to four bytes as a text: every lead byte that is not
// ASCII and three that are, before every second byte and a choice of third and
// fourth. The host's strict decoder is a third opinion on each.
{
  const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const wellFormed = (bytes: Uint8Array): boolean => {
    try {
      strict.decode(bytes);
      return true;
    } catch {
      return false;
    }
  };
  const leads = [0x00, 0x41, 0x7f, ...Array.from({ length: 128 }, (_, i) => 0x80 + i)];
  const later = [0x7f, 0x80, 0xbf, 0xc0];
  const requests: string[] = [];
  const texts: Uint8Array[] = [];
  const add = (...bytes: number[]): void => {
    const text = Uint8Array.from(bytes);
    texts.push(text);
    requests.push(request("item", roomy, Uint8Array.from([0x60 + bytes.length, ...bytes])));
  };
  for (const lead of leads) {
    add(lead);
    for (let second = 0; second < 256; second++) {
      add(lead, second);
      for (const third of later) {
        add(lead, second, third);
        for (const fourth of later) add(lead, second, third, fourth);
      }
    }
  }
  const answers = agree("byte sequences as text", requests);
  for (const [i, text] of texts.entries())
    assert.equal(
      answers[i]?.startsWith("accept "),
      wellFormed(text),
      `the host's decoder disagrees about ${hex(text)}`,
    );
}
// The two text rules of chapter 2 on every character up to U+07FF and a few past it.
{
  const points = [
    ...Array.from({ length: 0x800 }, (_, i) => i),
    0x2028,
    0xd7ff,
    0xe000,
    0xfeff,
    0xfffd,
    0xffff,
    0x10000,
    0x1f5f3,
    0x10ffff,
  ];
  const requests: string[] = [];
  const expected: string[] = [];
  const tokenByte = /^[A-Za-z0-9._:-]$/;
  for (const point of points) {
    const character = String.fromCodePoint(point);
    const control = point < 0x20 || (point >= 0x80 && point < 0xa0);
    assert.equal(isPlain(character), !control);
    assert.equal(isPlain(`a${character}b`), !control);
    assert.equal(isToken(character), tokenByte.test(character));
    assert.equal(isToken(`a${character}b`), tokenByte.test(character));
    for (const text of [character, `a${character}`, `${character}b`]) {
      requests.push(request("text", roomy, encoded(text)), request("token", roomy, encoded(text)));
      expected.push(
        control ? "refuse encoding.control-char" : "accept",
        tokenByte.test(character) ? "accept" : "refuse encoding.token",
      );
    }
  }
  for (let length = 0; length <= 70; length++) {
    requests.push(request("token", roomy, encoded("x".repeat(length))));
    expected.push(length >= 1 && length <= 64 ? "accept" : "refuse encoding.token");
    assert.equal(isToken("x".repeat(length)), length >= 1 && length <= 64);
  }
  for (const [i, answered] of agree("text rules", requests).entries())
    assert(answered.startsWith(expected[i] ?? "?"), `${requests[i]}: ${answered}`);
}

// ---------------------------------------------------------------------------
// Rows one after another, read from a position and from the front.
{
  const rows: Value[] = [1n, "two", new Uint8Array([3]), [4n, [5n, "six"]], [], 1n << 63n];
  const stream = joined(rows.map((row) => encoded(row)));
  const read: Value[] = [];
  let pos = 0;
  while (pos < stream.length) {
    const found = decodeFrom(roomy, stream, pos);
    assert(found.ok);
    read.push(found.value);
    pos = found.next;
  }
  assert.equal(pos, stream.length);
  assert.deepEqual(read, rows);
  assert.deepEqual(decodeFrom(roomy, stream, stream.length), refusal("encoding.truncated"));
  assert.deepEqual(decodeFrom(roomy, stream, stream.length + 5), refusal("encoding.truncated"));
  // The second row is four bytes: three are not enough, and more input follows.
  assert.deepEqual(decodeFrom({ depth: 16, size: 3 }, stream, 1), refusal("encoding.size"));
  assert.deepEqual(decodeFrom({ depth: 16, size: 4 }, stream, 1), {
    ok: true,
    value: "two",
    next: 5,
  });
  let rest: Uint8Array = stream;
  for (const row of rows) {
    const found = decodePrefix(roomy, rest);
    assert(found.ok);
    assert.deepEqual(found.value, row);
    // The rest is a view of the input and no copy.
    assert.equal(found.rest.buffer, stream.buffer);
    rest = found.rest;
  }
  assert.equal(rest.length, 0);
  assert.deepEqual(decode(roomy, stream), refusal("encoding.trailing"));
}

// A byte string in a value is a copy, whatever kind of array the input was.
for (const input of [
  unhex("8244010203046161"),
  Buffer.from("8244010203046161", "hex"),
  joined([unhex("ffff"), unhex("8244010203046161"), unhex("00")]).subarray(2, 10),
]) {
  const found = decode(roomy, input);
  assert(found.ok && typeof found.value === "object" && !(found.value instanceof Uint8Array));
  const first = found.value[0];
  assert(first instanceof Uint8Array);
  assert.equal(Object.getPrototypeOf(first), Uint8Array.prototype);
  assert.notEqual(first.buffer, input.buffer);
  input.fill(0);
  assert.equal(hex(first), "01020304");
}

// Limits and positions that are not whole numbers in range are a mistake of the
// caller's and not an answer about the bytes.
for (const bad of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
  for (const limits of [
    { depth: bad, size: 1 },
    { depth: 1, size: bad },
  ]) {
    assert.throws(() => decode(limits, unhex("00")), /^Error: limits-out-of-range$/);
    assert.throws(() => decodeFrom(limits, unhex("00"), 0), /^Error: limits-out-of-range$/);
    assert.throws(() => decodePrefix(limits, unhex("00")), /^Error: limits-out-of-range$/);
    assert.throws(() => encode(limits, 0n), /^Error: limits-out-of-range$/);
  }
  assert.throws(() => decodeFrom(roomy, unhex("00"), bad), /^Error: position-out-of-range$/);
}

// ---------------------------------------------------------------------------
// The encoder refuses what has no encoding within the limits and nothing else.
{
  const looped: unknown[] = [1n];
  looped.push(looped);
  const sparse: unknown[] = [];
  sparse[2] = 1n;
  for (const [value, code] of [
    [-1n, "encoding.major-type"],
    [1n << 64n, "encoding.major-type"],
    [[0n, [-(1n << 64n)]], "encoding.major-type"],
    [stray(1), "encoding.major-type"],
    [stray(1.5), "encoding.major-type"],
    [stray(true), "encoding.major-type"],
    [stray(null), "encoding.major-type"],
    [stray(undefined), "encoding.major-type"],
    [stray({}), "encoding.major-type"],
    [stray(new Map()), "encoding.major-type"],
    [stray(new Uint16Array(2)), "encoding.major-type"],
    [stray(new ArrayBuffer(2)), "encoding.major-type"],
    [stray(sparse), "encoding.major-type"],
    [stray(["a", [null]]), "encoding.major-type"],
    ["\ud800", "encoding.bad-utf8"],
    ["\udc00", "encoding.bad-utf8"],
    ["a\udbffb", "encoding.bad-utf8"],
    ["\udc00\ud800", "encoding.bad-utf8"],
    ["\udc00\udc00", "encoding.bad-utf8"],
    ["a\udfff\udc00", "encoding.bad-utf8"],
    ["\ud800\ud800", "encoding.bad-utf8"],
    ["\ud83d😀", "encoding.bad-utf8"],
    [["ok", ["\udfff"]], "encoding.bad-utf8"],
    [stray(looped), "encoding.depth"],
  ] as const)
    assert.deepEqual(encode(roomy, value), refusal(code));
  // An array that contains itself ends at one limit or the other.
  assert.deepEqual(encode({ depth: 2 ** 40, size: 4096 }, stray(looped)), refusal("encoding.size"));
  // The same array in two places is two arrays to the encoding.
  const shared: Value = [1n, "x"];
  assert.equal(hex(encoded([shared, shared])), "828201617882016178");
  let wide: Value = ["x"];
  for (let i = 0; i < 40; i++) wide = [wide, wide];
  assert.deepEqual(encode({ depth: 64, size: 1 << 20 }, wide), refusal("encoding.size"));
  // A surrogate with its pair is one character of four bytes.
  assert.equal(hex(encoded("😀")), "64f09f9880");
  assert.equal(hex(encoded(Buffer.from("0102", "hex"))), "420102");
  // The limits of the encoder are the limits of the decoder: what is written
  // under them is read under them, one less of either refuses both ways, and the
  // answer of the encoder is the whole of a buffer of its own.
  const rng = rngFor(1, "cbor-test");
  const samples: Value[] = [
    0n,
    "",
    new Uint8Array(0),
    [],
    [[[[]]]],
    [1n, [2n, [3n, ["four", new Uint8Array(5)]]], 6n],
    definition(rng, 3),
    credential(rng, 1344),
    ballotHeader(rng, rng.bytes(32), 2484),
    Array.from({ length: 70000 }, (_, i) => BigInt(i)),
    rng.bytes(70000),
    "é".repeat(40000),
  ];
  const atLimits: string[] = [];
  for (const value of samples) {
    const bytes = encoded(value, { depth: 16, size: 1 << 20 });
    assert.equal(bytes.buffer.byteLength, bytes.length);
    const depth = depthOf(value);
    const exact: Limits = { depth, size: bytes.length };
    const tight: Limits = { depth, size: bytes.length - 1 };
    assert.equal(hex(encoded(value, exact)), hex(bytes));
    assert.deepEqual(decode(exact, bytes), { ok: true, value });
    assert.deepEqual(encode(tight, value), refusal("encoding.size"));
    assert.deepEqual(decode(tight, bytes), refusal("encoding.size"));
    atLimits.push(
      request("item", exact, bytes),
      request("prefix", exact, bytes),
      request("item", tight, bytes),
      request("prefix", tight, bytes),
    );
    if (depth > 0) {
      const shallow: Limits = { depth: depth - 1, size: bytes.length };
      assert.deepEqual(encode(shallow, value), refusal("encoding.depth"));
      assert.deepEqual(decode(shallow, bytes), refusal("encoding.depth"));
      atLimits.push(request("item", shallow, bytes));
    }
  }
  // Lean says the same of each. The long ones are where both codecs meet a
  // length and a count in four bytes.
  agree("values at their limits", atLimits);
  // Neither direction recurses: twenty thousand arrays inside each other.
  let deep: Value = [];
  for (let i = 1; i < 20000; i++) deep = [deep];
  const limits: Limits = { depth: 20000, size: 20000 };
  const bytes = encoded(deep, limits);
  assert.equal(hex(bytes), "81".repeat(19999) + "80");
  const back = decode(limits, bytes);
  assert(back.ok && hex(encoded(back.value, limits)) === hex(bytes));
  assert.deepEqual(decode({ ...limits, depth: 19999 }, bytes), refusal("encoding.depth"));
  agree("deep nesting", [
    request("item", limits, bytes),
    request("item", { ...limits, depth: 19999 }, bytes),
    request("prefix", limits, bytes),
  ]);
}

// ---------------------------------------------------------------------------
// The typed layer exists in Lean only. Rows written here in the shape of its
// example structures are read by it and come back as they went in, and a row
// that breaks one rule is refused for that rule.
{
  const rng = rngFor(2, "cbor-test");
  const context = rng.bytes(32);
  const good: Value[] = [definition(rng, 0), definition(rng, 6)];
  for (let i = 0; i < 40; i++)
    good.push(credential(rng, i % 2 ? 1344 : 32), ballotHeader(rng, context, i % 2 ? 2484 : 64));
  const answers = askLean(good.map((row) => request("row", roomy, encoded(row))));
  for (const [i, row] of good.entries())
    assert.equal(answers[i], `accept ${encoded(row).length} ${render(row)}`);
  const digest = rng.bytes(32);
  const names: Value = [["en", "Orchard"]];
  const election: Value = ["e1", names, "general", "2026-11-03", 1n, 2n, []];
  const bad: [Value, string][] = [
    [["receipt", 1n, []], "row.unknown-critical"],
    [["credential", 2n, [digest, "voter-hybrid", digest, []]], "row.unknown-critical"],
    [["ballot header", 1n, []], "encoding.token"],
    [["credential", 1n], "schema.length"],
    [[1n, 1n, []], "schema.type"],
    [["credential", "1", []], "schema.type"],
    ["credential", "schema.type"],
    [["credential", 1n, [digest, "voter-hybrid", digest]], "schema.length"],
    [["credential", 1n, [digest, "voter-hybrid", digest, [], []]], "schema.length"],
    [["credential", 1n, [digest.subarray(1), "voter-hybrid", digest, []]], "schema.length"],
    [["credential", 1n, [digest, "voter hybrid", digest, []]], "encoding.token"],
    [["credential", 1n, [digest, "voter-hybrid", "key", []]], "schema.type"],
    [["credential", 1n, [digest, "voter-hybrid", new Uint8Array(8193), []]], "schema.length"],
    [["credential", 1n, [digest, "voter-hybrid", digest, [digest, digest]]], "schema.length"],
    [["credential", 1n, [digest, "voter-hybrid", digest, 0n]], "schema.type"],
    [["definition", 1n, ["sv1", "suite", "test", election, []]], "schema.value"],
    [["definition", 1n, ["sv2", "suite", "practice", election, []]], "schema.value"],
    [
      ["definition", 1n, ["sv2", "suite", "test", ["e1", [], "general", "d", 1n, 2n, []], []]],
      "schema.length",
    ],
    [
      [
        "definition",
        1n,
        ["sv2", "suite", "test", ["e1", [["en", "a\u0007b"]], "general", "d", 1n, 2n, []], []],
      ],
      "encoding.control-char",
    ],
    [
      ["definition", 1n, ["sv2", "suite", "test", ["e1", names, "general", "d", 1n, "2", []], []]],
      "schema.type",
    ],
  ];
  const refusals = askLean(bad.map(([row]) => request("row", roomy, encoded(row))));
  for (const [i, [row, code]] of bad.entries())
    assert.equal(refusals[i], "refuse " + code, render(row));
}

// ---------------------------------------------------------------------------
// The tool on one input from its standard input, and on requests it cannot read.
function diagnostics(args: string[], input: Uint8Array | string): [number | null, string] {
  const done = spawnSync(executable, args, {
    input,
    encoding: "utf8",
    timeout: 60_000,
  });
  if (done.error) throw done.error;
  assert.equal(done.stderr, "");
  return [done.status, done.stdout];
}

// Diagnostics must require a subcommand and never dispatch the public tally verifier.
for (const args of [
  [],
  ["verify-tally"],
  ["verify-tally", "test", "00".repeat(32), "11".repeat(32)],
])
  assert.deepEqual(diagnostics(args, ""), [1, "refuse invalid-arguments\n"]);

function run(args: string[], input: Uint8Array | string): [number | null, string] {
  return diagnostics(["cbor", ...args], input);
}
{
  assert.deepEqual(run(["item", "16", "65536"], unhex("8301820203820405")), [
    0,
    "accept 8 [1, [2, 3], [4, 5]]\n",
  ]);
  assert.deepEqual(run(["prefix", "16", "65536"], unhex("0001")), [0, "accept 1 0\n"]);
  assert.deepEqual(run(["token", "16", "65536"], unhex("63737632")), [0, 'accept 4 "sv2"\n']);
  assert.deepEqual(run(["text", "16", "65536"], unhex("610a")), [
    1,
    "refuse encoding.control-char\n",
  ]);
  assert.deepEqual(run(["item", "16", "65536"], unhex("f6")), [1, "refuse encoding.major-type\n"]);
  assert.deepEqual(run(["item", "16", "65536"], ""), [1, "refuse encoding.truncated\n"]);
  // More input than the limit is refused without being read to its end.
  assert.deepEqual(run(["item", "16", "4"], new Uint8Array(4096)), [1, "refuse encoding.size\n"]);
  assert.deepEqual(run(["prefix", "16", "4"], new Uint8Array(4096)), [0, "accept 1 0\n"]);
  assert.deepEqual(run(["verse", "16", "65536"], unhex("00")), [1, "fault unknown-entry\n"]);
  for (const args of [[], ["item"], ["item", "16"], ["item", "x", "1"], ["item", "1", "-1"]])
    assert.deepEqual(run(args, unhex("00")), [1, "fault invalid-arguments\n"]);
  assert.deepEqual(
    run(["lines"], "item 16 65536 00\nitem 16 65536\nitem 16\nitem 16 65536 0G\nitem 16 65536 0\n"),
    [
      0,
      "accept 1 0\nrefuse encoding.truncated\nfault invalid-line\nfault invalid-line\nfault invalid-line\n",
    ],
  );
}

console.log(
  `The format 2 encoding agrees in Lean and TypeScript on ${vectors.length} vectors and ` +
    `${compared - vectors.length} further inputs, and the Lean typed layer reads the example rows.`,
);
