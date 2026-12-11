// Public evidence is freshly signed on each run. The same case index always
// names the same rules, selected revisions and decrypted totals.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { ruleCombinations } from "./registry-combinations.ts";

const args = process.argv.slice(2);
const blank = args[0] === "--blank-column";
if (blank) args.shift();

interface Case {
  id: string | number;
  index: number;
  flags: string[];
  refusal?: string;
}
const cases: Case[] = ruleCombinations.map((_, index) => ({
  id: blank ? "blank-" + index : index,
  index,
  flags: blank ? ["--blank-column"] : [],
}));
if (blank) {
  for (const kind of ["measure", "candidate"]) {
    const index = ruleCombinations.findIndex(
      (p) =>
        p.kind === kind &&
        p.acceptance === "auto" &&
        p.replacement === "none" &&
        p.variation === "plurality" &&
        p.credentials.length === 1 &&
        p.credentials[0] === "voter-hybrid",
    );
    assert(index >= 0);
    cases.push(
      { id: "short-" + kind, index, flags: ["--short-limit-proof"], refusal: "ballot.shape" },
      { id: "challenge-" + kind, index, flags: ["--changed-limit-proof"], refusal: "proof.limit" },
    );
  }
}
assert.equal(cases.length, blank ? 148 : 144);
const byId = new Map(cases.map((c) => [c.id, c]));
assert.equal(byId.size, cases.length);

function expectation(test: Case) {
  const i = test.index;
  const profile = item(ruleCombinations, i);
  const auto = profile.acceptance === "auto",
    again = profile.replacement !== "none";
  const ballots = [
    [7, 1, auto],
    [8, 1, !again],
  ];
  if (again) ballots.push([profile.replacement === "reissue" ? 10 : 9, 2, true]);
  const totals = blank
    ? [Number(again), Number(again), Number(auto)]
    : [Number(auto) + Number(again), Number(!again)];
  const outcome = test.refusal
    ? { case: test.id, ...profile, refusal: test.refusal }
    : { case: test.id, ...profile, selected: ballots.filter((b) => b[2]), totals };
  return { profile, ballots, counted: Number(auto) + 1, totals, outcome };
}

assert.equal(ruleCombinations.length, 144);
assert.equal(new Set(ruleCombinations.map((row) => JSON.stringify(row))).size, 144);
if (args[0] === "--list" && args.length === 1) {
  for (const test of cases)
    console.log(JSON.stringify({ case: test.id, ...item(ruleCombinations, test.index) }));
  process.exit(0);
}
if (args[0] === "--reconcile") {
  assert(args.length > 1, "expected at least one results file");
  const complete = new Set<string | number>();
  for (const path of args.slice(1)) {
    const lines = readFileSync(path, "utf8").trimEnd();
    for (const line of lines ? lines.split("\n") : []) {
      const observed = fieldsOf(parse(line));
      const i = observed["case"];
      assert(typeof i === "number" || typeof i === "string");
      const test = byId.get(i);
      assert(test, "unknown case " + i);
      assert(!complete.has(i), "duplicate case " + i);
      assert.deepEqual(observed, expectation(test).outcome);
      complete.add(i);
    }
  }
  const missing = [...byId.keys()].filter((i) => !complete.has(i));
  console.log(JSON.stringify({ verified: complete.size, total: cases.length, missing }));
  process.exit(missing.length ? 1 : 0);
}
const start = args.length ? Number(args[0]) : 0;
const end = args.length ? Number(args[1]) : cases.length;
assert(
  (args.length === 0 || args.length === 2) &&
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    start < end &&
    end <= cases.length,
  "expected [START END_EXCLUSIVE]",
);
for (let i = start; i < end; i++) {
  const test = item(cases, i);
  const { profile, ballots, counted, totals, outcome } = expectation(test);
  const evidence = parseDefinitionLines(
    execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--rule-combination", String(test.index), ...test.flags],
      {
        encoding: "utf8",
        maxBuffer: 4 << 20,
      },
    ),
  );
  assert.equal(evidence.length, 4);
  const pins = [item(evidence, 2).toString("hex"), item(evidence, 3).toString("hex")];
  function checked(command: string, packet: Buffer, status = 0) {
    const reply = runPublicVerifier(".lake/build/bin/safevote", [command, "test", ...pins], packet);
    if (reply.error) throw reply.error;
    assert.equal(reply.status, status, reply.stdout.toString() + reply.stderr.toString());
    return reply.stdout.toString().trimEnd();
  }
  const opening = item(evidence, 0);
  const rules = itemsOf(fieldsOf(parse(checked("verify-definition", opening)))["rules"]);
  if (blank) {
    const raw = opening.subarray(24, 24 + opening.readUInt32BE(20));
    assert.equal(createHash("sha256").update(raw).digest("hex"), pins[0]);
    const decoded = decode({ depth: 16, size: 1 << 20 }, raw);
    assert(decoded.ok);
    const contest = itemsOf(itemsOf(itemsOf(decoded.value)[8])[0]);
    const options = itemsOf(contest[9]);
    assert.deepEqual(
      options.map((o) => itemsOf(o).slice(0, 2)),
      [
        ["yes", profile.kind === "measure" ? "choice" : "candidate"],
        ["no", profile.kind === "measure" ? "choice" : "candidate"],
        ["abstain", "blank"],
      ],
    );
  }
  assert.deepEqual(rules[6], ["credential-types", profile.credentials]);
  assert.deepEqual(rules[7], ["replacement", profile.replacement]);
  assert.deepEqual(rules[9], ["acceptance", profile.acceptance]);
  assert.deepEqual(itemsOf(rules[19]).slice(0, 5), [
    "contest",
    "city",
    profile.variation,
    blank ? "2" : "1",
    profile.kind === "measure" ? "0" : "1",
  ]);
  if (test.refusal) {
    assert.equal(checked("verify-disposition", item(evidence, 1), 1), "refuse " + test.refusal);
    console.log(JSON.stringify(outcome));
    continue;
  }
  const result = fieldsOf(parse(checked("verify-disposition", item(evidence, 1))));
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
