// The archived report and every download must describe the exact bytes that Lean accepted.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { openTallyLimit } from "../clients/typescript/open-tally-response.ts";
import { prepareOpenCount } from "../scripts/dev/open-count.ts";
import { fieldsOf, itemsOf, parse, textOf } from "./helpers.ts";

const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
function fixture(name: string) {
  const row = cases.find((c) => c["name"] === name);
  assert(row, name);
  const bytes = readFileSync(textOf(row["packet"]));
  const digest = textOf(row["sha256"]);
  assert.equal(hash("sha256", bytes), digest);
  const pins = { definition: textOf(row["definitionPin"]), election: textOf(row["electionCode"]) };
  return { pins, bytes, digest };
}

for (const [name, totals, writeIns] of [
  ["replacement", [1, 1], []],
  ["write-in", [1, 0, 1], [{ name: "A", votes: 1 }]],
] as const) {
  const { pins, bytes, digest } = fixture(name);
  // One bounded slice of a larger transport buffer may be reused immediately after admission.
  const transport = Buffer.concat([Buffer.of(0), bytes, Buffer.of(0)]);
  const expected = { ...pins, digest, counted: 2, contests: [{ id: "city", totals, writeIns }] };
  const archive = prepareOpenCount(pins, transport.subarray(1, -1));
  transport.fill(0);
  pins.election = "ff".repeat(32);
  assert.deepEqual(archive.report, expected);
  const download = archive.file();
  assert.deepEqual(download, bytes);
  download.fill(0);
  assert.deepEqual(archive.file(), bytes);

  const contest = archive.report.contests[0];
  assert(contest);
  Reflect.set(contest.totals, 0, 100);
  if (name === "write-in") {
    const entry = contest.writeIns[0];
    assert(entry);
    Reflect.set(entry, "name", "B");
    Reflect.set(entry, "votes", 100);
  }
  assert.deepEqual(archive.report, expected);
}

for (const [name, reason] of [
  ["wrong-open-total", "tally.totals"],
  ["renamed-write-in", "tally.totals"],
  ["wrong-count-body", "row.body-digest"],
] as const) {
  const { pins, bytes } = fixture(name);
  assert.throws(() => prepareOpenCount(pins, bytes), { message: reason }, name);
}
const { pins, bytes } = fixture("write-in");
assert.throws(() => prepareOpenCount({ ...pins, definition: pins.election }, bytes), {
  message: "row.body-digest",
});
assert.throws(() => prepareOpenCount({ ...pins, election: pins.definition }, bytes), {
  message: "lock.code",
});
assert.throws(
  () => prepareOpenCount({ ...pins, definition: pins.definition.toUpperCase() }, bytes),
  { message: "invalid-pin" },
);
assert.throws(() => prepareOpenCount(pins, bytes.subarray(0, -1)), { message: "invalid-wire" });
const oversized = new Uint8Array(openTallyLimit + 1);
assert.throws(() => prepareOpenCount(pins, oversized.subarray(0, openTallyLimit)), {
  message: "invalid-wire",
});
assert.throws(() => prepareOpenCount(pins, oversized), {
  name: "RangeError",
  message: "invalid open-tally input",
});

console.log(
  "Open-count archive retained the exact replacement and write-in records and refused damaged counts, wrong pins, truncated and oversized records.",
);
