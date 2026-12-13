// A signer must receive the same statement encoded in the independently signed
// public record, including the fingerprint for all preceding reports.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { tallyFixture } from "./tally-fixture.ts";

const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
function fixture(name: string) {
  const entry = cases.find((row) => row["name"] === name);
  assert(entry, name);
  const bytes = readFileSync(textOf(entry["packet"]));
  assert.equal(hash("sha256", bytes), entry["sha256"], name);
  const pins = {
    definition: textOf(entry["definitionPin"]),
    election: textOf(entry["electionCode"]),
  };
  return { bytes, pins };
}

function check(
  pins: Pins,
  packet: Buffer,
  expected: string | { statement: string } | { checkpoint: string },
  label: string,
) {
  const r = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["prepare-open-count", "test", pins.definition, pins.election],
    packet,
    1 << 20,
  );
  assert.ifError(r.error);
  assert.equal(r.stderr.length, 0, label);
  const output = r.stdout.toString();
  if (typeof expected === "string") {
    assert.equal(r.status, 1, label);
    assert.equal(output, "refuse " + expected + "\n", label);
  } else {
    assert.equal(r.status, 0, label + " " + output);
    assert.deepEqual(parse(output), expected, label);
  }
}

for (const [name, total] of [
  ["district-distinct", 2],
  ["write-in", 1],
  ["empty-election", 1],
] as const) {
  const { bytes, pins } = fixture(name);
  const draft = openCountPrefix(bytes);
  assert.equal(draft.rows.length, total, name);
  assert.deepEqual(draft.draft(draft.rows, draft.note), bytes, name);
  for (const [i, row] of draft.rows.entries()) {
    check(
      pins,
      draft.draft(draft.rows.slice(0, i)),
      { statement: Buffer.from(row.statement).toString("base64") },
      name + " count " + i,
    );
  }
  check(
    pins,
    draft.draft(draft.rows),
    { checkpoint: Buffer.from(draft.checkpoint).toString("base64") },
    name + " checkpoint",
  );
  if (total === 2) {
    const first = item(draft.rows, 0);
    const second = item(draft.rows, 1);
    check(pins, draft.draft([second]), "log.fingerprint", "second signed count before first");
    check(pins, draft.draft([first, first]), "row.duplicate", "duplicate signed count");
  }
}

const { pins, bytes } = fixture("exchange");
const { prefix } = openCountPrefix(bytes);
check({ ...pins, definition: pins.election }, prefix, "row.body-digest", "definition pin");
check({ ...pins, election: pins.definition }, prefix, "lock.code", "election pin");
check(pins, bytes, "tally.suffix", "checkpoint already supplied");
check(pins, prefix.subarray(0, -1), "invalid-wire", "truncated prefix");
check(pins, Buffer.concat([prefix, Buffer.of(0)]), "invalid-wire", "trailing byte");
const excessive = Buffer.from(prefix);
excessive.writeUInt32BE(257, 8);
check(pins, excessive, "limits.exceeded", "unit bound");
for (const [name, supplied, reason] of [
  ["district-omitted-unit", false, "tally.unit"],
  ["district-reversed-units", false, "tally.unit"],
  ["missing-sum", false, "tally.rows"],
  ["wrong-open-total", true, "tally.totals"],
  ["wrong-count-fingerprint", true, "log.fingerprint"],
] as const) {
  const source = fixture(name);
  const draft = openCountPrefix(source.bytes);
  check(source.pins, supplied ? draft.draft(draft.rows) : draft.prefix, reason, name);
}

const sum = tallyFixture();
const ordinary = Buffer.concat([
  Buffer.from("SVU1"),
  Buffer.alloc(12),
  frame(sum.missingCount),
  Buffer.alloc(4),
]);
check(
  { definition: sum.pin, election: sum.election },
  ordinary,
  "class.unsupported",
  "signed sum-only election",
);

console.log(
  "Open count statements and checkpoint text match signed one- and two-contest records. Invalid evidence and sum-only elections were refused.",
);
