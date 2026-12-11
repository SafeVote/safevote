// The same tracker can occur on a fork. Verify history and receipt outcomes
// independently with signed ballots, real observer handouts and the native CLI.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkReceiptSources } from "../scripts/dev/receipt-sources.ts";
import { disputeBranches } from "./dispute-branches.ts";
import { item } from "./helpers.ts";
import { observerFixture, observerHandout } from "./observer-fixture.ts";

const { pins, pair, cases } = await disputeBranches();
const now = 1800000010;
function observe(history: Buffer, office: string) {
  const observer = observerFixture(
    pins,
    history,
    new Date(now * 1000).toISOString().replace(".000", ""),
    office + "@example.test",
    office,
  );
  const { handout: approval, digest: fingerprint } = observerHandout(pins, observer);
  return { approval, fingerprint, bundle: observer.bundle };
}
const { admission: short } = item(cases, 0);
const { tracker } = item(cases, 1);
const receipt = Buffer.from(
  JSON.stringify({
    pin: pins.definition,
    code: pins.election,
    tracker: tracker.toString("hex"),
    revision: 1,
  }),
);
const longer = observe(pair.admission, "north");
const same = observe(pair.admission, "south");
const shorter = observe(short, "south");
const fork = cases.find((c) => c.label === "earlier fork and position outside close");
assert(fork);
const other = observe(fork.admission, "west");
const checked = (source: typeof same | null, clock?: () => number, ticket = receipt) =>
  checkReceiptSources(pins, ticket, longer, source, null, clock);

const equal = await checked(same, () => now);
assert.deepEqual(equal.first, { time: "within-window", receipt: "present" });
assert.deepEqual(equal.second, equal.first);
assert.equal(equal.checkpoints, "agreement");
assert.equal(equal.finalRecord, "unavailable");
assert.equal(equal.timeCheckedAt, now);

const one = await checked(shorter, () => now + 1000);
assert.equal(one.checkpoints, "first-extends");
assert.deepEqual(one.first, { time: "outside-window", receipt: "present" });
assert.deepEqual(one.second, { time: "outside-window", receipt: "missing" });
const reverse = await checkReceiptSources(pins, receipt, shorter, longer, pair.matching);
assert.equal(reverse.checkpoints, "second-extends");
assert.equal(reverse.finalRecord, "counted");
assert.equal(reverse.first.time, "unknown");

let call = 0;
const split = await checked(other, () => (++call === 3 ? now - 1 : now));
assert.deepEqual(split.first, { time: "unknown", receipt: "present" });
assert.deepEqual(split.second, split.first);
assert.equal(split.checkpoints, "conflict");
assert.equal(split.timeCheckedAt, null);
assert.equal((await checked(longer)).checkpoints, "unavailable");
for (const bad of [
  null,
  { ...same, fingerprint: longer.fingerprint },
  { ...same, bundle: longer.bundle },
]) {
  const out = await checked(bad);
  assert.equal(out.checkpoints, "unavailable");
  assert.equal(out.first.receipt, "present");
  assert.equal(out.second.receipt, "unknown");
}
const wrongReceipt = Buffer.from(receipt.toString().replace(pins.definition, "0".repeat(64)));
const wrong = await checked(same, undefined, wrongReceipt);
assert.equal(wrong.checkpoints, "agreement");
assert.equal(wrong.first.receipt, "unknown");

const wrongRevision = Buffer.from(receipt.toString().replace('"revision":1', '"revision":2'));
const mismatch = await checked(same, undefined, wrongRevision);
assert.equal(mismatch.first.receipt, "mismatch");
assert.equal(mismatch.second.receipt, "mismatch");
assert.equal(mismatch.checkpoints, "agreement");

// A valid final record can separately exclude a superseded receipt.
const rehearsal = (file: string) => readFileSync(join("examples/sv2/rehearsal", file));
const excluded = await checkReceiptSources(
  {
    definition: rehearsal("definition.txt").toString().trim(),
    election: rehearsal("election.txt").toString().trim(),
  },
  rehearsal("receipt-1.json"),
  null,
  null,
  rehearsal("record.svt"),
);
assert.equal(excluded.finalRecord, "excluded");
assert.equal(excluded.checkpoints, "unavailable");

const dir = mkdtempSync(join(tmpdir(), "sv-receipt-sources-"));
try {
  const files = [
    receipt,
    longer.approval,
    longer.bundle,
    other.approval,
    other.bundle,
    pair.matching,
  ].map((bytes, i) => {
    const path = join(dir, String(i));
    writeFileSync(path, bytes, { mode: 0o600 });
    return path;
  });
  const cmd = spawnSync(
    process.execPath,
    [
      "scripts/check-receipt-sources.ts",
      pins.definition,
      pins.election,
      item(files, 0),
      longer.fingerprint,
      item(files, 1),
      item(files, 2),
      other.fingerprint,
      item(files, 3),
      item(files, 4),
      item(files, 5),
    ],
    { encoding: "utf8", timeout: 120000 },
  );
  assert.ifError(cmd.error);
  assert.equal(cmd.status, 1);
  assert.equal(cmd.stderr, "");
  assert.deepEqual(JSON.parse(cmd.stdout), { ...split, finalRecord: "counted" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Native receipt checks matched equal, extending and conflicting signed histories, missing sources, clock rollback and final count.",
);
