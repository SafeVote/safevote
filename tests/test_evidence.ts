// Two synthetic Format 1 histories share the first two signed admissions.
// Each replaces a different ballot while keeping the same public tally.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditRecord } from "../remote/evidence.ts";
import { openIntake } from "../remote/intake.ts";
import { decrypt, finish, setup, tally } from "../remote/operations.ts";
import { B, read, type CastRow } from "../remote/shared.ts";
import { item } from "./helpers.ts";
import { credentialFileOf, recordRowsOf } from "./reference/box/read.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-disputes-"));
const file = (name: string) => join(dir, name);
const flip = (s: string) => (s[0] === "0" ? "1" : "0") + s.slice(1);
// What a reader of one verified public board can see. No access to the other
// history, the receipt verdict, the roll mapping, a key file or a voting device.
function admissions(path: string): CastRow[] {
  return recordRowsOf(readFileSync(path, "utf8")).filter((r): r is CastRow => r[0] === "cast");
}
function schedule(rows: CastRow[]): string[][] {
  return rows.map(([, [[, revision]], [, slot, time]]) => [slot, time, revision]);
}
function revisions(rows: CastRow[], key: string): string[] {
  return rows.filter((r) => r[1][0][0] === key).map((r) => r[1][0][1]);
}
function fromTracker(rows: CastRow[], tracker: string): string[] {
  const original = rows.find((r) => r[2][3] === tracker);
  assert(original);
  return revisions(rows, original[1][0][0]);
}

try {
  const first = file("primary"),
    other = file("other-replacement");
  const start = 1700000000;
  const { pin, stop } = await setup(first, {
    start,
    seconds: 90,
    participants: 2,
    manifest: { title: "Private test words", contests: [["Test proposal", ["Orchard", "Meadow"]]] },
  });
  const credential = (i: number) =>
    B.unlock(
      read(join(first, "voters", i + ".json")),
      readFileSync(join(first, "voters", i + ".pass"), "utf8").trim(),
    );
  const [alice, bob] = await Promise.all([credential(1), credential(2)]);
  async function cast(
    root: string,
    voter: typeof alice,
    revision: number,
    mark: number,
    observedScreen?: number[],
  ) {
    const box = await openIntake(join(root, "intake"), () => start + 1);
    try {
      observedScreen?.push(mark);
      const draft = await B.prepare(box.e, voter.voter, revision, [mark]);
      return await box.accept(await B.authorize(box.e, voter, draft.body));
    } finally {
      box.close();
    }
  }
  const screen: number[] = [];
  const a = await cast(first, alice, 1, 0, screen);
  const old = await cast(first, bob, 1, 0);
  // Two possible histories share both signed first admissions. In each, one
  // person replaces mark 0 with mark 1 in slot 2 at the same clock reading.
  cpSync(first, other, { recursive: true });
  const otherScreen = screen.slice();
  await cast(first, bob, 2, 1);
  await cast(other, alice, 2, 1, otherScreen);
  const clock = () => stop;
  const real = await finish(first, clock);
  const original = join(first, "public", "result.ndjson");
  // A privacy counterexample for sv-box-1 (docs/private-replacement.md).
  // Verify each history separately. In a real election, seeing two closes
  // for the same election would itself be evidence of a conflict.
  assert.notEqual((await finish(other, clock)).close, real.close);
  const otherResult = join(other, "public", "result.ndjson");
  const left = admissions(original),
    right = admissions(otherResult);
  assert.deepEqual(left.slice(0, 2), right.slice(0, 2));
  assert.deepEqual(item(left, 0)[2], a);
  assert.deepEqual(item(left, 1)[2], old);
  assert.deepEqual(schedule(left), schedule(right));
  const backup = credentialFileOf(read(join(first, "voters", "1.json")));
  for (const [path, rows, target, peer, status] of [
    [original, left, ["1"], ["1", "2"], "counted"],
    [otherResult, right, ["1", "2"], ["1"], "superseded"],
  ] as const) {
    const result = await auditRecord(pin, path, a);
    assert.equal(result.turnout, 2);
    assert.equal(result.admissions, 3);
    assert.deepEqual(result.totals, [1, 1, 0]);
    assert.equal(result.receipt, status);
    // A tracker alone identifies its public key and all later revisions.
    assert.deepEqual(fromTracker(rows, a[3]), target);
    assert.deepEqual(fromTracker(rows, old[3]), peer);
    // An issuer retaining the enrollment mapping can join it to intake
    // rows. A backup custodian with the wrapped file sees the same public
    // modulus without the passphrase. Neither view needs a receipt.
    assert.deepEqual(revisions(rows, alice.voter), target);
    assert.deepEqual(revisions(rows, backup[1]), target);
  }
  // Model an observer present whenever the target marks a ballot.
  assert.deepEqual(screen, [0]);
  assert.deepEqual(otherScreen, [0, 1]);

  const damaged = file("damaged-record.ndjson");
  const rows = recordRowsOf(readFileSync(original, "utf8"));
  const firstCast = rows.find((row): row is CastRow => row[0] === "cast");
  assert(firstCast);
  assert.deepEqual(firstCast[2], a);
  firstCast[2][4] = flip(firstCast[2][4]);
  writeFileSync(damaged, rows.map((row) => JSON.stringify(row) + "\n").join(""));
  await assert.rejects(auditRecord(pin, damaged, a), { message: "invalid-record-receipt" });
  await assert.rejects(auditRecord(pin, original, [...a.slice(0, 4), flip(a[4])]), {
    message: "invalid-receipt",
  });

  // Different guardian pairs can publish different bytes for the same close.
  const sealed = join(first, "public", "sealed.ndjson"),
    resealed = file("other-proofs.ndjson");
  const shares = await Promise.all(
    [2, 3].map((i) => decrypt(join(first, "guardians", i + ".json"), sealed, clock)),
  );
  await tally(pin, sealed, resealed, shares);
  const alternate = await auditRecord(pin, resealed, a);
  assert.equal(alternate.close, real.close);
  assert.equal(alternate.receipt, "counted");
  assert(!readFileSync(original).equals(readFileSync(resealed)));

  for (const invalid of [
    pin.toUpperCase(),
    pin + "0",
    pin.slice(1),
    "-".repeat(64),
    pin + "\n",
    "",
  ])
    await assert.rejects(auditRecord(invalid, original, a), /invalid-pin/);
  console.log(
    "Format 1 revision linkage, intake ticket signatures and alternate decryption proofs checked.",
  );
} finally {
  rmSync(dir, { force: true, recursive: true });
}
