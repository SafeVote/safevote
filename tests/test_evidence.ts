// Fault model: after one accepted return a synthetic deployment loses every
// independent operator's persistent state. Two copies then finalize different
// boards. Neither installation nor its test keys survive this process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditRecord, readReceipt } from "../remote/evidence.ts";
import { openIntake } from "../remote/intake.ts";
import { decrypt, finish, setup, tally } from "../remote/operations.ts";
import { B, read } from "../remote/shared.ts";
import type { CastRow, RecordRow } from "../remote/shared.ts";
import { checkEvidence } from "../scripts/check-evidence.ts";
import { fieldsOf, item, itemsOf, parse, recordRowsOf, tallyRow } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-disputes-"));
const file = (name: string) => join(dir, name);
const write = (name: string, bytes: string) => {
  const path = file(name);
  writeFileSync(path, bytes, { mode: 0o600 });
  return path;
};
const hash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const flip = (s: string) => (s[0] === "0" ? "1" : "0") + s.slice(1);
const sample = (n: string) => join("examples", "box-1", n);
type Fields = Record<string, unknown>;
type Triage = { status: number | null; report: Fields; records: Fields[]; output: string };
const native = (...args: string[]): Triage => {
  const run = spawnSync(process.execPath, ["scripts/check-evidence.ts", ...args], {
    encoding: "utf8",
  });
  assert.equal(run.stderr, "");
  const report = fieldsOf(parse(run.stdout));
  // A report on rejected arguments lists no records.
  const records = "records" in report ? itemsOf(report["records"]).map(fieldsOf) : [];
  return { status: run.status, report, records, output: run.stdout };
};

try {
  const first = file("primary"),
    branch = file("fork");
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
  async function cast(root: string, voter: typeof alice, revision: number, mark: number) {
    const box = await openIntake(join(root, "intake"), () => start + 1);
    try {
      const draft = await B.prepare(box.e, voter.voter, revision, [mark]);
      return await box.accept(await B.authorize(box.e, voter, draft.body));
    } finally {
      box.close();
    }
  }
  const a = await cast(first, alice, 1, 0);
  cpSync(first, branch, { recursive: true });
  const old = await cast(first, bob, 1, 0);
  const current = await cast(first, bob, 2, 1);
  await cast(branch, bob, 1, 1);
  const clock = () => stop;
  const real = await finish(first, clock),
    fork = await finish(branch, clock);
  assert.deepEqual(real.totals, fork.totals);
  assert.notEqual(real.close, fork.close);
  const original = join(first, "public", "result.ndjson"),
    alternate = join(branch, "public", "result.ndjson");
  const ticket = write("sensitive-name-private.json", JSON.stringify(a, null, 2) + "\n");
  const earlier = write("old.json", JSON.stringify(old)),
    later = write("current.json", JSON.stringify(current));
  const same = native(pin, ticket, original);
  assert.equal(same.status, 0);
  assert.equal(same.report["finding"], "counted");
  assert.equal(item(same.records, 0)["sha256"], hash(original));
  assert.equal(item(same.records, 0)["close"], real.close);
  assert.deepEqual(Object.keys(same.report).toSorted(), ["electionPin", "finding", "records"]);
  assert.deepEqual(Object.keys(item(same.records, 0)).toSorted(), [
    "close",
    "receipt",
    "sha256",
    "state",
  ]);
  for (const sensitive of [
    dir,
    "sensitive-name",
    a[3],
    a[4],
    hash(ticket),
    alice.voter,
    "Orchard",
    "Meadow",
    "Private test words",
    "totals",
    "tracker",
    "admissions",
    "turnout",
  ])
    assert(!same.output.includes(sensitive));
  assert.equal(
    native("--private-receipt-hash", pin, ticket, original).report["privateReceiptSha256"],
    hash(ticket),
  );
  assert.equal((await readReceipt(ticket)).sha256, hash(ticket));
  assert.equal((await auditRecord(pin, original)).result.receipt, "not-requested");
  assert.equal(
    (await auditRecord(pin, original, a)).sha256,
    (await auditRecord(pin, original, old)).sha256,
  );
  for (const [path, record, status, finding] of [
    [earlier, original, 0, "superseded"],
    [later, original, 0, "counted"],
    [earlier, alternate, 2, "slot-conflict"],
    [later, alternate, 2, "outside-close"],
  ] as const) {
    const response = native(pin, path, record);
    assert.equal(response.status, status);
    assert.equal(response.report["finding"], finding);
    assert.equal(item(response.records, 0)["sha256"], hash(record));
  }
  const conflict = native(pin, ticket, original, alternate);
  assert.equal(conflict.status, 2);
  assert.equal(conflict.report["finding"], "conflicting-witnessed-closes");
  assert.deepEqual(
    conflict.records.map((r) => r["receipt"]),
    ["counted", "counted"],
  );
  assert.deepEqual(
    conflict.records.map((r) => r["close"]),
    [real.close, fork.close],
  );
  assert.equal(
    (await checkEvidence(pin, ticket, [alternate, original])).finding,
    "conflicting-witnessed-closes",
  );

  // Different guardian pairs can publish different bytes for the same close.
  const sealed = join(first, "public", "sealed.ndjson"),
    resealed = file("other-proofs.ndjson");
  const shares = await Promise.all(
    [2, 3].map((i) => decrypt(join(first, "guardians", i + ".json"), sealed, clock)),
  );
  await tally(pin, sealed, resealed, shares);
  const agreement = native(pin, ticket, original, resealed);
  assert.equal(agreement.status, 0);
  assert.equal(agreement.report["finding"], "counted");
  assert.notEqual(hash(original), hash(resealed));
  assert.deepEqual(
    agreement.records.map((r) => r["sha256"]),
    [hash(original), hash(resealed)],
  );

  const text = readFileSync(original, "utf8");
  const bad = (name: string, change: (rows: RecordRow[]) => void): string => {
    const rows = recordRowsOf(text);
    change(rows);
    return write(name, rows.map((row) => JSON.stringify(row) + "\n").join(""));
  };
  const broken = bad("invalid-count", (rows) => {
    tallyRow(rows)[2][0] = "0";
  });
  const wrongRow = bad("invalid-ticket", (rows) => {
    const row = rows.find((r): r is CastRow => r[0] === "cast");
    assert(row);
    row[2][4] = flip(row[2][4]);
  });
  const truncated = write("truncated", text.slice(0, -1));
  const forged = write("forged", JSON.stringify([...a.slice(0, 4), flip(a[4])]));
  for (const [path, expected] of [
    [sealed, "incomplete-record"],
    [truncated, "incomplete-record"],
    [write("empty", ""), "incomplete-record"],
    [broken, "invalid-record"],
    [wrongRow, "invalid-record"],
    [sample("record.ndjson"), "invalid-record"],
    [file("missing"), "input-unavailable"],
    [dir, "input-unavailable"],
    [write("oversized", "x".repeat(1048577) + "\n"), "invalid-record"],
  ] as const) {
    const outcome = await checkEvidence(pin, ticket, [path]);
    assert.equal(outcome.finding, expected);
    assert(!JSON.stringify(outcome).includes("sha256"));
  }
  const corrupt = native(pin, ticket, original, wrongRow);
  assert.equal(corrupt.status, 1);
  assert.equal(corrupt.report["finding"], "invalid-record");
  assert.equal(item(corrupt.records, 1)["reason"], "invalid-record-receipt");
  assert.equal((await checkEvidence(pin, later, [alternate, truncated])).finding, "outside-close");
  for (const input of [
    forged,
    write("malformed", "{"),
    write("null", "null"),
    write("oversized-receipt", " ".repeat(4097)),
    sample("counted.json"),
  ]) {
    const report = await checkEvidence(pin, input, [original], true);
    assert.equal(report.finding, "invalid-receipt");
    assert(!("privateReceiptSha256" in report));
  }
  for (const invalid of [
    pin.toUpperCase(),
    pin + "0",
    pin.slice(1),
    "-".repeat(64),
    pin + "\n",
    "",
  ])
    await assert.rejects(auditRecord(invalid, original, a), /invalid-pin/);
  assert.equal(native("not-trusted", ticket, original).status, 1);
  assert.equal(native(pin, ticket).report["finding"], "invalid-arguments");
  console.log(
    "Offline dispute checks passed including forked closes, signed omissions, disputed slots, private reporting and byte fingerprints.",
  );
} finally {
  rmSync(dir, { force: true, recursive: true });
}
