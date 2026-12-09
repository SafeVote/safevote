// Write public evidence only. The keys are random and the reference count is fixed.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { auditRecord } from "../remote/evidence.ts";
import { B, read, save, verify, type Receipt } from "../remote/shared.ts";
import { setup, finish } from "../remote/operations.ts";
import { openIntake } from "../remote/intake.ts";
const dest = process.argv[2];
if (!dest) throw Error("Specify a fresh public output directory.");
const tmp = mkdtempSync(join(tmpdir(), "safevote-vector-")),
  root = join(tmp, "setup");
try {
  const { pin, stop } = await setup(root, { start: 1700000000, seconds: 120 });
  let time = stop - 100;
  const db = await openIntake(join(root, "intake"), () => time);
  const tickets: Receipt[] = [];
  const ballots: [voter: number, revision: number, marks: number[]][] = [
    [1, 1, [0, 1]],
    [2, 1, [1, 2]],
    [1, 2, [2, 0]],
  ];
  try {
    // The example fixes the order in which the three ballots arrive.
    for (const [id, rev, marks] of ballots) {
      const file = join(root, "voters", String(id));
      const k = await B.unlock(read(file + ".json"), readFileSync(file + ".pass", "utf8").trim());
      const draft = await B.prepare(db.e, k.voter, rev, marks);
      tickets.push(await db.accept(await B.authorize(db.e, k, draft.body)));
      time += 15;
    }
  } finally {
    db.close();
  }
  const [superseded, , counted] = tickets;
  assert.ok(superseded && counted);
  const summary = await finish(root);
  assert.deepEqual(summary.totals, [0, 1, 1, 0, 1, 0, 1]);
  const record = join(root, "public", "result.ndjson");
  const rows = readFileSync(record, "utf8")
    .trimEnd()
    .split("\n")
    .map((line): unknown => JSON.parse(line));
  const expected = verify("box-recount", pin, [superseded, rows]);
  assert.equal(expected.receipt, "superseded");
  assert.deepEqual(expected, (await auditRecord(pin, record, superseded)).result);
  mkdirSync(dest);
  copyFileSync(record, join(dest, "record.ndjson"));
  writeFileSync(join(dest, "fingerprint.txt"), pin + "\n");
  save(join(dest, "superseded.json"), superseded);
  save(join(dest, "counted.json"), counted);
  save(join(dest, "expected.json"), expected);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
