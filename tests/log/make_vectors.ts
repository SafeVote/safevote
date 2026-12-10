// Writes tests/log/vectors.json: requests to `safevote-diagnostics log` with the reply a
// correct implementation gives. The proofs come from the test data of
// transparency-dev/merkle, the notes and checkpoints from the examples of the
// C2SP documents, and the rest is written here with synthetic keys.
//
//   node tests/log/make_vectors.ts <a checkout of transparency-dev/merkle>
//
// The replies are those of tests/reference/log.ts. Where a source states the answer, this
// script checks the reply against it and stops if they differ. tests/test_log.ts
// then gives every request to the Lean executable as well.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as log from "../reference/log.ts";
import type { PssTweak } from "../fuzz/rsa.ts";
import { answer, canonical, hex, isFields, type Reply } from "./answer.ts";
import {
  keyPool,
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
} from "./sign.ts";

/** The revisions the vectors were taken from. */
const merkleRevision = "29b90f24a06d3f3fc564771b568414cb76227931";
const c2spRevision = "b2dd9892338af7009733a4575a6da05811ffae6c";

interface Vector {
  name: string;
  source: string;
  /** The file of the source the vector was made from. */
  file?: string;
  /** What the source expects of its own verifier: true if it must refuse. */
  wantErr?: boolean;
  /** Where the reply is not what the source expects, and why. */
  deviation?: string;
  request: unknown;
  reply: Reply;
}

const [given] = process.argv.slice(2);
if (given === undefined) throw Error("give the path of a checkout of transparency-dev/merkle");
const checkout: string = given;

const encoder = new TextEncoder();
const utf8 = (value: string): log.Bytes => encoder.encode(value);
const text = (value: string): string => hex(utf8(value));
const number = (value: number): string => String(value);
const hexes = (list: readonly Uint8Array[]): string[] => list.map(hex);
const done = (result: unknown): Reply => ({ ok: true, result });
const refused = (error: string): Reply => ({ ok: false, error });
const vectors: Vector[] = [];

/** Record a request with its reply. A reply given here must be the reply computed. */
async function add(
  name: string,
  source: string,
  request: unknown,
  expected?: Reply,
  more: Partial<Vector> = {},
): Promise<Reply> {
  const reply = await answer(request);
  if (expected !== undefined && canonical(reply) !== canonical(expected))
    throw Error(`${name}: expected ${canonical(expected)} and computed ${canonical(reply)}`);
  if (vectors.some((vector) => vector.name === name))
    throw Error(`${name}: two vectors of one name`);
  vectors.push({ name, source, ...more, request, reply });
  return reply;
}

// The Merkle tree: transparency-dev/merkle.

const constants = readFileSync(join(checkout, "testonly/constants.go"), "utf8");

/** The hexadecimal strings in the body of a function of testonly/constants.go. */
function hashesIn(name: string): string[] {
  const start = constants.indexOf(`func ${name}()`);
  const end = constants.indexOf("\n}\n", start);
  if (start < 0 || end < 0) throw Error(`testonly/constants.go has no ${name}`);
  return [...constants.slice(start, end).matchAll(/hd\("([0-9a-f]*)"\)/g)].map(
    (match) => match[1] ?? "",
  );
}

const leaves = hashesIn("LeafInputs");
const roots = [...hashesIn("EmptyRootHash"), ...hashesIn("RootHashes")];
if (leaves.length !== 8 || roots.length !== 9) throw Error("testonly/constants.go has changed");

for (const [size, root] of roots.entries())
  await add(
    `mth of the first ${size} of the eight reference leaves`,
    "merkle",
    ["mth", leaves.slice(0, size)],
    done(root),
    { file: "testonly/constants.go" },
  );

function filesUnder(directory: string): string[] {
  return readdirSync(join(checkout, directory), { withFileTypes: true })
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) return filesUnder(path);
      return entry.name.endsWith(".json") ? [path] : [];
    });
}

/** A base64 field of a test file as hexadecimal. */
function decoded(value: unknown): string {
  if (typeof value !== "string") throw Error("a hash of the test data is not a string");
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) throw Error("a hash of the test data is not base64");
  return bytes.toString("hex");
}

/** A number of a test file, as written: some are above 2^53. */
function written(raw: string, key: string): string {
  const match = new RegExp(`"${key}":\\s*([0-9]+)`).exec(raw);
  if (match?.[1] === undefined) throw Error(`the test data has no ${key}`);
  return match[1];
}

const proofOf = (value: unknown): string[] => {
  if (value === null) return [];
  if (!Array.isArray(value)) throw Error("a proof of the test data is not a list");
  return value.map(decoded);
};

// Where this verifier refuses what the source's verifier accepts.
const deviations: Record<string, string> = {
  "testdata/consistency/additional/sizes-are-equal-one-and-proof-is-empty.json":
    "the two roots are 12 bytes: a root here is 32 bytes",
};
const beyond =
  "the index is 2^64 - 1: a number here is at most 2^53 - 1, so the request is refused";

const accepted = (reply: Reply): boolean =>
  reply.ok && isFields(reply.result) && reply.result["accept"] === true;

for (const kind of ["inclusion", "consistency"]) {
  for (const file of filesUnder(`testdata/${kind}`)) {
    const raw = readFileSync(join(checkout, file), "utf8");
    const data: unknown = JSON.parse(raw);
    if (!isFields(data) || typeof data["wantErr"] !== "boolean")
      throw Error(`${file}: not a test vector`);
    const wantErr = data["wantErr"];
    const proof = proofOf(data["proof"]);
    const name = file.slice("testdata/".length, -".json".length);
    const request =
      kind === "inclusion"
        ? [
            "inclusion-verify",
            written(raw, "leafIdx"),
            written(raw, "treeSize"),
            decoded(data["leafHash"]),
            proof,
            decoded(data["root"]),
          ]
        : [
            "consistency-verify",
            written(raw, "size1"),
            written(raw, "size2"),
            decoded(data["root1"]),
            decoded(data["root2"]),
            proof,
          ];
    const reply = await answer(request);
    const deviation = deviations[file];
    if ((accepted(reply) === wantErr) !== (deviation !== undefined))
      throw Error(`${file}: wantErr is ${wantErr} and the reply is ${canonical(reply)}`);
    await add(`${kind}-verify ${name}`, "merkle", request, undefined, {
      file,
      wantErr,
      ...(deviation === undefined ? {} : { deviation }),
      ...(reply.ok ? {} : { deviation: beyond }),
    });
    // A proof the source accepts for the reference leaves is the proof to make for them.
    const size = Number(written(raw, kind === "inclusion" ? "treeSize" : "size2"));
    const from = Number(written(raw, kind === "inclusion" ? "leafIdx" : "size1"));
    if (wantErr || !name.endsWith("happy-path") || size > 8) continue;
    const tree = leaves.slice(0, size);
    if (decoded(data[kind === "inclusion" ? "root" : "root2"]) !== roots[size])
      throw Error(`${file}: not a tree of the reference leaves`);
    await add(
      `${kind}-proof ${name}`,
      "merkle",
      [`${kind}-proof`, number(from), tree],
      done(proof),
      { file },
    );
  }
}

// The examples of the C2SP documents.

const noteExample =
  "This is an example message.\n\n— example.com/foo Uw2QOkn8srV1yJGh2VYRlL1Tnagv1YEq6TfXppzi2ONncAlTgK7Ztg1ERYNZXsYjOBH3mFXmRKuwHjG1Yu72IneyaQM=\n";
const vkeyExample = "example.com/foo+530d903a+AekyeRrm56hApGFkyQR4ZCbV54Id2LKaANYcrnKv3U2k";
const checkpointExample =
  "example.com/behind-the-sofa\n20852163\nCsUYapGGPo4dkMgIAUqom/Xajj7h2fB2MPA3j2jxq2I=\n";
const logLine =
  "— example.com/behind-the-sofa Az3grlgtzPICa5OS8npVmf1Myq/5IZniMp+ZJurmRDeOoRDe4URYN7u5/Zhcyv2q1gGzGku9nTo+zyWE+xeMcTOAYQ8=\n";
const secondLine =
  "— example.com/behind-the-sofa opLqBQsREYCgu6xQkYQwJr9fo45a62DN9EdmHXnZdXNqlcVGlCum2Wks+49/V6267UEjw6QUXTS5Rovnzv++qbSzm9Q=\n";
const cosignedExample =
  "cosignature/v1\ntime 1679315147\nexample.com/behind-the-sofa\n20852163\nCsUYapGGPo4dkMgIAUqom/Xajj7h2fB2MPA3j2jxq2I=\n";
const assigned = log.assignedTypes.map(wireType);
const exampleKey = Buffer.from(vkeyExample.slice(vkeyExample.lastIndexOf("+") + 1), "base64");
const exampleRoot = Buffer.from("CsUYapGGPo4dkMgIAUqom/Xajj7h2fB2MPA3j2jxq2I=", "base64");
const exampleLine = (line: string): unknown[] => {
  const [, name = "", blob = ""] = line.trimEnd().split(" ");
  const bytes = Buffer.from(blob, "base64");
  return [text(name), hex(bytes.subarray(0, 4)), hex(bytes.subarray(4))];
};

await add(
  "note-read of the example of signed-note",
  "c2sp",
  ["note-read", text(noteExample)],
  done({
    text: text("This is an example message.\n"),
    lines: [exampleLine(noteExample.slice(29))],
  }),
  { file: "signed-note.md" },
);
await add(
  "vkey-read of the example of signed-note",
  "c2sp",
  ["vkey-read", assigned, text(vkeyExample)],
  done({ name: text("example.com/foo"), type: "01", material: hex(exampleKey.subarray(1)) }),
  { file: "signed-note.md" },
);
await add(
  "key-id of the example of signed-note",
  "c2sp",
  ["key-id", text("example.com/foo"), assigned, "01", hex(exampleKey.subarray(1))],
  done("530d903a"),
  { file: "signed-note.md" },
);
await add(
  "vkey-print of the example of signed-note",
  "c2sp",
  ["vkey-print", assigned, text("example.com/foo"), "01", hex(exampleKey.subarray(1))],
  done(text(vkeyExample)),
  { file: "signed-note.md" },
);
const exampleParts = {
  origin: text("example.com/behind-the-sofa"),
  size: "20852163",
  root: hex(exampleRoot),
  extensions: [],
};
await add(
  "checkpoint-read of the example of tlog-checkpoint",
  "c2sp",
  ["checkpoint-read", text(checkpointExample)],
  done(exampleParts),
  { file: "tlog-checkpoint.md" },
);
await add(
  "checkpoint-print of the example of tlog-checkpoint",
  "c2sp",
  ["checkpoint-print", exampleParts.origin, exampleParts.size, exampleParts.root, []],
  done(text(checkpointExample)),
  { file: "tlog-checkpoint.md" },
);
await add(
  "note-read of the example of tlog-checkpoint",
  "c2sp",
  ["note-read", text(`${checkpointExample}\n${logLine}`)],
  done({ text: text(checkpointExample), lines: [exampleLine(logLine)] }),
  { file: "tlog-checkpoint.md" },
);
await add(
  "note-read of the checkpoint with two signatures of tlog-witness",
  "c2sp",
  ["note-read", text(`${checkpointExample}\n${logLine}${secondLine}`)],
  done({ text: text(checkpointExample), lines: [exampleLine(logLine), exampleLine(secondLine)] }),
  { file: "tlog-witness.md" },
);
await add(
  "message cosignature/v1 of the example of tlog-cosignature",
  "c2sp",
  ["message", "cosignature/v1", text("witness.example/w1"), "1679315147", text(checkpointExample)],
  done(text(cosignedExample)),
  { file: "tlog-cosignature.md" },
);
await add(
  "tile-path of the index of the example of tlog-tiles",
  "c2sp",
  ["tile-path", "0", "1234067", "256"],
  done("tile/0/x001/x234/067"),
  { file: "tlog-tiles.md" },
);
const seventy = await add(
  "tiles-of a tree of 70,000 entries",
  "c2sp",
  ["tiles-of", "70000"],
  undefined,
  {
    file: "tlog-tiles.md",
  },
);
// 273 full level 0 tiles, one partial of width 112, one full level 1 tile, one
// partial of width 17, and one partial level 2 tile of width 1.
const shape = (seventy.ok && Array.isArray(seventy.result) ? seventy.result : []).map(String);
if (
  shape.length !== 277 ||
  shape.filter((tile) => /^0,[0-9]+,256$/.test(tile)).length !== 273 ||
  shape.slice(273).join(" ") !== "0,273,112 1,0,256 1,1,17 2,0,1"
)
  throw Error("tiles-of 70000 is not what tlog-tiles describes");
await add(
  "tiles-of a tree of 256 entries",
  "c2sp",
  ["tiles-of", "256"],
  done([
    ["0", "0", "256"],
    ["1", "0", "1"],
  ]),
  { file: "tlog-tiles.md" },
);

// Written here: the Merkle tree.

const zero = "00".repeat(32);
const empty = roots[0] ?? "";
await add(
  "inclusion-verify in a tree of one entry",
  "safevote",
  ["inclusion-verify", "0", "1", zero, [], zero],
  done({ accept: true, root: zero }),
);
await add(
  "inclusion-verify in the empty tree",
  "safevote",
  ["inclusion-verify", "0", "0", zero, [], empty],
  done({ accept: false, root: null }),
);
await add(
  "consistency-verify from the empty tree",
  "safevote",
  ["consistency-verify", "0", "8", empty, roots[8], []],
  done({ accept: true, roots: null }),
);
await add(
  "consistency-verify from the empty tree to any root",
  "safevote",
  ["consistency-verify", "0", "8", empty, zero, []],
  done({ accept: true, roots: null }),
);
await add(
  "consistency-verify from the empty tree with a proof",
  "safevote",
  ["consistency-verify", "0", "8", empty, roots[8], [zero]],
  done({ accept: false, roots: null }),
);
await add(
  "consistency-verify from an empty tree with another root",
  "safevote",
  ["consistency-verify", "0", "8", zero, roots[8], []],
  done({ accept: false, roots: null }),
);
await add(
  "consistency-verify of the empty tree with itself",
  "safevote",
  ["consistency-verify", "0", "0", empty, empty, []],
  done({ accept: true, roots: null }),
);
await add(
  "consistency-verify of the empty tree with a tree of no entries and another root",
  "safevote",
  ["consistency-verify", "0", "0", empty, zero, []],
  done({ accept: false, roots: null }),
);
await add(
  "consistency-verify of a tree with itself",
  "safevote",
  ["consistency-verify", "8", "8", roots[8], roots[8], []],
  done({ accept: true, roots: [roots[8], roots[8]] }),
);
await add(
  "consistency-verify to a smaller tree",
  "safevote",
  ["consistency-verify", "8", "4", roots[8], roots[4], []],
  done({ accept: false, roots: null }),
);
await add(
  "inclusion-proof beyond the tree",
  "safevote",
  ["inclusion-proof", "8", leaves],
  refused("argument"),
);
await add(
  "consistency-proof beyond the tree",
  "safevote",
  ["consistency-proof", "9", leaves],
  refused("argument"),
);
await add(
  "consistency-proof from the empty tree",
  "safevote",
  ["consistency-proof", "0", leaves],
  done([]),
);

// Written here: tiles and entry bundles of a log of 300 entries.

const entries = Array.from({ length: 300 }, (_, i) => utf8(`entry ${i}`));
const all = hexes(entries);
const built = log.build(entries);
const sent = (tiles: readonly log.Tile[]): unknown[] =>
  tiles.map((tile) => [number(tile.level), number(tile.index), hex(tile.hashes)]);
const tileAt = (level: number, index: number): log.Tile => {
  const tile = built.tiles.find((made) => made.level === level && made.index === index);
  if (tile === undefined) throw Error("no such tile");
  return tile;
};
const edge = [tileAt(0, 1), tileAt(1, 0)];
await add(
  "tiles-of a tree of 300 entries",
  "safevote",
  ["tiles-of", "300"],
  done([
    ["0", "0", "256"],
    ["0", "1", "44"],
    ["1", "0", "1"],
  ]),
);
await add(
  "tile: the partial tile of 44 hashes",
  "safevote",
  ["tile", "0", "1", all],
  done(hex(tileAt(0, 1).hashes)),
);
await add(
  "tile: the level 1 tile of one hash",
  "safevote",
  ["tile", "1", "0", all],
  done(hex(tileAt(1, 0).hashes)),
);
await add(
  "tile: the one tile of three entries",
  "safevote",
  ["tile", "0", "0", all.slice(0, 3)],
  done(hex(tileAt(0, 0).hashes.subarray(0, 96))),
);
await add(
  "tile the tree does not have",
  "safevote",
  ["tile", "0", "1", all.slice(0, 3)],
  refused("argument"),
);
await add(
  "tile above the tree",
  "safevote",
  ["tile", "1", "0", all.slice(0, 3)],
  refused("argument"),
);
await add(
  "tile above level 63",
  "safevote",
  ["tile", "64", "0", all.slice(0, 3)],
  refused("argument"),
);
await add(
  "tiles-root of 300 entries from two tiles",
  "safevote",
  ["tiles-root", "300", sent(edge)],
  done(hex(log.treeHash(entries))),
);
await add(
  "tiles-root of the first 256 entries from one hash",
  "safevote",
  ["tiles-root", "256", sent([tileAt(1, 0)])],
  done(hex(log.treeHash(entries.slice(0, 256)))),
);
await add("tiles-root of the empty tree", "safevote", ["tiles-root", "0", []], done(empty));
await add(
  "tiles-root without a tile it needs",
  "safevote",
  ["tiles-root", "300", sent([tileAt(0, 1)])],
  refused("log.tile"),
);
await add(
  "tiles-root of more entries than the tiles hold",
  "safevote",
  ["tiles-root", "301", sent(edge)],
  refused("log.tile"),
);
await add(
  "tiles-root from a tile that is not whole hashes",
  "safevote",
  [
    "tiles-root",
    "300",
    [["0", "1", hex(tileAt(0, 1).hashes.slice(0, -1))], ...sent([tileAt(1, 0)])],
  ],
  refused("log.tile"),
);
await add(
  "tiles-root from an empty tile",
  "safevote",
  ["tiles-root", "300", [["0", "1", ""], ...sent([tileAt(1, 0)])]],
  refused("log.tile"),
);
await add(
  "tiles-inclusion of the last of 300 entries",
  "safevote",
  ["tiles-inclusion", "299", "300", sent(edge)],
  done(hexes(log.inclusionFrom(built.hashes, 299, 300))),
);
await add(
  "tiles-inclusion beyond the size",
  "safevote",
  ["tiles-inclusion", "300", "300", sent(edge)],
  refused("argument"),
);
await add(
  "tiles-consistency from 256 entries to 300",
  "safevote",
  ["tiles-consistency", "256", "300", sent(edge)],
  done(hexes(log.consistencyFrom(built.hashes, 256, 300))),
);
await add(
  "tiles-consistency from 290 entries to 300",
  "safevote",
  ["tiles-consistency", "290", "300", sent(edge)],
  done(hexes(log.consistencyFrom(built.hashes, 290, 300))),
);
await add(
  "tiles-consistency to a smaller size",
  "safevote",
  ["tiles-consistency", "300", "290", sent(edge)],
  refused("argument"),
);
await add(
  "tile-path of a partial tile",
  "safevote",
  ["tile-path", "1", "0", "17"],
  done("tile/1/000.p/17"),
);
await add(
  "tile-path at level 63",
  "safevote",
  ["tile-path", "63", "999", "256"],
  done("tile/63/999"),
);
await add(
  "tile-path at level 64",
  "safevote",
  ["tile-path", "64", "0", "256"],
  refused("argument"),
);
await add("tile-path of width 0", "safevote", ["tile-path", "0", "0", "0"], refused("argument"));
await add(
  "tile-path of width 257",
  "safevote",
  ["tile-path", "0", "0", "257"],
  refused("argument"),
);
await add(
  "entries-path of a partial bundle",
  "safevote",
  ["entries-path", "1234067", "112"],
  done("tile/entries/x001/x234/067.p/112"),
);
await add(
  "entries-path of the first bundle",
  "safevote",
  ["entries-path", "0", "256"],
  done("tile/entries/000"),
);
await add(
  "tiles-of a tree with too many tiles for one reply",
  "safevote",
  ["tiles-of", "268435457"],
  refused("request-limit"),
);
await add(
  "bundle-print of three entries",
  "safevote",
  ["bundle-print", ["", "61", "6263"]],
  done("000000016100026263"),
);
await add(
  "bundle-read of three entries",
  "safevote",
  ["bundle-read", "000000016100026263"],
  done(["", "61", "6263"]),
);
await add(
  "bundle-read of the last bundle of the log",
  "safevote",
  ["bundle-read", hex(built.bundles[1]?.data ?? new Uint8Array(0))],
  done(all.slice(256)),
);
await add(
  "bundle-read of a bundle cut short",
  "safevote",
  ["bundle-read", "0000000161000262"],
  refused("log.tile"),
);
await add(
  "bundle-read of half a length",
  "safevote",
  ["bundle-read", "000000"],
  refused("log.tile"),
);
await add("bundle-read of no bytes", "safevote", ["bundle-read", ""], refused("log.tile"));
await add("bundle-print of no entries", "safevote", ["bundle-print", []], refused("argument"));
await add(
  "bundle-print of 256 entries",
  "safevote",
  ["bundle-print", all.slice(0, 256)],
  done(hex(built.bundles[0]?.data ?? new Uint8Array(0))),
);
await add(
  "bundle-print of 257 entries",
  "safevote",
  ["bundle-print", all.slice(0, 257)],
  refused("argument"),
);
await add(
  "bundle-read of 257 entries",
  "safevote",
  ["bundle-read", `${hex(built.bundles[0]?.data ?? new Uint8Array(0))}0000`],
  refused("log.tile"),
);

// Written here: checkpoints and notes.

const origin = "log.example/election-2026";
const root = log.treeHash(entries.slice(0, 7));
const rootText = Buffer.from(root).toString("base64");
const stated = (name: string, size: number, hash: Uint8Array, ...extensions: string[]): log.Bytes =>
  log.printCheckpoint({ origin: name, size, root: new Uint8Array(hash), extensions });
const plain = stated(origin, 7, root);
const extended = stated(origin, 7, root, "first extension", "second extension");
await add(
  "checkpoint-read with extension lines",
  "safevote",
  ["checkpoint-read", hex(extended)],
  done({
    origin: text(origin),
    size: "7",
    root: hex(root),
    extensions: [text("first extension"), text("second extension")],
  }),
);
await add(
  "checkpoint-read of the largest size",
  "safevote",
  ["checkpoint-read", text(`${origin}\n9007199254740991\n${rootText}\n`)],
  done({ origin: text(origin), size: "9007199254740991", root: hex(root), extensions: [] }),
);
const refusedTexts: [string, string][] = [
  ["a size above the limit", `${origin}\n9007199254740992\n${rootText}\n`],
  ["a size with a leading zero", `${origin}\n07\n${rootText}\n`],
  ["an empty size", `${origin}\n\n${rootText}\n`],
  ["no final newline", `${origin}\n7\n${rootText}`],
  ["an empty extension line", `${origin}\n7\n${rootText}\n\n`],
  ["carriage returns", `${origin}\r\n7\r\n${rootText}\r\n`],
  ["a space in the origin", `log example\n7\n${rootText}\n`],
  ["a plus sign in the origin", `log+example\n7\n${rootText}\n`],
  ["a no-break space in the origin", `log example\n7\n${rootText}\n`],
  ["an origin of 256 bytes", `${"x".repeat(256)}\n7\n${rootText}\n`],
  ["a root without padding", `${origin}\n7\n${rootText.slice(0, 43)}\n`],
  [
    "a root in the URL alphabet",
    `${origin}\n7\n${rootText.replaceAll("+", "-").replaceAll("/", "_")}\n`,
  ],
  ["a root of 31 bytes", `${origin}\n7\n${Buffer.from(root.subarray(1)).toString("base64")}\n`],
  // Two bytes with their padding and then the other thirty: 44 digits, as a root has.
  [
    "a root with padding inside",
    `${origin}\n7\n${Buffer.from(root.subarray(0, 2)).toString("base64")}${Buffer.from(root.subarray(2)).toString("base64")}\n`,
  ],
  ["two lines", `${origin}\n7\n`],
  ["no bytes", ""],
];
// The URL alphabet differs only if the root has a digit of the last two.
for (const [what, refusedText] of refusedTexts)
  if (what !== "a root in the URL alphabet" || /[+/]/.test(rootText))
    await add(
      `checkpoint-read with ${what}`,
      "safevote",
      ["checkpoint-read", text(refusedText)],
      refused("log.checkpoint"),
    );
// The last digit before the padding carries two bits that must be zero.
const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const loose = `${rootText.slice(0, 42)}${digits.charAt(digits.indexOf(rootText.charAt(42)) + 1)}=`;
await add(
  "checkpoint-read with a root that is not canonical base64",
  "safevote",
  ["checkpoint-read", text(`${origin}\n7\n${loose}\n`)],
  refused("log.checkpoint"),
);
await add(
  "checkpoint-read of bytes that are not UTF-8",
  "safevote",
  ["checkpoint-read", `c080${hex(plain)}`],
  refused("log.checkpoint"),
);
await add(
  "checkpoint-print with an extension line that holds a newline",
  "safevote",
  ["checkpoint-print", text(origin), "7", hex(root), [text("a\nb")]],
  refused("argument"),
);
await add(
  "checkpoint-print with a root of 31 bytes",
  "safevote",
  ["checkpoint-print", text(origin), "7", hex(root.subarray(1)), []],
  refused("argument"),
);
await add(
  "checkpoint-print with a name in other scripts",
  "safevote",
  ["checkpoint-print", text("記録.example/選挙"), "7", hex(root), []],
  done(text(`記録.example/選挙\n7\n${rootText}\n`)),
);

const someLine = [text("witness.example/north"), "01020304", "aabbcc"];
const someNote = `${hex(plain)}0a${text("— witness.example/north AQIDBKq7zA==\n")}`;
await add(
  "note-print of a checkpoint with one line",
  "safevote",
  ["note-print", hex(plain), [someLine]],
  done(someNote),
);
await add(
  "note-read of a checkpoint with one line",
  "safevote",
  ["note-read", someNote],
  done({ text: hex(plain), lines: [someLine] }),
);
await add(
  "note-read of text with an empty line in it",
  "safevote",
  ["note-read", text("one\n\ntwo\n\n— a AQIDBKq7zA==\n")],
  done({ text: text("one\n\ntwo\n"), lines: [[text("a"), "01020304", "aabbcc"]] }),
);
await add(
  "note-read of a signature of one byte",
  "safevote",
  ["note-read", text(`${origin}\n7\n${rootText}\n\n— a AQIDBKo=\n`)],
  done({ text: hex(plain), lines: [[text("a"), "01020304", "aa"]] }),
);
const refusedNotes: [string, string][] = [
  ["no signature lines", `${origin}\n7\n${rootText}\n\n`],
  ["no empty line", `${origin}\n7\n${rootText}\n— a AQIDBKq7zA==\n`],
  ["no final newline", `${origin}\n7\n${rootText}\n\n— a AQIDBKq7zA==`],
  ["a hyphen for the dash", `${origin}\n7\n${rootText}\n\n- a AQIDBKq7zA==\n`],
  ["a signature of four bytes", `${origin}\n7\n${rootText}\n\n— a AQIDBA==\n`],
  ["a signature that is not canonical base64", `${origin}\n7\n${rootText}\n\n— a AQIDBKq7zB==\n`],
  [
    "a signature that is not canonical base64, with one digit of padding",
    `${origin}\n7\n${rootText}\n\n— a AQIDBKp=\n`,
  ],
  ["padding inside a signature", `${origin}\n7\n${rootText}\n\n— a AQIDBA==qrvM\n`],
  ["padding of one digit inside a signature", `${origin}\n7\n${rootText}\n\n— a AQIDBKo=u8w=\n`],
  ["a plus sign in a name", `${origin}\n7\n${rootText}\n\n— a+b AQIDBKq7zA==\n`],
  ["two spaces after a name", `${origin}\n7\n${rootText}\n\n— a  AQIDBKq7zA==\n`],
  ["a line that is not a signature", `${origin}\n7\n${rootText}\n\n— a AQIDBKq7zA==\nmore\n`],
  ["101 signature lines", `${origin}\n7\n${rootText}\n\n${"— a AQIDBKq7zA==\n".repeat(101)}`],
];
for (const [what, refusedNote] of refusedNotes)
  await add(
    `note-read with ${what}`,
    "safevote",
    ["note-read", text(refusedNote)],
    refused("log.checkpoint"),
  );
await add("note-read with 100 signature lines", "safevote", [
  "note-read",
  text(`${origin}\n7\n${rootText}\n\n${"— a AQIDBKq7zA==\n".repeat(100)}`),
]);
await add(
  "note-print with no lines",
  "safevote",
  ["note-print", hex(plain), []],
  refused("argument"),
);
await add(
  "note-print with a key ID of three bytes",
  "safevote",
  ["note-print", hex(plain), [[text("a"), "010203", "aabbcc"]]],
  refused("argument"),
);

// Written here: keys, messages and signed checkpoints. Every key is synthetic.

const pool = keyPool(1);
let used = 0;
const take = (): ReturnType<typeof pool> => pool(used++);
const filler = (length: number): log.Bytes => new Uint8Array(length).fill(0x5a);
const party = (name: string, ...kinds: (keyof typeof types)[]): Party => ({
  name,
  secrets: kinds.map((kind) => secretOf(types[kind], take, filler)),
});
const operator = party(origin, "note");
// Two keys and two lines, one key and one line of two parts, and one key.
const north = party("witness.example/north", "cosignature", "subtree");
const south = party("witness.example/south", "hybridCosignature");
const east = party("witness.example/east", "subtree");
const west = party("witness.example/west", "ed25519Cosignature");
const policy: log.Policy = {
  origin,
  log: signerOf(operator),
  witnesses: [north, south, east].map(signerOf),
  threshold: 2,
};
const wire = wirePolicy(policy);
const [logSecret] = operator.secrets;
const [northFirst, northSecond] = north.secrets;
const [southSecret] = south.secrets;
const [eastSecret] = east.secrets;
const [westSecret] = west.secrets;
if (!logSecret || !northFirst || !northSecond || !southSecret || !eastSecret || !westSecret)
  throw Error("a signer has no key");

// A type the signed-note document assigns no byte to has an identifier of its
// own: 0xff, a label that names the form and the schemes, and a zero byte.
const labelled = (label: string): Reply => done(`ff${text(label)}00`);
const rsaName = "rsa2048-pss-sha256";
await add(
  "type-id of a signature over the note",
  "safevote",
  ["type-id", "note", [rsaName]],
  labelled("SafeVote/note-1/note/rsa2048-pss-sha256"),
);
await add(
  "type-id of a cosignature over cosignature/v1",
  "safevote",
  ["type-id", "cosignature/v1", [rsaName]],
  labelled("SafeVote/note-1/cosignature/v1/rsa2048-pss-sha256"),
);
await add(
  "type-id of a cosignature over subtree/v1",
  "safevote",
  ["type-id", "subtree/v1", [rsaName]],
  labelled("SafeVote/note-1/subtree/v1/rsa2048-pss-sha256"),
);
await add(
  "type-id of a type of two schemes side by side",
  "safevote",
  ["type-id", "subtree/v1", ["ml-dsa-44", "ed25519"]],
  labelled("SafeVote/note-1/subtree/v1/ml-dsa-44+ed25519"),
);
await add(
  "type-id of a scheme that does not exist",
  "safevote",
  ["type-id", "note", ["ed448"]],
  refused("invalid-wire"),
);
await add(
  "type-id of a form that does not exist",
  "safevote",
  ["type-id", "note/v2", [rsaName]],
  refused("invalid-wire"),
);

const known = [types.note, types.cosignature, types.subtree, types.hybridCosignature].map(wireType);
await add(
  "key-id of a key of a type with its own identifier",
  "safevote",
  ["key-id", text(origin), known, hex(types.note.id), hex(logSecret.key.material)],
  done(hex(log.keyId(origin, logSecret.key))),
);
const logVkey = log.printVerifierKey(origin, logSecret.key);
await add(
  "vkey-print of a key of a type with its own identifier",
  "safevote",
  ["vkey-print", known, text(origin), hex(types.note.id), hex(logSecret.key.material)],
  done(text(logVkey)),
);
await add(
  "vkey-read of a key of a type with its own identifier",
  "safevote",
  ["vkey-read", known, text(logVkey)],
  done({ name: text(origin), type: hex(types.note.id), material: hex(logSecret.key.material) }),
);
await add(
  "vkey-read of a key of two parts",
  "safevote",
  ["vkey-read", known, text(log.printVerifierKey(south.name, southSecret.key))],
  done({
    name: text(south.name),
    type: hex(types.hybridCosignature.id),
    material: hex(southSecret.key.material),
  }),
);
await add(
  "vkey-read with another key ID",
  "safevote",
  ["vkey-read", known, text(logVkey.replace(/\+[0-9a-f]{8}\+/, "+00000000+"))],
  refused("argument"),
);
await add(
  "vkey-read of a type the list does not have",
  "safevote",
  ["vkey-read", known.slice(1), text(logVkey)],
  refused("argument"),
);
await add(
  "vkey-print with a space in the name",
  "safevote",
  ["vkey-print", known, text("log example"), hex(types.note.id), hex(logSecret.key.material)],
  refused("argument"),
);
await add(
  "vkey-print of a key a byte short",
  "safevote",
  ["vkey-print", known, text(origin), hex(types.note.id), hex(logSecret.key.material.slice(1))],
  refused("argument"),
);

// A name holds no control character, no plus sign and no character with the
// Unicode property White_Space. Marks that look like spaces and are none pass.
const points = [
  0x00, 0x09, 0x1f, 0x20, 0x2b, 0x7f, 0x85, 0xa0, 0x1680, 0x180e, 0x2000, 0x200a, 0x200b, 0x2028,
  0x2029, 0x202f, 0x205f, 0x2060, 0x3000, 0x3001, 0xfeff,
];
const plainKey = exampleKey.subarray(1);
const named = (name: Uint8Array): unknown => ["key-id", hex(name), assigned, "01", hex(plainKey)];
const idOf = (name: Uint8Array): Reply =>
  done(
    createHash("sha256")
      .update(name)
      .update(Uint8Array.of(0x0a, 0x01))
      .update(plainKey)
      .digest()
      .subarray(0, 4)
      .toString("hex"),
  );
for (const point of points) {
  const character = String.fromCodePoint(point);
  const name = utf8(`a${character}b`);
  const allowed = point >= 0x20 && point !== 0x2b && !/\p{White_Space}/u.test(character);
  await add(
    `key-id for a name with U+${point.toString(16).toUpperCase().padStart(4, "0")}`,
    "safevote",
    named(name),
    allowed ? idOf(name) : refused("argument"),
  );
}
await add(
  "key-id for a name of bytes that are not UTF-8",
  "safevote",
  named(Uint8Array.of(0x61, 0xc0, 0x80)),
  refused("argument"),
);
await add("key-id for no name", "safevote", named(new Uint8Array(0)), refused("argument"));
// A key name has no longest length. The name of a cosigner, and so an origin, has 255 bytes at most.
await add(
  "key-id for a name of 300 bytes",
  "safevote",
  named(utf8("x".repeat(300))),
  idOf(utf8("x".repeat(300))),
);
await add(
  "message for a cosigner name of 256 bytes",
  "safevote",
  ["message", "subtree/v1", text("x".repeat(256)), "0", hex(plain)],
  refused("argument"),
);
await add("message for a cosigner name of 255 bytes", "safevote", [
  "message",
  "subtree/v1",
  text("x".repeat(255)),
  "0",
  hex(plain),
]);

const time = 1796083200;
for (const form of ["note", "cosignature/v1", "subtree/v1"])
  await add(`message ${form} of a checkpoint with extension lines`, "safevote", [
    "message",
    form,
    text(north.name),
    number(time),
    hex(extended),
  ]);
await add(
  "message for a name with a space",
  "safevote",
  ["message", "subtree/v1", text("witness north"), number(time), hex(plain)],
  refused("argument"),
);
await add(
  "message for text that is not a checkpoint",
  "safevote",
  ["message", "subtree/v1", text(north.name), number(time), text("example\n")],
  refused("log.checkpoint"),
);

const logLineOf = await lineBy(origin, logSecret, plain);
const northLines = [
  await lineBy(north.name, northFirst, plain, time),
  await lineBy(north.name, northSecond, plain, time + 1),
];
const [northOne, northTwo] = northLines;
if (!northOne || !northTwo) throw Error("a witness has no line");
const southLine = await lineBy(south.name, southSecret, plain, time + 2);
const eastLine = await lineBy(east.name, eastSecret, plain, time + 3);
const note = (...lines: log.NoteLine[]): string => hex(log.printNote({ text: plain, lines }));
const checkpoint = { origin: text(origin), size: "7", root: hex(root), extensions: [] };
const stamps = (...list: number[]): string[] => list.map(number);
const verify = (
  name: string,
  lines: log.NoteLine[],
  expected: Reply,
  rule: unknown = wire,
): Promise<Reply> =>
  add(
    `checkpoint-verify: ${name}`,
    "safevote",
    ["checkpoint-verify", rule, note(...lines)],
    expected,
  );

// Three witnesses of which two must sign: one with two keys and two lines, one
// with a key of two parts, and one with one key.
const everyone = {
  checkpoint,
  log: [null],
  cosigners: ["0", "1", "2"],
  times: [stamps(time, time + 1), stamps(time + 2), stamps(time + 3)],
};
await verify(
  "the log and three witnesses",
  [logLineOf, northOne, northTwo, southLine, eastLine],
  done(everyone),
);
await verify(
  "the lines in another order",
  [eastLine, northTwo, logLineOf, southLine, northOne],
  done(everyone),
);
await verify(
  "a witness of two keys with one line does not count",
  [logLineOf, northOne, southLine, eastLine],
  done({
    checkpoint,
    log: [null],
    cosigners: ["1", "2"],
    times: [stamps(time + 2), stamps(time + 3)],
  }),
);
await verify(
  "one witness of two is not a quorum",
  [logLineOf, northOne, eastLine],
  refused("close.quorum"),
);
await verify(
  "one of the two parts of a signature is wrong",
  [
    logLineOf,
    await lineBy(south.name, southSecret, plain, time, [undefined, { saltLength: 31 }]),
    eastLine,
  ],
  refused("close.cosignature"),
);

// One witness, which must sign.
const small: log.Policy = {
  origin,
  log: signerOf(operator),
  witnesses: [signerOf(east)],
  threshold: 1,
};
const one = wirePolicy(small);
const witnessed = done({ checkpoint, log: [null], cosigners: ["0"], times: [stamps(time + 3)] });
await verify("the log and its witness", [logLineOf, eastLine], witnessed, one);
await verify("the log alone is not a quorum", [logLineOf], refused("close.quorum"), one);
await verify(
  "the log alone under a threshold of zero",
  [logLineOf],
  done({ checkpoint, log: [null], cosigners: [], times: [] }),
  wirePolicy({ ...small, threshold: 0 }),
);
// A signature over the note carries no time, whatever its first eight bytes are.
// Under the log's key the signature over a checkpoint of this size begins with a
// zero byte and one below 0x20, which a reader of times would take for a time
// within the limit. The search starts where it last ended.
let quietSize = 539;
let quietLine = await lineBy(origin, logSecret, stated(origin, quietSize, root));
while (quietLine.signature[0] !== 0 || (quietLine.signature[1] ?? 255) >= 0x20) {
  quietSize += 1;
  quietLine = await lineBy(origin, logSecret, stated(origin, quietSize, root));
}
await add(
  "checkpoint-verify: a signature over the note whose first bytes read as a time",
  "safevote",
  [
    "checkpoint-verify",
    wirePolicy({ ...small, threshold: 0 }),
    hex(log.printNote({ text: stated(origin, quietSize, root), lines: [quietLine] })),
  ],
  done({
    checkpoint: { ...checkpoint, size: number(quietSize) },
    log: [null],
    cosigners: [],
    times: [],
  }),
);
await verify("without the log's signature", [eastLine], refused("log.signature"), one);
await verify(
  "the log's signature over another size",
  [await lineBy(origin, logSecret, stated(origin, 8, root)), eastLine],
  refused("log.signature"),
  one,
);
await verify(
  "a witness's signature over another size",
  [logLineOf, await lineBy(east.name, eastSecret, stated(origin, 8, root), time)],
  refused("close.cosignature"),
  one,
);
await verify(
  "a time that was not signed",
  [
    logLineOf,
    {
      ...eastLine,
      signature: new Uint8Array([
        ...eastLine.signature.subarray(0, 7),
        0,
        ...eastLine.signature.subarray(8),
      ]),
    },
  ],
  refused("close.cosignature"),
  one,
);
await verify(
  "a time above the limit",
  [
    logLineOf,
    { ...eastLine, signature: new Uint8Array([0, 0x20, ...eastLine.signature.subarray(2)]) },
  ],
  refused("close.cosignature"),
  one,
);
await verify(
  "lines of keys the policy does not name",
  [
    logLineOf,
    eastLine,
    { name: origin, id: Uint8Array.of(1, 2, 3, 4), signature: filler(64) },
    { name: "stranger.example", id: Uint8Array.of(5, 6, 7, 8), signature: filler(72) },
  ],
  witnessed,
  one,
);
await verify(
  "two lines of one name and key ID",
  [logLineOf, eastLine, { ...eastLine, signature: filler(264) }],
  refused("log.checkpoint"),
  one,
);
await verify(
  "the checkpoint of another log",
  [logLineOf, eastLine],
  refused("log.origin"),
  wirePolicy({ ...small, origin: "log.example/election-2027" }),
);

// A policy that is not well formed is refused before the note is read.
const unsound = (name: string, made: log.Policy): Promise<Reply> =>
  verify(name, [logLineOf, eastLine], refused("definition.invalid"), wirePolicy(made));
await unsound("a policy that asks for more witnesses than it names", { ...small, threshold: 2 });
await unsound("a policy with one key for two signers", {
  ...small,
  witnesses: [...small.witnesses, { name: "witness.example/copy", keys: [eastSecret.key] }],
});
await unsound("a policy with a signer that has no key", {
  ...small,
  witnesses: [...small.witnesses, { name: "witness.example/none", keys: [] }],
});
await unsound("a policy whose origin is not a name", { ...small, origin: "log example" });
await unsound("a policy with a key a byte short", {
  ...small,
  log: { name: origin, keys: [{ ...logSecret.key, material: logSecret.key.material.slice(1) }] },
});
await unsound("a policy with a key of a type that has no scheme", {
  ...small,
  log: {
    name: origin,
    keys: [{ type: { ...types.note, parts: [] }, material: new Uint8Array(0) }],
  },
});
await unsound("a policy with a plus sign in the name of a witness", {
  ...small,
  witnesses: [{ ...signerOf(east), name: "witness.example/east+west" }],
});
await unsound("a policy that names a witness twice", {
  ...small,
  witnesses: [signerOf(east), signerOf(east)],
});
await unsound("a policy in which one name and key ID stand for two keys", {
  ...small,
  witnesses: [...small.witnesses, twins],
});
await add(
  "checkpoint-verify: a policy that is not well formed, and no note",
  "safevote",
  ["checkpoint-verify", wirePolicy({ ...small, threshold: 2 }), ""],
  refused("definition.invalid"),
);
await add(
  "checkpoint-verify: no note",
  "safevote",
  ["checkpoint-verify", one, ""],
  refused("log.checkpoint"),
);

// RSASSA-PSS, strictly: each of these departs from a signature in one place.
const tweaked = async (what: string, tweak: PssTweak): Promise<void> => {
  for (let at = time; ; at++) {
    const fair = await lineBy(east.name, eastSecret, plain, at);
    const line = await lineBy(east.name, eastSecret, plain, at, [tweak]);
    // A signature too large to move further is left as it was: take the next time then.
    if (hex(line.signature) === hex(fair.signature)) continue;
    await verify(what, [logLineOf, line], refused("close.cosignature"), one);
    return;
  }
};
await tweaked("a signature with a salt of 31 bytes", { saltLength: 31 });
await tweaked("a signature with no salt", { saltLength: 0 });
await tweaked("a signature whose encoded message does not end in 0xbc", { trailer: 0xcc });
await tweaked("a signature whose encoded message has its top bit set", { topBit: true });
await tweaked("a signature whose encoded message has a byte in its padding", {
  dirtyPadding: true,
});
await tweaked("a signature whose encoded message has another separator", { separator: 2 });
await tweaked("a signature that is not below the modulus", { addModulus: true });

// The time of a line is at most 2^53 - 1. The witness's key signs the
// CosignedSubtree structure, which is written out here.
await verify(
  "a time at the limit",
  [logLineOf, await lineBy(east.name, eastSecret, plain, log.maxNumber)],
  done({
    checkpoint,
    log: [null],
    cosigners: ["0"],
    times: [stamps(log.maxNumber)],
  }),
  one,
);
const uint64 = (value: bigint): Uint8Array => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(value);
  return out;
};
const subtree = (at: bigint): log.Bytes =>
  new Uint8Array(
    Buffer.concat([
      utf8("subtree/v1\n\0"),
      Uint8Array.of(east.name.length),
      utf8(east.name),
      uint64(at),
      Uint8Array.of(origin.length),
      utf8(origin),
      uint64(0n),
      uint64(7n),
      root,
    ]),
  );
const lineAt = (at: bigint): log.NoteLine => ({
  ...eastLine,
  signature: new Uint8Array(Buffer.concat([uint64(at), signatureOver(eastSecret, subtree(at))])),
});
await verify("a line written out by hand", [logLineOf, lineAt(BigInt(time + 3))], witnessed, one);
await verify(
  "a time above the limit, signed as it stands",
  [logLineOf, lineAt(2n ** 53n)],
  refused("close.cosignature"),
  one,
);

// A key is a modulus of 2048 bits. Under one of 2047 bits a signature whose
// arithmetic is in order is refused, and the witness does not count without it.
const brief = shortKey(1);
const briefName = "witness.example/short";
const briefSecret = secretOf(types.cosignature, () => brief, filler);
const withBrief = wirePolicy({
  ...small,
  witnesses: [...small.witnesses, { name: briefName, keys: [briefSecret.key] }],
});
let briefTime = time;
let briefLine = await lineBy(briefName, briefSecret, plain, briefTime);
while (
  !(await platformAccepts(
    brief,
    log.signedMessage("cosignature/v1", briefName, briefTime, plain),
    briefLine.signature.subarray(8),
  ))
) {
  briefTime += 1;
  briefLine = await lineBy(briefName, briefSecret, plain, briefTime);
}
await verify(
  "a signature in order under a key of 2047 bits",
  [logLineOf, eastLine, briefLine],
  refused("close.cosignature"),
  withBrief,
);
await verify("no line under a key of 2047 bits", [logLineOf, eastLine], witnessed, withBrief);

// A key of a type that cannot be checked yet: its line is refused, and without one it does not count.
const wider = wirePolicy({ ...small, witnesses: [...small.witnesses, signerOf(west)] });
await verify(
  "a line under a key of a type that cannot be checked yet",
  [logLineOf, eastLine, await lineBy(west.name, westSecret, plain, time)],
  refused("close.cosignature"),
  wider,
);
await verify(
  "no line under a key of a type that cannot be checked yet",
  [logLineOf, eastLine],
  witnessed,
  wider,
);

// The extension lines are covered by the note and cosignature/v1 forms and not by subtree/v1.
const changed = stated(origin, 7, root, "changed after signing");
const single = (secret: typeof eastSecret): unknown =>
  wirePolicy({ origin, log: { name: east.name, keys: [secret.key] }, witnesses: [], threshold: 0 });
const onChanged = async (secret: typeof eastSecret): Promise<string> =>
  hex(log.printNote({ text: changed, lines: [await lineBy(east.name, secret, extended, time)] }));
await add(
  "checkpoint-verify: subtree/v1 does not cover the extension lines",
  "safevote",
  ["checkpoint-verify", single(eastSecret), await onChanged(eastSecret)],
  done({
    checkpoint: { ...checkpoint, extensions: [text("changed after signing")] },
    log: [number(time)],
    cosigners: [],
    times: [],
  }),
);
await add(
  "checkpoint-verify: cosignature/v1 covers the extension lines",
  "safevote",
  ["checkpoint-verify", single(northFirst), await onChanged(northFirst)],
  refused("log.signature"),
);

// A receipt: an entry, its index, an inclusion proof and a cosigned checkpoint.
const cosigned = note(logLineOf, eastLine);
const proof = log.inclusionFrom(built.hashes, 3, 7);
const receipt = (
  entry: unknown,
  index: string,
  path: readonly Uint8Array[],
  signed: string,
): unknown => ["receipt-verify", one, entry, index, hexes(path), signed];
await add(
  "receipt-verify: entry 3 of 7",
  "safevote",
  receipt(all[3], "3", proof, cosigned),
  witnessed,
);
await add(
  "receipt-verify: another entry",
  "safevote",
  receipt(all[4], "3", proof, cosigned),
  refused("log.inclusion"),
);
await add(
  "receipt-verify: another index",
  "safevote",
  receipt(all[3], "2", proof, cosigned),
  refused("log.inclusion"),
);
await add(
  "receipt-verify: a proof cut short",
  "safevote",
  receipt(all[3], "3", proof.slice(1), cosigned),
  refused("log.inclusion"),
);
await add(
  "receipt-verify: a checkpoint without a quorum",
  "safevote",
  receipt(all[3], "3", proof, note(logLineOf)),
  refused("close.quorum"),
);
await add(
  "receipt-verify: a checkpoint the log did not sign",
  "safevote",
  receipt(all[3], "3", proof, note(eastLine)),
  refused("log.signature"),
);
await add(
  "receipt-verify: under the three witnesses",
  "safevote",
  [
    "receipt-verify",
    wire,
    all[3],
    "3",
    hexes(proof),
    note(logLineOf, northOne, northTwo, southLine, eastLine),
  ],
  done(everyone),
);

const earlier = stated(origin, 4, log.treeHash(entries.slice(0, 4)));
const none = stated(origin, 0, log.emptyHash());
const growth = hexes(log.consistencyFrom(built.hashes, 4, 7));
await add(
  "append-verify: from 4 entries to 7",
  "safevote",
  ["append-verify", hex(earlier), hex(plain), growth],
  done(true),
);
await add(
  "append-verify: from the empty log",
  "safevote",
  ["append-verify", hex(none), hex(plain), []],
  done(true),
);
await add(
  "append-verify: the same checkpoint twice",
  "safevote",
  ["append-verify", hex(plain), hex(plain), []],
  done(true),
);
await add(
  "append-verify: one size and two roots",
  "safevote",
  ["append-verify", hex(plain), hex(stated(origin, 7, log.treeHash(entries.slice(1, 8)))), []],
  refused("close.conflict"),
);
await add(
  "append-verify: another log",
  "safevote",
  ["append-verify", hex(earlier), hex(stated("log.example/election-2027", 7, root)), growth],
  refused("log.origin"),
);
await add(
  "append-verify: a proof for other sizes",
  "safevote",
  ["append-verify", hex(earlier), hex(plain), hexes(log.consistencyFrom(built.hashes, 3, 7))],
  refused("log.consistency"),
);
await add(
  "append-verify: to a smaller log",
  "safevote",
  ["append-verify", hex(plain), hex(earlier), growth],
  refused("log.consistency"),
);
await add(
  "append-verify: text that is not a checkpoint",
  "safevote",
  ["append-verify", text("example\n"), hex(plain), []],
  refused("log.checkpoint"),
);

// Written here: requests that are not requests.

await add(
  "an operation that does not exist",
  "safevote",
  ["root", []],
  refused("unknown-operation"),
);
await add("an argument too many", "safevote", ["mth", [], []], refused("unknown-operation"));
await add("a request that is not a list", "safevote", { mth: [] }, refused("unknown-operation"));
await add("hexadecimal in capitals", "safevote", ["mth", ["AB"]], refused("invalid-wire"));
await add("hexadecimal of odd length", "safevote", ["mth", ["abc"]], refused("invalid-wire"));
await add("a number that is not a string", "safevote", ["tiles-of", 7], refused("invalid-wire"));
await add("a number with a leading zero", "safevote", ["tiles-of", "07"], refused("invalid-wire"));
await add(
  "a number above the limit",
  "safevote",
  ["tiles-of", "9007199254740992"],
  refused("invalid-wire"),
);
await add(
  "a scheme that does not exist",
  "safevote",
  ["vkey-read", [["01", "note", ["ed448"]]], text(vkeyExample)],
  refused("invalid-wire"),
);

const document = {
  about: [
    "Test vectors for the witnessed Merkle log of the SafeVote format 2 draft (docs/spec/07-log.md):",
    "the Merkle tree of RFC 6962 as restated in RFC 9162, and the signed notes, checkpoints,",
    "cosignatures and tiles of the C2SP documents named under sources.",
    "Each vector is a request and the reply a correct implementation gives.",
    "A request is a JSON array: the name of an operation and its arguments.",
    "Bytes are lowercase hexadecimal strings and numbers are decimal strings of at most 2^53 - 1.",
    'A reply is {"ok": true, "result": ...} or {"ok": false, "error": "<code>"}.',
    "The codes are those of docs/spec/12-verification.md and three it does not have yet, log.checkpoint,",
    "log.origin and log.tile. Four more are not about a record: argument (the arguments are outside what",
    "the operation is defined for), invalid-wire (the request does not decode), unknown-operation and",
    "request-limit.",
    "SafeVote/Log/Command.lean defines the operations. tests/test_log.ts gives every request to the Lean",
    "executable and to tests/reference/log.ts and compares both replies with the one recorded here.",
    "Written by tests/log/make_vectors.ts. Every key is synthetic and made from a fixed seed.",
  ],
  operations: {
    mth: "[entries] -> the tree hash of the entries",
    "inclusion-proof":
      "[index, entries] -> the proof that entry index is in the tree of the entries",
    "inclusion-verify":
      "[index, size, leaf hash, proof, root] -> accept, and the root the proof leads to or null",
    "consistency-proof": "[m, entries] -> the proof that the first m entries are a prefix of all",
    "consistency-verify":
      "[m, n, first root, second root, proof] -> accept, and the two roots the proof leads to or null",
    "note-read": "[note] -> its text and its lines, each [name, key ID, signature]",
    "note-print": "[text, lines] -> the note",
    "checkpoint-read": "[text] -> origin, size, root and extension lines",
    "checkpoint-print": "[origin, size, root, extension lines] -> the text",
    "type-id":
      "[form, scheme names] -> the identifier of the type of those schemes that signed-note assigns no byte to",
    "key-id": "[name, types, type identifier, key] -> the four-byte key ID",
    "vkey-read": "[types, verifier key] -> name, type identifier and key",
    "vkey-print": "[types, name, type identifier, key] -> the verifier key",
    message:
      "[form, signer name, time, checkpoint text] -> the bytes a signature of that form is made over",
    "checkpoint-verify":
      "[policy, note] -> the checkpoint, the witnesses that cosigned by position, and the times of the lines",
    "receipt-verify": "[policy, entry, index, proof, note] -> as checkpoint-verify",
    "append-verify": "[earlier checkpoint text, later checkpoint text, proof] -> true",
    "tile-path": "[level, index, width] -> the path of the tile",
    "entries-path": "[index, width] -> the path of the entry bundle",
    "tiles-of": "[size] -> every tile of a tree of that size as [level, index, width]",
    tile: "[level, index, entries] -> the hashes of that tile of the tree of the entries",
    "tiles-root": "[size, tiles] -> the tree hash of the first size entries, from tiles",
    "tiles-inclusion": "[index, size, tiles] -> the inclusion proof, from tiles",
    "tiles-consistency": "[m, n, tiles] -> the consistency proof, from tiles",
    "bundle-read": "[bundle] -> its entries",
    "bundle-print": "[entries] -> the bundle",
    shapes: [
      "a type is [identifier, form, [scheme names]], with form note, cosignature/v1 or subtree/v1",
      "a signer is [name, [[type identifier, key] ...]]",
      "a policy is [origin, types, the log's signer, [witness signers], threshold]",
      "a tile is [level, index, hashes]",
    ],
  },
  sources: {
    merkle: {
      name: "transparency-dev/merkle",
      url: "https://github.com/transparency-dev/merkle",
      revision: merkleRevision,
      terms:
        "Apache License 2.0, Copyright Google LLC. The text of the licence is in Apache-2.0.txt beside this file.",
      files:
        "testonly/constants.go and every file under testdata/inclusion and testdata/consistency",
      changes:
        "Hashes are rewritten from base64 to hexadecimal and each file becomes one request. The reply recorded is this implementation's. wantErr is the source's own expectation: a vector with wantErr false is accepted here and one with wantErr true is refused, except where deviation says otherwise.",
    },
    c2sp: {
      name: "C2SP specifications",
      url: "https://github.com/C2SP/C2SP",
      revision: c2spRevision,
      documents:
        "signed-note v1.1.0, tlog-checkpoint v1.1.0, tlog-cosignature v1.1.0, tlog-tiles v1.0.0, tlog-witness v1.1.0",
      terms: "CC BY 4.0, the C2SP authors",
      changes: "The examples of the documents are rewritten as requests, in hexadecimal.",
    },
    safevote: {
      name: "written for this file",
      terms: "as the repository",
    },
  },
  vectors,
};

const header = JSON.stringify({ ...document, vectors: [] }, null, 2);
const body = vectors.map((vector) => `    ${JSON.stringify(vector)}`).join(",\n");
const file = fileURLToPath(new URL("vectors.json", import.meta.url));
writeFileSync(file, header.replace('"vectors": []', `"vectors": [\n${body}\n  ]`) + "\n");
const bySource = new Map<string, number>();
for (const vector of vectors) bySource.set(vector.source, (bySource.get(vector.source) ?? 0) + 1);
console.log(
  `${vectors.length} vectors written to ${file}: ${[...bySource].map(([source, count]) => `${count} from ${source}`).join(", ")}`,
);
