// Authenticate a county's signed election against the separately pinned public preset.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { gunzipSync } from "node:zlib";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { join } from "node:path";
import { cbor, sha } from "./results-export-fixture.ts";
import { baselineRules } from "./definition-rule-answers.ts";
import { frame } from "../remote/format2/recording.ts";
import { item, itemsOf } from "./helpers.ts";
import { printNote, readCheckpoint, readNote } from "./reference/log.ts";
import { fixture, run } from "./preset-fixture.ts";

const good = fixture("definition", "good");
const fixed = fixture("definition", "fixed");
const unbound = fixture("definition", "unbound");
assert.deepEqual(good.preset, fixed.preset);
assert.deepEqual(good.preset, unbound.preset);
const plain = run(unbound.ordinary, unbound.record);
const rules = itemsOf(plain["rules"]);
assert.deepEqual(rules[7], ["replacement", "reissue"]);
assert.deepEqual(rules[16], ["retention", ["50", "60"]]);
assert.deepEqual(rules[18], ["preset", []]);

// The SVD1's fourth framed field is its signed checkpoint note.
let offset = 20;
for (let i = 0; i < 3; i++) offset += 4 + good.record.readUInt32BE(offset);
const start = offset + 4;
const rawNote = good.record.subarray(start, start + good.record.readUInt32BE(offset));
const note = readNote(rawNote);
const checkpoint = readCheckpoint(note.text);
assert.equal(checkpoint.size, 7);

const expectedReport = {
  ...plain,
  root: Buffer.from(checkpoint.root).toString("hex"),
  size: 7,
  stateDigest: good.code,
  definition: good.pin,
  rules: rules.with(18, ["preset", [good.digest]]),
  preset: {
    digest: good.digest,
    name: "town-rules",
    jurisdiction: "Example town",
    openFields: ["retention"],
  },
};
assert.deepEqual(run(good.args, good.packet), expectedReport);

// Regenerate via tests/generate-views.ts --fixed-vectors --preset-definition good.
const retained = gunzipSync(readFileSync("tests/fixtures/chapter-four-preset.txt.gz"));
assert.equal(
  sha(retained).toString("hex"),
  "c9f42bce272fdb32ff77f80546581059ff7a9704e2df788b708c989fd153189c",
);
const stored = parseDefinitionLines(retained.toString());
assert.equal(stored.length, 4);
const storedPin = item(stored, 0);
const storedCode = item(stored, 1);
const storedPreset = item(stored, 2);
const storedHistory = item(stored, 3);
assert.deepEqual(storedPreset, good.preset);
assert.deepEqual(
  run(
    [
      "verify-preset-definition",
      "test",
      storedPin.toString("hex"),
      storedCode.toString("hex"),
      good.digest,
    ],
    Buffer.concat([frame(storedPreset), storedHistory]),
  ),
  {
    ...expectedReport,
    definition: storedPin.toString("hex"),
    stateDigest: storedCode.toString("hex"),
    root: "252478a8851c6572143cded6166de9af4867a17a190feb8c45036b80c433dbd9",
  },
);
const dir = mkdtempSync(join(tmpdir(), "safevote-preset-rule-bytes-"));
try {
  const input = join(dir, "input");
  const output = join(dir, "rules");
  const digest = Buffer.from(good.digest, "hex");
  const expected = baselineRules.with(16, ["retention", [50n, 60n]]).with(18, ["preset", [digest]]);
  for (const [pin, preset, history] of [
    [Buffer.from(good.pin, "hex"), good.preset, good.record],
    [storedPin, storedPreset, storedHistory],
  ] as const) {
    writeFileSync(input, cbor([pin, digest, preset, history]));
    execFileSync(process.env["LAKE"] ?? "lake", [
      "env",
      "lean",
      "--run",
      "tests/PresetRuleBytes.lean",
      input,
      output,
    ]);
    const observed = readFileSync(output);
    assert.deepEqual(observed, cbor(expected));
    assert.equal(
      sha(observed).toString("hex"),
      "5c77afd12cc43fd7d6419d776048e2e37fc4a4f924abec76653b09e061698354",
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
run(good.ordinary, good.record, "class.unsupported");
run(fixed.args, fixed.packet, "definition.preset");
run(unbound.args, unbound.packet, "definition.preset");

run(good.args.with(4, "00".repeat(32)), good.packet, "row.body-digest");
const wrongBody = Buffer.from(good.preset);
wrongBody[wrongBody.length - 1] = wrongBody.readUInt8(wrongBody.length - 1) ^ 1;
run(good.args, Buffer.concat([frame(wrongBody), good.record]), "row.body-digest");
run(good.args.with(2, unbound.pin), good.packet, "row.body-digest");
run(good.args.with(3, unbound.code), good.packet, "lock.code");

const signer = item(note.lines, 0);
const signature = Buffer.from(signer.signature);
signature[0] = signature.readUInt8(0) ^ 1;
const changed = printNote({ ...note, lines: note.lines.with(0, { ...signer, signature }) });
assert.equal(changed.length, rawNote.length);
const wrongNote = Buffer.from(good.record);
wrongNote.set(changed, start);
run(good.args, Buffer.concat([frame(good.preset), wrongNote]), "log.signature");
run(good.args, Buffer.concat([good.packet, Buffer.from([0])]), "invalid-wire");
for (const args of [
  good.args.with(1, "live"),
  good.args.with(2, good.pin.toUpperCase()),
  good.args.with(3, "not-hex"),
  good.args.with(4, good.digest.slice(2)),
  good.args.slice(0, 4),
  [...good.args, "extra"],
])
  run(args, good.packet, "invalid-arguments");
console.log(
  "Verified a signed preset election and refused fixed-field departures, missing bindings and changed evidence.",
);
