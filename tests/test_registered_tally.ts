// The filed candidate is first on the voter's style and second in the canonical tally.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";
import { ruleCombinations } from "./registry-combinations.ts";
import { tallyLog } from "./results-export-fixture.ts";

const index = ruleCombinations.findIndex(
  (p) =>
    p.kind === "candidate" &&
    p.replacement === "none" &&
    p.acceptance === "reviewed" &&
    p.variation === "plurality" &&
    p.credentials.length === 1 &&
    p.credentials[0] === "voter-hybrid",
);
assert(index >= 0);
const flags = process.argv.slice(2);
if (flags.length) assert.deepEqual(flags, ["--fixed-vectors"]);
const generated = execFileSync(
  process.execPath,
  ["tests/generate-views.ts", ...flags, "--rule-combination", String(index), "--registered"],
  { maxBuffer: 4 << 20 },
);
if (flags.length)
  assert.equal(
    hash("sha256", generated),
    "307d3e3e74fa2ceeab529891dc4395fd4e587227b574b715955f4c7a312c5cae",
  );
const fields = parseDefinitionLines(generated.toString("utf8"));
assert.equal(fields.length, 7);
const [opening, election, pin, code, wrongColumn, header, part] = fields;
assert(opening && election && pin && code && wrongColumn && header && part);

function cbor(raw: Buffer): unknown[] {
  const result = decode({ depth: 16, size: 1 << 20 }, raw);
  assert(result.ok);
  return itemsOf(result.value);
}
const args = ["test", pin.toString("hex"), code.toString("hex")];
function verify(command: string, input: Buffer, reason?: string) {
  const reply = runPublicVerifier(".lake/build/bin/safevote", [command, ...args], input);
  if (reply.error) throw reply.error;
  const output = reply.stdout.toString();
  assert.equal(reply.status, reason ? 1 : 0, command + " " + reply.stderr.toString() + output);
  if (reason) assert.equal(output, "refuse " + reason + "\n");
  return output;
}

const rules = itemsOf(fieldsOf(parse(verify("verify-definition", opening)))["rules"]);
assert.deepEqual(rules[14], ["write-in-modes", ["registered"]]);
const raw = opening.subarray(24, 24 + opening.readUInt32BE(20));
assert.deepEqual(Buffer.from(sha256(raw)), pin);
const definition = cbor(raw);
const contest = itemsOf(item(itemsOf(definition[8]), 0));
assert.deepEqual(contest[10], [[0n, "registered", 0n]]);
const options = itemsOf(contest[9]).map(itemsOf);
assert.deepEqual(
  options.map((o) => o.slice(0, 3)),
  [
    ["yes", "candidate", ["yes"]],
    ["filed-lee", "write-in", ["lee"]],
  ],
);
assert.deepEqual(
  itemsOf(definition[7])
    .map(itemsOf)
    .filter((c) => c[0] === "lee"),
  [["lee", [["en", "Lee Rivera"]], [], []]],
);
const style = itemsOf(item(itemsOf(definition[9]), 0));
assert.deepEqual(style[4], [["city", ["filed-lee", "yes"]]]);

const report = fieldsOf(parse(verify("verify-disposition", election)));
assert.equal(report["counted"], 1);
assert.deepEqual(report["contests"], [
  {
    id: "city",
    unknown: [],
    groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: 1, totals: [0, 1] }],
  },
]);
const winners = itemsOf(report["ballots"])
  .map(fieldsOf)
  .filter((b) => b["counted"] === true);
assert.equal(winners.length, 1);
const winner = item(winners, 0);
const position = winner["position"];
assert(typeof position === "number");
const { entries } = tallyLog(election);
const entry = cbor(item(entries, position));
assert.equal(entry[0], "ballot-header");
assert(entry[3] instanceof Uint8Array);
assert.equal(Buffer.from(entry[3]).toString("hex"), winner["tracker"]);
assert.deepEqual(entry[4], sha256(header));
assert.deepEqual(cbor(header)[5], [["city", sha256(part)]]);
const decodedPart = cbor(part);
assert.equal(itemsOf(decodedPart[1]).length, 2);
assert.deepEqual(decodedPart[4], []);
const wrong = tallyLog(wrongColumn);
assert.deepEqual(wrong.entries.slice(0, -1), entries.slice(0, -1));
assert.notDeepEqual(wrong.entries.at(-1), entries.at(-1));
verify("verify-tally", wrongColumn, "tally.combine");
console.log(
  "Verified the registered candidate's vote in its signed column and refused the re-signed swap.",
);
