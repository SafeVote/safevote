// Stop between each pair of durable writes. Reopen all three SQLite files
// before retrying so a cached coordinator cannot stand in for a commit.
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openPrefix } from "../remote/format2/prefix.ts";
import { verifyHead, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { scheduledElection } from "./recording-window.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-guarded-freeze-"));
const unsupported = { message: "custody-unsupported" };
const mismatch = { message: "custody-mismatch" };
const stale = { message: "stale-prefix" };
const stopped = { message: "recording-frozen" };
let calls = 0;
function unexpected(): never {
  calls++;
  throw Error("unexpected signature");
}
const operators = {
  voting: unexpected,
  canvass: unexpected,
  count: unexpected,
  witness: unexpected,
};
type Fault = "intent-reply" | "prefix-write" | "ack-write" | "ack-reply";

async function fixture(name: string, pins: Pins, history: Buffer) {
  const primary = join(dir, name + ".sqlite");
  const retained = primary + ".retained";
  const journal = primary + ".custody";
  const head = await verifyHead(pins, history);
  const exact = { ...head, history };
  const wrong = { ...head, size: head.size + 1 };
  let now = 199;
  let writer = "sv_first";

  function inspect() {
    const db = new DatabaseSync(primary, { readOnly: true });
    try {
      const marker = db.prepare("SELECT size, root FROM frozen").get();
      assert.equal(db.prepare("SELECT 1 FROM journal").get(), undefined);
      if (marker) assert.deepEqual({ ...marker }, head);
      return !!marker;
    } finally {
      db.close();
    }
  }

  async function open(create = false, fault?: Fault) {
    const authority = openSqliteCustody(journal, pins, create ? { writer, head } : undefined);
    const prefix = await openPrefix(retained, pins, create ? history : undefined);
    try {
      const raw = await openRecordingStore(primary, pins, create ? history : undefined, () => now, {
        writer,
        authority: {
          id: authority.id,
          snapshot: () => authority.snapshot(),
          change(prior, action) {
            if (action.kind === "acknowledge-freeze" && fault === "ack-write") throw Error(fault);
            const next = authority.change(prior, action);
            if (
              (action.kind === "begin-freeze" && fault === "intent-reply") ||
              (action.kind === "acknowledge-freeze" && fault === "ack-reply")
            )
              throw Error(fault);
            return next;
          },
        },
      });
      const store = withRetention(raw, pins, {
        ...prefix,
        async freeze(expected) {
          assert(inspect());
          if (fault === "prefix-write") throw Error(fault);
          await prefix.freeze(expected);
        },
      });
      return {
        raw,
        store,
        authority,
        prefix,
        close: () => {
          store.close();
          prefix.close();
          authority.close();
        },
      };
    } catch (error) {
      prefix.close();
      authority.close();
      throw error;
    }
  }

  return {
    primary,
    retained,
    journal,
    head,
    exact,
    wrong,
    open,
    inspect,
    setTime(value: number) {
      now = value;
    },
    setWriter(value: string) {
      writer = value;
    },
  };
}

async function interrupted() {
  const { pin, election } = amendedFixture();
  const { evidence, submission } = draftFixture();
  const run = await fixture("manual", { definition: pin, election }, evidence);
  const { head, exact, wrong } = run;
  const first = await run.open(true);
  try {
    await assert.rejects(first.raw.freeze(head), unsupported);
    await assert.rejects(first.store.finalize(head, operators, "rehearsal"), unsupported);
    await assert.rejects(first.store.freeze(wrong), /stale-head/);
    const before = first.authority.snapshot();
    assert.equal(before.freeze, "open");
    assert.equal(before.serial, 0);
    assert(!run.inspect());
    assert(!(await first.prefix.state()).frozen);
    const fenced = first.authority.change(before, { kind: "fence" });
    await assert.rejects(first.store.freeze(head), mismatch);
    first.authority.change(fenced, { kind: "promote", writer: "sv_next", head, pending: null });
    await assert.rejects(first.store.freeze(head), mismatch);
    await assert.rejects(run.open(), mismatch);
    assert(!run.inspect());
    run.setWriter("sv_next");
  } finally {
    first.close();
  }
  copyFileSync(run.primary, run.primary + ".before");
  copyFileSync(run.retained, run.retained + ".before");
  copyFileSync(run.journal, run.journal + ".before");

  for (const fault of ["intent-reply", "prefix-write", "ack-write", "ack-reply"] as const) {
    const { raw, store, authority, prefix, close } = await run.open(false, fault);
    try {
      await assert.rejects(store.freeze(head), { message: fault });
      const ack = fault === "ack-reply";
      const saved = authority.snapshot();
      assert.equal(saved.freeze, ack ? "frozen" : "intent");
      assert.equal(saved.serial, ack ? 4 : 3);
      assert.deepEqual(saved.head, head);
      assert.equal(saved.pending, null);
      assert.equal(run.inspect(), fault !== "intent-reply");
      assert.deepEqual(await store.state(), { ...exact, frozen: fault !== "intent-reply" });
      assert.deepEqual(await prefix.state(), { ...exact, frozen: fault === "ack-write" || ack });
      await assert.rejects(raw.freeze(head), unsupported);
      await assert.rejects(store.freeze(wrong), /stale-head/);
      await assert.rejects(store.record(head, submission, unexpected), stopped);
      await assert.rejects(store.finalize(head, operators, "rehearsal"), unsupported);
      assert.deepEqual(authority.snapshot(), saved);
    } finally {
      close();
    }
    if (fault === "ack-write") {
      // Intent alone permits a missing primary marker. A frozen prefix
      // proves that the primary marker had already been written.
      copyFileSync(run.primary, run.primary + ".after");
      copyFileSync(run.primary + ".before", run.primary);
      const rollback = await run.open();
      try {
        await assert.rejects(rollback.store.freeze(head), stale);
        assert.equal(rollback.authority.snapshot().freeze, "intent");
        assert(!run.inspect());
      } finally {
        rollback.close();
      }
      copyFileSync(run.primary + ".after", run.primary);
    }
  }
  const complete = await run.open();
  try {
    const before = complete.authority.snapshot();
    assert.deepEqual(await complete.store.freeze(head), exact);
    assert.deepEqual(await complete.store.state(), { ...exact, frozen: true });
    assert.deepEqual(complete.authority.snapshot(), before);
    await assert.rejects(complete.raw.finalize(head, operators, "rehearsal"), unsupported);
    assert(run.inspect());
  } finally {
    complete.close();
  }

  // Restore closed copies at the same authenticated tip. Losing either
  // marker after acknowledgement must stop even an exact retry.
  copyFileSync(run.retained, run.retained + ".after");
  copyFileSync(run.retained + ".before", run.retained);
  const lost = await run.open();
  try {
    await assert.rejects(lost.store.state(), stale);
    await assert.rejects(lost.store.freeze(head), stale);
    assert(!(await lost.prefix.state()).frozen);
    assert.equal(lost.authority.snapshot().freeze, "frozen");
  } finally {
    lost.close();
  }
  copyFileSync(run.retained + ".after", run.retained);
  copyFileSync(run.primary + ".before", run.primary);
  await assert.rejects(run.open(), mismatch);
  assert(!run.inspect());
  copyFileSync(run.primary + ".after", run.primary);
  copyFileSync(run.journal + ".before", run.journal);
  await assert.rejects(run.open(), mismatch);
  assert(run.inspect());
}

async function scheduled() {
  const { pins, history } = await scheduledElection();
  const run = await fixture("scheduled", pins, history);
  const { head, exact } = run;
  const { store, authority, prefix, close } = await run.open(true);
  const fault = new DatabaseSync(run.primary);
  try {
    const before = authority.snapshot();
    await assert.rejects(store.freeze(head), /still-open/);
    assert(typeof prefix.retainClock === "function");
    await prefix.retainClock(199, 199);
    run.setTime(200);
    fault.exec("UPDATE election SET high=198");
    await assert.rejects(store.freeze(head), stale);
    assert.deepEqual(authority.snapshot(), before);
    assert(!run.inspect());
    // Fail the primary COMMIT after the independent intent has committed.
    fault.exec(`
      UPDATE election SET high=199;
      CREATE TABLE interrupted(id INTEGER REFERENCES election(id) DEFERRABLE INITIALLY DEFERRED);
      CREATE TRIGGER fail_commit AFTER INSERT ON frozen BEGIN INSERT INTO interrupted VALUES(2); END;
    `);
    await assert.rejects(store.freeze(head), /FOREIGN KEY constraint failed/);
    fault.exec("DROP TRIGGER fail_commit; DROP TABLE interrupted");
    assert.equal(authority.snapshot().freeze, "intent");
    assert.equal(fault.prepare("SELECT high FROM election").get()?.["high"], 200);
    await prefix.retainClock(200, 200);
    assert(!run.inspect());
    assert(!(await prefix.state()).frozen);
  } finally {
    fault.close();
    close();
  }

  // Even two agreeing clock copies cannot authorize finishing an intent
  // if both lost the observation at the signed cutoff.
  for (const [file, table] of [
    [run.primary, "election"],
    [run.retained, "clock"],
  ] as const) {
    copyFileSync(file, file + ".cutoff");
    const edit = new DatabaseSync(file);
    try {
      edit.exec(`UPDATE ${table} SET high=199`);
    } finally {
      edit.close();
    }
  }
  const lost = await run.open();
  try {
    await assert.rejects(lost.store.freeze(head), stale);
    assert.equal(lost.authority.snapshot().freeze, "intent");
    assert(!run.inspect());
    assert(!(await lost.prefix.state()).frozen);
  } finally {
    lost.close();
  }
  for (const file of [run.primary, run.retained]) copyFileSync(file + ".cutoff", file);
  const restart = await run.open();
  try {
    run.setTime(199);
    await assert.rejects(restart.store.record(head, Buffer.of(1), unexpected), stopped);
    // The cutoff observation was committed before intent. Retry must
    // finish that exact freeze even if the host clock has moved backward.
    assert.deepEqual(await restart.store.freeze(head), exact);
    assert.equal(restart.authority.snapshot().freeze, "frozen");
    assert.deepEqual(await restart.prefix.state(), { ...exact, frozen: true });
    assert(run.inspect());
  } finally {
    restart.close();
  }
}

try {
  await interrupted();
  await scheduled();
  assert.equal(calls, 0);
  console.log(
    "Guarded freeze survived interrupted SQLite writes and refused clock and marker rollback.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
