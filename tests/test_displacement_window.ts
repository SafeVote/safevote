// Test only the reservation boundary. Both source inputs use the same signed
// opening. The displacement ruling and independent review are fixture inputs.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPrefix, readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { proposeReissue, verifyHead, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { readPrimary } from "../remote/format2/sqlite-snapshot.ts";
import { openRecordingStore, type RecordingStore } from "../remote/format2/store.ts";
import {
  readDisplacementUse,
  rehearseDisplacement,
  reviewedCase,
  type ReplacementCase,
} from "../scripts/rehearse-displacement.ts";
import { crash, killAtCommit } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

const writer = "supervisor";
const denied = { message: "approval-mismatch" };
const closed = { message: "outside-window" };
const files = (base: string) => ({
  primary: base + ".primary",
  prefix: base + ".prefix",
  reservation: base + ".custody",
});

async function proposal(base: string, pins: Pins, expires: number): Promise<ReplacementCase> {
  const { prefix, reservation } = files(base);
  const { history, size, root } = await readRetainedSnapshot(prefix, pins);
  const payload = readFileSync(base + ".change");
  const credential = readFileSync(base + ".credential");
  const { handle, oldCredential, newCredential } = await proposeReissue(
    pins,
    history,
    payload,
    credential,
  );
  const authority = openSqliteCustody(reservation, pins);
  try {
    return {
      pins,
      writer,
      handle,
      oldCredential,
      newCredential,
      expires,
      head: { size, root },
      caseId: hash("sha256", "scheduled-case"),
      reservationId: authority.id,
      pending: { position: size, payload, credential },
      sources: [history, history],
      revision: 1,
    };
  } finally {
    authority.close();
  }
}

async function exercise(folder: string) {
  const { pins, history, reissue, replacement } = await scheduledElection(); // [100,200)
  const head = await verifyHead(pins, history);
  async function trial(name: string, expires = 200) {
    const base = join(folder, name);
    const paths = files(base);
    const { primary, prefix, reservation } = paths;
    const owner = openSqliteCustody(reservation, pins, { writer, head });
    try {
      (await openPrefix(prefix, pins, history)).close();
      (
        await openRecordingStore(primary, pins, history, () => 100, { writer, authority: owner })
      ).close();
    } finally {
      owner.close();
    }
    writeFileSync(base + ".change", reissue, { mode: 0o600 });
    writeFileSync(base + ".credential", replacement.credential, { mode: 0o600 });
    const c = await proposal(base, pins, expires);
    function approve(at: number, candidate = c) {
      const digest = reviewedCase(candidate);
      return rehearseDisplacement(
        paths,
        candidate,
        {
          approve: { finding: "displaced", registrar: digest, reviewer: digest },
        },
        () => at,
      );
    }
    function reserve(...times: number[]) {
      let i = 0;
      return rehearseDisplacement(paths, c, "reserve", () => times[i++] ?? times.at(-1) ?? -1);
    }
    async function check(high: number, spent = false) {
      const copy = await readRetainedSnapshot(prefix, pins, history);
      const current = await readPrimary(primary, pins, history, ({ id, slot }) => {
        assert.equal(id, c.reservationId);
        if (spent) {
          assert(slot);
          assert.equal(slot.position, c.pending.position);
          assert(c.pending.payload.equals(slot.payload));
          assert(c.pending.credential.equals(slot.credential));
        } else assert.equal(slot, undefined);
      });
      assert.equal(copy.high, high);
      assert.equal(current.high, high);
      assert.equal(current.pending, spent);
      assert.deepEqual(current.history, history);
      assert.equal(current.frozen, false);
      const authority = openSqliteCustody(reservation, pins);
      try {
        const state = authority.snapshot();
        assert.deepEqual(state.pending, spent ? c.pending : null);
        assert.equal(state.signer, null);
        assert.equal(state.winner, null);
      } finally {
        authority.close();
      }
      if (spent)
        assert.deepEqual(readDisplacementUse(reservation, c), {
          approvalDigest: reviewedCase(c),
          used: true,
          successor: null,
        });
      else assert.throws(() => readDisplacementUse(reservation, c), denied);
    }
    async function atCutoff(operation: (store: RecordingStore) => Promise<void>) {
      const authority = openSqliteCustody(reservation, pins);
      const retained = await openPrefix(prefix, pins);
      try {
        const raw = await openRecordingStore(primary, pins, undefined, () => 200, {
          writer,
          authority,
        });
        try {
          await operation(withRetention(raw, pins, retained));
        } finally {
          raw.close();
        }
      } finally {
        retained.close();
        authority.close();
      }
    }
    return { base, primary, c, approve, reserve, check, atCutoff };
  }

  const early = await trial("expiry", 160);
  await assert.rejects(early.approve(99), denied);
  await assert.rejects(early.approve(100, { ...early.c, expires: 201 }), denied);
  await assert.rejects(early.approve(160), denied);
  await early.approve(100);
  // Expiry during checking is final, even if the next clock sample goes back.
  await assert.rejects(early.reserve(159, 159, 160), denied);
  await assert.rejects(early.reserve(159), denied);
  await early.check(159);

  // A refused intake can advance the clock without freezing or changing
  // the log. A supervisor reading a slow clock cannot backdate a decision.
  const late = await trial("late");
  await late.atCutoff((store) =>
    assert.rejects(
      store.reissue(head, reissue, replacement.credential, async () =>
        assert.fail("unexpected witness"),
      ),
      closed,
    ),
  );
  await assert.rejects(late.approve(199), denied);
  await late.check(200);

  const cutoff = await trial("cutoff");
  await cutoff.approve(150);
  const backup = join(folder, "backup");
  copyFileSync(cutoff.primary, backup);
  // The signed window ends between dispatch and the locked reservation.
  await assert.rejects(cutoff.reserve(199, 200), closed);
  await assert.rejects(cutoff.reserve(199), closed);
  await cutoff.check(200);
  copyFileSync(backup, cutoff.primary);
  await assert.rejects(cutoff.reserve(199), { message: "stale-prefix" });

  const pending = await trial("pending");
  await pending.approve(150);
  await assert.rejects(pending.reserve(197, 199, 198), denied);
  await pending.check(197);
  crash(import.meta.url, pending.base, pins, "reserved");
  // Reopen normally to recover SQLite WAL files. The cutoff cannot
  // freeze over this slot or authorize a second use after a rollback.
  await pending.atCutoff((store) => assert.rejects(store.freeze(head), /recording-pending/));
  await assert.rejects(pending.reserve(199), /custody-mismatch/);
  await pending.check(200, true);
}

const [, , childPath, definition, election] = process.argv;
if (childPath && definition && election) {
  const c = await proposal(childPath, { definition, election }, 200);
  killAtCommit("reserved", (db) => {
    if (
      db.prepare("SELECT 1 FROM sqlite_schema WHERE name='slots'").get() &&
      db.prepare("SELECT 1 FROM slots WHERE note IS NULL").get()
    )
      return "after";
    return undefined;
  });
  await rehearseDisplacement(files(childPath), c, "reserve", () => 199);
  assert.fail("missed primary commit");
} else {
  const folder = mkdtempSync(join(tmpdir(), "sv-displacement-window-"));
  try {
    await exercise(folder);
    console.log(
      "Scheduled displacement checked expiry, interrupted reservation and clock rollback.",
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
