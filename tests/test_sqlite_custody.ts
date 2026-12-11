// Two independent connections approve the same prior before either can write.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdtempSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parentPort, Worker } from "node:worker_threads";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { copyCustody, initialCustody } from "../remote/format2/reservation-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const head = { size: 12, root: "03".repeat(32) };
const seed = { writer: "sv_first", head };
const initial = initialCustody(pins, seed.writer, head);
const mismatch = { message: "custody-mismatch" };
const invalid = { message: "invalid-custody" };

function edit(path: string, sql: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

async function compete(path: string) {
  const workers = ["01", "02"].map(
    (id) => new Worker(new URL(import.meta.url), { argv: [path, id] }),
  );
  try {
    let ready = 0;
    const results = await Promise.all(
      workers.map(
        (worker) =>
          new Promise<string>((resolve, reject) => {
            worker.once("error", reject);
            worker.once("exit", () => reject(Error("worker exited before CAS")));
            worker.on("message", (reply: unknown) => {
              if (reply === "ready") {
                if (++ready === workers.length)
                  for (const peer of workers) peer.postMessage("change", []);
              } else if (typeof reply === "string") resolve(reply);
              else reject(Error("bad worker response"));
            });
          }),
      ),
    );
    assert.equal(results.filter((r) => r === "custody-mismatch").length, 1);
    const winner = results.find((r) => r !== "custody-mismatch");
    assert(winner === "01" || winner === "02");
    return Buffer.from(winner, "hex");
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}

async function exercise(dir: string) {
  const path = join(dir, "custody.sqlite");
  assert.throws(() => openSqliteCustody(path, pins), { code: "ENOENT" });
  const db = openSqliteCustody(path, pins, seed);
  const id = db.id;
  assert.match(id, /^[0-9a-f]{64}$/);
  const empty = join(dir, "empty.sqlite");
  try {
    assert.deepEqual(db.snapshot(), initial);
    assert.equal(statSync(path).mode & 0o077, 0);
    assert.throws(() => openSqliteCustody(path, pins, seed), { code: "EEXIST" });
    assert.throws(() => openSqliteCustody(path, { ...pins, election: pins.definition }), mismatch);
    copyFileSync(path, empty);
  } finally {
    db.close();
  }
  assert.throws(() => db.snapshot(), /custody-closed/);
  const winner = await compete(path);
  const reserved = openSqliteCustody(path, pins);
  assert.equal(reserved.id, id);
  const prior = reserved.snapshot();
  const pending = { position: head.size, payload: winner, credential: Buffer.of(3, 0, 4) };
  try {
    assert.equal(prior.serial, 1);
    assert.deepEqual(prior.pending, pending);
    assert.throws(() => reserved.change(initial, { kind: "fence" }), mismatch);
    const rival = copyCustody(prior);
    assert(rival.pending);
    rival.pending.credential[0] = 99;
    assert.throws(() => reserved.change(rival, { kind: "fence" }), mismatch);
    assert.deepEqual(reserved.snapshot(), prior);

    edit(
      path,
      "CREATE TRIGGER interrupt AFTER UPDATE ON custody BEGIN SELECT RAISE(ABORT,'interrupted'); END",
    );
    assert.throws(() => reserved.change(prior, { kind: "fence" }), /interrupted/);
    edit(path, "DROP TRIGGER interrupt");
    assert.deepEqual(reserved.snapshot(), prior);
    edit(
      path,
      "CREATE TRIGGER rewrite AFTER UPDATE ON custody BEGIN UPDATE custody SET payload=x'FF'; END",
    );
    assert.throws(() => reserved.change(prior, { kind: "fence" }), invalid);
    edit(path, "DROP TRIGGER rewrite");
    assert.deepEqual(reserved.snapshot(), prior);
    const saved = reserved.change(prior, { kind: "fence" });
    assert(saved.pending);
    saved.pending.payload.fill(0);
    assert.deepEqual(reserved.snapshot().pending, pending);
  } finally {
    reserved.close();
  }

  for (const sql of [
    "DELETE FROM custody",
    "UPDATE custody SET payload=x'00'",
    "UPDATE custody SET writer='sv_unknown'",
    "UPDATE custody SET writer=writer||char(0)||'suffix'",
    "UPDATE custody SET retired=retired||char(0)||'suffix'",
    "UPDATE custody SET retired='not-json'",
    "PRAGMA application_id=0",
    "PRAGMA user_version=2",
    "PRAGMA user_version=3",
    "PRAGMA user_version=5",
    "ALTER TABLE custody DROP COLUMN freeze",
    "PRAGMA ignore_check_constraints=ON; UPDATE custody SET freeze='unknown'",
    "PRAGMA ignore_check_constraints=ON; UPDATE custody SET freeze=freeze||char(0)||'intent'",
  ]) {
    const broken = join(dir, "broken.sqlite");
    copyFileSync(path, broken);
    edit(broken, sql);
    assert.throws(() => openSqliteCustody(broken, pins), invalid);
  }

  const successor = openSqliteCustody(path, pins);
  try {
    const fenced = successor.snapshot();
    assert.equal(fenced.fenced, true);
    assert.deepEqual(fenced.pending, pending);
    const promoted = successor.change(fenced, {
      kind: "promote",
      writer: "sv_next",
      head,
      pending,
    });
    assert.deepEqual(promoted.retired, [seed.writer]);
    const done = successor.change(promoted, {
      kind: "acknowledge",
      reservation: pending,
      head: { size: 13, root: "04".repeat(32) },
    });
    assert.equal(done.pending, null);
    assert.equal(done.serial, 4);
    assert.equal(done.freeze, "open");
    // Both phases are structurally possible at this serial. Only the
    // checksum and the full-state comparison distinguish them.
    const fork = copyCustody({ ...done, freeze: "frozen" });
    assert.throws(() => successor.change(fork, { kind: "fence" }), mismatch);
    const changed = join(dir, "changed.sqlite");
    copyFileSync(path, changed);
    edit(changed, "UPDATE custody SET freeze='frozen'");
    assert.throws(() => openSqliteCustody(changed, pins), invalid);
    assert.deepEqual(successor.snapshot(), done);
  } finally {
    successor.close();
  }
  const live = openSqliteCustody(path, pins);
  try {
    assert.equal(live.id, id);
    const current = live.snapshot();
    assert.equal(current.writer, "sv_next");
    assert.deepEqual(current.retired, [seed.writer]);
    assert.equal(current.head.size, 13);
    const ballot = { position: 13, payload: Buffer.of(0, 1, 2), credential: Buffer.alloc(0) };
    live.change(current, { kind: "reserve", reservation: ballot });
    assert.deepEqual(live.snapshot().pending, ballot);
    chmodSync(path, 0o644);
    assert.throws(() => live.snapshot(), invalid);
    chmodSync(path, 0o600);
    // Restore an older, internally coherent row without changing the inode.
    // The live handle remembers the later serial even when the checksum passes.
    const restore = new DatabaseSync(path);
    try {
      restore.prepare("ATTACH DATABASE ? AS old").run(empty);
      restore.exec(
        "BEGIN IMMEDIATE; DELETE FROM custody; INSERT INTO custody SELECT * FROM old.custody; COMMIT",
      );
    } finally {
      restore.close();
    }
    assert.throws(() => live.snapshot(), mismatch);
    renameSync(empty, path);
    assert.throws(() => live.change(current, { kind: "fence" }), invalid);
  } finally {
    live.close();
  }
}

function freezeAcrossRestart(dir: string) {
  const file = join(dir, "freeze.sqlite");
  const first = openSqliteCustody(file, pins, seed);
  const rival = openSqliteCustody(file, pins);
  const begin = { kind: "begin-freeze", head } as const;
  const finish = { kind: "acknowledge-freeze", head } as const;
  const reserve = {
    kind: "reserve",
    reservation: { position: head.size, payload: Buffer.of(1), credential: Buffer.alloc(0) },
  } as const;
  const original = rival.snapshot();
  try {
    edit(
      file,
      "CREATE TRIGGER reset AFTER UPDATE ON custody BEGIN UPDATE custody SET freeze='open'; END",
    );
    assert.throws(() => first.change(original, begin), invalid);
    edit(file, "DROP TRIGGER reset");
    assert.deepEqual(first.snapshot(), original);
    const intent = first.change(original, begin);
    assert.deepEqual(intent, { ...original, serial: 1, freeze: "intent" });
    assert.throws(() => rival.change(original, reserve), mismatch);
    assert.deepEqual(rival.snapshot(), intent);
  } finally {
    first.close();
    rival.close();
  }
  const restarted = openSqliteCustody(file, pins);
  try {
    const intent = restarted.snapshot();
    assert.deepEqual(intent, { ...original, serial: 1, freeze: "intent" });
    assert.throws(() => restarted.change(intent, reserve), mismatch);
    assert.throws(
      () => restarted.change(intent, { ...finish, head: { ...head, root: pins.definition } }),
      mismatch,
    );
    assert.deepEqual(restarted.snapshot(), intent);
    const frozen = restarted.change(intent, finish);
    assert.deepEqual(frozen, { ...original, serial: 2, freeze: "frozen" });
    assert.throws(() => restarted.change(intent, finish), mismatch);
  } finally {
    restarted.close();
  }
  const final = openSqliteCustody(file, pins);
  try {
    const frozen = final.snapshot();
    assert.deepEqual(frozen, { ...original, serial: 2, freeze: "frozen" });
    assert.throws(() => final.change(frozen, reserve), mismatch);
    const fenced = final.change(frozen, { kind: "fence" });
    assert.equal(fenced.freeze, "frozen");
    assert.throws(
      () => final.change(fenced, { kind: "promote", writer: "sv_next", head, pending: null }),
      mismatch,
    );
    assert.deepEqual(final.snapshot(), fenced);
  } finally {
    final.close();
  }
}

const channel = parentPort;
if (channel) {
  const [, , path, id] = process.argv;
  assert(path && id);
  const db = openSqliteCustody(path, pins);
  const prior = db.snapshot();
  assert.deepEqual(prior, initial);
  channel.once("message", () => {
    let result = id;
    try {
      db.change(prior, {
        kind: "reserve",
        reservation: {
          position: head.size,
          payload: Buffer.from(id, "hex"),
          credential: Buffer.of(3, 0, 4),
        },
      });
    } catch (error) {
      assert(error instanceof Error && error.message === "custody-mismatch");
      result = error.message;
    } finally {
      db.close();
    }
    channel.postMessage(result, []);
  });
  channel.postMessage("ready", []);
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-custody-"));
  try {
    await exercise(dir);
    freezeAcrossRestart(dir);
    console.log(
      "SQLite custody checked concurrent reservation, staged freeze, restart, fencing and interrupted writes.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
