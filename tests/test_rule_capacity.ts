// Finite signed numeric boundary examples for the integer sum profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { G, P, pow } from "./reference/group.ts";

type Mode = "exact" | "max" | "short-options" | "short-columns" | "short-roll";
interface Case {
  id: string;
  width: number;
  limit: bigint;
  voters: number;
  mode: Mode;
}
const cases: Case[] = [];
function add(id: string, width: number, limit: bigint, voters: number, mode: Mode = "exact") {
  cases.push({ id, width, limit, voters, mode });
}
add("one-equal", 1, 1n, 1);
add("one-above", 1, 2n, 2);
add("two-below", 2, 1n, 2);
add("two-equal-roll", 2, 2n, 64);
add("two-above", 2, 3n, 3);
add("two-uint64", 2, 18446744073709551615n, 2, "max");
add("four-below", 4, 2n, 3);
add("four-equal", 4, 4n, 2);
add("four-above", 4, 5n, 2);
add("wide", 1024, 1n, 1);
for (const mode of ["short-options", "short-columns", "short-roll"] as const)
  add(mode, 2, 1n, 2, mode);

function caps({ mode, width, voters }: Case) {
  return mode === "max"
    ? [256, 1024, 2048, 4294967295, 0]
    : [
        1,
        width - Number(mode === "short-options"),
        width - Number(mode === "short-columns"),
        voters - Number(mode === "short-roll"),
        0,
      ];
}
function expectation(test: Case) {
  const { id, width, limit, voters, mode } = test;
  const common = { case: id, width, limit: limit.toString(), voters, mode, caps: caps(test) };
  if (mode.startsWith("short-"))
    return { ...common, definition: "limits.exceeded", tally: "limits.exceeded" };
  const totals = Array.from({ length: width }, (_, j) => (j < limit ? Math.ceil(voters / 2) : 0));
  return { ...common, definition: "accept", tally: "accept", counted: voters, totals };
}
function array(raw: Buffer) {
  const decoded = decode({ depth: 16, size: 16 << 20 }, raw);
  assert(decoded.ok);
  return itemsOf(decoded.value);
}
function coordinate(value: unknown): bigint {
  assert(value instanceof Uint8Array && value.length === 512);
  return BigInt("0x" + Buffer.from(value).toString("hex"));
}

// Read only through the ballot frames. The shipped verifier reads the entire SVT1.
function checkBallots(tally: Buffer, locked: Buffer, test: Case) {
  assert.equal(tally.toString("ascii", 0, 4), "SVT1");
  let offset = 4;
  function word() {
    const n = tally.readUInt32BE(offset);
    offset += 4;
    return n;
  }
  function frame() {
    const start = offset + 4;
    const size = word();
    offset += size;
    assert(offset <= tally.length);
    return tally.subarray(start, offset);
  }
  const entries = word(),
    ceremony = word(),
    roll = word(),
    changes = word(),
    ballots = word();
  word();
  word();
  assert.equal(roll, test.voters);
  assert.equal(changes, 0);
  assert.equal(ballots, test.voters);
  assert.deepEqual(frame(), locked);
  for (let i = 0; i < 4 + entries + ceremony + 2 * roll; i++) frame();
  for (let voter = 0; voter < ballots; voter++) {
    frame(); // signed header
    frame(); // credential
    assert.equal(word(), 1);
    const part = array(frame());
    assert.equal(part[0], "city");
    const columns = itemsOf(part[1]);
    assert.equal(columns.length, test.width);
    assert.equal(itemsOf(part[2]).length, test.width);
    assert.equal(itemsOf(part[3]).length, Number(test.limit < test.width));
    assert.deepEqual(part[4], []);
    for (const [j, ciphertext] of columns.entries()) {
      const pair = itemsOf(ciphertext);
      assert.equal(pair.length, 2);
      const mark = voter % 2 === 0 && j < test.limit;
      assert.equal(coordinate(pair[1]), (pow(coordinate(pair[0]), 7n) * (mark ? G : 1n)) % P);
    }
  }
}
function run(test: Case, path?: string) {
  const expected = expectation(test);
  const evidence = parseDefinitionLines(
    path
      ? readFileSync(path, "utf8")
      : execFileSync(
          process.execPath,
          [
            "tests/generate-views.ts",
            "--rule-combination",
            "0",
            "--capacity",
            String(test.width),
            String(test.limit),
            String(test.voters),
            test.mode,
          ],
          { encoding: "utf8", maxBuffer: 32 << 20 },
        ),
  );
  assert.equal(evidence.length, 4);
  const opening = item(evidence, 0),
    tally = item(evidence, 1);
  const pins = evidence.slice(2).map((p) => {
    assert.equal(p.length, 32);
    return p.toString("hex");
  });
  assert.equal(opening.toString("ascii", 0, 4), "SVD1");
  const locked = opening.subarray(24, 24 + opening.readUInt32BE(20));
  assert.equal(createHash("sha256").update(locked).digest("hex"), pins[0]);
  const definition = array(locked);
  assert.deepEqual(itemsOf(definition[11])[11], expected.caps.map(BigInt));
  const contests = itemsOf(definition[8]),
    styles = itemsOf(definition[9]);
  assert.equal(contests.length, 1);
  assert.equal(styles.length, 1);
  const contest = itemsOf(contests[0]);
  assert.equal(contest[0], "city");
  assert.equal(contest[1], "measure");
  assert.equal(contest[4], "plurality");
  assert.equal(contest[5], test.limit);
  assert.equal(contest[8], 1n);
  const ids = Array.from({ length: test.width }, (_, i) => "choice-" + (i + 1));
  assert.deepEqual(
    itemsOf(contest[9]).map((o) => itemsOf(o).slice(0, 2)),
    ids.map((id) => [id, "choice"]),
  );
  assert.deepEqual(itemsOf(styles[0])[4], [["city", ids.toReversed()]]);
  checkBallots(tally, locked, test);
  function verify(command: string, bytes: Buffer, outcome: string) {
    const reply = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", ...pins],
      bytes,
      32 << 20,
    );
    if (reply.error) throw reply.error;
    const output = reply.stdout.toString().trimEnd();
    assert.equal(reply.status, Number(outcome !== "accept"), command + " " + output + reply.stderr);
    if (outcome !== "accept") {
      assert.equal(output, "refuse " + outcome);
      return undefined;
    }
    return fieldsOf(parse(output));
  }
  const report = verify("verify-definition", opening, expected.definition);
  const result = verify("verify-disposition", tally, expected.tally);
  if ("counted" in expected) {
    assert(report && result);
    assert.equal(report["definition"], pins[0]);
    assert.equal(report["stateDigest"], pins[1]);
    const rules = itemsOf(report["rules"]);
    assert.deepEqual(rules[17], ["limits", expected.caps.map(String)]);
    assert.deepEqual(itemsOf(rules[19]).slice(0, 5), [
      "contest",
      "city",
      "plurality",
      String(test.limit),
      "0",
    ]);
    assert.equal(result["counted"], expected.counted);
    const ballots = itemsOf(result["ballots"]).map(fieldsOf);
    assert.equal(ballots.length, expected.counted);
    for (const [i, ballot] of ballots.entries()) {
      assert.equal(ballot["position"], 7 + i);
      assert.equal(ballot["revision"], 1);
      assert.equal(ballot["counted"], true);
    }
    assert.deepEqual(result["contests"], [
      {
        id: "city",
        unknown: [],
        groups: [
          {
            cells: [{ unit: "ward", category: "voter" }],
            ballots: expected.counted,
            totals: expected.totals,
          },
        ],
      },
    ]);
  }
  console.log(JSON.stringify(expected));
}
const [flag, ...paths] = process.argv.slice(2);
if (flag === "--reconcile") {
  assert(paths.length);
  const remaining = new Map(cases.map((test) => [test.id, test]));
  for (const path of paths) {
    for (const line of readFileSync(path, "utf8").trimEnd().split("\n")) {
      const observed = fieldsOf(parse(line));
      const id = observed["case"];
      assert(typeof id === "string");
      const test = remaining.get(id);
      assert(test, "duplicate or unknown case " + id);
      assert.deepEqual(observed, expectation(test));
      remaining.delete(id);
    }
  }
  assert.equal(remaining.size, 0, "missing " + [...remaining.keys()].join(", "));
  console.log(JSON.stringify({ verified: cases.length }));
} else {
  assert(
    (flag === undefined || flag === "--small" || flag === "--wide") &&
      (paths.length === 0 || (flag === "--wide" && paths.length === 1)),
    "expected --small, --wide [FILE], or --reconcile FILE...",
  );
  for (const test of cases) {
    if ((flag === "--wide" && test.id !== "wide") || (flag === "--small" && test.id === "wide"))
      continue;
    run(test, paths[0]);
  }
}
