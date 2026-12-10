// Independent fixture and differential-test oracle. Never ship this module.
/* The witnessed Merkle log of the next record format (docs/spec/07-log.md).
 *
 * The Merkle tree of RFC 6962 with its inclusion and consistency proofs, and the
 * C2SP formats around it: signed notes (c2sp.org/signed-note@v1.1.0), checkpoints
 * (tlog-checkpoint@v1.1.0), cosignatures (tlog-cosignature@v1.1.0) and tiles
 * (tlog-tiles@v1.0.0). SafeVote/Log holds the same verification in Lean with its
 * theorems. tests/fuzz_log.ts keeps the two in agreement: on the same input they
 * accept or refuse alike, with the same code and the same hashes.
 *
 * Everything an untrusted party supplies is taken as bytes and read strictly.
 * Nothing here reads a clock, the network or a file. Signature checks go through
 * a scheme the caller can supply, and the one built in uses WebCrypto.
 */

/** Bytes backed by a plain ArrayBuffer, as WebCrypto requires. */
export type Bytes = Uint8Array<ArrayBuffer>;

/**
 * Why something was refused. All but the last are refusal codes of a record: those
 * of the registry of the format 2 draft (docs/spec/12-verification.md), and three
 * it does not have yet, `log.checkpoint`, `log.origin` and `log.tile`. `argument`
 * is not about a record: a function was called with arguments it is not defined for.
 */
export type LogCode =
  /** The policy a verifier was given is not well formed. */
  | "definition.invalid"
  /** A log entry is longer than `maxEntryBytes`. */
  | "row.oversize"
  /** The bytes are not a signed note that carries a checkpoint. */
  | "log.checkpoint"
  /** The checkpoint is well formed and is the checkpoint of another log. */
  | "log.origin"
  /** The log's signature on a checkpoint is missing or does not verify. */
  | "log.signature"
  /** An inclusion proof does not lead to the root of the checkpoint. */
  | "log.inclusion"
  /** A consistency proof between two checkpoints does not verify. */
  | "log.consistency"
  /** A tile or an entry bundle is malformed, or a hash that is needed is not in the tiles given. */
  | "log.tile"
  /** A line under a witness's key does not verify. */
  | "close.cosignature"
  /** Fewer witnesses than the threshold cosigned with every one of their keys. */
  | "close.quorum"
  /** Two checkpoints give one size two different roots. */
  | "close.conflict"
  | "argument";

/** A refusal. `code` is the code the Lean verifier gives for the same input. */
export class LogError extends Error {
  readonly code: LogCode;
  constructor(code: LogCode) {
    super(code);
    this.name = "LogError";
    this.code = code;
  }
}

/**
 * The largest size, index or timestamp: 2^53 - 1. The C2SP documents allow 64
 * bits. Numbers stay exact up to this bound and no log will reach it.
 */
export const maxNumber: number = Number.MAX_SAFE_INTEGER;
/** The longest log entry, in bytes. An entry bundle gives the length of an entry two bytes. */
export const maxEntryBytes: number = 65535;
/** The largest note a reader accepts, in bytes. */
export const maxNoteBytes: number = 1048576;
/** The most signature lines a reader accepts. */
export const maxSignatures: number = 100;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;

function concat(...parts: readonly Uint8Array[]): Bytes {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// SHA-256 (FIPS 180-4). A tree of a million entries takes two million hashes of
// 65 bytes or fewer, and WebCrypto's digest is asynchronous and slow for each.

const roundConstants = Uint32Array.of(
  0x428a2f98,
  0x71374491,
  0xb5c0fbcf,
  0xe9b5dba5,
  0x3956c25b,
  0x59f111f1,
  0x923f82a4,
  0xab1c5ed5,
  0xd807aa98,
  0x12835b01,
  0x243185be,
  0x550c7dc3,
  0x72be5d74,
  0x80deb1fe,
  0x9bdc06a7,
  0xc19bf174,
  0xe49b69c1,
  0xefbe4786,
  0x0fc19dc6,
  0x240ca1cc,
  0x2de92c6f,
  0x4a7484aa,
  0x5cb0a9dc,
  0x76f988da,
  0x983e5152,
  0xa831c66d,
  0xb00327c8,
  0xbf597fc7,
  0xc6e00bf3,
  0xd5a79147,
  0x06ca6351,
  0x14292967,
  0x27b70a85,
  0x2e1b2138,
  0x4d2c6dfc,
  0x53380d13,
  0x650a7354,
  0x766a0abb,
  0x81c2c92e,
  0x92722c85,
  0xa2bfe8a1,
  0xa81a664b,
  0xc24b8b70,
  0xc76c51a3,
  0xd192e819,
  0xd6990624,
  0xf40e3585,
  0x106aa070,
  0x19a4c116,
  0x1e376c08,
  0x2748774c,
  0x34b0bcb5,
  0x391c0cb3,
  0x4ed8aa4a,
  0x5b9cca4f,
  0x682e6ff3,
  0x748f82ee,
  0x78a5636f,
  0x84c87814,
  0x8cc70208,
  0x90befffa,
  0xa4506ceb,
  0xbef9a3f7,
  0xc67178f2,
);
const schedule = new Uint32Array(64);
const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

function compress(state: Uint32Array, block: DataView, offset: number): void {
  const w = schedule;
  for (let i = 0; i < 16; i++) w[i] = block.getUint32(offset + 4 * i);
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15] ?? 0,
      y = w[i - 2] ?? 0;
    w[i] =
      (w[i - 16] ?? 0) +
      (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) +
      (w[i - 7] ?? 0) +
      (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10));
  }
  let a = state[0] ?? 0,
    b = state[1] ?? 0,
    c = state[2] ?? 0,
    d = state[3] ?? 0,
    e = state[4] ?? 0,
    f = state[5] ?? 0,
    g = state[6] ?? 0,
    h = state[7] ?? 0;
  for (let i = 0; i < 64; i++) {
    const t1 =
      (h +
        (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) +
        ((e & f) ^ (~e & g)) +
        (roundConstants[i] ?? 0) +
        (w[i] ?? 0)) |
      0;
    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) | 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) | 0;
  }
  state[0] = (state[0] ?? 0) + a;
  state[1] = (state[1] ?? 0) + b;
  state[2] = (state[2] ?? 0) + c;
  state[3] = (state[3] ?? 0) + d;
  state[4] = (state[4] ?? 0) + e;
  state[5] = (state[5] ?? 0) + f;
  state[6] = (state[6] ?? 0) + g;
  state[7] = (state[7] ?? 0) + h;
}

/** SHA-256 of the parts, one after another. */
export function sha256(...parts: readonly Uint8Array[]): Bytes {
  let length = 0;
  for (const part of parts) length += part.length;
  const padded = new Uint8Array(Math.ceil((length + 9) / 64) * 64);
  let offset = 0;
  for (const part of parts) {
    padded.set(part, offset);
    offset += part.length;
  }
  padded[length] = 0x80;
  const block = new DataView(padded.buffer);
  block.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
  block.setUint32(padded.length - 4, (length % 0x20000000) * 8);
  const state = Uint32Array.of(
    0x6a09e667,
    0xbb67ae85,
    0x3c6ef372,
    0xa54ff53a,
    0x510e527f,
    0x9b05688c,
    0x1f83d9ab,
    0x5be0cd19,
  );
  for (let at = 0; at < padded.length; at += 64) compress(state, block, at);
  const out = new Uint8Array(32);
  const view = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) view.setUint32(4 * i, state[i] ?? 0);
  return out;
}

// The Merkle tree of RFC 6962 §2.1, as restated in RFC 9162 §2.1.

const leafPrefix = Uint8Array.of(0);
const nodePrefix = Uint8Array.of(1);

/** The hash of a leaf: SHA-256 of a zero byte and the entry. */
export function leafHash(entry: Uint8Array): Bytes {
  return sha256(leafPrefix, entry);
}

/** The hash of an interior node: SHA-256 of a one byte and the two children. */
export function nodeHash(left: Uint8Array, right: Uint8Array): Bytes {
  return sha256(nodePrefix, left, right);
}

/** The hash of the tree with no entries: SHA-256 of the empty string. */
export function emptyHash(): Bytes {
  return sha256();
}

const halve = (n: number): number => Math.floor(n / 2);

function isPowerOfTwo(n: number): boolean {
  let x = n;
  while (x > 1 && x % 2 === 0) x /= 2;
  return x === 1;
}

/** The largest power of two smaller than `n`, for `n` of at least 2. */
function split(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

/**
 * The root an inclusion proof leads to (RFC 9162 §2.1.3.2), or undefined if the
 * leaf hash or a proof element is not 32 bytes or the proof does not have the
 * length the tree requires.
 */
export function inclusionRoot(
  index: number,
  size: number,
  leaf: Uint8Array,
  proof: readonly Uint8Array[],
): Bytes | undefined {
  if (!isCount(index) || !isCount(size) || index >= size) return undefined;
  if (leaf.length !== 32 || proof.some((hash) => hash.length !== 32)) return undefined;
  let fn = index,
    sn = size - 1,
    root: Bytes = leaf.slice();
  for (const sibling of proof) {
    if (sn === 0) return undefined;
    if (fn % 2 === 1 || fn === sn) {
      root = nodeHash(sibling, root);
      while (fn % 2 === 0 && fn !== 0) {
        fn = halve(fn);
        sn = halve(sn);
      }
    } else root = nodeHash(root, sibling);
    fn = halve(fn);
    sn = halve(sn);
  }
  return sn === 0 ? root : undefined;
}

/**
 * Whether `proof` shows that the leaf with hash `leaf` is entry `index` of the
 * tree of `size` entries with root `root`.
 */
export function verifyInclusion(
  index: number,
  size: number,
  leaf: Uint8Array,
  proof: readonly Uint8Array[],
  root: Uint8Array,
): boolean {
  const computed = inclusionRoot(index, size, leaf, proof);
  return computed !== undefined && equal(computed, root);
}

/**
 * The two roots a consistency proof between sizes `0 < first <= second` leads to
 * (RFC 9162 §2.1.4.2): that of the first `first` entries and that of all
 * `second`. Undefined if a hash is not 32 bytes or the proof does not have the
 * length the trees require.
 */
export function consistencyRoots(
  first: number,
  second: number,
  firstRoot: Uint8Array,
  proof: readonly Uint8Array[],
): [first: Bytes, second: Bytes] | undefined {
  if (!isCount(first) || !isCount(second) || first === 0 || first > second) return undefined;
  if (firstRoot.length !== 32 || proof.some((hash) => hash.length !== 32)) return undefined;
  if (first === second)
    return proof.length === 0 ? [firstRoot.slice(), firstRoot.slice()] : undefined;
  const [start, ...rest] = isPowerOfTwo(first) ? [firstRoot, ...proof] : proof;
  if (start === undefined || proof.length === 0) return undefined;
  let fn = first - 1,
    sn = second - 1;
  while (fn % 2 === 1) {
    fn = halve(fn);
    sn = halve(sn);
  }
  let firstHash: Bytes = start.slice(),
    secondHash: Bytes = firstHash;
  for (const sibling of rest) {
    if (sn === 0) return undefined;
    if (fn % 2 === 1 || fn === sn) {
      firstHash = nodeHash(sibling, firstHash);
      secondHash = nodeHash(sibling, secondHash);
      while (fn % 2 === 0 && fn !== 0) {
        fn = halve(fn);
        sn = halve(sn);
      }
    } else secondHash = nodeHash(secondHash, sibling);
    fn = halve(fn);
    sn = halve(sn);
  }
  return sn === 0 ? [firstHash, secondHash] : undefined;
}

/**
 * Whether `proof` shows that the tree of `first` entries with root `firstRoot` is
 * a prefix of the tree of `second` entries with root `secondRoot`. The empty tree
 * is a prefix of every tree and needs no proof (tlog-witness), and a tree is a
 * prefix of itself with no proof when the roots are equal.
 */
export function verifyConsistency(
  first: number,
  second: number,
  firstRoot: Uint8Array,
  secondRoot: Uint8Array,
  proof: readonly Uint8Array[],
): boolean {
  if (!isCount(first) || !isCount(second)) return false;
  if (first === 0) {
    const empty = emptyHash();
    return (
      proof.length === 0 &&
      equal(firstRoot, empty) &&
      secondRoot.length === 32 &&
      (second !== 0 || equal(secondRoot, empty))
    );
  }
  const roots = consistencyRoots(first, second, firstRoot, proof);
  return roots !== undefined && equal(roots[0], firstRoot) && equal(roots[1], secondRoot);
}

// Tiles (tlog-tiles): stored hashes, and roots and proofs recomputed from them.

/**
 * Where the stored hashes of a tree are read from. `level` counts tiles: the hash
 * at `position` of `level` is the tree hash of the `256 ** level` entries from
 * `position * 256 ** level`. Undefined for a hash the source does not hold.
 */
export type HashSource = (level: number, position: number) => Uint8Array | undefined;

/** The place of a tile: its level, its index in the level and its width in hashes. */
export interface TileCoordinate {
  readonly level: number;
  readonly index: number;
  /** 256 for a full tile and 1 to 255 for the partial tile at the right edge. */
  readonly width: number;
}

/** A tile: its place and its hashes, 32 bytes each, one after another. */
export interface Tile {
  readonly level: number;
  readonly index: number;
  readonly hashes: Bytes;
}

/** An entry bundle: its index, its number of entries, and its bytes. */
export interface Bundle {
  readonly index: number;
  readonly width: number;
  readonly data: Bytes;
}

function indexPath(index: number): string {
  const groups: string[] = [];
  let rest = index;
  do {
    groups.unshift(String(rest % 1000).padStart(3, "0"));
    rest = Math.floor(rest / 1000);
  } while (rest > 0);
  return groups.map((group, i) => (i + 1 < groups.length ? "x" + group : group)).join("/");
}

const widthSuffix = (width: number): string => (width === 256 ? "" : `.p/${width}`);
const widthOK = (width: number): boolean => isCount(width) && width >= 1 && width <= 256;

/** The path of a tile below the log's prefix: `tile/<L>/<N>`, with `.p/<W>` for a partial tile. */
export function tilePath(level: number, index: number, width: number): string {
  if (!isCount(level) || level > 63 || !isCount(index) || !widthOK(width))
    throw new LogError("argument");
  return `tile/${level}/${indexPath(index)}${widthSuffix(width)}`;
}

/** The path of an entry bundle below the log's prefix: `tile/entries/<N>`, with `.p/<W>` for a partial one. */
export function entriesPath(index: number, width: number): string {
  if (!isCount(index) || !widthOK(width)) throw new LogError("argument");
  return `tile/entries/${indexPath(index)}${widthSuffix(width)}`;
}

/** The hashes at a tile level of a tree of `size` entries. No size reaches level 7. */
const hashesAt = (size: number, level: number): number =>
  level > 6 ? 0 : Math.floor(size / 256 ** level);

/**
 * The number of hashes of tile `index` at `level` in a tree of `size` entries:
 * 256 for a full tile, fewer for the partial tile at the right edge, and 0 for a
 * tile the tree does not have.
 */
export function tileWidth(size: number, level: number, index: number): number {
  if (!isCount(size) || !isCount(level) || !isCount(index)) throw new LogError("argument");
  return Math.max(0, Math.min(256, hashesAt(size, level) - index * 256));
}

/** The place of every tile of a tree of `size` entries, level by level. */
export function tilesOf(size: number): TileCoordinate[] {
  if (!isCount(size)) throw new LogError("argument");
  const tiles: TileCoordinate[] = [];
  for (let level = 0; hashesAt(size, level) > 0; level++)
    for (let index = 0; index * 256 < hashesAt(size, level); index++)
      tiles.push({ level, index, width: tileWidth(size, level, index) });
  return tiles;
}

function held(hash: Uint8Array | undefined): Uint8Array {
  if (hash === undefined) throw new LogError("log.tile");
  return hash;
}

/** The root of a complete tree over the hashes in `layer`, whose count is a power of two. */
function fold(layer: readonly Uint8Array[]): Uint8Array {
  let hashes = layer;
  while (hashes.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i + 1 < hashes.length; i += 2)
      next.push(nodeHash(held(hashes[i]), held(hashes[i + 1])));
    hashes = next;
  }
  return held(hashes[0]);
}

/** The hash of the complete subtree of `2 ** height` entries at `index`, from the hashes one tile holds for it. */
function subtreeHash(read: HashSource, height: number, index: number): Uint8Array {
  const level = Math.floor(height / 8),
    count = 2 ** (height % 8);
  const layer: Uint8Array[] = [];
  for (let i = 0; i < count; i++) layer.push(held(read(level, index * count + i)));
  return fold(layer);
}

/** The tree hash of the `length` entries from `start`, where `start` is a multiple of every power of two up to `length`. */
function rangeRoot(read: HashSource, start: number, length: number): Uint8Array {
  if (isPowerOfTwo(length)) return subtreeHash(read, Math.round(Math.log2(length)), start / length);
  const k = split(length);
  return nodeHash(rangeRoot(read, start, k), rangeRoot(read, start + k, length - k));
}

function path(read: HashSource, index: number, start: number, length: number): Uint8Array[] {
  if (length <= 1) return [];
  const k = split(length);
  return index < k
    ? [...path(read, index, start, k), rangeRoot(read, start + k, length - k)]
    : [...path(read, index - k, start + k, length - k), rangeRoot(read, start, k)];
}

function subproof(
  read: HashSource,
  first: number,
  whole: boolean,
  start: number,
  length: number,
): Uint8Array[] {
  if (length <= first || first === 0) return whole ? [] : [rangeRoot(read, start, length)];
  const k = split(length);
  return first <= k
    ? [...subproof(read, first, whole, start, k), rangeRoot(read, start + k, length - k)]
    : [...subproof(read, first - k, false, start + k, length - k), rangeRoot(read, start, k)];
}

/** The tree hash of the first `size` entries, from stored hashes. */
export function rootFrom(read: HashSource, size: number): Bytes {
  if (!isCount(size)) throw new LogError("argument");
  return size === 0 ? emptyHash() : rangeRoot(read, 0, size).slice();
}

/** The inclusion proof for entry `index` of the first `size` entries, from stored hashes. */
export function inclusionFrom(read: HashSource, index: number, size: number): Bytes[] {
  if (!isCount(index) || !isCount(size) || index >= size) throw new LogError("argument");
  return path(read, index, 0, size).map((hash) => hash.slice());
}

/** The consistency proof from the first `first` entries to the first `second`, from stored hashes. */
export function consistencyFrom(read: HashSource, first: number, second: number): Bytes[] {
  if (!isCount(first) || !isCount(second) || first > second) throw new LogError("argument");
  return subproof(read, first, true, 0, second).map((hash) => hash.slice());
}

/** The tiles a source read while `work` ran, each with its width in a tree of `size` entries. */
function tilesRead(size: number, work: (read: HashSource) => void): TileCoordinate[] {
  const seen = new Map<string, TileCoordinate>();
  const blank = new Uint8Array(32);
  work((level, position) => {
    const index = Math.floor(position / 256);
    seen.set(`${level}/${index}`, { level, index, width: tileWidth(size, level, index) });
    return blank;
  });
  return [...seen.values()];
}

/** The tiles that hold what `rootFrom` reads for a tree of `size` entries. */
export function tilesForRoot(size: number): TileCoordinate[] {
  return tilesRead(size, (read) => {
    rootFrom(read, size);
  });
}

/** The tiles that hold what `inclusionFrom` reads. */
export function tilesForInclusion(index: number, size: number): TileCoordinate[] {
  return tilesRead(size, (read) => {
    inclusionFrom(read, index, size);
  });
}

/** The tiles that hold what `consistencyFrom` reads. */
export function tilesForConsistency(first: number, second: number): TileCoordinate[] {
  return tilesRead(second, (read) => {
    consistencyFrom(read, first, second);
  });
}

/**
 * A source over tiles that were fetched. Each must hold between 1 and 256 hashes.
 * Where two tiles hold the same position the first one given is read.
 */
export function tileSource(tiles: readonly Tile[]): HashSource {
  const places = new Map<string, Uint8Array[]>();
  for (const tile of tiles) {
    const { length } = tile.hashes;
    if (length === 0 || length % 32 !== 0 || length > 8192) throw new LogError("log.tile");
    const place = `${tile.level}/${tile.index}`;
    places.set(place, [...(places.get(place) ?? []), tile.hashes]);
  }
  return (level, position) => {
    const offset = (position % 256) * 32;
    for (const hashes of places.get(`${level}/${Math.floor(position / 256)}`) ?? [])
      if (offset + 32 <= hashes.length) return hashes.subarray(offset, offset + 32);
    return undefined;
  };
}

/** The entries of a bundle: each is two bytes of length, most significant first, and that many bytes. */
export function readBundle(data: Uint8Array): Bytes[] {
  const entries: Bytes[] = [];
  let offset = 0;
  while (offset < data.length) {
    if (offset + 2 > data.length) throw new LogError("log.tile");
    const stop = offset + 2 + (data[offset] ?? 0) * 256 + (data[offset + 1] ?? 0);
    if (stop > data.length) throw new LogError("log.tile");
    entries.push(data.slice(offset + 2, stop));
    offset = stop;
  }
  if (entries.length < 1 || entries.length > 256) throw new LogError("log.tile");
  return entries;
}

/** The bundle of between 1 and 256 entries, none longer than a log entry may be. */
export function printBundle(entries: readonly Uint8Array[]): Bytes {
  if (entries.some((entry) => entry.length > maxEntryBytes)) throw new LogError("row.oversize");
  if (entries.length < 1 || entries.length > 256) throw new LogError("argument");
  return concat(
    ...entries.flatMap((entry) => [Uint8Array.of(entry.length >> 8, entry.length & 255), entry]),
  );
}

/** Everything a log writer publishes for a list of entries, and a source for its proofs. */
export interface Built {
  readonly size: number;
  readonly root: Bytes;
  /** Every tile of the tree, level by level, the partial ones included. */
  readonly tiles: readonly Tile[];
  /** Every entry bundle, the partial one included. */
  readonly bundles: readonly Bundle[];
  /** The stored hashes, for `inclusionFrom` and `consistencyFrom`. */
  readonly hashes: HashSource;
}

/**
 * Build the tiles, the entry bundles and the root of a log from its entries.
 * Refuses an entry longer than a log entry may be.
 */
export function build(entries: readonly Uint8Array[]): Built {
  if (entries.some((entry) => entry.length > maxEntryBytes)) throw new LogError("row.oversize");
  const size = entries.length;
  const leaves = new Uint8Array(32 * size);
  for (const [i, entry] of entries.entries()) leaves.set(leafHash(entry), 32 * i);
  // Each level holds the hash of every full tile of the level below.
  const levels: Bytes[] = [leaves];
  for (let below = leaves; below.length >= 8192;) {
    const count = Math.floor(below.length / 8192);
    const level = new Uint8Array(32 * count);
    for (let tile = 0; tile < count; tile++) {
      const layer: Uint8Array[] = [];
      for (let i = 0; i < 256; i++)
        layer.push(below.subarray(8192 * tile + 32 * i, 8192 * tile + 32 * i + 32));
      level.set(fold(layer), 32 * tile);
    }
    levels.push(level);
    below = level;
  }
  const hashes: HashSource = (level, position) => {
    const stored = levels[level];
    return stored !== undefined && 32 * position + 32 <= stored.length
      ? stored.subarray(32 * position, 32 * position + 32)
      : undefined;
  };
  const tiles = tilesOf(size).map(({ level, index, width }) => ({
    level,
    index,
    hashes: (levels[level] ?? new Uint8Array(0)).slice(8192 * index, 8192 * index + 32 * width),
  }));
  const bundles: Bundle[] = [];
  for (let index = 0; 256 * index < size; index++) {
    const width = tileWidth(size, 0, index);
    const data = printBundle(entries.slice(256 * index, 256 * index + width));
    bundles.push({ index, width, data });
  }
  return { size, root: rootFrom(hashes, size), tiles, bundles, hashes };
}

/**
 * `MTH` of RFC 9162 §2.1.1: the tree hash of a list of entries of any length.
 * It keeps the roots of the complete subtrees so far and joins two of one size
 * as soon as there are two, so it needs no tiles.
 */
export function treeHash(entries: readonly Uint8Array[]): Bytes {
  const roots: Bytes[] = [];
  for (const [i, entry] of entries.entries()) {
    let hash = leafHash(entry);
    for (let n = i; n % 2 === 1; n = halve(n)) hash = nodeHash(roots.pop() ?? hash, hash);
    roots.push(hash);
  }
  let root = roots.pop();
  if (root === undefined) return emptyHash();
  for (let left = roots.pop(); left !== undefined; left = roots.pop()) root = nodeHash(left, root);
  return root;
}

// Text: UTF-8, names, decimals and base64, read strictly.

/** The string a byte string spells in well-formed UTF-8 (RFC 3629), or undefined. */
function utf8(bytes: Uint8Array): string | undefined {
  try {
    return decoder.decode(bytes);
  } catch {
    return undefined;
  }
}

/** The UTF-8 bytes of a string, or undefined if it holds a lone surrogate. */
function wellFormed(text: string): Bytes | undefined {
  const bytes = encoder.encode(text);
  return utf8(bytes) === text ? bytes : undefined;
}

/** The code points with the Unicode property `White_Space`. */
function isSpace(c: number): boolean {
  return (
    (c >= 0x09 && c <= 0x0d) ||
    c === 0x20 ||
    c === 0x85 ||
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000
  );
}

/** A key name of a signed note: not empty, no space, no plus sign, no control character. */
function keyName(bytes: Uint8Array): boolean {
  const text = utf8(bytes);
  if (text === undefined || text.length === 0) return false;
  for (const character of text) {
    const c = character.codePointAt(0) ?? 0;
    if (c < 0x20 || c === 0x2b || isSpace(c)) return false;
  }
  return true;
}

/** A cosigner name or a log origin: a key name of at most 255 bytes. */
const cosignerName = (bytes: Uint8Array): boolean => bytes.length <= 255 && keyName(bytes);

/** Text that may stand in a signed note: UTF-8 with no control character but the newline. */
const noteText = (bytes: Uint8Array): boolean =>
  utf8(bytes) !== undefined && bytes.every((c) => c >= 0x20 || c === 0x0a);

function readDecimal(bytes: Uint8Array): number | undefined {
  if (bytes.length === 0 || bytes.length > 16 || (bytes.length > 1 && bytes[0] === 0x30))
    return undefined;
  let n = 0;
  for (const c of bytes) {
    if (c < 0x30 || c > 0x39) return undefined;
    n = n * 10 + (c - 0x30);
  }
  return n <= maxNumber ? n : undefined;
}

function base64Digit(c: number): number {
  if (c >= 0x41 && c <= 0x5a) return c - 0x41;
  if (c >= 0x61 && c <= 0x7a) return c - 0x61 + 26;
  if (c >= 0x30 && c <= 0x39) return c - 0x30 + 52;
  if (c === 0x2b) return 62;
  if (c === 0x2f) return 63;
  return -1;
}

/** Standard base64 with `=` padding, canonical only (RFC 4648 §3.5 and §4). */
function readBase64(text: Uint8Array): Bytes | undefined {
  if (text.length % 4 !== 0) return undefined;
  const groups = text.length / 4;
  const out = new Uint8Array(3 * groups);
  let length = 0;
  for (let g = 0; g < groups; g++) {
    const last = g + 1 === groups;
    const c2 = text[4 * g + 2] ?? 0,
      c3 = text[4 * g + 3] ?? 0;
    const v0 = base64Digit(text[4 * g] ?? 0),
      v1 = base64Digit(text[4 * g + 1] ?? 0);
    if (v0 < 0 || v1 < 0) return undefined;
    out[length++] = v0 * 4 + (v1 >> 4);
    if (c2 === 0x3d) {
      if (!(last && c3 === 0x3d && v1 % 16 === 0)) return undefined;
      continue;
    }
    const v2 = base64Digit(c2);
    if (v2 < 0) return undefined;
    out[length++] = (v1 % 16) * 16 + (v2 >> 2);
    if (c3 === 0x3d) {
      if (!(last && v2 % 4 === 0)) return undefined;
      continue;
    }
    const v3 = base64Digit(c3);
    if (v3 < 0) return undefined;
    out[length++] = (v2 % 4) * 64 + v3;
  }
  return out.slice(0, length);
}

const base64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const x = bytes[i] ?? 0,
      y = bytes[i + 1] ?? 0,
      z = bytes[i + 2] ?? 0;
    out += base64Alphabet.charAt(x >> 2) + base64Alphabet.charAt((x % 4) * 16 + (y >> 4));
    out += i + 1 < bytes.length ? base64Alphabet.charAt((y % 16) * 4 + (z >> 6)) : "=";
    out += i + 2 < bytes.length ? base64Alphabet.charAt(z % 64) : "=";
  }
  return out;
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function splitBytes(bytes: Uint8Array, separator: number): Uint8Array[] {
  const pieces: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i <= bytes.length; i++)
    if (i === bytes.length || bytes[i] === separator) {
      pieces.push(bytes.subarray(start, i));
      start = i + 1;
    }
  return pieces;
}

function bigEndian64(n: number): Bytes {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setUint32(0, Math.floor(n / 0x100000000));
  view.setUint32(4, n % 0x100000000);
  return out;
}

// Signed notes and checkpoints.

/** One signature line: the key name, the four-byte key ID and the signature bytes after it. */
export interface NoteLine {
  readonly name: string;
  readonly id: Bytes;
  readonly signature: Bytes;
}

/** A signed note: its text, which ends in a newline, and its signature lines. */
export interface Note {
  readonly text: Bytes;
  readonly lines: readonly NoteLine[];
}

/** What a checkpoint says: the log, its number of entries, their tree hash, and any extension lines. */
export interface Checkpoint {
  readonly origin: string;
  readonly size: number;
  readonly root: Bytes;
  readonly extensions: readonly string[];
}

function parseLine(row: Uint8Array): NoteLine | undefined {
  if (row.length < 4 || row[0] !== 0xe2 || row[1] !== 0x80 || row[2] !== 0x94 || row[3] !== 0x20)
    return undefined;
  const rest = row.subarray(4);
  const space = rest.indexOf(0x20);
  const name = rest.subarray(0, Math.max(space, 0));
  const blob = space < 0 ? undefined : readBase64(rest.subarray(space + 1));
  if (!keyName(name) || blob === undefined || blob.length < 5) return undefined;
  return { name: decoder.decode(name), id: blob.slice(0, 4), signature: blob.slice(4) };
}

function parseNote(note: Uint8Array): Note | undefined {
  if (note.length > maxNoteBytes || !noteText(note)) return undefined;
  let blank = note.length - 2;
  while (blank >= 0 && !(note[blank] === 0x0a && note[blank + 1] === 0x0a)) blank--;
  const signatures = note.subarray(blank + 2);
  if (blank < 0 || signatures.length === 0 || signatures[signatures.length - 1] !== 0x0a)
    return undefined;
  const rows = splitBytes(signatures, 0x0a).slice(0, -1);
  if (rows.length > maxSignatures) return undefined;
  const lines: NoteLine[] = [];
  for (const row of rows) {
    const line = parseLine(row);
    if (line === undefined) return undefined;
    lines.push(line);
  }
  return { text: note.slice(0, blank + 1), lines };
}

/**
 * Read a signed note. The text is everything up to the last empty line, and every
 * line after it must be a signature line.
 */
export function readNote(note: Uint8Array): Note {
  const read = parseNote(note);
  if (read === undefined) throw new LogError("log.checkpoint");
  return read;
}

const sameLine = (a: NoteLine, b: NoteLine | undefined): boolean =>
  b !== undefined && a.name === b.name && equal(a.id, b.id) && equal(a.signature, b.signature);

/** Print a signed note. Refuses parts that a reader would not read back. */
export function printNote(note: Note): Bytes {
  const bytes = concat(
    note.text,
    Uint8Array.of(0x0a),
    ...note.lines.map((line) =>
      encoder.encode(`— ${line.name} ${base64(concat(line.id, line.signature))}\n`),
    ),
  );
  const read = parseNote(bytes);
  if (
    read === undefined ||
    !equal(read.text, note.text) ||
    read.lines.length !== note.lines.length ||
    !note.lines.every((line, i) => sameLine(line, read.lines[i]))
  )
    throw new LogError("argument");
  return bytes;
}

function parseCheckpoint(text: Uint8Array): Checkpoint | undefined {
  if (text.length === 0 || text[text.length - 1] !== 0x0a || !noteText(text)) return undefined;
  const [origin, size, root, ...extensions] = splitBytes(text.subarray(0, -1), 0x0a);
  if (origin === undefined || size === undefined || root === undefined) return undefined;
  const count = readDecimal(size),
    hash = readBase64(root);
  if (
    !cosignerName(origin) ||
    extensions.some((line) => line.length === 0) ||
    count === undefined ||
    hash === undefined ||
    hash.length !== 32
  )
    return undefined;
  return {
    origin: decoder.decode(origin),
    size: count,
    root: hash,
    extensions: extensions.map((line) => decoder.decode(line)),
  };
}

/** Read the text of a checkpoint: an origin, a size and a root, then extension lines. */
export function readCheckpoint(text: Uint8Array): Checkpoint {
  const read = parseCheckpoint(text);
  if (read === undefined) throw new LogError("log.checkpoint");
  return read;
}

/** Print the text of a checkpoint. Refuses parts that a reader would not read back. */
export function printCheckpoint(checkpoint: Checkpoint): Bytes {
  const text = encoder.encode(
    [checkpoint.origin, String(checkpoint.size), base64(checkpoint.root), ...checkpoint.extensions]
      .map((line) => line + "\n")
      .join(""),
  );
  const read = parseCheckpoint(text);
  if (
    read === undefined ||
    read.origin !== checkpoint.origin ||
    read.size !== checkpoint.size ||
    !equal(read.root, checkpoint.root) ||
    read.extensions.length !== checkpoint.extensions.length ||
    !checkpoint.extensions.every((line, i) => line === read.extensions[i])
  )
    throw new LogError("argument");
  return text;
}

// Signature types. A type may have several schemes: it then carries one public
// key and one signature for each, side by side, and every one must verify the
// message. A composite, whose halves sign a value made from the message and not
// the message itself, is one scheme with one verifier, and so a type of one part.

/** A signature primitive: the exact sizes of its public key and signature, and its verifier. */
export interface SignatureScheme {
  readonly name: string;
  readonly keyBytes: number;
  readonly signatureBytes: number;
  readonly verify: (key: Bytes, message: Bytes, signature: Bytes) => Promise<boolean>;
}

/**
 * What the signatures of a type are made over: the text of the note (as type
 * 0x01 of signed-note), a time and the checkpoint under `cosignature/v1` (as type
 * 0x04), or the `CosignedSubtree` structure under `subtree/v1` (as type 0x06).
 * The last two put eight bytes of time before the signature.
 */
export type MessageForm = "note" | "cosignature/v1" | "subtree/v1";

/** A signature type: its identifier, the form of its message, and its schemes. */
export interface SignatureType {
  readonly id: Bytes;
  readonly form: MessageForm;
  readonly parts: readonly SignatureScheme[];
}

/** A verifier key: a signature type and the public keys of its parts, side by side. */
export interface VerifierKey {
  readonly type: SignatureType;
  readonly material: Bytes;
}

/** A verifier key with the name it signs under. */
export interface NamedKey {
  readonly name: string;
  readonly key: VerifierKey;
}

function base64Url(bytes: Uint8Array): string {
  return base64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/**
 * RSASSA-PSS (RFC 8017 §8.1) with SHA-256, MGF1 over SHA-256, 32 bytes of salt
 * and a 2048-bit modulus. The key is the modulus as 256 bytes, most significant
 * first, and the public exponent is 65537.
 */
export const rsaPssSha256: SignatureScheme = {
  name: "rsa2048-pss-sha256",
  keyBytes: 256,
  signatureBytes: 256,
  verify: async (key, message, signature) => {
    if (key.length !== 256 || signature.length !== 256) return false;
    if ((key[0] ?? 0) < 128 || (key[255] ?? 0) % 2 === 0) return false;
    const imported = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: base64Url(key), e: "AQAB" },
      { name: "RSA-PSS", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return crypto.subtle.verify({ name: "RSA-PSS", saltLength: 32 }, imported, signature, message);
  },
};

/**
 * A scheme whose sizes are known and whose signatures this module cannot check
 * yet. It accepts none, so a key of such a scheme can be named, its key ID
 * computed and its verifier key read, and nothing it signs is accepted.
 */
function unchecked(name: string, keyBytes: number, signatureBytes: number): SignatureScheme {
  return { name, keyBytes, signatureBytes, verify: () => Promise.resolve(false) };
}

/** Ed25519 (RFC 8032): a 32-byte key and a 64-byte signature. Not checked yet. */
export const ed25519: SignatureScheme = unchecked("ed25519", 32, 64);

/** ML-DSA-44 (FIPS 204): a 1312-byte key and a 2420-byte signature. Not checked yet. */
export const mlDsa44: SignatureScheme = unchecked("ml-dsa-44", 1312, 2420);

/**
 * The type with these schemes and this form, under the identifier for a type the
 * signed-note document assigns no byte to: 0xff, a label that names the form and
 * the schemes, and a zero byte. The names of the schemes are joined by plus
 * signs, so a name is printable ASCII with no space and no plus sign: a scheme
 * that checks two signatures as one, as a composite does, has one name and is
 * one part, and its identifier is not that of two schemes side by side.
 */
export function customType(form: MessageForm, parts: readonly SignatureScheme[]): SignatureType {
  if (parts.some((part) => !/^[!-*,-~]+$/.test(part.name))) throw new LogError("argument");
  const label = `SafeVote/note-1/${form}/${parts.map((part) => part.name).join("+")}`;
  return { id: concat(Uint8Array.of(0xff), encoder.encode(label), Uint8Array.of(0)), form, parts };
}

/** The types a verifier accepts unless it is given another list. */
export const defaultTypes: readonly SignatureType[] = [
  customType("note", [rsaPssSha256]),
  customType("cosignature/v1", [rsaPssSha256]),
  customType("subtree/v1", [rsaPssSha256]),
];

/**
 * The types the C2SP documents assign a byte to and a checkpoint may carry: 0x01,
 * an Ed25519 signature of the log over the note; 0x04, a timestamped Ed25519
 * cosignature; and 0x06, a timestamped ML-DSA-44 cosignature. Their schemes are
 * not checked yet, so none of them is accepted. A caller that can check one
 * gives a type with the same identifier and form and its own scheme.
 */
export const assignedTypes: readonly SignatureType[] = [
  { id: Uint8Array.of(0x01), form: "note", parts: [ed25519] },
  { id: Uint8Array.of(0x04), form: "cosignature/v1", parts: [ed25519] },
  { id: Uint8Array.of(0x06), form: "subtree/v1", parts: [mlDsa44] },
];

const sum = (sizes: readonly number[]): number => sizes.reduce((total, size) => total + size, 0);
const keyBytes = (type: SignatureType): number => sum(type.parts.map((part) => part.keyBytes));
const signatureBytes = (type: SignatureType): number =>
  sum(type.parts.map((part) => part.signatureBytes));

/** The public key of each part of a key, in order. */
function partKeys(key: VerifierKey): Uint8Array[] {
  const keys: Uint8Array[] = [];
  let offset = 0;
  for (const part of key.type.parts) {
    keys.push(key.material.subarray(offset, offset + part.keyBytes));
    offset += part.keyBytes;
  }
  return keys;
}

/** The bytes of a name that passes a check, or a refusal. */
function nameBytes(name: string, ok: (bytes: Uint8Array) => boolean): Bytes {
  const bytes = wellFormed(name);
  if (bytes === undefined || !ok(bytes)) throw new LogError("argument");
  return bytes;
}

function keyIdOf(name: Uint8Array, key: VerifierKey): Bytes {
  return sha256(name, Uint8Array.of(0x0a), key.type.id, key.material).slice(0, 4);
}

/**
 * The key ID of signed-note: the first four bytes of the SHA-256 of the key name,
 * a newline, the type identifier and the public key.
 */
export function keyId(name: string, key: VerifierKey): Bytes {
  return keyIdOf(nameBytes(name, keyName), key);
}

/** The verifier key of signed-note: `<name>+<key ID in hex>+<base64 of type and key>`. */
export function printVerifierKey(name: string, key: VerifierKey): string {
  const id = keyId(name, key);
  if (key.material.length !== keyBytes(key.type)) throw new LogError("argument");
  return `${name}+${hex(id)}+${base64(concat(key.type.id, key.material))}`;
}

/**
 * Read a verifier key against a list of types. Its type is the first whose
 * identifier starts the decoded bytes and whose key size is what remains, and
 * its key ID must be the one `keyId` computes.
 */
export function readVerifierKey(types: readonly SignatureType[], text: string): NamedKey {
  const bytes = wellFormed(text);
  const plus = bytes?.indexOf(0x2b) ?? -1;
  if (bytes === undefined || plus < 0) throw new LogError("argument");
  const name = bytes.subarray(0, plus),
    id = bytes.subarray(plus + 1, plus + 9);
  if (!keyName(name) || id.length !== 8 || bytes[plus + 9] !== 0x2b) throw new LogError("argument");
  const material = readBase64(bytes.subarray(plus + 10));
  const type = types.find(
    (candidate) =>
      material !== undefined &&
      equal(material.subarray(0, candidate.id.length), candidate.id) &&
      material.length === candidate.id.length + keyBytes(candidate),
  );
  if (material === undefined || type === undefined) throw new LogError("argument");
  const key = { type, material: material.slice(type.id.length) };
  if (!equal(encoder.encode(hex(keyIdOf(name, key))), id)) throw new LogError("argument");
  return { name: decoder.decode(name), key };
}

function messageOf(
  form: MessageForm,
  name: Uint8Array,
  time: number,
  checkpoint: Checkpoint,
  text: Uint8Array,
): Bytes {
  if (form === "note") return text.slice();
  if (form === "cosignature/v1")
    return concat(encoder.encode(`cosignature/v1\ntime ${time}\n`), text);
  const origin = encoder.encode(checkpoint.origin);
  return concat(
    encoder.encode("subtree/v1\n\0"),
    Uint8Array.of(name.length),
    name,
    bigEndian64(time),
    Uint8Array.of(origin.length),
    origin,
    bigEndian64(0),
    bigEndian64(checkpoint.size),
    checkpoint.root,
  );
}

/**
 * The message a signature of a form is made over, for the signer `name`, the time
 * `time` in seconds since the epoch, and the checkpoint whose text is `text`. The
 * `note` form is the text itself. `cosignature/v1` puts a label and the time
 * before the text. `subtree/v1` is the `CosignedSubtree` structure, which names
 * the signer and leaves out the extension lines of the checkpoint.
 */
export function signedMessage(
  form: MessageForm,
  name: string,
  time: number,
  text: Uint8Array,
): Bytes {
  const checkpoint = readCheckpoint(text);
  const who = nameBytes(name, cosignerName);
  if (!isCount(time)) throw new LogError("argument");
  return messageOf(form, who, time, checkpoint, text);
}

/** The time at the head of a signature of a timed form. */
function stamp(signature: Uint8Array): number | undefined {
  if (signature.length < 8) return undefined;
  const view = new DataView(signature.buffer, signature.byteOffset, 8);
  const high = view.getUint32(0);
  return high > 0x1fffff ? undefined : high * 0x100000000 + view.getUint32(4);
}

/** Whether a key and a signature of a type verify a message: sizes are exact and every part verifies. */
async function partsOK(
  type: SignatureType,
  key: Uint8Array,
  message: Bytes,
  signature: Uint8Array,
): Promise<boolean> {
  if (type.parts.length === 0) return false;
  if (key.length !== keyBytes(type) || signature.length !== signatureBytes(type)) return false;
  let keyAt = 0,
    signatureAt = 0;
  for (const part of type.parts) {
    const partKey = key.slice(keyAt, keyAt + part.keyBytes),
      partSignature = signature.slice(signatureAt, signatureAt + part.signatureBytes);
    let ok: boolean;
    try {
      ok = await part.verify(partKey, message, partSignature);
    } catch {
      ok = false;
    }
    if (!ok) return false;
    keyAt += part.keyBytes;
    signatureAt += part.signatureBytes;
  }
  return true;
}

/** Whether the signature of a line verifies under a key of the signer `name`. */
async function lineOK(
  name: Uint8Array,
  key: VerifierKey,
  checkpoint: Checkpoint,
  text: Uint8Array,
  signature: Uint8Array,
): Promise<boolean> {
  const { form } = key.type;
  if (form === "note")
    return partsOK(key.type, key.material, messageOf(form, name, 0, checkpoint, text), signature);
  const time = stamp(signature);
  if (time === undefined) return false;
  const message = messageOf(form, name, time, checkpoint, text);
  return partsOK(key.type, key.material, message, signature.subarray(8));
}

// Which checkpoints a verifier accepts.

/**
 * A signer, the log or a witness: one name and the keys that must all sign. A
 * witness of the format 2 draft has two keys, and its two cosignature lines must
 * both verify for it to count.
 */
export interface Signer {
  readonly name: string;
  readonly keys: readonly VerifierKey[];
}

/**
 * The log, its witnesses, and how many witnesses must cosign. A threshold of
 * zero asks for the log's signature alone, which is what a witness checks before
 * it cosigns.
 */
export interface Policy {
  readonly origin: string;
  readonly log: Signer;
  readonly witnesses: readonly Signer[];
  readonly threshold: number;
}

/** An accepted checkpoint. */
export interface Verified {
  readonly checkpoint: Checkpoint;
  /** The positions in the policy of the witnesses that cosigned, in order. */
  readonly cosigners: readonly number[];
  /** For each cosigner, the time the line of each of its keys carries, where its type has one. */
  readonly times: readonly (readonly (number | undefined)[])[];
  /** The same for the keys of the log. */
  readonly log: readonly (number | undefined)[];
}

const reference = (name: string, id: Uint8Array): string => `${name}+${hex(id)}`;

function signerOK(signer: Signer): boolean {
  const name = wellFormed(signer.name);
  return (
    name !== undefined &&
    cosignerName(name) &&
    signer.keys.length > 0 &&
    signer.keys.every(
      (key) => key.type.parts.length > 0 && key.material.length === keyBytes(key.type),
    )
  );
}

/**
 * Whether a policy is well formed: names are cosigner names, every key has the
 * size its type fixes, no name and key ID stands for two keys, no public key is
 * used twice, and it does not ask for more witnesses than it names. A public key
 * used twice would let one signature count for two signers, because the
 * `cosignature/v1` message does not name its signer.
 */
function policyOK(policy: Policy): boolean {
  const origin = wellFormed(policy.origin);
  const signers = [policy.log, ...policy.witnesses];
  if (origin === undefined || !cosignerName(origin) || !signers.every(signerOK)) return false;
  const references = signers.flatMap((signer) =>
    signer.keys.map((key) => reference(signer.name, keyIdOf(encoder.encode(signer.name), key))),
  );
  const parts = signers.flatMap((signer) => signer.keys.flatMap((key) => partKeys(key).map(hex)));
  return (
    new Set(references).size === references.length &&
    new Set(parts).size === parts.length &&
    isCount(policy.threshold) &&
    policy.threshold <= policy.witnesses.length
  );
}

/** What a note holds for one key of a signer. */
interface KeyState {
  /** The note has a line with the signer's name and the key's ID. */
  readonly line: boolean;
  /** That line verifies. */
  readonly ok: boolean;
  /** The time the line carries, if it verifies and its type has one. */
  readonly time: number | undefined;
}

/**
 * Verify a signed checkpoint under a policy. In this order: the policy is well
 * formed; the note is a signed checkpoint in which no two lines carry the same
 * name and key ID; it is for this log; the log signed with every one of its keys;
 * no line under a witness's key fails; and at least `threshold` witnesses signed
 * with every one of their keys. Lines of keys the policy does not name are
 * ignored. Rejects with a `LogError` otherwise.
 */
export async function verifyCheckpoint(policy: Policy, note: Uint8Array): Promise<Verified> {
  if (!policyOK(policy)) throw new LogError("definition.invalid");
  const { text, lines } = readNote(note);
  const checkpoint = readCheckpoint(text);
  const byReference = new Map(lines.map((line) => [reference(line.name, line.id), line]));
  if (byReference.size !== lines.length) throw new LogError("log.checkpoint");
  if (checkpoint.origin !== policy.origin) throw new LogError("log.origin");
  const stateOf = async (signer: Signer): Promise<KeyState[]> => {
    const name = encoder.encode(signer.name);
    const states: KeyState[] = [];
    for (const key of signer.keys) {
      const line = byReference.get(reference(signer.name, keyIdOf(name, key)));
      const ok = line !== undefined && (await lineOK(name, key, checkpoint, text, line.signature));
      const timed = ok && line !== undefined && key.type.form !== "note";
      states.push({
        line: line !== undefined,
        ok,
        time: timed ? stamp(line.signature) : undefined,
      });
    }
    return states;
  };
  // A signer has signed if it has a key and every one of its keys has a line that verifies.
  const signed = (states: readonly KeyState[]): boolean =>
    states.length > 0 && states.every((state) => state.ok);
  const log = await stateOf(policy.log);
  if (!signed(log)) throw new LogError("log.signature");
  const witnesses: KeyState[][] = [];
  for (const witness of policy.witnesses) witnesses.push(await stateOf(witness));
  if (witnesses.some((states) => states.some((state) => state.line && !state.ok)))
    throw new LogError("close.cosignature");
  const cosigners = witnesses.flatMap((states, i) => (signed(states) ? [i] : []));
  if (cosigners.length < policy.threshold) throw new LogError("close.quorum");
  return {
    checkpoint,
    cosigners,
    times: cosigners.map((i) => (witnesses[i] ?? []).map((state) => state.time)),
    log: log.map((state) => state.time),
  };
}

/**
 * Check a receipt offline: the entry is no longer than a log entry may be, the
 * checkpoint verifies under the policy, and the proof shows that `entry` is entry
 * `index` of the log the checkpoint commits to. Rejects with a `LogError` otherwise.
 */
export async function verifyReceipt(
  policy: Policy,
  entry: Uint8Array,
  index: number,
  proof: readonly Uint8Array[],
  note: Uint8Array,
): Promise<Verified> {
  if (entry.length > maxEntryBytes) throw new LogError("row.oversize");
  const verified = await verifyCheckpoint(policy, note);
  const { size, root } = verified.checkpoint;
  if (!verifyInclusion(index, size, leafHash(entry), proof, root))
    throw new LogError("log.inclusion");
  return verified;
}

/**
 * Check that a later checkpoint only appends to an earlier one: both are of one
 * log, they do not give one size two roots, and the proof shows that the entries
 * of the earlier are the first entries of the later. Throws a `LogError` otherwise.
 */
export function verifyAppend(
  older: Checkpoint,
  newer: Checkpoint,
  proof: readonly Uint8Array[],
): void {
  if (older.origin !== newer.origin) throw new LogError("log.origin");
  if (older.size === newer.size && !equal(older.root, newer.root))
    throw new LogError("close.conflict");
  if (!verifyConsistency(older.size, newer.size, older.root, newer.root, proof))
    throw new LogError("log.consistency");
}

// Writing signatures. The private keys stay with the caller.

/** Signs a message with part `part` of a key and gives the signature of that part's scheme. */
export type Sign = (part: number, message: Bytes) => Promise<Uint8Array>;

/**
 * The signature line of a key of the signer `name` over the checkpoint whose text
 * is `text`. `sign` is called once for each part of the key's type. A type whose
 * form is timed needs `time`, in seconds since the epoch.
 */
export async function signLine(
  name: string,
  key: VerifierKey,
  text: Uint8Array,
  sign: Sign,
  time?: number,
): Promise<NoteLine> {
  const checkpoint = readCheckpoint(text);
  const who = nameBytes(name, cosignerName);
  const timed = key.type.form !== "note";
  if (key.type.parts.length === 0 || key.material.length !== keyBytes(key.type))
    throw new LogError("argument");
  if (timed && (time === undefined || !isCount(time))) throw new LogError("argument");
  const message = messageOf(key.type.form, who, time ?? 0, checkpoint, text);
  const signatures: Uint8Array[] = [];
  for (const [i, part] of key.type.parts.entries()) {
    const signature = await sign(i, message);
    if (signature.length !== part.signatureBytes) throw new LogError("argument");
    signatures.push(signature);
  }
  const head = timed ? [bigEndian64(time ?? 0)] : [];
  return { name, id: keyIdOf(who, key), signature: concat(...head, ...signatures) };
}

/** A note with more signature lines after the ones it has. */
export function addLines(note: Uint8Array, lines: readonly NoteLine[]): Bytes {
  const read = readNote(note);
  return printNote({ text: read.text, lines: [...read.lines, ...lines] });
}
