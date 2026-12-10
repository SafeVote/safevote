// Launch each role through its CLI. No subcommand gets another operator's secret file.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { save } from "../remote/shared.ts";
import { openIntake } from "../remote/intake.ts";
// oxlint-disable-next-line import/no-unassigned-import -- registers the native Lean streaming adapter
import "../remote/recount.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
const run = (...args: string[]): unknown => {
  const result = execFileSync(process.execPath, ["remote/cli.ts", ...args], {
    encoding: "utf8",
    stdio: "pipe",
  });
  return result ? parse(result) : null;
};
const tmp = mkdtempSync(join(tmpdir(), "sv-roles-"));
const file = (s: string): string => join(tmp, s);
try {
  // Retired commands must reach usage before opening any files.
  for (const command of ["from-frozen", "configure-frozen", "serve"]) {
    assert.throws(
      () => run(command, file("out"), file("missing-bundle")),
      /Format 1 reference CLI/,
    );
  }
  const epoch = textOf(fieldsOf(run("epoch"))["epoch"]);
  const ops: string[] = [],
    gs: string[] = [],
    ws: string[] = [];
  for (const [role, n] of [
    ["guardian", 3],
    ["witness", 4],
    ["intake", 1],
  ] as const) {
    for (let i = 1; i <= n; i++) {
      const dir = file(role + i);
      run("operator", dir, epoch, role, String(i));
      ops.push(join(dir, "public.json"));
      if (role === "guardian") gs.push(dir);
      if (role === "witness") ws.push(dir);
    }
  }
  const now = Math.floor(Date.now() / 1000);
  save(file("spec"), {
    epoch,
    title: "Long roll",
    contests: [["Test", ["Yes", "No"]]],
    start: now - 120,
    stop: now - 60,
  });
  // Shape-only abstaining keys exercise a record larger than 1 MiB.
  const roll = Array.from(
    { length: 2048 },
    (_, i) => "8" + "0".repeat(503) + (2 * i + 1).toString(16).padStart(8, "0"),
  );
  save(file("roll"), roll);
  const pub = file("public");
  const configured = run("configure", pub, file("spec"), file("roll"), ...ops.toReversed());
  const pin = textOf(fieldsOf(configured)["pin"]);
  assert.throws(() => run("deliver", item(gs, 0), "00".repeat(32), pub), /wrong-election/);
  for (const dir of gs) run("deliver", dir, pin, pub);
  const deliveries = gs.map((dir) => join(dir, "delivery.json"));
  assert.throws(
    () => run("activate", item(gs, 0), pin, pub, ...deliveries.slice(1)),
    /invalid-delivery-set/,
  );
  for (const dir of gs) run("activate", dir, pin, pub, ...deliveries);
  for (const dir of [...ws, file("intake1")]) run("activate", dir, pin, pub);
  const intake = file("intake1/service");
  const board = file("board"),
    sealed = file("sealed"),
    final = file("result");
  run("freeze", intake, board);
  assert(statSync(board).size > 1048576);
  const signatures = ws.slice(0, 3).map((dir, i) => {
    const out = file("sig" + i);
    run("witness", join(dir, "witness.json"), board, out);
    return out;
  });
  run("seal", pin, board, sealed, ...signatures);
  const factors = gs.slice(1).map((dir, i) => {
    const out = file("factors" + i);
    run("share", join(dir, "guardian.json"), sealed, out);
    return out;
  });
  const result = run("tally", pin, sealed, final, ...factors);
  assert.deepEqual(fieldsOf(result)["totals"], [0, 0, 0]);
  assert.deepEqual(run("verify", pin, final), result);
  assert.deepEqual(run("publish", intake, final), result);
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
  assert.deepEqual(run("verify", pin, published), result);
  console.log(
    "Separate CLI operators, pinned delivery, offline publication, >1 MiB replay and database-loss refusal passed.",
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
