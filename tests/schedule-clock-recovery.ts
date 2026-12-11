// Stopped synthetic poll only. Kill the actual recorder after its retained
// SQLite clock commits and before the locked primary transaction can commit.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { openPrefix } from "../remote/format2/prefix.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";

const self = fileURLToPath(import.meta.url);
const postgres = (socket: string | undefined) =>
  socket ? { SV_POLL_SOCKET: socket, SV_POLL_USER: "sv_hours", SV_POLL_DATABASE: "postgres" } : {};

if (process.argv[1] === self) {
  const [action, folder, definition, election, writer] = process.argv.slice(2);
  if (action === "--sqlite-cli") {
    // Keep the real command's host-clock sample inside this synthetic election.
    mock.method(Date, "now", () => 235000);
    process.argv.splice(2, 1);
    await import("../scripts/dev/repair-clock.ts");
  } else {
    assert(action === "--interrupt" && folder && definition && election && writer);
    const pins = { definition, election },
      authority = openSqliteCustody(join(folder, "reservation.sqlite"), pins);
    const binding = { writer, authority },
      prefix = await openPrefix(join(folder, "prefix.sqlite"), pins);
    const retain = prefix.retainClock?.bind(prefix);
    assert(retain);
    const raw =
      writer === "supervisor"
        ? await openRecordingStore(join(folder, "test.sqlite"), pins, undefined, () => 235, binding)
        : await (async () => {
            const { pollWriterPool } = await import("../deploy/postgres/poll-store.ts");
            return (await import("../deploy/postgres/format2.ts")).openPostgresRecordingStore(
              pollWriterPool().pool,
              pins,
              undefined,
              binding,
            );
          })();
    const recorder = withRetention(raw, pins, {
      ...prefix,
      async retainClock(prior, next, expected) {
        await retain(prior, next, expected);
        if (next > prior) {
          assert.equal(prior, 225);
          assert.equal(next, 235);
          process.kill(process.pid, "SIGKILL");
        }
      },
    });
    await recorder.freeze(await recorder.head());
    assert.fail("missed retained clock commit");
  }
}

function readHigh(file: string, sql: string) {
  const db = new DatabaseSync(file);
  try {
    return Number(db.prepare(sql).get()?.["high"]);
  } finally {
    db.close();
  }
}

/** Called with the original H8 opening, activated H9 and acknowledged H10 in
 * stopped files, before the test continues its ordinary cutoff journey. */
export async function checkScheduleClock(
  folder: string,
  pins: Pins,
  writer: string,
  opening: Buffer,
  installed: Buffer,
  latest: Buffer,
  setTime: (n: number) => Promise<void>,
  checkStopped: () => Promise<void>,
): Promise<void> {
  const socket = process.argv[2],
    env = { ...process.env, ...postgres(socket) };
  const path = join(folder, "prefix.sqlite"),
    journal = join(folder, "reservation.sqlite");
  const openingPath = join(folder, "opening.sva");
  writeFileSync(openingPath, opening, { flag: "wx", mode: 0o600 });
  const initial = openSqliteCustody(journal, pins);
  const id = initial.id,
    snapshot = initial.snapshot();
  initial.close();
  const scope = [pins.definition, pins.election, openingPath, path, id, hash("sha256", latest)];
  const pin = ["--activation", "9", hash("sha256", installed)];
  const review = [...pin, "--review"];
  const confirm = [...pin, "225", "235", "--confirm"];
  function command(args: string[], status: 0 | 1) {
    const program = socket ? ["deploy/postgres/repair-clock.ts"] : [self, "--sqlite-cli"];
    const result = spawnSync(process.execPath, [...program, ...scope, ...args], {
      env,
      encoding: "utf8",
      timeout: 120000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr);
    assert.equal(
      result.stderr,
      status
        ? "Clock repair unconfirmed. Keep the poll stopped and preserve every original store.\n"
        : "",
    );
    if (status) assert.equal(result.stdout, "");
    return result.stdout;
  }
  await setTime(235);
  const crash = spawnSync(
    process.execPath,
    [self, "--interrupt", folder, pins.definition, pins.election, writer],
    { env, encoding: "utf8", timeout: 120000 },
  );
  assert.ifError(crash.error);
  assert.equal(crash.signal, "SIGKILL", crash.stderr);
  // Let SQLite recover its WALs through ordinary open/read/close. The command
  // deliberately rejects sidecars and never removes them to force a restart.
  for (const file of [...(socket ? [] : [join(folder, "test.sqlite")]), path, journal]) {
    const db = new DatabaseSync(file);
    try {
      db.prepare("SELECT count(*) FROM sqlite_schema").get();
    } finally {
      db.close();
    }
  }
  const pg = socket ? await import("../deploy/postgres/transfer-fixture.ts") : undefined;
  const owner = pg?.connect("sv_owner");
  // Only these two test rows are edited, and only while every recorder is stopped.
  async function stored(kind: "installation" | "receipt", replacement?: Buffer): Promise<Buffer> {
    const table = kind === "installation" ? "history" : "slots";
    const column = kind === "installation" ? "history" : "note";
    const where = kind === "installation" ? "size=9" : "position=9";
    if (owner) {
      const select = await owner.query<{ bytes: Buffer }>(
        `SELECT ${column} AS bytes FROM sv_format2.${table} WHERE tenant=$1 AND ${where}`,
        [writer],
      );
      const previous = select.rows[0]?.bytes;
      assert(previous);
      if (replacement)
        assert.equal(
          (
            await owner.query(
              `UPDATE sv_format2.${table} SET ${column}=$2 WHERE tenant=$1 AND ${where}`,
              [writer, replacement],
            )
          ).rowCount,
          1,
        );
      return previous;
    }
    const db = new DatabaseSync(join(folder, "test.sqlite"));
    try {
      const previous = db.prepare(`SELECT ${column} AS bytes FROM ${table} WHERE ${where}`).get()?.[
        "bytes"
      ];
      assert(previous instanceof Uint8Array);
      if (replacement)
        assert.equal(
          db.prepare(`UPDATE ${table} SET ${column}=? WHERE ${where}`).run(replacement).changes,
          1,
        );
      return Buffer.from(previous);
    } finally {
      db.close();
    }
  }
  async function highs() {
    const high = owner
      ? Number(
          (
            await owner.query<{ high: string }>(
              "SELECT high FROM sv_format2.election WHERE tenant=$1",
              [writer],
            )
          ).rows[0]?.high,
        )
      : readHigh(join(folder, "test.sqlite"), "SELECT high FROM election");
    return [high, readHigh(path, "SELECT high FROM clock")];
  }
  try {
    assert.deepEqual(await highs(), [225, 235]);
    command(["225", "235", "--confirm"], 1);
    command(confirm.with(2, "00".repeat(32)), 1);
    command(review.with(1, "10"), 1);
    assert.deepEqual(await stored("installation", latest), installed);
    try {
      command(confirm, 1);
      assert.deepEqual(await highs(), [225, 235]);
    } finally {
      await stored("installation", installed);
    }
    const originalNote = await stored("receipt", Buffer.of(1));
    try {
      command(review, 1);
      command(confirm, 1);
      assert.deepEqual(await highs(), [225, 235]);
    } finally {
      await stored("receipt", originalNote);
    }
    await checkStopped();
    const expected = '{"clockReview":{"primaryHigh":225,"retainedHigh":235}}\n';
    assert.equal(command(review, 0), expected);
    assert.deepEqual(await highs(), [225, 235]);
    const done = "Clock repair verified. Keep the poll stopped for review.\n";
    assert.equal(command(confirm, 0), done);
    assert.deepEqual(await highs(), [235, 235]);
    command(review, 1);
    assert.equal(command(confirm, 0), done);
    assert.deepEqual(await highs(), [235, 235]);
    assert.deepEqual(await stored("receipt"), originalNote);
    const final = openSqliteCustody(journal, pins);
    const kept = await openPrefix(path, pins);
    try {
      assert.equal(final.id, id);
      assert.deepEqual(final.snapshot(), snapshot);
      assert.deepEqual((await kept.read()).history, latest);
    } finally {
      kept.close();
      final.close();
    }
  } finally {
    await owner?.end();
  }
}
