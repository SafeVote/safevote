// Read the signed cure-deadline change before voting closes, then replay the
// same signed amendment in independently witnessed histories around both closes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";

const fields = parseDefinitionLines(
  execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--amendment-boundaries", "--cure-deadline"],
    {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    },
  ),
);
assert.equal(fields.length, 9);
const hex = (index: number) => item(fields, index).toString("hex");
function run(command: string, index: number, refusal?: string) {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    [command, "test", hex(0), hex(1)],
    item(fields, index),
    1 << 20,
  );
  if (result.error) throw result.error;
  const output = result.stdout.toString("utf8");
  assert.equal(result.status, refusal ? 1 : 0, result.stderr.toString() + output);
  if (refusal) {
    assert.equal(output, "refuse " + refusal + "\n");
    return {};
  }
  return fieldsOf(parse(output));
}

const review = run("verify-definition", 5);
assert.equal(review["lockedVersion"], 2);
assert.equal(review["version"], 3);
assert.equal(review["state"], 1);
const before = ["cure-deadline", ["30"]];
const after = ["cure-deadline", ["31"]];
assert.deepEqual(item(itemsOf(review["rules"]), 10), after);
assert.deepEqual(review["ruleChanges"], [[10, before, after]]);
assert.deepEqual(review["amendments"], [
  {
    position: 7,
    state: 1,
    stateDigest: hex(4),
    version: 3,
    definition: hex(3),
    changed: [
      [3, 0],
      [3, 1, 0],
      [11, 3, 0],
    ],
    values: [
      [{ uint: "2" }, { uint: "3" }],
      [{ hex: hex(2) }, { hex: hex(0) }],
      [{ uint: "30" }, { uint: "31" }],
    ],
    options: [],
    effects: [],
    stage: "pre-close",
  },
]);
for (const index of [6, 7]) {
  const accepted = run("verify-amended-canvass", index);
  assert.equal(accepted["state"], 1);
  assert.equal(accepted["size"], 10);
  assert.deepEqual(accepted["selected"], []);
}
run("verify-amended-canvass", 8, "close.order");
console.log(
  "Verified the signed cure-deadline change, its published rule and paths, and the canvass cutoff.",
);
