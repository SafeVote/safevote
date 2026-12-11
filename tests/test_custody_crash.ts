// Kill a real writer on either side of COMMIT. Only the disposable child
// intercepts SQLite, after opening the production rehearsal adapter.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import {
  advanceCustody,
  initialCustody,
  type CustodyAction,
  type CustodyState,
} from "../remote/format2/reservation-custody.ts";

const pins = { definition: "01".repeat(32), election: "02".repeat(32) };
const head = { size: 12, root: "03".repeat(32) };
const writer = "sv_first";
const reservation = {
  position: head.size,
  payload: Buffer.alloc(128 * 1024, 0x21),
  credential: Buffer.of(0, 1, 0, 2),
};
const closeHead = { size: 13, root: "04".repeat(32) };
const actions: CustodyAction[] = [
  { kind: "reserve", reservation },
  { kind: "fence" },
  { kind: "promote", writer: "sv_next", head, pending: reservation },
  { kind: "acknowledge", reservation, head: closeHead },
  { kind: "begin-freeze", head: closeHead },
  { kind: "acknowledge-freeze", head: closeHead },
];

function interrupt(path: string, phase: string) {
  const authority = openSqliteCustody(path, pins);
  const prior = authority.snapshot();
  const action = actions[prior.serial];
  assert(action);
  const expected = advanceCustody(prior, action);
  // Each one-shot mock restores the real exec before entering the callback.
  function intercept(this: DatabaseSync, sql: string): void {
    if (sql === "BEGIN IMMEDIATE") {
      // Let dirty pages spill before commit, even for this small fixture.
      this.exec("PRAGMA cache_size=8; PRAGMA cache_spill=ON");
      this.exec(sql);
      mock.method(this, "exec", intercept, { times: 1 });
      return;
    }
    assert.equal(sql, "COMMIT");
    assert(this.isTransaction);
    const staged = this.prepare("SELECT serial, freeze FROM custody").get();
    assert.equal(staged?.["serial"], prior.serial + 1);
    assert.equal(staged?.["freeze"], expected.freeze);
    if (phase === "after") {
      this.exec(sql);
      assert(!this.isTransaction);
    } else {
      assert.equal(phase, "before");
      assert(statSync(path + "-journal").size > 0);
    }
    writeSync(1, phase);
    process.kill(process.pid, "SIGKILL");
    assert.fail("process survived termination");
  }
  mock.method(DatabaseSync.prototype, "exec", intercept, { times: 1 });
  authority.change(prior, action);
  assert.fail("child returned a custody reply");
}

function crash(path: string, phase: "before" | "after") {
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), path, phase], {
    encoding: "utf8",
    timeout: 10000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, "SIGKILL", result.stderr);
  assert.equal(result.stdout, phase);
}

function reopened(path: string, id: string, expected: CustodyState, stale?: CustodyState) {
  const authority = openSqliteCustody(path, pins);
  try {
    assert.equal(authority.id, id);
    assert.deepEqual(authority.snapshot(), expected);
    if (stale) {
      // The action is legal against the new state. Only the stale prior
      // prevents it from replacing the unacknowledged winner.
      const action = actions[expected.serial] ?? { kind: "fence" };
      advanceCustody(expected, action);
      assert.throws(() => authority.change(stale, action), /custody-mismatch/);
      assert.deepEqual(authority.snapshot(), expected);
    }
  } finally {
    authority.close();
  }
}

const [, , path, phase] = process.argv;
if (path && phase) {
  interrupt(path, phase);
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-custody-crash-"));
  try {
    const file = join(dir, "custody.sqlite");
    const journal = openSqliteCustody(file, pins, { writer, head });
    const id = journal.id;
    journal.close();
    let prior = initialCustody(pins, writer, head);
    for (const action of actions) {
      const next = advanceCustody(prior, action);
      if (action.kind === "begin-freeze") assert.equal(next.freeze, "intent");
      if (action.kind === "acknowledge-freeze") assert.equal(next.freeze, "frozen");
      crash(file, "before");
      reopened(file, id, prior);
      crash(file, "after");
      reopened(file, id, next, prior);
      prior = next;
    }
    console.log(
      "SQLite custody survived process loss on both sides of each commit, including both freeze stages.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
