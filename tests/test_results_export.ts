// Check the exact NIST fixture and independently construct detached export rows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixtureKey } from "./sig/composite.ts";
import { tallyFixture } from "./tally-fixture.ts";
import { districtsFixture } from "./districts-fixture.ts";

import { runExport as run, signedExportFixture, sha } from "./results-export-fixture.ts";
const root = "examples/sv2/rehearsal/";
const example = {
  definition: readFileSync(root + "definition.txt", "utf8").trim(),
  election: readFileSync(root + "election.txt", "utf8").trim(),
};
const original = readFileSync(root + "record.svt");
const golden = readFileSync("examples/sv2/exchange/results-library.json");
assert.deepEqual(run(example, original), golden);
run(example, original, "invalid-arguments", false, "2026-02-30T12:00:00Z");
run({ ...example, election: "00".repeat(32) }, original, "lock.code");
const tally = tallyFixture();
run({ definition: tally.pin, election: tally.election }, tally.wrongTotal, "tally.combine");
const districts = districtsFixture();
run(
  { definition: districts.pin, election: districts.election },
  districts.valid,
  "class.unsupported",
);

const { pins, svt, canvass, row } = await signedExportFixture();
const other = fixtureKey(true);
const file = run(pins, svt);
// The new election has two named options and zero ballots.
assert.deepEqual(file.toString().match(/"Count":[0-9]+/g), ['"Count":0', '"Count":0']);
const good = row(sha(file));
assert.deepEqual(run(pins, good.attached(good.fields), undefined, true), file);
run(pins, good.attached(["results", Buffer.alloc(32)]), "row.public", true);
run(pins, good.attached(good.fields, 1n), "encoding.shape", true);
run(pins, good.attached(good.fields, 0n, Buffer.alloc(32)), "row.body-digest", true);
run(pins, good.attached(good.fields), "export.mismatch", true, "2026-01-02T12:00:01Z");
const changed = row(sha(file.subarray(0, -1)));
run(pins, changed.attached(changed.fields), "export.mismatch", true);
const wrong = row(sha(file), other);
run(pins, wrong.attached(wrong.fields), "export.signature", true);
const repeated = row(sha(file), canvass, true);
run(pins, repeated.attached(repeated.fields), "export.signature", true);
console.log(
  "Verified the ERR v2 file bytes, normal tally failures, and the detached canvass signature.",
);
