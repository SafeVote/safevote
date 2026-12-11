// Public evidence is freshly signed on each run. The same case index always
// names the same rules, selected revisions and decrypted totals.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { ruleCombinations } from "./registry-combinations.ts";

function expectation(i: number) {
  const profile = item(ruleCombinations, i);
  const auto = profile.acceptance === "auto",
    again = profile.replacement !== "none";
  const ballots = [
    [7, 1, auto],
    [8, 1, !again],
  ];
  if (again) ballots.push([profile.replacement === "reissue" ? 10 : 9, 2, true]);
  const totals = [Number(auto) + Number(again), Number(!again)];
  const outcome = { case: i, ...profile, selected: ballots.filter((b) => b[2]), totals };
  return { profile, ballots, counted: Number(auto) + 1, totals, outcome };
}

assert.equal(ruleCombinations.length, 144);
assert.equal(new Set(ruleCombinations.map((row) => JSON.stringify(row))).size, 144);
const args = process.argv.slice(2);
if (args[0] === "--list" && args.length === 1) {
  for (const [i, profile] of ruleCombinations.entries())
    console.log(JSON.stringify({ case: i, ...profile }));
  process.exit(0);
}
if (args[0] === "--reconcile") {
  assert(args.length > 1, "expected at least one results file");
  const complete = new Set<number>();
  for (const path of args.slice(1)) {
    const lines = readFileSync(path, "utf8").trimEnd();
    for (const line of lines ? lines.split("\n") : []) {
      const observed = fieldsOf(parse(line));
      const i = observed["case"];
      assert(typeof i === "number" && Number.isInteger(i) && i >= 0 && i < ruleCombinations.length);
      assert(!complete.has(i), "duplicate case " + i);
      assert.deepEqual(observed, expectation(i).outcome);
      complete.add(i);
    }
  }
  const missing = [...ruleCombinations.keys()].filter((i) => !complete.has(i));
  console.log(JSON.stringify({ verified: complete.size, total: ruleCombinations.length, missing }));
  process.exit(missing.length ? 1 : 0);
}
const start = args.length ? Number(args[0]) : 0;
const end = args.length ? Number(args[1]) : ruleCombinations.length;
assert(
  (args.length === 0 || args.length === 2) &&
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    start < end &&
    end <= ruleCombinations.length,
  "expected [START END_EXCLUSIVE]",
);
for (let i = start; i < end; i++) {
  const { profile, ballots, counted, totals, outcome } = expectation(i);
  const evidence = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--rule-combination", String(i)], {
      encoding: "utf8",
      maxBuffer: 4 << 20,
    }),
  );
  assert.equal(evidence.length, 4);
  const pins = [item(evidence, 2).toString("hex"), item(evidence, 3).toString("hex")];
  function verified(command: string, packet: Buffer): Record<string, unknown> {
    const reply = runPublicVerifier(".lake/build/bin/safevote", [command, "test", ...pins], packet);
    if (reply.error) throw reply.error;
    assert.equal(reply.status, 0, reply.stdout.toString() + reply.stderr.toString());
    return fieldsOf(parse(reply.stdout.toString()));
  }
  const rules = itemsOf(verified("verify-definition", item(evidence, 0))["rules"]);
  assert.deepEqual(rules[6], ["credential-types", profile.credentials]);
  assert.deepEqual(rules[7], ["replacement", profile.replacement]);
  assert.deepEqual(rules[9], ["acceptance", profile.acceptance]);
  assert.deepEqual(itemsOf(rules[19]).slice(0, 5), [
    "contest",
    "city",
    profile.variation,
    "1",
    profile.kind === "measure" ? "0" : "1",
  ]);
  const result = verified("verify-disposition", item(evidence, 1));
  assert.deepEqual(
    itemsOf(result["ballots"]).map((b) => {
      const ballot = fieldsOf(b);
      return [ballot["position"], ballot["revision"], ballot["counted"]];
    }),
    ballots,
    JSON.stringify(profile),
  );
  assert.equal(result["counted"], counted);
  assert.deepEqual(result["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: counted, totals }],
    },
  ]);
  console.log(JSON.stringify(outcome));
}
