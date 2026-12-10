// Seeded cases for the comparison of the two implementations of the log. A case
// is a few requests to `safevote-diagnostics log`, each with the reply the generator expects
// where it knows one. A seed and a case number give the same case on every machine.
//
// What the generator expects is its own reading of RFC 9162 and the C2SP
// documents, written apart from tests/reference/log.ts where that is practical: text is
// judged with Node's UTF-8 check and the engine's Unicode tables, hashes and
// base64 come from node:crypto and Buffer.
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import * as log from "../reference/log.ts";
import { rngFor, type Rng } from "../fuzz/prng.ts";
import type { PssTweak } from "../fuzz/rsa.ts";
import { canonical, hex, isFields, type Reply } from "./answer.ts";
import {
  lineBy,
  platformAccepts,
  secretOf,
  shortKey,
  signatureOver,
  signerOf,
  twins,
  types,
  wirePolicy,
  wireType,
  type Party,
  type Pool,
  type Secret,
} from "./sign.ts";

/** What the generator expects of a reply: true if the reply is as expected. */
export type Expect = (reply: Reply) => boolean;

/** One request of a case. */
export interface Probe {
  /** What the request is, for a report. */
  readonly label: string;
  readonly request: unknown;
  /** The generator's own reading of the reply, where it has one. */
  readonly expect: Expect | undefined;
}

/** A case: its kind and its requests. */
export interface Case {
  readonly kind: string;
  readonly probes: readonly Probe[];
}

const encoder = new TextEncoder();
const asNumber = (value: number): string => String(value);
const asText = (value: string): string => hex(encoder.encode(value));
const hexes = (list: readonly Uint8Array[]): string[] => list.map(hex);
const done = (result: unknown): Reply => ({ ok: true, result });
const refused = (error: string): Reply => ({ ok: false, error });
const is =
  (wanted: Reply): Expect =>
  (reply) =>
    canonical(reply) === canonical(wanted);
const refuses = (code: string): Expect => is(refused(code));
const accepts =
  (flag: boolean): Expect =>
  (reply) =>
    reply.ok && isFields(reply.result) && reply.result["accept"] === flag;
const probe = (label: string, request: unknown, expect?: Expect): Probe => ({
  label,
  request,
  expect,
});
const sha256 = (...parts: readonly Uint8Array[]): Uint8Array => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const joined = (...parts: readonly (Uint8Array | string)[]): log.Bytes =>
  new Uint8Array(
    Buffer.concat(parts.map((part) => (typeof part === "string" ? encoder.encode(part) : part))),
  );
const uint64 = (value: number | bigint): Uint8Array => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(BigInt(value));
  return out;
};
const same = (a: Uint8Array, b: Uint8Array): boolean => hex(a) === hex(b);
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Base64 that is not canonical: the last digit before the padding carries bits
 * that are not zero. There is none where the bytes fill their last group.
 */
function looseBase64(bytes: Uint8Array): string | undefined {
  const text = base64(bytes);
  const padding = text.length - text.replaceAll("=", "").length;
  if (padding === 0) return undefined;
  const at = text.length - padding - 1;
  const next = alphabet.charAt(alphabet.indexOf(text.charAt(at)) + 1);
  return `${text.slice(0, at)}${next}${"=".repeat(padding)}`;
}

/** Base64 in two runs, the first of which ends in padding. */
const paddedInside = (bytes: Uint8Array, cut: number): string =>
  `${base64(bytes.subarray(0, cut))}${base64(bytes.subarray(cut))}`;

/** The Merkle tree hash of RFC 9162 §2.1.1, by the recursion of its text. */
function plainRoot(entries: readonly Uint8Array[]): Uint8Array {
  const [only] = entries;
  if (only === undefined) return sha256();
  if (entries.length === 1) return sha256(Uint8Array.of(0), only);
  let k = 1;
  while (2 * k < entries.length) k *= 2;
  return sha256(Uint8Array.of(1), plainRoot(entries.slice(0, k)), plainRoot(entries.slice(k)));
}

const words = ["alder", "birch", "cedar", "hazel", "maple", "rowan", "willow"] as const;
const word = (rng: Rng): string => `${rng.pick(words)}${rng.below(1000)}`;

// Bytes.

/** The same bytes with one bit changed, or one byte where there were none. */
function flipped(rng: Rng, bytes: Uint8Array): log.Bytes {
  const out = new Uint8Array(bytes);
  if (out.length === 0) return Uint8Array.of(rng.below(256));
  const at = rng.below(out.length);
  out[at] = (out[at] ?? 0) ^ (1 << rng.below(8));
  return out;
}

/** The same bytes one shorter or one longer. */
function resized(rng: Rng, bytes: Uint8Array): log.Bytes {
  return bytes.length > 0 && rng.chance(1, 2)
    ? new Uint8Array(bytes.subarray(0, bytes.length - 1))
    : joined(bytes, Uint8Array.of(rng.below(256)));
}

// Bytes that mean something in a note: separators, digits, padding and UTF-8 leads.
const loaded = [0x0a, 0x0a, 0x20, 0x2b, 0x3d, 0x30, 0x39, 0x00, 0x0d, 0x09, 0xe2, 0x80, 0x94, 0xff];

/** Text with one edit at the level of bytes. */
function mangled(rng: Rng, bytes: Uint8Array): log.Bytes {
  const out = [...bytes];
  const at = rng.below(out.length + 1);
  const other = rng.below(out.length + 1);
  const [low, high] = at < other ? [at, other] : [other, at];
  const byte = rng.chance(1, 2) ? rng.pick(loaded) : rng.below(256);
  const edit = rng.below(8);
  if (edit === 0 && at < out.length) out[at] = (out[at] ?? 0) ^ (1 << rng.below(8));
  else if (edit === 1) out.splice(at, 1);
  else if (edit === 2) out.splice(at, 0, byte);
  else if (edit === 3) out.splice(high, 0, ...out.slice(low, high));
  else if (edit === 4) out.splice(low, high - low);
  else if (edit === 5) out.length = at;
  else if (edit === 6 && at < out.length) out[at] = byte;
  else out.push(byte);
  return Uint8Array.from(out);
}

// Names. The generator judges a name with Node's UTF-8 check and the engine's
// own table of the White_Space property.

const space = /\p{White_Space}/u;

function isKeyName(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || !isUtf8(bytes)) return false;
  for (const character of Buffer.from(bytes).toString("utf8")) {
    const point = character.codePointAt(0) ?? 0;
    if (point < 0x20 || point === 0x2b || space.test(character)) return false;
  }
  return true;
}

const isCosignerName = (bytes: Uint8Array): boolean => bytes.length <= 255 && isKeyName(bytes);

/** A line of a note: UTF-8, not empty, no control character. */
const isLine = (bytes: Uint8Array): boolean =>
  bytes.length > 0 && isUtf8(bytes) && bytes.every((byte) => byte >= 0x20);

const plainPieces = [
  "example.com",
  "/",
  "log",
  "w1",
  ".",
  "-",
  "_",
  "2026",
  "\u00e9",
  "\u65e5\u672c",
  "\u{1f642}",
];
// Marks that look like spaces and are none: a name may hold them.
const oddPieces = ["\u200b", "\ufeff", "\u007f", "\u0080", "\u009f", "\u180e", "\u2060", "!", "="];
// Code points at the edges of what a name may hold: every one with the property
// White_Space, the controls, the plus sign, and the neighbours of each.
const edgePoints: readonly number[] = [
  0x00, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x1f, 0x20, 0x21, 0x2a, 0x2b, 0x2c, 0x7f, 0x80,
  0x84, 0x85, 0x86, 0x9f, 0xa0, 0xa1, 0x167f, 0x1680, 0x1681, 0x180e, 0x1fff, 0x2000, 0x2001,
  0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x200b, 0x2027, 0x2028,
  0x2029, 0x202a, 0x202e, 0x202f, 0x2030, 0x205e, 0x205f, 0x2060, 0x2fff, 0x3000, 0x3001, 0xfeff,
];
const edgePiece = (rng: Rng): string => String.fromCodePoint(rng.pick(edgePoints));
const brokenPieces: readonly (readonly number[])[] = [
  [0xff],
  [0x80],
  [0xc0, 0x80],
  [0xc1, 0xbf],
  [0xe0, 0x80, 0x80],
  [0xed, 0xa0, 0x80],
  [0xf0, 0x80, 0x80, 0x80],
  [0xf4, 0x90, 0x80, 0x80],
  [0xf8, 0x88, 0x80, 0x80, 0x80],
  [0xe2, 0x82],
  [0xc3],
];

/** A name: most are good, some hold one piece a name may not, some are too long. */
function nameFor(rng: Rng): log.Bytes {
  const pieces: Uint8Array[] = Array.from({ length: rng.between(1, 5) }, () =>
    encoder.encode(rng.chance(1, 8) ? rng.pick(oddPieces) : rng.pick(plainPieces)),
  );
  const roll = rng.below(40);
  const at = rng.below(pieces.length + 1);
  if (roll < 3) pieces.splice(at, 0, encoder.encode(edgePiece(rng)));
  else if (roll < 6) pieces.splice(at, 0, Uint8Array.from(rng.pick(brokenPieces)));
  else if (roll === 6) return new Uint8Array(0);
  else if (roll === 7) pieces.push(encoder.encode("x".repeat(rng.between(240, 260))));
  return joined(...pieces);
}

/** A name that is good, of ASCII alone. */
const goodName = (rng: Rng, stem: string): string => `${stem}.example/${word(rng)}`;

// Trees.

function treeSize(rng: Rng): number {
  const roll = rng.below(100);
  if (roll < 8) return rng.below(3);
  if (roll < 55) return rng.between(3, 20);
  if (roll < 80) return rng.between(21, 70);
  if (roll < 90) return rng.pick([127, 128, 129, 255, 256, 257]);
  if (roll < 98) return rng.between(258, 600);
  return rng.between(1000, 1100);
}

function entriesFor(rng: Rng, count: number, longest = 3000): log.Bytes[] {
  const length = (): number => {
    if (rng.chance(1, 10)) return 0;
    return rng.chance(1, 30) ? rng.between(100, longest) : rng.between(1, 24);
  };
  // Some logs repeat an entry, so that equal hashes sit side by side.
  const style = rng.below(10);
  const pair = [rng.bytes(length()), rng.bytes(length())];
  if (style === 0) return Array.from({ length: count }, () => pair[0] ?? new Uint8Array(0));
  if (style === 1) return Array.from({ length: count }, () => rng.pick(pair));
  return Array.from({ length: count }, () => rng.bytes(length()));
}

interface Inclusion {
  readonly index: number;
  readonly size: number;
  readonly leaf: Uint8Array;
  readonly proof: readonly Uint8Array[];
  readonly root: Uint8Array;
}

const inclusionRequest = (claim: Inclusion): unknown => [
  "inclusion-verify",
  asNumber(claim.index),
  asNumber(claim.size),
  hex(claim.leaf),
  hexes(claim.proof),
  hex(claim.root),
];

/**
 * An inclusion claim with one thing changed. With the index and the size kept,
 * a changed leaf, root or proof can only verify through a collision.
 */
function brokenInclusion(rng: Rng, honest: Inclusion): Probe {
  const { index, size, proof } = honest;
  const at = proof.length > 0 ? rng.below(proof.length) : 0;
  const never = accepts(false);
  const made = (what: string, claim: Inclusion, expect?: Expect): Probe =>
    probe(`inclusion-verify with ${what}`, inclusionRequest(claim), expect);
  const options: (() => Probe)[] = [
    () => made("a changed leaf", { ...honest, leaf: flipped(rng, honest.leaf) }, never),
    () => made("a changed root", { ...honest, root: flipped(rng, honest.root) }, never),
    () => made("a leaf of another length", { ...honest, leaf: resized(rng, honest.leaf) }, never),
    () => made("a root of another length", { ...honest, root: resized(rng, honest.root) }, never),
    () =>
      made(
        "one more proof element",
        { ...honest, proof: proof.toSpliced(rng.below(proof.length + 1), 0, rng.bytes(32)) },
        never,
      ),
    () => {
      const moved = rng.pick([index + 1, Math.max(index - 1, 0), size, size + rng.below(5)]);
      return made("another index", { ...honest, index: moved }, moved >= size ? never : undefined);
    },
    () => {
      const other = rng.pick([size - 1, size + 1, 0, 2 * size, log.maxNumber]);
      return made("another size", { ...honest, size: other }, other <= index ? never : undefined);
    },
  ];
  const element = proof[at];
  if (element !== undefined)
    options.push(
      () =>
        made(
          "a changed proof element",
          { ...honest, proof: proof.with(at, flipped(rng, element)) },
          never,
        ),
      () =>
        made(
          "a proof element of another length",
          { ...honest, proof: proof.with(at, resized(rng, element)) },
          never,
        ),
      () => made("a proof element missing", { ...honest, proof: proof.toSpliced(at, 1) }, never),
    );
  const next = proof[at + 1];
  if (element !== undefined && next !== undefined)
    options.push(() =>
      made(
        "two proof elements exchanged",
        { ...honest, proof: proof.with(at, next).with(at + 1, element) },
        same(element, next) ? undefined : never,
      ),
    );
  return rng.pick(options)();
}

interface Consistency {
  readonly first: number;
  readonly second: number;
  readonly firstRoot: Uint8Array;
  readonly secondRoot: Uint8Array;
  readonly proof: readonly Uint8Array[];
}

const consistencyRequest = (claim: Consistency): unknown => [
  "consistency-verify",
  asNumber(claim.first),
  asNumber(claim.second),
  hex(claim.firstRoot),
  hex(claim.secondRoot),
  hexes(claim.proof),
];

/**
 * A consistency claim with one thing changed. With both sizes kept, a changed
 * root or proof can only verify through a collision, with one exception: the
 * empty tree is a prefix of every tree, whatever the root of the later one.
 */
function brokenConsistency(rng: Rng, honest: Consistency): Probe {
  const { first, second, proof } = honest;
  const at = proof.length > 0 ? rng.below(proof.length) : 0;
  const never = accepts(false);
  const made = (what: string, claim: Consistency, expect?: Expect): Probe =>
    probe(`consistency-verify with ${what}`, consistencyRequest(claim), expect);
  const options: (() => Probe)[] = [
    () =>
      made("a changed first root", { ...honest, firstRoot: flipped(rng, honest.firstRoot) }, never),
    () =>
      made(
        "a changed second root",
        { ...honest, secondRoot: flipped(rng, honest.secondRoot) },
        first > 0 || second === 0 ? never : accepts(true),
      ),
    () =>
      made(
        "a first root of another length",
        { ...honest, firstRoot: resized(rng, honest.firstRoot) },
        never,
      ),
    () =>
      made(
        "a second root of another length",
        { ...honest, secondRoot: resized(rng, honest.secondRoot) },
        never,
      ),
    () =>
      made(
        "one more proof element",
        { ...honest, proof: proof.toSpliced(rng.below(proof.length + 1), 0, rng.bytes(32)) },
        never,
      ),
    () => {
      const moved = rng.pick([first + 1, Math.max(first - 1, 0), second + 1, 0]);
      return made(
        "another first size",
        { ...honest, first: moved },
        moved > second ? never : undefined,
      );
    },
    () => {
      const other = rng.pick([second + 1, Math.max(second - 1, 0), 2 * second, log.maxNumber]);
      return made(
        "another second size",
        { ...honest, second: other },
        other < first ? never : undefined,
      );
    },
  ];
  const element = proof[at];
  if (element !== undefined)
    options.push(
      () =>
        made(
          "a changed proof element",
          { ...honest, proof: proof.with(at, flipped(rng, element)) },
          never,
        ),
      () =>
        made(
          "a proof element of another length",
          { ...honest, proof: proof.with(at, resized(rng, element)) },
          never,
        ),
      () => made("a proof element missing", { ...honest, proof: proof.toSpliced(at, 1) }, never),
    );
  const next = proof[at + 1];
  if (element !== undefined && next !== undefined)
    options.push(() =>
      made(
        "two proof elements exchanged",
        { ...honest, proof: proof.with(at, next).with(at + 1, element) },
        same(element, next) ? undefined : never,
      ),
    );
  return rng.pick(options)();
}

/** A tree: its hash, an inclusion proof and a consistency proof, made, checked and broken. */
function treeCase(rng: Rng): Probe[] {
  const entries = entriesFor(rng, treeSize(rng));
  // Some entries are long: their hash runs over many blocks, up to the longest entry there is.
  if (entries.length > 0 && rng.chance(1, 8))
    entries[rng.below(entries.length)] = rng.bytes(rng.pick([8191, 8192, 8193, 20000, 65535]));
  const size = entries.length;
  const all = hexes(entries);
  const built = log.build(entries);
  const probes = [probe("mth", ["mth", all], is(done(hex(plainRoot(entries)))))];
  // An entry of a log is at most 65,535 bytes. The tree hash itself has no such limit.
  if (rng.chance(1, 16)) {
    const long = [...entries.slice(0, 3), rng.bytes(65536)];
    probes.push(
      probe("mth with an entry too long", ["mth", hexes(long)], is(done(hex(plainRoot(long))))),
      probe(
        "inclusion-proof with an entry too long",
        ["inclusion-proof", "0", hexes(long)],
        refuses("row.oversize"),
      ),
      probe(
        "consistency-proof with an entry too long",
        ["consistency-proof", "1", hexes(long)],
        refuses("row.oversize"),
      ),
    );
  }
  const beyond = size + rng.below(3);
  probes.push(
    probe(
      "inclusion-proof beyond the tree",
      ["inclusion-proof", asNumber(beyond), all],
      refuses("argument"),
    ),
  );
  const index = rng.below(Math.max(size, 1));
  const entry = entries[index];
  if (entry !== undefined) {
    const proof = log.inclusionFrom(built.hashes, index, size);
    const honest = { index, size, leaf: log.leafHash(entry), proof, root: log.treeHash(entries) };
    probes.push(
      probe("inclusion-proof", ["inclusion-proof", asNumber(index), all], is(done(hexes(proof)))),
      probe(
        "inclusion-verify",
        inclusionRequest(honest),
        is(done({ accept: true, root: hex(honest.root) })),
      ),
    );
    for (let i = rng.between(1, 3); i > 0; i--) probes.push(brokenInclusion(rng, honest));
  }
  const first = rng.between(0, size);
  const proof = log.consistencyFrom(built.hashes, first, size);
  const honest = {
    first,
    second: size,
    firstRoot: log.treeHash(entries.slice(0, first)),
    secondRoot: log.treeHash(entries),
    proof,
  };
  const roots = first === 0 ? null : [hex(honest.firstRoot), hex(honest.secondRoot)];
  probes.push(
    probe("consistency-proof", ["consistency-proof", asNumber(first), all], is(done(hexes(proof)))),
    probe(
      "consistency-proof beyond the tree",
      ["consistency-proof", asNumber(size + 1 + rng.below(3)), all],
      refuses("argument"),
    ),
    probe("consistency-verify", consistencyRequest(honest), is(done({ accept: true, roots }))),
  );
  for (let i = rng.between(1, 3); i > 0; i--) probes.push(brokenConsistency(rng, honest));
  return probes;
}

// Tiles.

const sent = (tiles: readonly log.Tile[]): unknown[] =>
  tiles.map((tile) => [asNumber(tile.level), asNumber(tile.index), hex(tile.hashes)]);

/**
 * The tiles of a log at the places given. A log that has grown serves a wider
 * tile at the place of a partial one. `exact` cuts each to the width asked for.
 */
function tilesAt(
  built: log.Built,
  wanted: readonly log.TileCoordinate[],
  exact: boolean,
): log.Tile[] {
  return wanted.map(({ level, index, width }) => {
    const tile = built.tiles.find((made) => made.level === level && made.index === index);
    if (tile === undefined) throw Error("no-such-tile");
    return exact ? { ...tile, hashes: tile.hashes.slice(0, 32 * width) } : tile;
  });
}

const proofOf = (reply: Reply): Uint8Array[] | undefined =>
  reply.ok && Array.isArray(reply.result)
    ? reply.result.map((item) => Buffer.from(typeof item === "string" ? item : "", "hex"))
    : undefined;

/** A request over a set of tiles with the set damaged. */
function brokenTiles(
  rng: Rng,
  label: string,
  request: (tiles: unknown[]) => unknown,
  tiles: readonly log.Tile[],
  honest: Expect,
): Probe {
  const at = rng.below(Math.max(tiles.length, 1));
  const tile = tiles[at];
  const missing = refuses("log.tile");
  const made = (what: string, changed: readonly log.Tile[], expect?: Expect): Probe =>
    probe(`${label} with ${what}`, request(sent(changed)), expect);
  if (tile === undefined) return made("no tiles", [], honest);
  const cut = rng.below(tile.hashes.length / 32);
  const options: (() => Probe)[] = [
    () => made("a tile missing", tiles.toSpliced(at, 1), missing),
    () => made("an empty tile", tiles.with(at, { ...tile, hashes: new Uint8Array(0) }), missing),
    () =>
      made(
        "a tile that is not whole hashes",
        tiles.with(at, { ...tile, hashes: resized(rng, tile.hashes) }),
        missing,
      ),
    () =>
      made(
        "a tile of 257 hashes",
        tiles.with(at, {
          ...tile,
          hashes: joined(tile.hashes, rng.bytes(8224 - tile.hashes.length)),
        }),
        missing,
      ),
    () =>
      made("a tile at another level", tiles.with(at, { ...tile, level: tile.level + 1 }), missing),
    () =>
      made("a tile at another index", tiles.with(at, { ...tile, index: tile.index + 1 }), missing),
    () =>
      made("a narrower tile", tiles.with(at, { ...tile, hashes: tile.hashes.slice(0, 32 * cut) })),
    () => made("a changed tile", tiles.with(at, { ...tile, hashes: flipped(rng, tile.hashes) })),
    () => made("the tiles in another order", rng.shuffled(tiles), honest),
    () =>
      made(
        "a narrower copy of a tile before it",
        tiles.toSpliced(at, 0, { ...tile, hashes: tile.hashes.slice(0, 32 * Math.max(cut, 1)) }),
        honest,
      ),
  ];
  return rng.pick(options)();
}

function tilesSize(rng: Rng): number {
  const roll = rng.below(100);
  if (roll < 5) return rng.below(3);
  if (roll < 30) return rng.between(3, 60);
  if (roll < 55) return rng.pick([255, 256, 257, 511, 512, 513, 767, 768]);
  return rng.between(258, 900);
}

/** A log as tiles: where they are, what they hold, and roots and proofs from them. */
function tilesCase(rng: Rng): Probe[] {
  const entries = entriesFor(rng, tilesSize(rng), 300);
  const size = entries.length;
  const all = hexes(entries);
  const built = log.build(entries);
  const probes = [
    probe(
      "tiles-of",
      ["tiles-of", asNumber(size)],
      is(
        done(
          built.tiles.map((tile) =>
            [tile.level, tile.index, tile.hashes.length / 32].map(asNumber),
          ),
        ),
      ),
    ),
    probe(
      "tiles-root beyond the tiles",
      ["tiles-root", asNumber(size + 1 + rng.below(300)), sent(built.tiles)],
      refuses("log.tile"),
    ),
  ];
  const tile = built.tiles[rng.below(Math.max(built.tiles.length, 1))];
  if (tile !== undefined)
    probes.push(
      probe(
        "tile",
        ["tile", asNumber(tile.level), asNumber(tile.index), all],
        is(done(hex(tile.hashes))),
      ),
    );
  const absent = rng.pick([
    [0, Math.ceil(size / 256)],
    [1, Math.ceil(size / 65536)],
    [2 + rng.below(70), 0],
  ]);
  probes.push(
    probe("tile the tree lacks", ["tile", ...absent.map(asNumber), all], refuses("argument")),
  );
  const bundle = built.bundles[rng.below(Math.max(built.bundles.length, 1))];
  if (bundle !== undefined)
    probes.push(
      probe(
        "bundle-read of a bundle of the log",
        ["bundle-read", hex(bundle.data)],
        is(done(all.slice(256 * bundle.index, 256 * bundle.index + bundle.width))),
      ),
    );
  // An earlier size of the same log is read from the same tiles.
  const exact = rng.chance(1, 2);
  const second = rng.chance(1, 3) ? size : rng.between(0, size);
  const first = rng.between(0, second);
  const secondRoot = log.treeHash(entries.slice(0, second));
  const firstRoot = log.treeHash(entries.slice(0, first));
  const forRoot = tilesAt(built, log.tilesForRoot(second), exact);
  const rootRequest = (tiles: unknown[]): unknown => ["tiles-root", asNumber(second), tiles];
  const rootReply = is(done(hex(secondRoot)));
  probes.push(
    probe("tiles-root", rootRequest(sent(forRoot)), rootReply),
    brokenTiles(rng, "tiles-root", rootRequest, forRoot, rootReply),
    probe("tiles-root from every tile", rootRequest(sent(built.tiles)), rootReply),
  );
  const index = rng.below(Math.max(second, 1));
  const entry = entries[index];
  if (entry !== undefined && index < second) {
    const forInclusion = tilesAt(built, log.tilesForInclusion(index, second), exact);
    const request = (tiles: unknown[]): unknown => [
      "tiles-inclusion",
      asNumber(index),
      asNumber(second),
      tiles,
    ];
    const verifies: Expect = (reply) => {
      const proof = proofOf(reply);
      return (
        proof !== undefined &&
        log.verifyInclusion(index, second, log.leafHash(entry), proof, secondRoot)
      );
    };
    probes.push(
      probe("tiles-inclusion", request(sent(forInclusion)), verifies),
      brokenTiles(rng, "tiles-inclusion", request, forInclusion, verifies),
    );
  }
  probes.push(
    probe(
      "tiles-inclusion beyond the size",
      ["tiles-inclusion", asNumber(second + rng.below(3)), asNumber(second), sent(forRoot)],
      refuses("argument"),
    ),
  );
  const forConsistency = tilesAt(built, log.tilesForConsistency(first, second), exact);
  const request = (tiles: unknown[]): unknown => [
    "tiles-consistency",
    asNumber(first),
    asNumber(second),
    tiles,
  ];
  const verifies: Expect = (reply) => {
    const proof = proofOf(reply);
    return (
      proof !== undefined && log.verifyConsistency(first, second, firstRoot, secondRoot, proof)
    );
  };
  probes.push(
    probe("tiles-consistency", request(sent(forConsistency)), verifies),
    brokenTiles(rng, "tiles-consistency", request, forConsistency, verifies),
    probe(
      "tiles-consistency with the sizes exchanged",
      ["tiles-consistency", asNumber(second + 1), asNumber(second), sent(forConsistency)],
      refuses("argument"),
    ),
  );
  return probes;
}

// Entry bundles.

function bundleCase(rng: Rng): Probe[] {
  const count = rng.weighted([rng.between(1, 6), 255, 256, 257, 0], (value) =>
    value > 0 && value < 255 ? 12 : 1,
  );
  const length = (): number =>
    rng.weighted([rng.below(20), 0, 300, 65535, 65536], (value) =>
      value > 60000 ? (count < 8 ? 2 : 0) : value === 300 ? 2 : 20,
    );
  const entries = Array.from({ length: count }, () => rng.bytes(length()));
  // More entries than a bundle holds and one of them too long: the entry is refused first.
  if (count === 257 && rng.chance(1, 2)) entries[rng.below(count)] = rng.bytes(65536);
  const all = hexes(entries);
  const data = joined(
    ...entries.flatMap((entry) => [Uint8Array.of(entry.length >> 8, entry.length & 255), entry]),
  );
  // Two bytes cannot give the length of an entry that is too long: such bytes are no bundle.
  const oversize = entries.some((entry) => entry.length > 65535);
  const printable = count >= 1 && count <= 256;
  const unless = (expect: Expect): Expect | undefined => (oversize ? undefined : expect);
  let printed = printable ? is(done(hex(data))) : refuses("argument");
  if (oversize) printed = refuses("row.oversize");
  return [
    probe("bundle-print", ["bundle-print", all], printed),
    probe(
      "bundle-read",
      ["bundle-read", hex(data)],
      unless(printable ? is(done(all)) : refuses("log.tile")),
    ),
    probe(
      "bundle-read of a bundle cut short",
      ["bundle-read", hex(data.slice(0, -1))],
      unless(refuses("log.tile")),
    ),
    probe(
      "bundle-read of a bundle with a byte after it",
      ["bundle-read", hex(joined(data, Uint8Array.of(rng.below(256))))],
      unless(refuses("log.tile")),
    ),
    probe("bundle-read of changed bytes", ["bundle-read", hex(mangled(rng, data))]),
  ];
}

// Paths.

function groupsOf(index: number): string {
  const digits = String(index);
  const padded = digits.padStart(Math.ceil(digits.length / 3) * 3, "0");
  const groups = padded.match(/.{3}/g) ?? [];
  return groups.map((group, i) => (i + 1 < groups.length ? `x${group}` : group)).join("/");
}

function pathsCase(rng: Rng): Probe[] {
  const level = rng.pick([0, 1, 2, 5, 63, 64, 100, rng.below(64), log.maxNumber]);
  const index = rng.pick([
    0,
    1,
    999,
    1000,
    1234067,
    999999,
    1000000,
    rng.below(1000000),
    rng.below(2 ** 32) * rng.below(2 ** 21),
    log.maxNumber,
  ]);
  const width = rng.pick([0, 1, 2, 255, 256, 257, 1000, rng.between(1, 256)]);
  const suffix = width === 256 ? "" : `.p/${width}`;
  const widthOK = width >= 1 && width <= 256;
  const size = rng.pick([0, 1, 255, 256, 257, 65536, 70000, rng.below(300000)]);
  let tiles = 0;
  for (let hashes = size; hashes > 0; hashes = Math.floor(hashes / 256))
    tiles += Math.ceil(hashes / 256);
  return [
    probe(
      "tile-path",
      ["tile-path", asNumber(level), asNumber(index), asNumber(width)],
      level <= 63 && widthOK
        ? is(done(`tile/${level}/${groupsOf(index)}${suffix}`))
        : refuses("argument"),
    ),
    probe(
      "entries-path",
      ["entries-path", asNumber(index), asNumber(width)],
      widthOK ? is(done(`tile/entries/${groupsOf(index)}${suffix}`)) : refuses("argument"),
    ),
    probe(
      "tiles-of",
      ["tiles-of", asNumber(size)],
      (reply) => reply.ok && Array.isArray(reply.result) && reply.result.length === tiles,
    ),
    probe(
      "tiles-of a tree with too many tiles",
      ["tiles-of", asNumber(268435457 + rng.below(2 ** 32))],
      refuses("request-limit"),
    ),
  ];
}

// Checkpoints.

interface Parts {
  readonly origin: Uint8Array;
  readonly size: number;
  readonly root: Uint8Array;
  readonly extensions: readonly Uint8Array[];
}

const sizes = [0, 1, 2, 255, 256, 20852163, 2 ** 32, 2 ** 32 + 1, log.maxNumber - 1, log.maxNumber];

const checkpointText = (parts: Parts): log.Bytes =>
  joined(
    parts.origin,
    `\n${parts.size}\n${base64(parts.root)}\n`,
    ...parts.extensions.flatMap((line) => [line, "\n"]),
  );

const checkpointJson = (parts: Parts): unknown => ({
  origin: hex(parts.origin),
  size: asNumber(parts.size),
  root: hex(parts.root),
  extensions: hexes(parts.extensions),
});

const partsOK = (parts: Parts): boolean =>
  isCosignerName(parts.origin) && parts.root.length === 32 && parts.extensions.every(isLine);

/**
 * Whether the text of these parts is the text of a checkpoint: true if the parts
 * are good, false if a reader must refuse it, and undefined where an extension
 * line holds a newline, so that the text reads as a checkpoint of other parts.
 */
function readable(parts: Parts): boolean | undefined {
  if (partsOK(parts)) return true;
  return parts.extensions.some((line) => line.includes(0x0a)) ? undefined : false;
}

/** The parts of a checkpoint that reads back. */
function goodParts(rng: Rng, origin: string): Parts {
  return {
    origin: encoder.encode(origin),
    size: rng.chance(1, 4) ? rng.pick(sizes) : rng.below(100000),
    root: rng.bytes(32),
    extensions: Array.from({ length: rng.chance(1, 4) ? rng.between(1, 3) : 0 }, () =>
      encoder.encode(`${word(rng)} ${word(rng)}`),
    ),
  };
}

/** The parts of a checkpoint, some of which a checkpoint may not have. */
function anyParts(rng: Rng): Parts {
  const good = goodParts(rng, goodName(rng, "log"));
  const roll = rng.below(12);
  if (roll === 0) return { ...good, origin: nameFor(rng) };
  if (roll === 1) return { ...good, root: resized(rng, good.root) };
  if (roll === 2) return { ...good, root: new Uint8Array(0) };
  if (roll === 3)
    return {
      ...good,
      extensions: [
        ...good.extensions,
        rng.pick([
          new Uint8Array(0),
          encoder.encode("a\nb"),
          nameFor(rng),
          Uint8Array.of(0x41, 0x0d),
        ]),
      ],
    };
  return good;
}

/** The text of a checkpoint with one change that a reader must refuse. */
function refusedText(rng: Rng, parts: Parts): [what: string, text: log.Bytes] {
  const text = checkpointText(parts);
  const root = base64(parts.root);
  const lines = (size: string, hash: string): log.Bytes =>
    joined(
      parts.origin,
      `\n${size}\n${hash}\n`,
      ...parts.extensions.flatMap((line) => [line, "\n"]),
    );
  // The last digit of the 43 carries two bits that must be zero.
  const loose = looseBase64(parts.root);
  const options: [string, log.Bytes][] = [
    ["no final newline", text.slice(0, -1)],
    ["an empty last line", joined(text, "\n")],
    ["a size with a leading zero", lines(`0${parts.size}`, root)],
    ["a size above the limit", lines("9007199254740992", root)],
    ["a size of 17 digits", lines("10000000000000000", root)],
    ["a size with a sign", lines(`+${parts.size}`, root)],
    ["a negative size", lines(`-${parts.size}`, root)],
    ["an empty size", lines("", root)],
    ["a size in hexadecimal", lines(`0x${parts.size.toString(16)}`, root)],
    ["a root without padding", lines(String(parts.size), root.slice(0, 43))],
    ["a root in the URL alphabet", lines(String(parts.size), `-_${root.slice(2)}`)],
    // Two bytes with their padding, then the other thirty: 44 digits as a root has.
    ["a root with padding inside", lines(String(parts.size), paddedInside(parts.root, 2))],
    ["a root of 31 bytes", lines(String(parts.size), base64(parts.root.subarray(1)))],
    ["a root of 33 bytes", lines(String(parts.size), base64(joined(parts.root, "x")))],
    ["carriage returns", joined(parts.origin, `\r\n${parts.size}\r\n${root}\r\n`)],
    ["two lines", joined(parts.origin, `\n${parts.size}\n`)],
    ["a space in the origin", joined("a ", text)],
    ["a plus sign in the origin", joined("a+", text)],
    ["an empty origin", text.slice(parts.origin.length)],
    ["an origin of 256 bytes", joined("x".repeat(256 - parts.origin.length), text)],
    ["bytes that are not UTF-8", joined(Uint8Array.from(rng.pick(brokenPieces)), text)],
    ["no bytes", new Uint8Array(0)],
  ];
  if (loose !== undefined)
    options.push(["a root that is not canonical base64", lines(String(parts.size), loose)]);
  return rng.pick(options);
}

function checkpointCase(rng: Rng): Probe[] {
  const parts = anyParts(rng);
  const text = checkpointText(parts);
  const valid = partsOK(parts);
  const read = readable(parts);
  const good = valid ? parts : goodParts(rng, goodName(rng, "log"));
  const [what, bad] = refusedText(rng, good);
  return [
    probe(
      "checkpoint-print",
      [
        "checkpoint-print",
        hex(parts.origin),
        asNumber(parts.size),
        hex(parts.root),
        hexes(parts.extensions),
      ],
      valid ? is(done(hex(text))) : refuses("argument"),
    ),
    probe(
      "checkpoint-read",
      ["checkpoint-read", hex(text)],
      valid
        ? is(done(checkpointJson(parts)))
        : read === false
          ? refuses("log.checkpoint")
          : undefined,
    ),
    probe(`checkpoint-read with ${what}`, ["checkpoint-read", hex(bad)], refuses("log.checkpoint")),
    probe("checkpoint-read of changed text", ["checkpoint-read", hex(mangled(rng, text))]),
    probe("checkpoint-read of text changed twice", [
      "checkpoint-read",
      hex(mangled(rng, mangled(rng, text))),
    ]),
  ];
}

// Signed notes.

interface RawLine {
  readonly name: Uint8Array;
  readonly id: Uint8Array;
  readonly signature: Uint8Array;
}

const rawLine = (line: RawLine): log.Bytes =>
  joined("— ", line.name, ` ${base64(joined(line.id, line.signature))}\n`);
const noteBytes = (text: Uint8Array, lines: readonly RawLine[]): log.Bytes =>
  joined(text, "\n", ...lines.map(rawLine));
const wireLines = (lines: readonly RawLine[]): unknown[] =>
  lines.map((line) => [hex(line.name), hex(line.id), hex(line.signature)]);
const lineOK = (line: RawLine): boolean =>
  isKeyName(line.name) && line.id.length === 4 && line.signature.length >= 1;
/** The text of a note: UTF-8 that ends in a newline, with no other control character. */
const textOK = (text: Uint8Array): boolean =>
  text.at(-1) === 0x0a && isUtf8(text) && text.every((byte) => byte >= 0x20 || byte === 0x0a);

function lineFor(rng: Rng): RawLine {
  const roll = rng.below(20);
  return {
    name: roll === 0 ? nameFor(rng) : encoder.encode(goodName(rng, rng.pick(["log", "witness"]))),
    id: rng.bytes(roll === 1 ? rng.pick([0, 3, 5]) : 4),
    signature: rng.bytes(roll === 2 ? 0 : rng.pick([1, 2, 3, 64, 72, 256, rng.between(1, 300)])),
  };
}

/** A note with one change that a reader must refuse. */
function refusedNote(
  rng: Rng,
  text: Uint8Array,
  lines: readonly RawLine[],
): [what: string, note: log.Bytes] {
  const note = noteBytes(text, lines);
  const [line] = lines;
  if (line === undefined) return ["no signature lines", note];
  const blob = base64(joined(line.id, line.signature));
  const row = (content: Uint8Array | string): log.Bytes => joined(text, "\n", content, "\n");
  const options: [string, log.Bytes][] = [
    ["no final newline", note.slice(0, -1)],
    ["an empty line after the signatures", joined(note, "\n")],
    ["a hyphen for the dash", row(joined("- ", line.name, ` ${blob}`))],
    ["no space after the dash", row(joined("—", line.name, ` ${blob}`))],
    ["no space after the name", row(joined("— ", line.name, blob))],
    ["two spaces after the name", row(joined("— ", line.name, `  ${blob}`))],
    ["a space after the signature", row(joined("— ", line.name, ` ${blob} `))],
    ["a signature of four bytes", row(joined("— ", line.name, ` ${base64(line.id)}`))],
    ["a signature that is not base64", row(joined("— ", line.name, ` ${blob.slice(0, -1)}`))],
    ["a plus sign in a name", row(joined("— a+", line.name, ` ${blob}`))],
    ["carriage returns", row(joined("— ", line.name, ` ${blob}\r`))],
    ["a line that is not a signature", joined(note, "extra\n")],
    [
      "101 signature lines",
      joined(text, "\n", ...Array.from({ length: 101 }, () => rawLine(line))),
    ],
    ["bytes that are not UTF-8", joined(Uint8Array.from(rng.pick(brokenPieces)), note)],
    ["a tab in the text", joined("a\tb\n", note)],
    ["no bytes", new Uint8Array(0)],
  ];
  if (!hex(text).includes("0a0a"))
    options.push(["no empty line", joined(text, ...lines.map(rawLine))]);
  const bytes = joined(line.id, line.signature);
  const loose = looseBase64(bytes);
  if (loose !== undefined)
    options.push([
      "a signature that is not canonical base64",
      row(joined("— ", line.name, ` ${loose}`)),
    ]);
  // Padding belongs at the end alone: here it also ends the key ID, or the byte after it.
  const cut = bytes.length > 5 && rng.chance(1, 2) ? 5 : 4;
  options.push([
    "padding inside a signature",
    row(joined("— ", line.name, ` ${paddedInside(bytes, cut)}`)),
  ]);
  return rng.pick(options);
}

function noteCase(rng: Rng): Probe[] {
  const style = rng.below(10);
  let text: log.Bytes = checkpointText(goodParts(rng, goodName(rng, "log")));
  if (style === 0) text = joined(`${word(rng)}\n\n${word(rng)}\n`);
  if (style === 1) text = joined(word(rng));
  if (style === 2) text = joined("\n");
  if (style === 3) text = mangled(rng, text);
  const count = rng.weighted([rng.between(1, 4), 100, 0], (value) =>
    value === 100 ? 1 : value === 0 ? 2 : 30,
  );
  const lines = Array.from({ length: count }, () => lineFor(rng));
  const note = noteBytes(text, lines);
  const valid = textOK(text) && count >= 1 && lines.every(lineOK);
  const goodText = textOK(text) ? text : checkpointText(goodParts(rng, goodName(rng, "log")));
  const goodLines = lines.filter(lineOK);
  const [what, bad] = refusedNote(rng, goodText, goodLines);
  const reply = done({ text: hex(text), lines: wireLines(lines) });
  return [
    probe(
      "note-print",
      ["note-print", hex(text), wireLines(lines)],
      valid ? is(done(hex(note))) : refuses("argument"),
    ),
    probe("note-read", ["note-read", hex(note)], valid ? is(reply) : undefined),
    probe(
      `note-read with ${what}`,
      ["note-read", hex(bad)],
      goodLines.length > 0 ? refuses("log.checkpoint") : undefined,
    ),
    probe("note-read of a changed note", ["note-read", hex(mangled(rng, note))]),
    probe("note-read of a note changed twice", [
      "note-read",
      hex(mangled(rng, mangled(rng, note))),
    ]),
  ];
}

// Keys.

const keyTypes: readonly log.SignatureType[] = [
  types.note,
  types.cosignature,
  types.subtree,
  types.hybridCosignature,
  types.mixed,
  ...log.assignedTypes,
];
const sizeOfKey = (type: log.SignatureType): number =>
  type.parts.reduce((total, part) => total + part.keyBytes, 0);
const typeForms: readonly log.MessageForm[] = ["note", "cosignature/v1", "subtree/v1"];
const schemeNames: readonly string[] = ["rsa2048-pss-sha256", "ed25519", "ml-dsa-44"];

/** The identifier of a type the signed-note document assigns no byte to. */
function typeCase(rng: Rng): Probe {
  const form = rng.pick(typeForms);
  const names = Array.from({ length: rng.between(0, 3) }, () => rng.pick(schemeNames));
  if (rng.chance(1, 8)) {
    const unknown = rng.pick(["ed448", "", "Ed25519", "ml-dsa-44+ed25519", "rsa2048-pss-sha256 "]);
    return probe(
      "type-id of a scheme that does not exist",
      ["type-id", form, [...names, unknown]],
      refuses("invalid-wire"),
    );
  }
  const label = `SafeVote/note-1/${form}/${names.join("+")}`;
  const id = joined(Uint8Array.of(0xff), label, Uint8Array.of(0));
  return probe("type-id", ["type-id", form, names], is(done(hex(id))));
}

function keysCase(rng: Rng): Probe[] {
  const known = keyTypes.map(wireType);
  const type = rng.pick(keyTypes);
  const name = rng.chance(1, 4) ? nameFor(rng) : encoder.encode(goodName(rng, "witness"));
  const fits = !rng.chance(1, 6);
  const material = rng.bytes(fits ? sizeOfKey(type) : sizeOfKey(type) + rng.pick([-1, 1]));
  const id = sha256(name, Uint8Array.of(0x0a), type.id, material).subarray(0, 4);
  const spelled = (digits: string, blob: Uint8Array): log.Bytes =>
    joined(name, `+${digits}+${base64(blob)}`);
  const vkey = spelled(hex(id), joined(type.id, material));
  const named = isKeyName(name);
  const valid = named && fits;
  const reply = done({ name: hex(name), type: hex(type.id), material: hex(material) });
  const digit = rng.below(8);
  const other = hex(id).charAt(digit) === "0" ? "1" : "0";
  const misspelled = hex(id).slice(0, digit) + other + hex(id).slice(digit + 1);
  const options: [string, log.Bytes][] = [
    ["another key ID", spelled(misspelled, joined(type.id, material))],
    ["another key", spelled(hex(id), joined(type.id, flipped(rng, material)))],
    ["a key ID of seven digits", spelled(hex(id).slice(1), joined(type.id, material))],
    ["a longer key", spelled(hex(id), joined(type.id, material, "x"))],
    ["a type it does not know", spelled(hex(id), joined(Uint8Array.of(0x02), material))],
    ["no key", joined(name, `+${hex(id)}`)],
    ["a newline after it", joined(vkey, "\n")],
    ["a space in the name", joined("a ", vkey)],
    ["no bytes", new Uint8Array(0)],
  ];
  const [what, bad] = rng.pick(options);
  const request = (operation: string): unknown => [
    operation,
    ...(operation === "key-id" ? [hex(name), known] : [known, hex(name)]),
    hex(type.id),
    hex(material),
  ];
  const edge = joined(rng.chance(1, 2) ? "a" : "", edgePiece(rng), rng.chance(1, 2) ? "b" : "");
  const edgeId = sha256(edge, Uint8Array.of(0x0a), type.id, material).subarray(0, 4);
  return [
    probe(
      "key-id for a name at the edge of what a name may hold",
      ["key-id", hex(edge), known, hex(type.id), hex(material)],
      isKeyName(edge) ? is(done(hex(edgeId))) : refuses("argument"),
    ),
    probe("key-id", request("key-id"), named ? is(done(hex(id))) : refuses("argument")),
    probe("vkey-print", request("vkey-print"), valid ? is(done(hex(vkey))) : refuses("argument")),
    probe("vkey-read", ["vkey-read", known, hex(vkey)], valid ? is(reply) : refuses("argument")),
    probe(`vkey-read with ${what}`, ["vkey-read", known, hex(bad)], refuses("argument")),
    probe("vkey-read of a changed key", ["vkey-read", known, hex(mangled(rng, vkey))]),
    probe(
      "key-id for a type the request does not list",
      ["key-id", hex(name), known.slice(0, 2), hex(types.subtree.id), hex(material)],
      refuses("invalid-wire"),
    ),
    typeCase(rng),
  ];
}

// Messages.

const times = [0, 1, 1679315147, 2 ** 32 - 1, 2 ** 32, log.maxNumber];

function messageOf(
  form: log.MessageForm,
  name: Uint8Array,
  time: number | bigint,
  parts: Parts,
): log.Bytes {
  const text = checkpointText(parts);
  if (form === "note") return text;
  if (form === "cosignature/v1") return joined(`cosignature/v1\ntime ${time}\n`, text);
  return joined(
    "subtree/v1\n\0",
    Uint8Array.of(name.length),
    name,
    uint64(time),
    Uint8Array.of(parts.origin.length),
    parts.origin,
    uint64(0),
    uint64(parts.size),
    parts.root,
  );
}

function messageCase(rng: Rng): Probe[] {
  const parts = anyParts(rng);
  const name = rng.chance(1, 4) ? nameFor(rng) : encoder.encode(goodName(rng, "witness"));
  const time = rng.chance(1, 2) ? rng.pick(times) : 1700000000 + rng.below(100000000);
  const forms: readonly log.MessageForm[] = ["note", "cosignature/v1", "subtree/v1"];
  const read = readable(parts);
  return forms.map((form) => {
    let expect: Expect | undefined = is(done(hex(messageOf(form, name, time, parts))));
    if (!isCosignerName(name)) expect = refuses("argument");
    if (read === false) expect = refuses("log.checkpoint");
    if (read === undefined) expect = undefined;
    return probe(
      `message ${form}`,
      ["message", form, hex(name), asNumber(time), hex(checkpointText(parts))],
      expect,
    );
  });
}

// Signed checkpoints.

/**
 * What a note holds for one key. A bad line never verifies. A refused line is
 * signed as its key asks and is refused all the same: the verifier cannot check
 * the key's type, or the key is not one it takes.
 */
type State = "good" | "missing" | "bad" | "refused";

interface Signed {
  readonly lines: log.NoteLine[];
  /** The time each key's line carries, where its type has one. */
  readonly times: (number | undefined)[];
}

const tweaks: readonly PssTweak[] = [
  { saltLength: 31 },
  { saltLength: 0 },
  { trailer: 0xcc },
  { separator: 2 },
  { dirtyPadding: true },
  { topBit: true },
  { addModulus: true },
];

/** Whether an RSA key is the short one: its modulus has 2047 bits. */
const isShort = (key: { readonly modulus: string } | undefined): boolean =>
  key !== undefined && key.modulus < "8";

/** Whether the verifier can accept a line under a key: every part is RSA of 2048 bits. */
const checkable = (secret: Secret): boolean =>
  secret.key.type.parts.every((part) => part === log.rsaPssSha256) && !secret.parts.some(isShort);

/**
 * A line signed as its key asks. Under the short key the time moves on until the
 * platform's RSA-PSS accepts the signature, which it does for about every
 * second message: the encoded message must fit below a modulus of 2047 bits.
 */
async function refusedLine(
  name: string,
  secret: Secret,
  text: Uint8Array,
  time: number | undefined,
): Promise<log.NoteLine> {
  const [short] = secret.parts;
  if (time === undefined || short === undefined || !isShort(short))
    return lineBy(name, secret, text, time);
  for (let at = Math.min(time, 2 ** 40); ; at++) {
    const line = await lineBy(name, secret, text, at);
    const message = log.signedMessage(secret.key.type.form, name, at, text);
    if (await platformAccepts(short, message, line.signature.subarray(8))) return line;
  }
}

/** The lines of a signer whose keys are in the states given. */
async function linesOf(
  rng: Rng,
  party: Party,
  states: readonly State[],
  parts: Parts,
  other: Uint8Array,
  spare: () => Secret,
): Promise<Signed> {
  const text = checkpointText(parts);
  const lines: log.NoteLine[] = [];
  const stamps: (number | undefined)[] = [];
  for (const [i, secret] of party.secrets.entries()) {
    const state = states[i] ?? "missing";
    const { form } = secret.key.type;
    // Most times are of this century. Some are at the ends of what a line carries.
    const now = rng.chance(1, 6) ? rng.pick(times) : 1700000000 + rng.below(100000000);
    const time = form === "note" ? undefined : now;
    stamps.push(time);
    if (state === "missing") continue;
    if (state === "refused") {
      lines.push(await refusedLine(party.name, secret, text, time));
      continue;
    }
    const good = await lineBy(party.name, secret, text, time);
    if (state === "good") {
      lines.push(good);
      continue;
    }
    const { signature } = good;
    const part = rng.below(secret.key.type.parts.length);
    const kind = rng.below(time === undefined ? 6 : 8);
    let bad: Uint8Array = flipped(rng, signature);
    if (kind === 1) bad = resized(rng, signature);
    if (kind === 2) bad = (await lineBy(party.name, secret, other, time)).signature;
    if (kind === 3)
      bad = (await lineBy(party.name, { ...secret, parts: spare().parts }, text, time)).signature;
    if (kind === 4 || kind === 5) {
      const tweak = Array.from({ length: part + 1 }, (_, at) =>
        at === part ? rng.pick(tweaks) : undefined,
      );
      bad = (await lineBy(party.name, secret, text, time, tweak)).signature;
    }
    // A time above the limit, with the signature a signer makes for that time.
    if (kind === 6) {
      const beyond = rng.pick([2n ** 53n, 2n ** 53n + 1n, 2n ** 63n, 2n ** 64n - 1n]);
      const message = messageOf(form, encoder.encode(party.name), beyond, parts);
      bad = joined(uint64(beyond), signatureOver(secret, message));
    }
    // A time other than the one that was signed.
    if (kind === 7) bad = joined(uint64(BigInt(time ?? 0) + 1n), signature.subarray(8));
    // A signature too large to move further is left as it was: change it then.
    if (same(bad, signature)) bad = flipped(rng, signature);
    lines.push({ ...good, signature: new Uint8Array(bad) });
  }
  return { lines, times: stamps };
}

const logKinds: readonly (readonly (keyof typeof types)[])[] = [
  ["note"],
  ["note"],
  ["note"],
  ["note"],
  ["note"],
  ["note"],
  ["subtree"],
  ["cosignature"],
  ["note", "subtree"],
  ["hybridCosignature"],
];
const witnessKinds: readonly (readonly (keyof typeof types)[])[] = [
  ["cosignature"],
  ["cosignature"],
  ["cosignature"],
  ["subtree"],
  ["subtree"],
  ["cosignature", "subtree"],
  ["cosignature", "subtree"],
  ["cosignature", "subtree"],
  ["hybridCosignature"],
  ["hybridSubtree"],
  ["note"],
];
// Keys the module cannot check. A line under one never verifies.
const uncheckedKinds: readonly (readonly (keyof typeof types)[])[] = [
  ["mixed"],
  ["ed25519Cosignature"],
  ["cosignature", "ed25519Cosignature"],
];

function statesFor(rng: Rng, party: Party): State[] {
  const states: State[] = party.secrets.map(() => "good");
  const at = rng.below(states.length);
  const roll = rng.below(20);
  if (roll < 4) return states.map(() => "missing");
  if (roll === 4) states[at] = "missing";
  if (roll === 5 || roll === 6) states[at] = "bad";
  // What cannot be checked is refused: a line under such a key never counts.
  return states.map((state, i) => {
    const secret = party.secrets[i];
    return state === "good" && secret !== undefined && !checkable(secret) ? "refused" : state;
  });
}

const twinIds = twins.keys.map((key) =>
  hex(sha256(encoder.encode(twins.name), Uint8Array.of(0x0a, 0x04), key.material).subarray(0, 4)),
);
if (twinIds[0] !== "49ec70ff" || twinIds[1] !== "49ec70ff")
  throw Error("the twin keys do not have one key ID");

/** A policy, a checkpoint signed under it and a receipt, with the faults the generator chose. */
async function signedCase(rng: Rng, seed: number, pool: Pool): Promise<Probe[]> {
  let used = 0;
  const take = (): ReturnType<Pool> => pool(used++);
  const filler = (length: number): Uint8Array => rng.bytes(length);
  const party = (name: string, kinds: readonly (keyof typeof types)[]): Party => ({
    name,
    secrets: kinds.map((kind) => secretOf(types[kind], take, filler)),
  });
  const origin = goodName(rng, "log");
  const entries = entriesFor(rng, rng.between(1, 12), 200);
  const built = log.build(entries);
  const parts: Parts = {
    origin: encoder.encode(origin),
    size: built.size,
    root: log.treeHash(entries),
    extensions: rng.chance(1, 6) ? [encoder.encode(`note ${word(rng)}`)] : [],
  };
  const text = checkpointText(parts);
  const other = checkpointText({ ...parts, size: parts.size + 1 });
  const operator = party(rng.chance(4, 5) ? origin : goodName(rng, "operator"), rng.pick(logKinds));
  // At most one witness holds the short key: a public key is one signer's alone.
  let short = false;
  const witnesses = Array.from({ length: rng.below(5) }, (_, i): Party => {
    const name = `witness.example/w${i}`;
    const roll = rng.below(24);
    if (roll < 2) return party(name, rng.pick(uncheckedKinds));
    if (roll > 2 || short) return party(name, rng.pick(witnessKinds));
    short = true;
    const type = rng.pick([types.cosignature, types.subtree]);
    return { name, secrets: [secretOf(type, () => shortKey(seed), filler)] };
  });
  const majority = Math.floor(witnesses.length / 2) + 1;
  const threshold =
    witnesses.length === 0
      ? 0
      : rng.chance(3, 4)
        ? Math.min(majority, witnesses.length)
        : rng.below(witnesses.length + 1);
  const sound: log.Policy = {
    origin,
    log: signerOf(operator),
    witnesses: witnesses.map(signerOf),
    threshold,
  };

  // The lines.
  const spare = (): Secret => secretOf(types.hybridCosignature, take, filler);
  const logStates: State[] = operator.secrets.map(() => "good");
  if (rng.chance(1, 8))
    logStates[rng.below(logStates.length)] = rng.pick<State>(["missing", "bad"]);
  const logSigned = await linesOf(rng, operator, logStates, parts, other, spare);
  const witnessStates = witnesses.map((witness) => statesFor(rng, witness));
  const witnessSigned: Signed[] = [];
  for (const [i, witness] of witnesses.entries())
    witnessSigned.push(await linesOf(rng, witness, witnessStates[i] ?? [], parts, other, spare));
  const lines = [...logSigned.lines, ...witnessSigned.flatMap((signed) => signed.lines)];
  // Lines of keys the policy does not name are passed over.
  for (let i = lines.length === 0 ? 1 : rng.below(3); i > 0; i--)
    lines.push({
      name: rng.chance(1, 2) ? origin : goodName(rng, "stranger"),
      id: rng.bytes(4),
      signature: rng.bytes(rng.pick([64, 72, 264, 2428])),
    });
  let shown = rng.shuffled(lines);
  let duplicated = false;
  const [repeated] = shown;
  if (rng.chance(1, 14) && repeated !== undefined) {
    duplicated = true;
    shown = rng.shuffled([...shown, { ...repeated, signature: flipped(rng, repeated.signature) }]);
  }

  // A policy that is not well formed is refused before the note is read.
  const [witness] = sound.witnesses;
  const [key] = sound.log.keys;
  const unsound = [
    // More witnesses asked for than named: by one, or by more.
    { ...sound, threshold: witnesses.length + 1 + (rng.chance(1, 2) ? 0 : rng.below(3)) },
    { ...sound, origin: `${origin} x` },
    // A signer with no key would have signed with every key it has.
    { ...sound, log: { ...sound.log, keys: [] } },
    witness && { ...sound, witnesses: [{ ...witness, keys: [] }, ...sound.witnesses.slice(1)] },
    // One name and key ID for two keys.
    { ...sound, witnesses: [...sound.witnesses, twins] },
    // One public key for two signers, and one that is a byte short.
    key && {
      ...sound,
      witnesses: [...sound.witnesses, { name: "witness.example/x", keys: [key] }],
    },
    key && {
      ...sound,
      log: { ...sound.log, keys: [{ ...key, material: key.material.slice(0, -1) }] },
    },
    // A type with no schemes verifies nothing.
    key && {
      ...sound,
      log: {
        ...sound.log,
        keys: [{ type: { ...key.type, parts: [] }, material: new Uint8Array(0) }],
      },
    },
    witness && { ...sound, witnesses: [{ ...witness, name: "a+b" }, ...sound.witnesses.slice(1)] },
    witness && { ...sound, witnesses: [...sound.witnesses, witness] },
  ].filter((made) => made !== undefined);
  const broken: log.Policy | undefined = rng.chance(1, 5) ? rng.pick(unsound) : undefined;
  // Another log: the policy is sound and names an origin the checkpoint does not carry.
  const elsewhere = broken === undefined && rng.chance(1, 14);
  const policy = broken ?? (elsewhere ? { ...sound, origin: goodName(rng, "elsewhere") } : sound);

  const cosigners = witnessStates.flatMap((states, i) =>
    states.every((state) => state === "good") ? [i] : [],
  );
  const stamp = (time: number | undefined): string | null =>
    time === undefined ? null : asNumber(time);
  const verified = done({
    checkpoint: checkpointJson(parts),
    log: logSigned.times.map(stamp),
    cosigners: cosigners.map(asNumber),
    times: cosigners.map((i) => (witnessSigned[i]?.times ?? []).map(stamp)),
  });
  let outcome = verified;
  if (cosigners.length < threshold) outcome = refused("close.quorum");
  if (witnessStates.some((states) => states.includes("bad") || states.includes("refused")))
    outcome = refused("close.cosignature");
  if (logStates.some((state) => state !== "good")) outcome = refused("log.signature");
  if (elsewhere) outcome = refused("log.origin");
  if (duplicated) outcome = refused("log.checkpoint");
  if (broken !== undefined) outcome = refused("definition.invalid");

  const note = log.printNote({ text, lines: shown });
  const wire = wirePolicy(policy);
  const probes = [probe("checkpoint-verify", ["checkpoint-verify", wire, hex(note)], is(outcome))];

  // A receipt for one entry under the same checkpoint.
  const index = rng.below(entries.length);
  const entry = entries[index] ?? new Uint8Array(0);
  const proof = log.inclusionFrom(built.hashes, index, built.size);
  const receipt = (leaf: Uint8Array, path: readonly Uint8Array[]): unknown => [
    "receipt-verify",
    wire,
    hex(leaf),
    asNumber(index),
    hexes(path),
    hex(note),
  ];
  const inclusion = outcome.ok ? refused("log.inclusion") : outcome;
  probes.push(probe("receipt-verify", receipt(entry, proof), is(outcome)));
  const roll = rng.below(4);
  const [element] = proof;
  if (roll === 0)
    probes.push(
      probe(
        "receipt-verify with another entry",
        receipt(joined(entry, Uint8Array.of(rng.below(256))), proof),
        is(inclusion),
      ),
    );
  else if (roll === 1 && element !== undefined)
    probes.push(
      probe(
        "receipt-verify with a changed proof",
        receipt(entry, proof.with(0, flipped(rng, element))),
        is(inclusion),
      ),
    );
  else if (roll === 2)
    probes.push(
      probe(
        "receipt-verify with an entry too long",
        receipt(rng.bytes(65536), proof),
        refuses("row.oversize"),
      ),
    );
  else
    probes.push(
      probe(
        "receipt-verify with one more proof element",
        receipt(entry, [...proof, rng.bytes(32)]),
        is(inclusion),
      ),
    );
  // The note with one edit: the text is covered by the log's signature.
  probes.push(
    probe("checkpoint-verify of a changed note", [
      "checkpoint-verify",
      wire,
      hex(mangled(rng, note)),
    ]),
  );
  return probes;
}

// One checkpoint after another.

const appendRequest = (a: Uint8Array, b: Uint8Array, path: readonly Uint8Array[]): unknown => [
  "append-verify",
  hex(a),
  hex(b),
  hexes(path),
];

function appendCase(rng: Rng): Probe[] {
  const entries = entriesFor(rng, rng.chance(1, 6) ? treeSize(rng) : rng.between(0, 40), 200);
  const second = entries.length;
  const first = rng.between(0, second);
  const origin = goodName(rng, "log");
  const extensions = rng.chance(1, 5) ? [encoder.encode(word(rng))] : [];
  const stated = (size: number, root: Uint8Array, name = origin): log.Bytes =>
    checkpointText({ origin: encoder.encode(name), size, root, extensions });
  const firstRoot = log.treeHash(entries.slice(0, first));
  const secondRoot = log.treeHash(entries);
  const older = stated(first, firstRoot);
  const newer = stated(second, secondRoot);
  const proof = log.consistencyFrom(log.build(entries).hashes, first, second);
  const request = appendRequest;
  const [element] = proof;
  const options: Probe[] = [
    probe(
      "append-verify to another log",
      request(older, stated(second, secondRoot, goodName(rng, "other")), proof),
      refuses("log.origin"),
    ),
    probe(
      "append-verify of one size with two roots",
      request(older, stated(first, flipped(rng, firstRoot)), []),
      refuses("close.conflict"),
    ),
    probe(
      "append-verify with one more proof element",
      request(older, newer, [...proof, rng.bytes(32)]),
      refuses("log.consistency"),
    ),
    probe(
      "append-verify with another later root",
      request(older, stated(second, flipped(rng, secondRoot)), proof),
      first === second
        ? refuses("close.conflict")
        : first === 0
          ? is(done(true))
          : refuses("log.consistency"),
    ),
    probe(
      "append-verify backwards",
      request(newer, older, proof),
      first === second ? is(done(true)) : refuses("log.consistency"),
    ),
    probe(
      "append-verify of text that is not a checkpoint",
      request(older.slice(0, -1), newer, proof),
      refuses("log.checkpoint"),
    ),
    probe("append-verify of changed text", request(older, mangled(rng, newer), proof)),
  ];
  if (element !== undefined)
    options.push(
      probe(
        "append-verify with a changed proof",
        request(older, newer, proof.with(0, flipped(rng, element))),
        refuses("log.consistency"),
      ),
    );
  return [
    probe("append-verify", request(older, newer, proof), is(done(true))),
    rng.pick(options),
    rng.pick(options),
  ];
}

// Requests that are not requests.

const many = (count: number, item: unknown): unknown[] => Array.from({ length: count }, () => item);

function wireCase(rng: Rng): Probe[] {
  const hash = hex(rng.bytes(32));
  const known = [wireType(types.note)];
  const signer = [asText("log.example/a"), [[hex(types.note.id), hex(rng.bytes(256))]]];
  const policy = (change: (parts: unknown[]) => unknown): unknown => [
    "checkpoint-verify",
    change([asText("log.example/a"), known, signer, [], "0"]),
    "",
  ];
  const wrong = refuses("invalid-wire");
  const unknown = refuses("unknown-operation");
  const options: Probe[] = [
    probe(
      "an operation that does not exist",
      ["inclusion-verified", "0", "1", hash, [], hash],
      unknown,
    ),
    probe("an operation in capitals", ["MTH", []], unknown),
    probe("an argument too many", ["mth", [], []], unknown),
    probe("an argument too few", ["inclusion-verify", "0", "1", hash, []], unknown),
    probe("no operation", [], unknown),
    probe("a request that is not a list", { mth: [] }, unknown),
    probe("a request that is a string", "mth", unknown),
    probe("an operation that is a number", [1, []], unknown),
    probe("hexadecimal in capitals", ["mth", [hash.toUpperCase() + "AB"]], wrong),
    probe("hexadecimal of odd length", ["mth", [hash.slice(1)]], wrong),
    probe("hexadecimal with a prefix", ["mth", [`0x${hash}`]], wrong),
    probe("hexadecimal with a space", ["mth", [`${hash} `]], wrong),
    probe("bytes that are a number", ["mth", [7]], wrong),
    probe("bytes that are null", ["mth", [null]], wrong),
    probe("a list that is a string", ["mth", hash], wrong),
    probe("a number that is a number", ["inclusion-verify", 0, "1", hash, [], hash], wrong),
    probe("a number with a leading zero", ["inclusion-verify", "00", "1", hash, [], hash], wrong),
    probe("a negative number", ["inclusion-verify", "-0", "1", hash, [], hash], wrong),
    probe("a number with a fraction", ["inclusion-verify", "0.0", "1", hash, [], hash], wrong),
    probe("a number with an exponent", ["inclusion-verify", "0", "1e0", hash, [], hash], wrong),
    probe("an empty number", ["inclusion-verify", "", "1", hash, [], hash], wrong),
    probe("a number with a space", ["inclusion-verify", " 0", "1", hash, [], hash], wrong),
    probe("a number above the limit", ["tiles-of", "9007199254740992"], wrong),
    probe("a number of 30 digits", ["tiles-of", "1".repeat(30)], wrong),
    probe("a number in other digits", ["tiles-of", "١٢"], wrong),
    probe("a form that does not exist", ["message", "cosignature/v2", asText("a"), "0", ""], wrong),
    probe(
      "a policy of four parts",
      policy((parts) => parts.slice(0, 4)),
      wrong,
    ),
    probe(
      "a policy that is a string",
      policy(() => "policy"),
      wrong,
    ),
    probe(
      "a scheme that does not exist",
      policy((parts) => parts.with(1, [[hex(types.note.id), "note", ["rsa1024"]]])),
      wrong,
    ),
    probe(
      "a key of a type the request does not list",
      policy((parts) => parts.with(1, [wireType(types.subtree)])),
      wrong,
    ),
    probe(
      "17 schemes in a type",
      policy((parts) => parts.with(1, [[hex(types.note.id), "note", many(17, "ed25519")]])),
      wrong,
    ),
    probe(
      "65 types",
      policy((parts) => parts.with(1, many(65, wireType(types.note)))),
      wrong,
    ),
    probe(
      "17 keys of a signer",
      policy((parts) =>
        parts.with(2, [asText("log.example/a"), many(17, [hex(types.note.id), ""])]),
      ),
      wrong,
    ),
    probe(
      "257 witnesses",
      policy((parts) => parts.with(3, many(257, signer))),
      wrong,
    ),
    probe("4097 lines", ["note-print", "", many(4097, [asText("a"), "00000000", "00"])], wrong),
    probe("a tile of two parts", ["tiles-root", "1", [["0", "0"]]], wrong),
    probe("a line of two parts", ["note-print", "", [[asText("a"), "00000000"]]], wrong),
  ];
  return Array.from({ length: 5 }, () => rng.pick(options));
}

const kinds: readonly [name: string, weight: number][] = [
  ["tree", 24],
  ["tiles", 14],
  ["bundle", 5],
  ["paths", 5],
  ["checkpoint", 10],
  ["note", 10],
  ["keys", 6],
  ["message", 5],
  ["signed", 13],
  ["append", 6],
  ["wire", 2],
];

/** The case of a number under a seed. `pool` gives the seed's synthetic keys. */
export async function caseFor(seed: number, index: number, pool: Pool): Promise<Case> {
  const rng = rngFor(seed, "log-case", index);
  const [kind] = rng.weighted(kinds, ([, weight]) => weight);
  if (kind === "tree") return { kind, probes: treeCase(rng) };
  if (kind === "tiles") return { kind, probes: tilesCase(rng) };
  if (kind === "bundle") return { kind, probes: bundleCase(rng) };
  if (kind === "paths") return { kind, probes: pathsCase(rng) };
  if (kind === "checkpoint") return { kind, probes: checkpointCase(rng) };
  if (kind === "note") return { kind, probes: noteCase(rng) };
  if (kind === "keys") return { kind, probes: keysCase(rng) };
  if (kind === "message") return { kind, probes: messageCase(rng) };
  if (kind === "signed") return { kind, probes: await signedCase(rng, seed, pool) };
  if (kind === "append") return { kind, probes: appendCase(rng) };
  return { kind, probes: wireCase(rng) };
}
