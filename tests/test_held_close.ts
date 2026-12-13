// Replay the historical held-close manifest, or regenerate the signed elections with
// --fixed-vectors. --emit PAIR always writes the historical input to stdout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { districtsFixture } from "./districts-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { frameReview } from "./review-fixture.ts";
import { tallyFixture } from "./tally-fixture.ts";

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const args = process.argv.slice(2);
const emit = args.length === 2 && args[0] === "--emit";
const seeded = args.length === 1 && args[0] === "--fixed-vectors";
assert(
  args.length === 0 || emit || seeded,
  "Expected --fixed-vectors, --emit PAIR or no arguments",
);

function source(family: "tally" | "districts", digest: string): string {
  if (!seeded) return readFileSync("tests/fixtures/" + family + ".txt", "utf8");
  const bytes = execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--fixed-vectors", "--" + family],
    { maxBuffer: 2 << 20 },
  );
  assert.equal(sha(bytes), digest, family);
  return bytes.toString("utf8");
}
const districtText = source(
  "districts",
  "74a824985786681e8293d6727a9dac1b8b2e11078be0e3c8079d2d8352098186",
);
const tallyText = source(
  "tally",
  "df8d897afda0e7e8f92537c18eff3674d9e68288a8c3f724ff8b2c98cd2cc074",
);
const district = districtsFixture(districtText);
const tally = tallyFixture(tallyText);
const retained = parseDefinitionLines(districtText);
function votingStatement(i: number) {
  const decoded = decode({ depth: 16, size: 65535 }, item(retained, i));
  assert(decoded.ok);
  const [kind, size, root, prints, signatures] = itemsOf(decoded.value);
  assert.equal(kind, "voting");
  assert.equal(size, 11n);
  assert(itemsOf(signatures).length > 0);
  assert(root instanceof Uint8Array);
  return { root: Buffer.from(root), prints: itemsOf(prints) };
}
const original = votingStatement(39);
const alternate = votingStatement(66);
assert.deepEqual(original.root, alternate.root);
assert.equal(original.prints.length, 1);
assert.equal(alternate.prints.length, 0);

// Preserve the witnessed history, dropping just the framed canvass attachment.
// SVT1 has a separate u32 count of lifecycle attachments at byte offset 24.
const canvass = item(parseDefinitionLines(tallyText), 97);
const start = tally.valid.indexOf(canvass);
assert(start >= 4 && tally.valid.indexOf(canvass, start + 1) === -1);
assert.equal(tally.valid.readUInt32BE(start - 4), canvass.length);
const missing = Buffer.concat([
  tally.valid.subarray(0, start - 4),
  tally.valid.subarray(start + canvass.length),
]);
assert.equal(missing.readUInt32BE(24), 2);
missing.writeUInt32BE(1, 24);

// Retain the valid close and packet layout. Damage one witness signature's base64 payload.
const note = item(retained, 74);
const at = district.freshWitness.indexOf(note);
assert(at >= 0 && district.freshWitness.indexOf(note, at + 1) === -1);
const damaged = Buffer.from(district.freshWitness);
const offset = at + note.length - 8;
damaged[offset] = damaged[offset] === 65 ? 66 : 65;

const fixtures = {
  district: { definition: district.pin, election: district.election },
  tally: { definition: tally.pin, election: tally.election },
};
const records = new Map<string, [keyof typeof fixtures, Buffer]>([
  ["city", ["district", district.valid]],
  ["fingerprint", ["district", district.alternateVoting]],
  ["renewed", ["district", district.freshWitness]],
  ["reordered", ["district", district.reordered]],
  ["damaged", ["district", damaged]],
  ["populated", ["tally", tally.valid]],
  ["empty-count", ["tally", tally.empty]],
  ["missing-canvass", ["tally", missing]],
  ["wrong-total", ["tally", tally.wrongTotal]],
  ["absent", ["tally", Buffer.alloc(0)]],
]);
const manifest = fieldsOf(parse(readFileSync("tests/fixtures/held-close.json", "utf8")));
const frozen = fieldsOf(manifest["records"]);
assert.deepEqual(Object.keys(frozen).toSorted(), [...records.keys()].toSorted());
if (!seeded) {
  assert.deepEqual(manifest["pins"], fixtures);
  for (const [name, [family, packet]] of records) {
    assert.deepEqual(frozen[name], { family, bytes: packet.length, sha256: sha(packet) }, name);
  }
}
const pairs = itemsOf(manifest["pairs"]).map(fieldsOf);
const ids = pairs.map((pair) => textOf(pair["id"]));
assert.equal(new Set(ids).size, ids.length);
if (emit) assert(ids.includes(item(args, 1)), "Unknown held-close pair");
let checked = 0;
for (const pair of pairs) {
  const id = textOf(pair["id"]);
  if (emit && id !== args[1]) continue;
  const left = records.get(textOf(pair["left"]));
  const right = records.get(textOf(pair["right"]));
  assert(left && right && left[0] === right[0]);
  const pins = fixtures[left[0]];
  const input = frameReview(left[1], right[1]);
  if (!seeded) assert.equal(pair["sha256"], sha(input), id);
  if (emit) {
    process.stdout.write(input);
    continue;
  }
  for (const row of itemsOf(pair["checks"])) {
    const [phase, trust, output] = itemsOf(row).map(textOf);
    assert(phase && output && ["original", "wrong-definition", "wrong-code"].includes(trust ?? ""));
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [
        "verify-held-close",
        "test",
        trust === "wrong-definition" ? pins.election : pins.definition,
        trust === "wrong-code" ? pins.definition : pins.election,
        phase,
      ],
      input,
    );
    if (result.error) throw result.error;
    assert.equal(
      result.status,
      output.startsWith("refuse ") ? 1 : 0,
      id + " " + result.stderr.toString() + result.stdout.toString(),
    );
    assert.equal(result.stdout.toString(), output + "\n", id + " " + phase);
    assert.equal(result.stderr.length, 0, id);
    checked++;
  }
}
if (!emit) {
  assert.equal(pairs.length, 16);
  assert.equal(checked, 27);
  console.log(
    `Verified ${checked} held-close outcomes across ${pairs.length} ${seeded ? "fixed-seed" : "pinned"} packet pairs.`,
  );
}
