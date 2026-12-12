// Run the signed elections specified in docs/measurements/rule-quorums/README.md.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { tallyLog } from "./results-export-fixture.ts";

type Short = "short-voting" | "short-canvass" | "short-count";
interface Election {
  id: string;
  witnesses: number;
  canvass: number;
  short?: Short;
}
function election(witnesses: number, canvass: number, short?: Short): Election {
  const base = { id: `w${witnesses}-c${canvass}`, witnesses, canvass };
  return short ? { ...base, id: base.id + "-" + short, short } : base;
}
const sizes = [1, 2, 3];
const cases = sizes.flatMap((w) => sizes.map((c) => election(w, c)));
for (const n of [2, 3])
  cases.push(
    election(n, 1, "short-voting"),
    election(1, n, "short-canvass"),
    election(1, n, "short-count"),
  );
const selected = [
  [7, 1],
  [8, 1],
];
function expected(test: Election) {
  const base = { case: test.id, witnesses: test.witnesses, canvass: test.canvass };
  return test.short
    ? { ...base, refusal: test.short === "short-count" ? "row.signature" : "close.quorum" }
    : { ...base, selected, counted: 2, totals: [1, 1] };
}
const byId = new Map(cases.map((test) => [test.id, expected(test)]));
assert.equal(cases.length, 15);
assert.equal(byId.size, cases.length);

function checkedBody(bytes: Buffer): unknown[] {
  const result = decode({ size: 1 << 20, depth: 16 }, bytes);
  assert(result.ok);
  return itemsOf(result.value);
}
const signerSets = [[], [2], [0, 2], [0, 1, 2]];
function checkSigners(body: unknown[], count: number) {
  const supplied = itemsOf(item(body, -1)).map((signature) => {
    const [index, bytes] = itemsOf(signature);
    assert(bytes instanceof Uint8Array && bytes.length > 0);
    return index;
  });
  assert.deepEqual(supplied, item(signerSets, count).map(BigInt));
}
function run(test: Election) {
  const { witnesses, canvass, short } = test;
  const [opening, tally, pin, code] = parseDefinitionLines(
    execFileSync(
      process.execPath,
      [
        "tests/generate-views.ts",
        "--rule-combination",
        "0",
        "--quorums",
        String(witnesses),
        String(canvass),
        ...(short ? [short] : []),
      ],
      { encoding: "utf8", maxBuffer: 4 << 20 },
    ),
  );
  assert(opening && tally && pin && code);
  const pins = [pin.toString("hex"), code.toString("hex")];
  function verify(command: string, packet: Buffer, status: number) {
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", ...pins],
      packet,
    );
    if (result.error) throw result.error;
    assert.equal(result.status, status, result.stdout.toString() + result.stderr.toString());
    return result.stdout.toString().trimEnd();
  }
  const rules = itemsOf(fieldsOf(parse(verify("verify-definition", opening, 0)))["rules"]);
  assert.deepEqual(rules.slice(3, 6), [
    ["guardians", "2", "2"],
    ["witnesses", String(witnesses), "3"],
    ["canvass", String(canvass), "3"],
  ]);
  const log = tallyLog(tally);
  const names = ["witness.example/review", "witness.example/south", "witness.example/west"];
  assert.deepEqual(log.noteSigners, [
    "log.example/lock",
    ...item(signerSets, witnesses).map((i) => item(names, i)),
  ]);
  const lifecycle = log.lifecycleBodies.map(checkedBody);
  for (const [type, count] of [
    ["voting", witnesses],
    ["canvass", canvass],
  ] as const) {
    const matches = lifecycle.filter((body) => body[0] === type);
    assert.equal(matches.length, 1);
    checkSigners(item(matches, 0), count - Number(short === "short-" + type));
  }
  assert.equal(log.countBodies.length, 1);
  const countRow = checkedBody(item(log.countBodies, 0));
  assert.deepEqual(countRow.slice(0, 2), ["city", "sum"]);
  checkSigners(countRow, canvass - Number(short === "short-count"));
  const base = { case: test.id, witnesses, canvass };
  if (short) {
    const reply = verify("verify-disposition", tally, 1);
    assert(reply.startsWith("refuse "));
    return { ...base, refusal: reply.slice("refuse ".length) };
  }
  const report = fieldsOf(parse(verify("verify-disposition", tally, 0)));
  const ballots = itemsOf(report["ballots"]).map(fieldsOf);
  assert.deepEqual(
    ballots.map((b) => b["counted"]),
    [true, true],
  );
  const contests = itemsOf(report["contests"]);
  assert.equal(contests.length, 1);
  const contest = fieldsOf(item(contests, 0));
  assert.equal(contest["id"], "city");
  assert.deepEqual(contest["unknown"], []);
  const groups = itemsOf(contest["groups"]);
  assert.equal(groups.length, 1);
  const group = fieldsOf(item(groups, 0));
  assert.deepEqual(group["cells"], [{ unit: "ward", category: "voter" }]);
  assert.equal(group["ballots"], 2);
  return {
    ...base,
    selected: ballots.map((b) => [b["position"], b["revision"]]),
    counted: report["counted"],
    totals: group["totals"],
  };
}

const args = process.argv.slice(2);
if (args[0] === "--list") {
  assert.equal(args.length, 1);
  for (const outcome of byId.values()) console.log(JSON.stringify(outcome));
} else if (args[0] === "--reconcile") {
  assert(args.length > 1);
  const seen = new Set<string>();
  for (const path of args.slice(1)) {
    const input = readFileSync(path, "utf8").trimEnd();
    for (const line of input ? input.split("\n") : []) {
      const outcome = fieldsOf(parse(line));
      const id = textOf(outcome["case"]);
      assert(byId.has(id) && !seen.has(id), "unexpected or duplicated case " + id);
      assert.deepEqual(outcome, byId.get(id));
      seen.add(id);
    }
  }
  const missing = [...byId.keys()].filter((id) => !seen.has(id));
  console.log(JSON.stringify({ verified: seen.size, total: cases.length, missing }));
  assert.deepEqual(missing, []);
} else {
  const [start, end] = args.length ? args.map(Number) : [0, cases.length];
  assert(
    start !== undefined &&
      end !== undefined &&
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      start < end &&
      end <= cases.length &&
      (args.length === 0 || args.length === 2),
    "expected [START END_EXCLUSIVE]",
  );
  for (const test of cases.slice(start, end)) {
    const outcome = run(test);
    assert.deepEqual(outcome, byId.get(test.id));
    console.log(JSON.stringify(outcome));
  }
}
