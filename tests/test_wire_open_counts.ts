// Replay the archived complete public SVU1 records, or emit one unchanged to stdout.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { fieldsOf, itemsOf, parse, textOf } from "./helpers.ts";
import { checkMixedUnits } from "./wire-mixed-units.ts";

const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const command = ["verify-open-tally", "test"];
assert.deepEqual(manifest["command"], command);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
const names = cases.map((c) => textOf(c["name"]));
assert.equal(new Set(names).size, cases.length);
assert.equal(cases.filter((c) => "report" in c).length, 7);
assert.equal(cases.filter((c) => "refusal" in c).length, 12);
const refusals = cases.filter((c) => "refusal" in c).map((c) => textOf(c["refusal"]));
assert.deepEqual([...new Set(refusals)].toSorted(), [
  "log.fingerprint",
  "log.root",
  "proof.shuffle",
  "row.body-digest",
  "tally.input",
  "tally.rows",
  "tally.totals",
  "tally.unit",
]);
const args = process.argv.slice(2);
assert(
  args.length === 0 || (args.length === 2 && args[0] === "--emit" && names.includes(args[1] ?? "")),
  "Usage: node tests/test_wire_open_counts.ts [--emit NAME]",
);
for (const c of cases) {
  const name = textOf(c["name"]);
  if (args.length && name !== args[1]) continue;
  const packet = readFileSync(textOf(c["packet"]));
  assert.equal(packet.length, c["bytes"], name);
  assert.equal(createHash("sha256").update(packet).digest("hex"), c["sha256"], name);
  assert.equal(packet.toString("ascii", 0, 4), "SVU1", name);
  assert(packet.readUInt32BE(12) > 0, "expected an actual open count in " + name);
  if (args.length) {
    process.stdout.write(packet);
    continue;
  }
  const pins = [textOf(c["definitionPin"]), textOf(c["electionCode"])];
  for (const pin of pins) assert.match(pin, /^[0-9a-f]{64}$/);
  if (name === "mixed-units") checkMixedUnits(packet, textOf(c["electionCode"]));
  const r = runPublicVerifier(".lake/build/bin/safevote", [...command, ...pins], packet, 1 << 20);
  if (r.error) throw r.error;
  assert.equal(r.stderr.length, 0, r.stderr.toString());
  if ("refusal" in c) {
    assert(!("report" in c));
    assert.equal(r.status, 1, name);
    assert.equal(r.stdout.toString(), "refuse " + textOf(c["refusal"]) + "\n", name);
  } else {
    assert.equal(r.status, 0, name + " " + r.stdout);
    assert.deepEqual(parse(r.stdout.toString()), c["report"], name);
  }
  console.log(name + " " + (c["refusal"] === undefined ? "accepted" : textOf(c["refusal"])));
}
