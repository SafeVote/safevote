// Compare three separately witnessed branches against accepted histories from the same lock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frameAdmissions } from "./amended-fixture.ts";
import {
  frameDefinition,
  parseDefinitionLines,
  type DefinitionView,
} from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { sha256, treeHash } from "./reference/log.ts";

const source = process.argv[2] ?? "tests/fixtures/chapter-four-amendments.txt.gz";
const fields = parseDefinitionLines(gunzipSync(readFileSync(source)).toString());
assert.equal(fields.length, 40);
const get = (index: number) => item(fields, index);
assert.deepEqual(get(0), Buffer.from(sha256(get(2))));
const pins = ["test", get(0).toString("hex"), get(1).toString("hex")];
const opening = fields.slice(5, 12);
function branch(
  noteIndex: number,
  rows: number[],
  body: number,
  successor: number,
): DefinitionView {
  return {
    locked: get(2),
    head: get(3),
    lock: get(4),
    note: get(noteIndex),
    prior: [],
    entries: [...opening, ...rows.map(get)],
    ceremony: fields.slice(12, 18),
    changes: [[get(body), get(successor)]],
  };
}
function replay(command: string, evidence: Buffer, refusal?: string): string {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    [command, ...pins],
    evidence,
    1 << 20,
  );
  if (result.error) throw result.error;
  const output = result.stdout.toString();
  assert.equal(result.status, refusal ? 1 : 0, result.stderr.toString() + output);
  if (refusal) assert.equal(output, "refuse " + refusal + "\n");
  return output;
}
for (const [good, bad, refusal, effect, newOptions] of [
  [branch(34, [18], 19, 20), branch(35, [21], 22, 23), "amend.field", "count", []],
  [
    branch(36, [24], 25, 28),
    branch(37, [26], 27, 28),
    "amend.contests",
    "void",
    [[0, 2, null, "unsure"]],
  ],
] as const) {
  const report = fieldsOf(parse(replay("verify-definition", frameDefinition(good))));
  const amendment = fieldsOf(item(itemsOf(report["amendments"]), 0));
  assert.equal(report["root"], Buffer.from(treeHash(good.entries)).toString("hex"));
  assert.equal(report["size"], 8);
  assert.deepEqual(amendment["effects"], [["city", effect]]);
  assert.deepEqual(amendment["options"], newOptions);
  replay("verify-definition", frameDefinition(bad), refusal);
  replay("verify-definition", frameDefinition({ ...bad, note: good.note }), "log.root");
}

const admission = (rules: DefinitionView) =>
  frameAdmissions({
    rules,
    leaves: [[get(32), get(33)]],
    replacements: [],
    ballots: [[get(30), get(33), [get(31)]]],
  });
const timely = branch(38, [29, 18], 19, 20);
const late = branch(39, [18, 29], 19, 20);
const current = fieldsOf(parse(replay("verify-admissions", admission(timely))));
assert.equal(current["state"], 1);
assert.equal(current["size"], 9);
assert.equal(current["root"], Buffer.from(treeHash(timely.entries)).toString("hex"));
const [cast] = itemsOf(current["ballots"]);
assert.equal(itemsOf(current["ballots"]).length, 1);
assert.equal(fieldsOf(cast)["position"], 7);
assert.equal(fieldsOf(cast)["state"], 0);
assert.deepEqual(fieldsOf(cast)["parts"], ["city"]);
replay("verify-admissions", admission(late), "ballot.state");
replay("verify-admissions", admission({ ...late, note: timely.note }), "log.root");
console.log(
  "Three witnessed chapter 4 controls passed. Refusals matched amend.field, amend.contests and ballot.state.",
);
