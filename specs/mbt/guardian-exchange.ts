// Compare the private evidence for each attempted final with Lean's check
// on a signed two-of-three ceremony. Quint models failures and restarts.
// Lean sees only the directed shares that passed the private checks.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fieldsOf, item, itemsOf, textOf } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

const driver = process.argv[2];
assert(driver && process.argv.length === 3, "Supply the compiled GuardianExchangeReplay driver");
const run = spawnSync(driver, [], { encoding: "utf8", timeout: 120000 });
assert.ifError(run.error);
assert.equal(run.status, 0, run.stderr);
assert.equal(run.stderr, "");

const bit = (guardian: number) => 1 << (guardian - 1);
const lines = run.stdout.split("\n");
const verdicts = new Map<string, boolean>();
for (const guardian of [1, 2, 3]) {
  for (let mask = 0; mask < 8; mask++) {
    if (mask & bit(guardian)) continue;
    const key = guardian + " " + mask;
    const line = item(lines, verdicts.size);
    assert.equal(line, key + ((mask | bit(guardian)) === 7 ? " ready" : " incomplete"));
    verdicts.set(key, line === key + " ready");
  }
}
assert.deepEqual(lines.slice(verdicts.size), [""]);

function index(value: unknown) {
  const digit = textOf(fieldsOf(value)["#bigint"]);
  assert(/^[123]$/.test(digit));
  return Number(digit);
}
function members(value: unknown) {
  return itemsOf(fieldsOf(value)["#set"]);
}
function senderMask(value: unknown, recipient: number) {
  let mask = 0;
  for (const pair of members(value)) {
    const tuple = itemsOf(fieldsOf(pair)["#tup"]);
    assert.equal(tuple.length, 2);
    const sender = index(item(tuple, 0));
    const to = index(item(tuple, 1));
    assert.notEqual(sender, to);
    if (to === recipient) mask |= bit(sender);
  }
  return mask;
}

const dir = mkdtempSync(join(tmpdir(), "sv-guardian-traces-"));
let decisions = 0;
// A refusal leaves the state unchanged. Name the sign steps explicitly so
// those attempts count too. Steps are numbered from 1 after the initial state.
function replay(name: string, attempts: [number, number][], blocked: number[] = []) {
  const states = trace(dir, "guardian-exchange", "guardianExchange", name);
  const signs = new Map(attempts);
  const mismatches: number[] = [];
  for (let step = 1; step < states.length; step++) {
    const before = item(states, step - 1);
    const after = item(states, step);
    const prior = new Set(members(before["finals"]).map(index));
    const added = members(after["finals"])
      .map(index)
      .filter((g) => !prior.has(g));
    const guardian = signs.get(step);
    const label = name + " step " + step;
    if (!guardian) {
      assert.deepEqual(added, [], label);
      continue;
    }
    assert(!prior.has(guardian), label);
    const key = guardian + " " + senderMask(before["checked"], guardian);
    const ready = verdicts.get(key);
    assert.notEqual(ready, undefined, label);
    if (added.length) assert.deepEqual(added, [guardian], label);
    else assert.deepEqual(after, before, label);
    if (added.length && !ready) mismatches.push(step);
    else assert.equal(ready, added.length === 1, label);
    assert.equal(after["premature"], mismatches.length > 0, label);
    decisions++;
  }
  assert.deepEqual(mismatches, blocked, name);
}

try {
  replay("completeTest", [
    [5, 1],
    [10, 2],
    [16, 3],
  ]);
  replay("failedOpeningTest", [
    [5, 1],
    [9, 2],
    [13, 1],
  ]);
  replay("interruptedTest", [
    [5, 1],
    [8, 1],
  ]);
  replay("duplicateTest", [[6, 1]]);
  replay(
    "duplicateLockTest",
    [
      [5, 1],
      [10, 2],
      [15, 3],
    ],
    [5],
  );
  replay(
    "earlyLockTest",
    [
      [1, 1],
      [2, 2],
      [3, 3],
    ],
    [1, 2, 3],
  );
  assert.equal(decisions, 15);
  console.log(
    "Compared",
    decisions,
    "guardian final decisions. Lean refused the first unsafe signature in both controls.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
