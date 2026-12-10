// The witnessed Merkle log of the format 2 draft: engine/log.ts and SafeVote/Log.
// Both give the recorded reply to every vector, agree with a plain reading of
// RFC 9162 on every tree up to 33 entries, and agree on a log of 70,000 entries
// served as tiles. The TypeScript also does what a log writer, a witness and a
// voter's device need. Run after "make build".
import assert from "node:assert/strict";
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build as bundle } from "esbuild";
import * as log from "../engine/log.ts";
import { recordSigner } from "./sig/composite.ts";
import { rngFor } from "./fuzz/prng.ts";
import { answer, canonical, hex, isFields, unhex, type Reply } from "./log/answer.ts";
import { leanExecutable, leanReplies } from "./log/lean.ts";
import {
  keyPool,
  lineBy,
  secretOf,
  signerOf,
  types,
  wirePolicy,
  wireType,
  type Party,
} from "./log/sign.ts";

if (!existsSync(leanExecutable))
  throw Error(`The Lean verifier is not built: ${leanExecutable} is missing. Run make build.`);

const encoder = new TextEncoder();
const utf8 = (value: string): log.Bytes => encoder.encode(value);
const text = (value: string): string => hex(utf8(value));
const number = (value: number): string => String(value);
const hexes = (list: readonly Uint8Array[]): string[] => list.map(hex);
const done = (result: unknown): Reply => ({ ok: true, result });
const refused = (error: string): Reply => ({ ok: false, error });
const rng = rngFor(20261209, "test-log");
let requests = 0;

/** The replies of both implementations to these requests, which must be the same. */
async function both(what: string, list: readonly unknown[]): Promise<Reply[]> {
  const lean = await leanReplies(list);
  const replies: Reply[] = [];
  for (const [i, request] of list.entries()) {
    const reply = await answer(request);
    const other = lean[i];
    assert.ok(other, `${what}: Lean gave no reply to request ${i}`);
    assert.equal(canonical(other), canonical(reply), `${what}: request ${i}, Lean and TypeScript`);
    replies.push(reply);
  }
  requests += list.length;
  return replies;
}

/** Both implementations give each request the reply stated. */
async function expectAll(
  what: string,
  list: readonly (readonly [request: unknown, reply: Reply])[],
): Promise<void> {
  const replies = await both(
    what,
    list.map(([request]) => request),
  );
  for (const [i, [, wanted]] of list.entries()) {
    const reply = replies[i];
    assert.ok(reply);
    assert.equal(canonical(reply), canonical(wanted), `${what}: request ${i}`);
  }
}

const codeOf = async (work: () => unknown): Promise<string> => {
  try {
    await work();
  } catch (cause) {
    if (cause instanceof log.LogError) return cause.code;
    throw cause;
  }
  return "accepted";
};

// SHA-256 is written out in the module, so that a tree of a million entries
// needs no round trip to WebCrypto for each hash. Node's is the reference.
const digest = (...parts: readonly Uint8Array[]): Buffer => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};
for (const length of [...Array.from({ length: 200 }).keys(), 255, 256, 257, 1000, 65535, 70001]) {
  const data = rng.bytes(length);
  const cut = rng.below(length + 1);
  assert.equal(hex(log.sha256(data)), hex(digest(data)), `SHA-256 of ${length} bytes`);
  assert.equal(hex(log.sha256(data.subarray(0, cut), data.subarray(cut))), hex(digest(data)));
}

// RFC 9162 §2.1, read plainly: MTH, PATH and PROOF by the recursion of the text.
const split = (size: number): number => {
  let k = 1;
  while (2 * k < size) k *= 2;
  return k;
};
function mth(list: readonly Uint8Array[]): Buffer {
  const [only] = list;
  if (only === undefined) return digest();
  if (list.length === 1) return digest(Uint8Array.of(0), only);
  const k = split(list.length);
  return digest(Uint8Array.of(1), mth(list.slice(0, k)), mth(list.slice(k)));
}
function path(index: number, list: readonly Uint8Array[]): Buffer[] {
  if (list.length <= 1) return [];
  const k = split(list.length);
  return index < k
    ? [...path(index, list.slice(0, k)), mth(list.slice(k))]
    : [...path(index - k, list.slice(k)), mth(list.slice(0, k))];
}
function subproof(first: number, list: readonly Uint8Array[], whole: boolean): Buffer[] {
  if (first === list.length) return whole ? [] : [mth(list)];
  const k = split(list.length);
  return first <= k
    ? [...subproof(first, list.slice(0, k), whole), mth(list.slice(k))]
    : [...subproof(first - k, list.slice(k), false), mth(list.slice(0, k))];
}

const small: (readonly [unknown, Reply])[] = [];
for (let size = 0; size <= 33; size++) {
  const list = Array.from({ length: size }, () => rng.bytes(rng.below(12)));
  const all = hexes(list);
  const root = hex(mth(list));
  small.push([["mth", all], done(root)]);
  for (const [index, entry] of list.entries()) {
    const proof = hexes(path(index, list));
    const leaf = hex(digest(Uint8Array.of(0), entry));
    small.push(
      [["inclusion-proof", number(index), all], done(proof)],
      [
        ["inclusion-verify", number(index), number(size), leaf, proof, root],
        done({ accept: true, root }),
      ],
    );
  }
  for (let first = 0; first <= size; first++) {
    // The RFC defines PROOF for 0 < first < size. Nothing is needed from the empty tree.
    const proof = first === 0 ? [] : hexes(subproof(first, list, true));
    const before = hex(mth(list.slice(0, first)));
    small.push(
      [["consistency-proof", number(first), all], done(proof)],
      [
        ["consistency-verify", number(first), number(size), before, root, proof],
        done({ accept: true, roots: first === 0 ? null : [before, root] }),
      ],
    );
  }
}
await expectAll("trees up to 33 entries", small);

// The vectors: each request gets the recorded reply from both implementations.
interface Vector {
  readonly name: string;
  readonly source: string;
  readonly wantErr: boolean | undefined;
  readonly deviation: string | undefined;
  readonly request: unknown;
  readonly reply: Reply;
}
function replyOf(value: unknown): Reply {
  assert.ok(isFields(value));
  if (value["ok"] === true) return { ok: true, result: value["result"] };
  assert.ok(value["ok"] === false && typeof value["error"] === "string");
  return { ok: false, error: value["error"] };
}
function vectorOf(value: unknown): Vector {
  assert.ok(isFields(value));
  const { name, source, wantErr, deviation, request, reply } = value;
  assert.ok(typeof name === "string" && typeof source === "string");
  assert.ok(wantErr === undefined || typeof wantErr === "boolean");
  assert.ok(deviation === undefined || typeof deviation === "string");
  return { name, source, wantErr, deviation, request, reply: replyOf(reply) };
}
const file: unknown = JSON.parse(
  readFileSync(new URL("log/vectors.json", import.meta.url), "utf8"),
);
assert.ok(isFields(file) && Array.isArray(file["vectors"]) && isFields(file["sources"]));
const vectors = file["vectors"].map(vectorOf);
await expectAll(
  "vectors",
  vectors.map((vector) => [vector.request, vector.reply]),
);
// What the public test data expects of a verifier is what these verifiers do,
// but for the differences the file states.
const fromMerkle = vectors.filter((vector) => vector.wantErr !== undefined);
assert.equal(fromMerkle.length, 196);
for (const { name, wantErr, deviation, reply } of fromMerkle) {
  const accepted = reply.ok && isFields(reply.result) && reply.result["accept"] === true;
  if (deviation === undefined) assert.equal(accepted, !wantErr, name);
  else assert.equal(accepted, false, name);
}
assert.equal(fromMerkle.filter((vector) => vector.deviation !== undefined).length, 3);
const merkle = file["sources"]["merkle"];
assert.ok(isFields(merkle) && typeof merkle["revision"] === "string" && merkle["terms"]);
assert.ok(existsSync(new URL("log/Apache-2.0.txt", import.meta.url)));

// A log of 70,000 entries, the example of tlog-tiles: 273 full level 0 tiles, one
// partial of width 112, one full level 1 tile, one partial of width 17, and one
// partial level 2 tile of width 1.
const entries = Array.from({ length: 70000 }, (_, i) => utf8(`entry ${i}`));
const built = log.build(entries);
assert.equal(hex(built.root), hex(log.treeHash(entries)));
assert.equal(built.tiles.length, 277);
assert.deepEqual(
  built.tiles.slice(273).map((tile) => [tile.level, tile.index, tile.hashes.length / 32]),
  [
    [0, 273, 112],
    [1, 0, 256],
    [1, 1, 17],
    [2, 0, 1],
  ],
);
assert.equal(built.bundles.length, 274);
assert.deepEqual(
  built.bundles.flatMap((made) => hexes(log.readBundle(made.data))),
  hexes(entries),
);

// What a log publishes, by path, and a reader that fetches from it.
const published = new Map<string, Uint8Array>();
for (const tile of built.tiles)
  published.set(log.tilePath(tile.level, tile.index, tile.hashes.length / 32), tile.hashes);
for (const made of built.bundles) published.set(log.entriesPath(made.index, made.width), made.data);
assert.ok(published.has("tile/0/273.p/112") && published.has("tile/2/000.p/1"));
assert.ok(published.has("tile/entries/273.p/112") && published.has("tile/entries/000"));
const fetched = (wanted: readonly log.TileCoordinate[]): log.Tile[] =>
  wanted.map(({ level, index, width }) => {
    const hashes = published.get(log.tilePath(level, index, width));
    assert.ok(hashes, `the log serves tile/${level}/${index} of width ${width}`);
    return { level, index, hashes: new Uint8Array(hashes) };
  });
const sent = (tiles: readonly log.Tile[]): unknown[] =>
  tiles.map((tile) => [number(tile.level), number(tile.index), hex(tile.hashes)]);

const forRoot = fetched(log.tilesForRoot(70000));
assert.equal(forRoot.length, 3);
assert.equal(hex(log.rootFrom(log.tileSource(forRoot), 70000)), hex(built.root));
const large: (readonly [unknown, Reply])[] = [
  [["mth", hexes(entries)], done(hex(built.root))],
  [["tiles-root", "70000", sent(forRoot)], done(hex(built.root))],
];
// The number of hashes PATH of RFC 9162 gives for an entry: 17 at the left edge
// of this tree, and fewer at its right.
const depth = (index: number, size: number): number => {
  if (size <= 1) return 0;
  const k = split(size);
  return 1 + (index < k ? depth(index, k) : depth(index - k, size - k));
};
assert.deepEqual([depth(0, 70000), depth(69999, 70000)], [17, 9]);
let most = 0;
for (const index of [0, 1, 255, 256, 65535, 65536, 69887, 69888, 69999, rng.below(70000)]) {
  const tiles = fetched(log.tilesForInclusion(index, 70000));
  most = Math.max(most, tiles.length);
  const proof = log.inclusionFrom(log.tileSource(tiles), index, 70000);
  const leaf = log.leafHash(entries[index] ?? new Uint8Array(0));
  assert.ok(log.verifyInclusion(index, 70000, leaf, proof, built.root), `entry ${index}`);
  assert.equal(proof.length, depth(index, 70000), `the proof of entry ${index}`);
  large.push(
    [["tiles-inclusion", number(index), "70000", sent(tiles)], done(hexes(proof))],
    [
      ["inclusion-verify", number(index), "70000", hex(leaf), hexes(proof), hex(built.root)],
      done({ accept: true, root: hex(built.root) }),
    ],
  );
}
// A proof needs few tiles: the tile of the leaf, and one at each level above for the rest.
assert.ok(most <= 6, `an inclusion proof read ${most} tiles`);
for (const first of [1, 255, 256, 257, 65535, 65536, 65537, 69999, 70000, 1 + rng.below(69999)]) {
  const tiles = fetched(log.tilesForConsistency(first, 70000));
  const proof = log.consistencyFrom(log.tileSource(tiles), first, 70000);
  // The earlier root, from the tiles of the larger log. A log may delete a partial
  // tile once it has a wider one at its place, so the reader asks for each tile at
  // the width the log has now.
  const now = log
    .tilesForRoot(first)
    .map(({ level, index }) => ({ level, index, width: log.tileWidth(70000, level, index) }));
  const before = log.rootFrom(log.tileSource(fetched(now)), first);
  assert.equal(hex(before), hex(log.treeHash(entries.slice(0, first))));
  assert.ok(log.verifyConsistency(first, 70000, before, built.root, proof), `size ${first}`);
  large.push(
    [["tiles-consistency", number(first), "70000", sent(tiles)], done(hexes(proof))],
    [
      ["consistency-verify", number(first), "70000", hex(before), hex(built.root), hexes(proof)],
      done({
        accept: true,
        roots: [hex(before), hex(built.root)],
      }),
    ],
  );
}
await expectAll("a log of 70,000 entries", large);

// An entry is at most 65,535 bytes: an entry bundle gives its length two bytes.
const longest = new Uint8Array(65535);
const tooLong = new Uint8Array(65536);
assert.equal(log.build([longest]).size, 1);
assert.equal(await codeOf(() => log.build([tooLong])), "row.oversize");
assert.equal(await codeOf(() => log.printBundle([tooLong])), "row.oversize");
assert.equal(log.readBundle(log.printBundle([longest, new Uint8Array(0)])).length, 2);
// A bundle of too many entries is refused for the entry that is too long first.
const crowd = Array.from({ length: 257 }, () => "00");
await expectAll("the longest entry", [
  [["bundle-print", [hex(tooLong)]], refused("row.oversize")],
  [["bundle-print", [...crowd.slice(1), hex(tooLong)]], refused("row.oversize")],
  [["bundle-print", crowd], refused("argument")],
  [["inclusion-proof", "0", [hex(tooLong)]], refused("row.oversize")],
  [["consistency-proof", "0", [hex(tooLong)]], refused("row.oversize")],
  [["tile", "0", "0", [hex(tooLong)]], refused("row.oversize")],
  [["inclusion-proof", "0", [hex(longest)]], done([])],
  [["mth", [hex(tooLong)]], done(hex(log.leafHash(tooLong)))],
]);

// Sizes, indexes, widths and times are whole numbers from 0 to 2^53 - 1. The
// module refuses anything else it is called with.
const firstLeaf = log.leafHash(entries[0] ?? new Uint8Array(0));
const firstProof = log.inclusionFrom(built.hashes, 0, 70000);
const numbered = log.printCheckpoint({
  origin: "log.example/numbers",
  size: 70000,
  root: built.root,
  extensions: [],
});
for (const wrong of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
  assert.equal(log.inclusionRoot(wrong, 70000, firstLeaf, firstProof), undefined);
  assert.equal(log.inclusionRoot(0, wrong, firstLeaf, firstProof), undefined);
  assert.equal(log.consistencyRoots(wrong, 70000, built.root, []), undefined);
  assert.equal(log.consistencyRoots(1, wrong, built.root, []), undefined);
  assert.ok(!log.verifyConsistency(wrong, 70000, built.root, built.root, []));
  assert.ok(!log.verifyConsistency(0, wrong, log.emptyHash(), built.root, []));
  const calls: (() => unknown)[] = [
    () => log.tilePath(wrong, 0, 256),
    () => log.tilePath(0, wrong, 256),
    () => log.tilePath(0, 0, wrong),
    () => log.entriesPath(wrong, 256),
    () => log.entriesPath(0, wrong),
    () => log.tileWidth(wrong, 0, 0),
    () => log.tileWidth(70000, wrong, 0),
    () => log.tileWidth(70000, 0, wrong),
    () => log.tilesOf(wrong),
    () => log.rootFrom(built.hashes, wrong),
    () => log.inclusionFrom(built.hashes, wrong, 70000),
    () => log.inclusionFrom(built.hashes, 0, wrong),
    () => log.consistencyFrom(built.hashes, wrong, 70000),
    () => log.consistencyFrom(built.hashes, 1, wrong),
    () => log.signedMessage("cosignature/v1", "witness.example/a", wrong, numbered),
  ];
  for (const [i, call] of calls.entries())
    assert.equal(await codeOf(call), "argument", `call ${i} with ${wrong}`);
}

// A note is at most 1 MiB: text, an empty line and here one signature line of 15 bytes.
const noteOfSize = (size: number): log.Bytes => utf8(`${"a".repeat(size - 17)}\n\n— x AAAAAAA=\n`);
const widest = noteOfSize(log.maxNoteBytes);
assert.equal(widest.length, 1048576);
await expectAll("the largest note", [
  [
    ["note-read", hex(widest)],
    done({
      text: hex(widest.subarray(0, widest.length - 16)),
      lines: [[text("x"), "00000000", "00"]],
    }),
  ],
  [["note-read", hex(noteOfSize(log.maxNoteBytes + 1))], refused("log.checkpoint")],
]);

// Names: every code point below U+3100 and a few above, alone as a key name. A
// name has no control character, no plus sign and no character with the Unicode
// property White_Space, which the engine's own tables supply here.
const known = [wireType(types.note)];
const material = hex(rng.bytes(256));
const points = [
  ...Array.from({ length: 0x3100 }).keys(),
  0xd7ff,
  0xe000,
  0xfeff,
  0xfffd,
  0x10000,
  0xe0001,
  0x10ffff,
];
const names = await both(
  "names",
  points.map((point) => [
    "key-id",
    text(String.fromCodePoint(point)),
    known,
    hex(types.note.id),
    material,
  ]),
);
for (const [i, point] of points.entries()) {
  const allowed =
    point >= 0x20 && point !== 0x2b && !/\p{White_Space}/u.test(String.fromCodePoint(point));
  assert.equal(names[i]?.ok, allowed, `U+${point.toString(16)} in a name`);
}

// A log writer, three witnesses and a voter, with synthetic keys.
const pool = keyPool(20261209);
let used = 0;
const take = (): ReturnType<typeof pool> => pool(used++);
const party = (name: string, ...kinds: (keyof typeof types)[]): Party => ({
  name,
  secrets: kinds.map((kind) => secretOf(types[kind], take, (length) => rng.bytes(length))),
});
const origin = "log.example/election-2026";
const operator = party(origin, "note");
// A witness with two keys signs two lines, as the draft's hybrid witness does.
const witnesses = [
  party("witness.example/north", "cosignature", "subtree"),
  party("witness.example/south", "hybridSubtree"),
  party("witness.example/east", "cosignature"),
];
const policy: log.Policy = {
  origin,
  log: signerOf(operator),
  witnesses: witnesses.map(signerOf),
  threshold: 2,
};
const [logSecret] = operator.secrets;
assert.ok(logSecret);

// The log writer signs a checkpoint over what it has published.
const ballots = Array.from({ length: 300 }, (_, i) => utf8(`ballot ${i}`));
const writer = log.build(ballots);
const head = log.printCheckpoint({ origin, size: writer.size, root: writer.root, extensions: [] });
const signed = log.printNote({ text: head, lines: [await lineBy(origin, logSecret, head)] });

// A witness checks the log's signature alone, then that the log only grew since
// the checkpoint it last cosigned, and adds its lines.
const trusted = { ...policy, threshold: 0 };
const last = log.readCheckpoint(
  log.printCheckpoint({
    origin,
    size: 120,
    root: log.treeHash(ballots.slice(0, 120)),
    extensions: [],
  }),
);
const seen = await log.verifyCheckpoint(trusted, signed);
assert.deepEqual(seen.cosigners, []);
const growth = log.consistencyFrom(writer.hashes, last.size, seen.checkpoint.size);
log.verifyAppend(last, seen.checkpoint, growth);
assert.equal(
  await codeOf(() => log.verifyAppend(last, seen.checkpoint, growth.slice(1))),
  "log.consistency",
);
const time = 1796083200;
const cosign = async (witness: Party, at: number): Promise<log.NoteLine[]> => {
  const lines: log.NoteLine[] = [];
  for (const secret of witness.secrets) lines.push(await lineBy(witness.name, secret, head, at));
  return lines;
};
const [north, south, east] = witnesses;
assert.ok(north && south && east);
const northLines = await cosign(north, time);
// A cosignature carries a time: a whole number within the limit.
const [northSecret] = north.secrets;
assert.ok(northSecret);
for (const wrong of [undefined, -1, 0.5, 2 ** 53])
  assert.equal(
    await codeOf(() => lineBy(north.name, northSecret, head, wrong)),
    "argument",
    `a cosignature at ${wrong}`,
  );
const cosigned = log.addLines(signed, [...northLines, ...(await cosign(south, time + 5))]);

// A voter's device checks a receipt offline: the entry, its index, the proof and the checkpoint.
const index = 211;
const ballot = ballots[index] ?? new Uint8Array(0);
const proof = log.inclusionFrom(writer.hashes, index, writer.size);
const receipt = await log.verifyReceipt(policy, ballot, index, proof, cosigned);
assert.deepEqual(receipt.cosigners, [0, 1]);
assert.deepEqual(receipt.times, [[time, time], [time + 5]]);
assert.deepEqual(receipt.log, [undefined]);
assert.equal(receipt.checkpoint.size, 300);
const refusal = (
  entry: Uint8Array,
  at: number,
  path_: readonly Uint8Array[],
  note: Uint8Array,
): Promise<string> => codeOf(() => log.verifyReceipt(policy, entry, at, path_, note));
assert.equal(await refusal(ballots[0] ?? ballot, index, proof, cosigned), "log.inclusion");
assert.equal(await refusal(ballot, index + 1, proof, cosigned), "log.inclusion");
assert.equal(await refusal(ballot, index, proof.slice(1), cosigned), "log.inclusion");
assert.equal(await refusal(tooLong, index, proof, cosigned), "row.oversize");
// The log's signature alone, one witness of two keys with one line, and a quorum.
assert.equal(await refusal(ballot, index, proof, signed), "close.quorum");
const oneLine = log.addLines(signed, [...northLines.slice(0, 1), ...(await cosign(east, time))]);
assert.equal(await refusal(ballot, index, proof, oneLine), "close.quorum");
const quorum = log.addLines(oneLine, northLines.slice(1));
assert.deepEqual((await log.verifyReceipt(policy, ballot, index, proof, quorum)).cosigners, [0, 2]);
// One part of a two-part signature that does not verify refuses the checkpoint.
const [southSecret] = south.secrets;
assert.ok(southSecret);
const halfSigned = await lineBy(south.name, southSecret, head, time, [undefined, { trailer: 1 }]);
const halfNote = log.addLines(quorum, [halfSigned]);
assert.equal(await refusal(ballot, index, proof, halfNote), "close.cosignature");
// The policy must be well formed, and the checkpoint must be this log's.
const unsound = { ...policy, threshold: 4 };
assert.equal(await codeOf(() => log.verifyCheckpoint(unsound, cosigned)), "definition.invalid");
for (const threshold of [-1, 1.5, Number.NaN, 2 ** 53])
  assert.equal(
    await codeOf(() => log.verifyCheckpoint({ ...policy, threshold }, cosigned)),
    "definition.invalid",
    `a threshold of ${threshold}`,
  );
const elsewhere = { ...policy, origin: "log.example/election-2027" };
assert.equal(await codeOf(() => log.verifyCheckpoint(elsewhere, cosigned)), "log.origin");
// Verifier keys are read and printed in the form of signed-note.
const vkey = log.printVerifierKey(origin, logSecret.key);
const read = log.readVerifierKey(log.defaultTypes, vkey);
assert.equal(read.name, origin);
assert.equal(hex(read.key.material), hex(logSecret.key.material));
assert.equal(hex(log.keyId(origin, read.key)), vkey.split("+")[1]);
// The identifier of a type joins the names of its schemes with plus signs, so a
// name holds none: a scheme that checks two signatures as one is one part.
assert.equal(
  hex(log.customType("subtree/v1", [log.mlDsa44, log.ed25519]).id),
  `ff${text("SafeVote/note-1/subtree/v1/ml-dsa-44+ed25519")}00`,
);
for (const name of ["ml-dsa-44+ed25519", "", "ml dsa", "ml-dsa-44\n", "café"]) {
  const scheme = { ...log.mlDsa44, name };
  assert.equal(await codeOf(() => log.customType("subtree/v1", [scheme])), "argument", name);
}

// The types the C2SP documents assign are in the module with schemes that accept
// nothing. A caller that can check Ed25519 and ML-DSA-44 gives its own schemes
// for the same identifiers: here Node's, which a browser at the floor lacks.
const jwkScheme = (
  name: string,
  keyBytes: number,
  signatureBytes: number,
  jwk: (key: string) => Record<string, string>,
): log.SignatureScheme => ({
  name,
  keyBytes,
  signatureBytes,
  verify: (key, message, signature) =>
    Promise.resolve(
      verify(
        null,
        message,
        createPublicKey({ key: jwk(Buffer.from(key).toString("base64url")), format: "jwk" }),
        signature,
      ),
    ),
});
const ed25519 = jwkScheme("ed25519", 32, 64, (x) => ({ kty: "OKP", crv: "Ed25519", x }));
const mlDsa44 = jwkScheme("ml-dsa-44", 1312, 2420, (pub) => ({
  kty: "AKP",
  alg: "ML-DSA-44",
  pub,
}));
const [noteType, cosignatureType, subtreeType] = log.assignedTypes;
assert.ok(noteType && cosignatureType && subtreeType);
const checked: log.SignatureType[] = [
  { ...noteType, parts: [ed25519] },
  { ...cosignatureType, parts: [ed25519] },
  { ...subtreeType, parts: [mlDsa44] },
];
const [logType, classicalType, postQuantumType] = checked;
assert.ok(logType && classicalType && postQuantumType);

// The example of signed-note: its verifier key verifies its note.
const exampleKey = log.readVerifierKey(
  checked,
  "example.com/foo+530d903a+AekyeRrm56hApGFkyQR4ZCbV54Id2LKaANYcrnKv3U2k",
);
const example = log.readNote(
  utf8(
    "This is an example message.\n\n— example.com/foo Uw2QOkn8srV1yJGh2VYRlL1Tnagv1YEq6TfXppzi2ONncAlTgK7Ztg1ERYNZXsYjOBH3mFXmRKuwHjG1Yu72IneyaQM=\n",
  ),
);
const [exampleLine] = example.lines;
assert.ok(exampleLine);
assert.equal(hex(exampleLine.id), hex(log.keyId(exampleKey.name, exampleKey.key)));
assert.ok(await ed25519.verify(exampleKey.key.material, example.text, exampleLine.signature));
assert.ok(!(await ed25519.verify(exampleKey.key.material, utf8("another"), exampleLine.signature)));

// The witness of the draft: an ML-DSA-44 line and a classical line, and it counts
// toward the quorum only if both verify.
interface Held {
  readonly key: log.VerifierKey;
  readonly secret: KeyObject;
}
const hold = (type: log.SignatureType, algorithm: "ed25519" | "ml-dsa-44"): Held => {
  const pair =
    algorithm === "ed25519" ? generateKeyPairSync("ed25519") : generateKeyPairSync("ml-dsa-44");
  const jwk = pair.publicKey.export({ format: "jwk" });
  const spelled = algorithm === "ed25519" ? jwk.x : jwk["pub"];
  assert.ok(typeof spelled === "string");
  return {
    key: { type, material: new Uint8Array(Buffer.from(spelled, "base64url")) },
    secret: pair.privateKey,
  };
};
const lineOf = (name: string, held: Held, at?: number): Promise<log.NoteLine> =>
  log.signLine(
    name,
    held.key,
    head,
    (_part, message) => Promise.resolve(sign(null, message, held.secret)),
    at,
  );
const logHeld = hold(logType, "ed25519");
const classical = hold(classicalType, "ed25519");
const postQuantum = hold(postQuantumType, "ml-dsa-44");
const hybrid: log.Policy = {
  origin,
  log: { name: origin, keys: [logHeld.key] },
  witnesses: [{ name: "witness.example/hybrid", keys: [postQuantum.key, classical.key] }],
  threshold: 1,
};
const logLine = await lineOf(origin, logHeld);
const classicalLine = await lineOf("witness.example/hybrid", classical, time);
const postQuantumLine = await lineOf("witness.example/hybrid", postQuantum, time);
assert.equal(postQuantumLine.signature.length, 8 + 2420);
const noteOf = (...lines: log.NoteLine[]): log.Bytes => log.printNote({ text: head, lines });
const full = await log.verifyCheckpoint(hybrid, noteOf(logLine, postQuantumLine, classicalLine));
assert.deepEqual(full.cosigners, [0]);
assert.deepEqual(full.times, [[time, time]]);
const check = (...lines: log.NoteLine[]): Promise<string> =>
  codeOf(() => log.verifyCheckpoint(hybrid, noteOf(...lines)));
assert.equal(await check(logLine, postQuantumLine), "close.quorum");
assert.equal(await check(logLine, classicalLine), "close.quorum");
const spoiled = { ...postQuantumLine, signature: postQuantumLine.signature.slice() };
spoiled.signature[100] = (spoiled.signature[100] ?? 0) ^ 1;
assert.equal(await check(logLine, spoiled, classicalLine), "close.cosignature");
assert.equal(await check(postQuantumLine, classicalLine), "log.signature");
// With the module's own types the same note is refused: what cannot be checked is not passed over.
const unchecked: log.Policy = {
  ...hybrid,
  log: { name: origin, keys: [{ ...logHeld.key, type: noteType }] },
};
assert.equal(
  await codeOf(() =>
    log.verifyCheckpoint(unchecked, noteOf(logLine, postQuantumLine, classicalLine)),
  ),
  "log.signature",
);

// Lean verifies the assigned C2SP types directly. The policy above requires
// both witness keys. In §7.4 each authority instead has one composite key.
const generic = (...lines: log.NoteLine[]): unknown => [
  "checkpoint-verify",
  wirePolicy(hybrid),
  hex(noteOf(...lines)),
];
const changeByte = (line: log.NoteLine, at: number): log.NoteLine => {
  const signature = line.signature.slice();
  assert.ok(at < signature.length);
  signature[at] = (signature[at] ?? 0) ^ 1;
  return { ...line, signature };
};
const checkpoint = {
  origin: text(origin),
  size: number(writer.size),
  root: hex(writer.root),
  extensions: [],
};
const accepted = (stamp: string | null, times: string[]): Reply =>
  done({ checkpoint, log: [stamp], cosigners: ["0"], times: [times] });
const at = number(time);
const assignedChecks: [unknown, Reply][] = [
  [generic(logLine, postQuantumLine, classicalLine), accepted(null, [at, at])],
  [generic(changeByte(logLine, 0), postQuantumLine, classicalLine), refused("log.signature")],
  [generic(logLine, spoiled, classicalLine), refused("close.cosignature")],
  [generic(logLine, postQuantumLine, changeByte(classicalLine, 8)), refused("close.cosignature")],
  [generic(logLine, postQuantumLine), refused("close.quorum")],
];
// Use the signature suite's independent RFC 10073 signer. Derive the key ID
// directly from the specification, without asking the verifier for it.
const tag = Buffer.concat([Uint8Array.of(255), utf8("sv2/subtree/v1/mldsa65-p384\0")]);
const checkpointContext = "sv2/mldsa65-p384/checkpoint";
const makeComposite = (
  name: string,
  signTest: ReturnType<typeof recordSigner>,
  context = checkpointContext,
  over = name,
) => {
  const msg = log.signedMessage("subtree/v1", over, time, head);
  const { pk, sig } = signTest(msg, utf8(context));
  const stamp = Buffer.alloc(8);
  stamp.writeBigUInt64BE(BigInt(time));
  const id = new Uint8Array(digest(utf8(name + "\n"), tag, pk).subarray(0, 4));
  const line: log.NoteLine = { name, id, signature: new Uint8Array(Buffer.concat([stamp, sig])) };
  assert.equal(pk.length, 2049);
  assert.equal(line.signature.length, 3413);
  return { line, pk: hex(pk) };
};
const intake = makeComposite(origin, recordSigner());
const witnessName = "witness.example/hybrid";
const signWitness = recordSigner();
const witness = makeComposite(witnessName, signWitness);
const trustKeys = (key = witness.pk, threshold = "1", name = witnessName): unknown => [
  text(origin),
  intake.pk,
  [[text(name), key]],
  threshold,
];
const bothLines = noteOf(intake.line, witness.line);
const verifyNote = (...lines: log.NoteLine[]): unknown => [
  "checkpoint-sv2",
  trustKeys(),
  hex(noteOf(...lines)),
];
const verifyEntry = (entry: log.Bytes): unknown => [
  "receipt-sv2",
  trustKeys(),
  hex(entry),
  number(index),
  hexes(proof),
  hex(bothLines),
];
const success = accepted(at, [at]);
const missing = refused("log.cosignature");
const checks: [unknown, Reply][] = [
  ...assignedChecks,
  [verifyNote(intake.line, witness.line), success],
  [verifyEntry(ballot), success],
  [verifyEntry(utf8("another ballot")), refused("log.inclusion")],
  [verifyNote(logLine, postQuantumLine, classicalLine), refused("log.signature")],
  [verifyNote(intake.line, postQuantumLine, classicalLine), missing],
  [verifyNote(intake.line, witness.line, postQuantumLine), success],
  [verifyNote(intake.line, witness.line, witness.line), refused("log.signature")],
  [verifyNote(intake.line, witness.line, spoiled, spoiled), refused("log.signature")],
  [["checkpoint-sv2", trustKeys(), "ff"], refused("log.checkpoint")],
  [verifyNote(intake.line, witness.line, spoiled), success],
  [verifyNote(changeByte(intake.line, 8), witness.line), refused("log.signature")],
  [
    verifyNote(intake.line, makeComposite(witnessName, signWitness, "sv2/mldsa65-p384/lock").line),
    refused("log.signature"),
  ],
  [
    verifyNote(
      intake.line,
      makeComposite(witnessName, signWitness, checkpointContext, origin).line,
    ),
    refused("log.signature"),
  ],
  [
    verifyNote(intake.line, { ...witness.line, signature: witness.line.signature.slice(0, -1) }),
    refused("log.signature"),
  ],
];
for (const offset of [7, 8, witness.line.signature.length - 1])
  checks.push([
    verifyNote(intake.line, changeByte(witness.line, offset)),
    refused("log.signature"),
  ]);
const splitPoint = 1952 * 2; // ML-DSA-65 public key in hex.
for (const badPolicy of [
  trustKeys(witness.pk, "0"),
  trustKeys(witness.pk, "2"),
  trustKeys(witness.pk, "1", origin),
  trustKeys(intake.pk.slice(0, splitPoint) + witness.pk.slice(splitPoint)),
  trustKeys(witness.pk.slice(0, splitPoint) + intake.pk.slice(splitPoint)),
  trustKeys(witness.pk.slice(2)),
])
  checks.push([["checkpoint-sv2", badPolicy, hex(bothLines)], refused("definition.invalid")]);
// A bad line from a known second witness remains fatal after quorum.
// The same line from an unknown key was deliberately ignored above.
const second = makeComposite("witness.example/other", recordSigner());
const twoWitnesses = [
  text(origin),
  intake.pk,
  [
    [text(witnessName), witness.pk],
    [text(second.line.name), second.pk],
  ],
  "1",
];
checks.push(
  [["checkpoint-sv2", twoWitnesses, hex(bothLines)], success],
  [
    [
      "checkpoint-sv2",
      twoWitnesses,
      hex(noteOf(intake.line, witness.line, changeByte(second.line, 8))),
    ],
    refused("log.signature"),
  ],
);
const answers = await leanReplies(checks.map(([query]) => query));
for (const [i, [, wanted]] of checks.entries())
  assert.deepEqual(answers[i], wanted, `Lean signature case ${i}`);

// The module runs in a browser at the floor: it bundles with no Node module and
// names no library function that Chrome 111 or Safari 16.4 lacks.
const output = await bundle({
  entryPoints: [fileURLToPath(new URL("../engine/log.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const code = output.outputFiles[0]?.text ?? "";
const floor = /const tooNew =\s*\/(.+)\/g;/.exec(
  readFileSync(new URL("../scripts/build-web.ts", import.meta.url), "utf8"),
);
assert.ok(floor?.[1], "scripts/build-web.ts lists the functions the browsers lack");
assert.deepEqual(code.match(new RegExp(floor[1], "g")) ?? [], []);
assert.ok(code.length > 0 && !/\bBuffer\b|\bprocess\b|node:|require\(/.test(code));
const bundled: unknown = await import(
  `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`
);
assert.ok(isFields(bundled));
const { treeHash } = bundled;
assert.ok(typeof treeHash === "function");
const fromBundle: unknown = Reflect.apply(treeHash, undefined, [ballots]);
assert.ok(fromBundle instanceof Uint8Array);
assert.equal(hex(fromBundle), hex(writer.root));
assert.equal(hex(unhex(hex(writer.root))), hex(writer.root));

console.log(
  `Lean and TypeScript agreed on ${vectors.length} log vectors and ${requests} requests. Lean passed ${checks.length} signed log cases.`,
);
