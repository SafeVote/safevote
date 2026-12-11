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
const winner = {
  beforeDigest: "05".repeat(32),
  note: Buffer.of(1, 0, 2, 3),
  head: closeHead,
  historyDigest: "06".repeat(32),
};
const retain = { kind: "retain", reservation, winner } as const;
// Synthetic checkpoints for provisioning, timestamp, intake grant/result
// and witness grant/result. The signer owns the state behind each digest.
const checkpoints = Array.from(
  { length: 6 },
  (_, revision) =>
    ({
      kind: "checkpoint",
      reservation,
      next: {
        identity: "07".repeat(32),
        revision,
        digest: String(revision).repeat(64),
      },
    }) as const,
);
const actions: CustodyAction[] = [
  { kind: "reserve", reservation },
  { kind: "fence" },
  { kind: "promote", writer: "sv_next", head, pending: reservation },
  ...checkpoints,
  retain,
  { kind: "acknowledge", reservation, head: closeHead },
  { kind: "begin-freeze", head: closeHead },
  { kind: "acknowledge-freeze", head: closeHead },
];

function interrupt(path: string, phase: string, step: number) {
  const authority = openSqliteCustody(path, pins);
  const prior = authority.snapshot();
  const action = actions[step];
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
    const staged = this.prepare(
      "SELECT serial, freeze, signer_id, signer_revision, signer_digest, winner_note FROM custody",
    ).get();
    assert.equal(staged?.["serial"], expected.serial);
    assert.equal(staged?.["signer_id"], expected.signer?.identity ?? null);
    assert.equal(staged?.["signer_revision"], expected.signer?.revision ?? null);
    assert.equal(staged?.["signer_digest"], expected.signer?.digest ?? null);
    assert.deepEqual(
      staged?.["winner_note"],
      expected.winner ? new Uint8Array(expected.winner.note) : null,
    );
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

function crash(path: string, phase: "before" | "after", step: number) {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(import.meta.url), path, phase, String(step)],
    {
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.signal, "SIGKILL", result.stderr);
  assert.equal(result.stdout, phase);
}

function reopened(
  path: string,
  id: string,
  expected: CustodyState,
  stale?: CustodyState,
  action: CustodyAction = { kind: "fence" },
) {
  const authority = openSqliteCustody(path, pins);
  try {
    assert.equal(authority.id, id);
    assert.deepEqual(authority.snapshot(), expected);
    if (stale) {
      // The action is legal against the new state. Only the stale prior
      // prevents it from advancing past an unseen checkpoint or winner.
      advanceCustody(expected, action);
      assert.throws(() => authority.change(stale, action), /custody-mismatch/);
      if (expected.signer && !expected.winner) {
        // A lost acknowledgment of a grant must not let the same revision
        // be issued again, even with the current reservation serial.
        const repeated = { kind: "checkpoint", reservation, next: expected.signer } as const;
        assert.throws(() => authority.change(expected, repeated), /custody-mismatch/);
      }
      if (expected.pending && expected.winner) {
        // The process died before returning the saved reply. A second note
        // for the same position and root cannot replace that reply.
        assert.equal(expected.serial, stale.serial);
        const retry = authority.change(authority.snapshot(), retain);
        assert.deepEqual(retry, expected);
        const competing = { ...winner, note: Buffer.of(1, 0, 2, 4) };
        assert.throws(
          () => authority.change(retry, { ...retain, winner: competing }),
          /custody-mismatch/,
        );
      }
      assert.deepEqual(authority.snapshot(), expected);
    }
  } finally {
    authority.close();
  }
}

const [, , path, phase, index] = process.argv;
if (path && phase) {
  interrupt(path, phase, Number(index));
} else {
  const dir = mkdtempSync(join(tmpdir(), "sv-custody-crash-"));
  try {
    const file = join(dir, "custody.sqlite");
    const journal = openSqliteCustody(file, pins, { writer, head });
    const id = journal.id;
    journal.close();
    let prior = initialCustody(pins, writer, head);
    // Signing and choosing a winner leave the reservation serial unchanged.
    for (const [step, action] of actions.entries()) {
      const next = advanceCustody(prior, action);
      const sameSerial = action.kind === "checkpoint" || action.kind === "retain";
      assert.equal(next.serial, prior.serial + Number(!sameSerial));
      if (action.kind === "checkpoint") {
        assert.deepEqual(next.signer, action.next);
        assert.deepEqual(next.pending, reservation);
        assert.equal(next.winner, null);
      }
      if (action.kind === "retain") {
        assert.equal(prior.signer?.revision, 5);
        assert.deepEqual(next.signer, prior.signer);
      }
      if (action.kind === "acknowledge") {
        assert.equal(next.signer, null);
        assert.equal(next.pending, null);
        assert.deepEqual(next.winner, winner);
      }
      if (action.kind === "begin-freeze") assert.equal(next.freeze, "intent");
      if (action.kind === "acknowledge-freeze") assert.equal(next.freeze, "frozen");
      crash(file, "before", step);
      reopened(file, id, prior);
      crash(file, "after", step);
      reopened(file, id, next, prior, actions[step + 1]);
      prior = next;
    }
    console.log(
      "SQLite custody survived process loss on both sides of each commit, including all six signer checkpoints, witness retention, acknowledgment and both freeze stages.",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
