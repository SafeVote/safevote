// Exchange the operators' public announcements and encrypted deliveries.
// Each operator reads only its own private files.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import {
  activate,
  announcementOf,
  configure,
  createOperator,
  deliver,
  deliveryOf,
  type Announcement,
  type ElectionSpec,
} from "./reference/box/ceremony.ts";
import { auditRecord } from "../remote/evidence.ts";
import { openIntake } from "../remote/intake.ts";
import { decrypt, publish, seal, tally, witness } from "../remote/operations.ts";
import { read } from "../remote/shared.ts";
import { item } from "./helpers.ts";

const tmp = mkdtempSync(join(tmpdir(), "sv-roles-"));
const file = (s: string): string => join(tmp, s);
try {
  const epoch = randomBytes(32).toString("hex");
  const announcements: Announcement[] = [],
    guardians: string[] = [],
    witnesses: string[] = [];
  for (const [role, n] of [
    ["guardian", 3],
    ["witness", 4],
    ["intake", 1],
  ] as const) {
    for (let i = 1; i <= n; i++) {
      const dir = file(role + i);
      await createOperator(dir, epoch, role, i);
      announcements.push(announcementOf(read(join(dir, "public.json"))));
      if (role === "guardian") guardians.push(dir);
      if (role === "witness") witnesses.push(dir);
    }
  }
  const now = Math.floor(Date.now() / 1000);
  const spec: ElectionSpec = {
    epoch,
    title: "Long roll",
    contests: [["Test", ["Yes", "No"]]],
    start: now - 120,
    stop: now - 60,
  };
  // Shape-only abstaining keys exercise a record larger than 1 MiB.
  const roll = Array.from(
    { length: 2048 },
    (_, i) => "8" + "0".repeat(503) + (2 * i + 1).toString(16).padStart(8, "0"),
  );
  const pub = file("public");
  const { pin } = await configure(pub, spec, roll, announcements.toReversed());
  const first = item(guardians, 0);
  await assert.rejects(deliver(first, "00".repeat(32), pub), /wrong-election/);
  for (const dir of guardians) await deliver(dir, pin, pub);
  const deliveries = guardians.map((dir) => deliveryOf(read(join(dir, "delivery.json"))));
  await assert.rejects(activate(first, pin, pub, deliveries.slice(1)), /invalid-delivery-set/);
  for (const dir of guardians) await activate(dir, pin, pub, deliveries);
  for (const dir of [...witnesses, file("intake1")]) await activate(dir, pin, pub);
  const intake = file("intake1/service");
  const board = file("board"),
    sealed = file("sealed"),
    final = file("result");
  const box = await openIntake(intake);
  try {
    box.freeze(board);
  } finally {
    box.close();
  }
  assert(statSync(board).size > 1048576);
  const signatures = await Promise.all(
    witnesses.slice(0, 3).map((dir) => witness(join(dir, "witness.json"), board)),
  );
  seal(pin, board, sealed, signatures);
  const factors = await Promise.all(
    guardians.slice(1).map((dir) => decrypt(join(dir, "guardian.json"), sealed)),
  );
  const result = await tally(pin, sealed, final, factors);
  assert.deepEqual(result.totals, [0, 0, 0]);
  assert.deepEqual((await auditRecord(pin, final)).result, result);
  assert.deepEqual(publish(intake, final), result);
  // Replay the published copy after removing the proposed file. Split the
  // record across the one-MiB boundary to exercise the streaming adapter.
  const published = join(intake, "result.ndjson");
  const bytes = readFileSync(published);
  assert(bytes.length > 1048576);
  assert.deepEqual(bytes, readFileSync(final));
  unlinkSync(final);
  const text = bytes.toString("utf8");
  const lines = SafeVoteCount.lines([text.slice(0, 1048576), text.slice(1048576)]);
  assert.deepEqual(await SafeVoteCount.recount(pin, lines), result);

  unlinkSync(join(intake, "box.sqlite"));
  await assert.rejects(openIntake(intake), /missing-database/);
  assert.deepEqual((await auditRecord(pin, published)).result, result);
  console.log(
    "Separate operator files, pinned delivery, offline publication, >1 MiB replay and database-loss refusal passed.",
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
