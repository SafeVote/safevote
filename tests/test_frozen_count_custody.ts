// Exercise the stopped storage boundary separately from primary reconciliation
// and the independent signer's approval of the public evidence.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closeStages, sameClose } from "../remote/format2/close-custody.ts";
import { frozenCountCustody } from "../remote/format2/frozen-count-custody.ts";
import { openFrozenDecision } from "../remote/format2/frozen-decision.ts";
import { frame } from "../remote/format2/recording.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";

const pins = { definition: "12".repeat(32), election: "34".repeat(32) };
const head = { size: 10, root: "56".repeat(32) };
const source = "sv_primary";
const destination = "sv_next";
const mismatch = { message: "custody-mismatch" };
const dir = mkdtempSync(join(tmpdir(), "sv-frozen-count-custody-"));
const reservation = join(dir, "reservation");
const journal = join(dir, "journal");
// Exercise the slot limit with small framed storage fixtures. Signature and
// statement checks run separately against real elections in test_frozen_evidence.
const statements = Array.from({ length: 256 }, (_, index) => index + 1);
const request = Buffer.concat([
  frame(Buffer.of(1)),
  frame(Buffer.from("counts")),
  frame(Buffer.concat(statements.map((n) => frame(Buffer.of(n))))),
]);
const pair = (n: number) => Buffer.concat([frame(Buffer.of(n)), frame(Buffer.of(2 * n))]);
const append = (index: number) =>
  ({ kind: "append", stage: "counts", request, index, response: pair(index + 1) }) as const;

function assertLocksHeld() {
  for (const path of [journal, reservation]) {
    const other = new DatabaseSync(path);
    try {
      assert.throws(() => other.exec("BEGIN IMMEDIATE"), /locked/);
    } finally {
      other.close();
    }
  }
}

function interrupt() {
  throw Error("transfer-paused");
}
const authority = openSqliteCustody(reservation, pins, { writer: source, head });
try {
  const intent = authority.change(authority.snapshot(), { kind: "begin-freeze", head });
  authority.change(intent, { kind: "acknowledge-freeze", head });
  const ledger = openSqliteCloseCustody(journal, pins, authority, true);
  try {
    const binding = {
      id: ledger.id,
      reservationId: authority.id,
      head,
      pins,
      historyDigest: "78".repeat(32),
    };
    function approvedScope({ id, ...rest }: typeof binding) {
      return { source, destination, binding: { ...rest, closeId: id } };
    }
    const scope = approvedScope(binding);
    let state = ledger.snapshot();
    for (const stage of closeStages.slice(0, 5)) {
      const row = { stage, request: Buffer.from(stage), response: Buffer.of(1) };
      state = ledger.change(state, { kind: "begin", ...row });
      state = ledger.change(state, { kind: "retain", ...row });
      state = ledger.change(state, { kind: "acknowledge", ...row });
    }
    state = ledger.change(state, { kind: "begin", stage: "counts", request });
    const open = () => frozenCountCustody(reservation, journal, binding, source, destination);
    const admin = open();
    authority.bindClose(binding, false);
    assert.throws(() => admin.snapshot(scope), mismatch);
    authority.bindClose(binding, true);
    assert.throws(() => admin.snapshot(scope), mismatch); // no loose row yet
    state = ledger.change(state, append(0));
    const old = admin.snapshot(scope);
    state = ledger.change(state, append(1));
    assert.throws(() => admin.change(old, "fence", interrupt, scope), mismatch);
    for (let index = 2; index < statements.length - 1; index++)
      state = ledger.change(state, append(index));
    const original = admin.snapshot(scope);
    assert.equal(original.ledger.serial, old.ledger.serial);
    assert.deepEqual(original.ledger.countPrefix, statements.slice(0, -1).map(pair));
    assert.deepEqual(original, { custody: authority.snapshot(), ledger: state });
    for (const field of ["id", "reservationId", "historyDigest"]) {
      const other = { ...binding, [field]: "00".repeat(32) };
      const wrong = approvedScope(other);
      // Scope and adapter agree, but the original files disagree.
      assert.throws(
        () => frozenCountCustody(reservation, journal, other, source, destination).snapshot(wrong),
        mismatch,
      );
      // Conversely, the adapter and files agree, but the supervisor does not.
      assert.throws(() => admin.snapshot(wrong), mismatch);
      assert.throws(() => admin.change(original, "fence", interrupt, wrong), mismatch);
    }
    const alternate = "sv_spare";
    const miswired = frozenCountCustody(reservation, journal, binding, source, alternate);
    assert.throws(() => miswired.snapshot(scope), mismatch);
    for (const wrong of [
      { ...scope, source: alternate },
      { ...scope, destination: alternate },
      { ...scope, binding: { ...scope.binding, head: { ...head, size: head.size + 1 } } },
      { ...scope, binding: { ...scope.binding, pins: { ...pins, election: pins.definition } } },
    ]) {
      assert.throws(() => admin.snapshot(wrong), mismatch);
      assert.throws(() => admin.change(original, "fence", interrupt, wrong), mismatch);
    }
    assert.throws(() => admin.change(original, "activate", assertLocksHeld, scope), mismatch);
    assert.throws(() => admin.change(original, "rebind", assertLocksHeld, scope), mismatch);
    for (const action of ["fence", "rebind", "activate"] as const) {
      const before = open().snapshot(scope);
      if (action === "rebind") {
        // A retry may already have the right decision. The same prior bytes
        // and matching approval must never authorize a different successor.
        const decision = openFrozenDecision(join(dir, "decision"), true);
        const digest = "bc".repeat(32);
        try {
          decision.authorize(digest);
          decision.authorize(digest);
          const approved = () => assert.equal(decision.read(), digest);
          assert.deepEqual(miswired.snapshot({ ...scope, destination: alternate }), before);
          assert.throws(() => miswired.change(before, action, approved, scope), mismatch);
          const switched = { ...scope };
          assert.throws(
            () =>
              admin.change(
                before,
                action,
                () => {
                  approved();
                  switched.destination = alternate;
                },
                switched,
              ),
            mismatch,
          );
          assert.deepEqual(admin.snapshot(scope), before);
          assert.equal(decision.read(), digest);
        } finally {
          decision.close();
        }
      }
      const reordered = open().snapshot(scope);
      // Leave the final row and length unchanged. The entire order matters.
      const prefix = reordered.ledger.countPrefix;
      prefix.splice(0, 2, pair(2), pair(1));
      assert.throws(() => admin.change(reordered, action, interrupt, scope), mismatch);
      const changed = open().snapshot(scope);
      changed.ledger.countPrefix[0]?.fill(99, 4, 5);
      assert.throws(() => admin.change(changed, action, interrupt, scope), mismatch);
      assert.throws(() => admin.change(before, action, interrupt, scope), /transfer-paused/);
      assert.throws(() => admin.change(before, action, () => false, scope), mismatch);
      // Change a byte outside the intended UPDATE. Its readback must fail
      // and roll back both the injected write and the writer transition.
      const db = new DatabaseSync(action === "rebind" ? journal : reservation);
      try {
        db.exec(
          action === "rebind"
            ? "CREATE TRIGGER damage AFTER UPDATE ON close_custody BEGIN DELETE FROM count_prefix WHERE ordinal=1; END"
            : "CREATE TRIGGER damage AFTER UPDATE ON custody BEGIN UPDATE custody SET close_ack=0; END",
        );
        assert.throws(
          () => admin.change(before, action, assertLocksHeld, scope),
          /invalid-custody/,
        );
        db.exec("DROP TRIGGER damage");
      } finally {
        db.close();
      }
      assert.deepEqual(admin.snapshot(scope), before);
      const after = admin.change(before, action, assertLocksHeld, scope);
      assert.deepEqual(open().snapshot(scope), after);
      assert.throws(() => admin.change(before, action, interrupt, scope), mismatch);
      assert(
        sameClose(after.ledger, {
          ...original.ledger,
          writer: action === "fence" ? source : destination,
        }),
      );
      assert.throws(() => ledger.snapshot(), mismatch);
      if (action === "fence") {
        assert.throws(() => admin.change(after, "activate", assertLocksHeld, scope), mismatch);
        assert.throws(
          () =>
            authority.change(after.custody, {
              kind: "promote",
              writer: destination,
              head,
              pending: null,
            }),
          mismatch,
        );
      }
      if (action !== "activate")
        assert.throws(() => openSqliteCloseCustody(journal, pins, authority), mismatch);
    }
    assert.throws(() => authority.snapshot(), mismatch);
    assert.throws(() => authority.closeBinding(), mismatch);
    const next = openSqliteCustody(reservation, pins);
    try {
      assert.deepEqual(next.closeBinding(), { binding, acknowledged: true });
      assert.deepEqual(next.snapshot(), {
        ...original.custody,
        writer: destination,
        retired: [source],
        serial: original.custody.serial + 2,
      });
      const fresh = openSqliteCloseCustody(journal, pins, next);
      try {
        assert.equal(fresh.id, binding.id);
        const finished = fresh.change(fresh.snapshot(), append(statements.length - 1));
        assert.equal(finished.serial, 16);
        assert.deepEqual(finished.countPrefix, statements.map(pair));
        assert.throws(() => admin.snapshot(scope), mismatch);
        const compacted = fresh.change(finished, {
          kind: "retain",
          stage: "counts",
          request,
          response: Buffer.concat(finished.countPrefix),
        });
        assert.equal(compacted.serial, 17);
        assert.deepEqual(compacted.countPrefix, []);
        assert.throws(() => admin.snapshot(scope), mismatch);
        assert.throws(() => ledger.snapshot(), mismatch);
      } finally {
        fresh.close();
      }
    } finally {
      next.close();
    }
  } finally {
    ledger.close();
  }
} finally {
  authority.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Stopped count handoff preserved both bindings and the exact prefix across all three commits.",
);
