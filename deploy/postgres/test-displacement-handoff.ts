// Disposable, stopped cluster only. The supervisor supplies the private
// finding, two authenticated decisions and a separately retained authorization
// for generation one. This fixture grants no authority to an online operator.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Pool } from "pg";
import { openPrefix, readRetainedSnapshot } from "../../remote/format2/prefix.ts";
import type { PendingCopy } from "../../remote/format2/primary-snapshot.ts";
import { checkReissue, proposeReissue, verifyHead } from "../../remote/format2/recording.ts";
import {
  checkWinnerHistory,
  guardRelease,
  guardSigning,
  type CustodyState,
} from "../../remote/format2/reservation-custody.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { checkDisplacement } from "../../scripts/check-displacement.ts";
import {
  checkDisplacementUse,
  readDisplacementUse,
  rehearseDisplacement,
  reviewedCase,
  type ReplacementCase,
} from "../../scripts/rehearse-displacement.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { item } from "../../tests/helpers.ts";
import { openPostgresRecordingStore, transaction } from "./format2.ts";
import { moveElectionRows } from "./move-election-rows.ts";
import { readOnlySnapshot, readPrimary } from "./recovery-snapshot.ts";
import {
  before,
  body,
  connect,
  evidence,
  install,
  key,
  pins,
  reissueNote,
  signed,
  socket,
} from "./transfer-fixture.ts";

const head = await verifyHead(pins, before);
const pending = { position: head.size, payload: body, credential: key };
const { handle, oldCredential, newCredential } = await proposeReissue(pins, before, body, key);
const expected = await checkReissue(pins, before, body, key, reissueNote);
assert.deepEqual(expected.history, evidence);
const { prefixes } = amendedFixture();
const owner = connect("sv_owner");
const successor = "sv_successor";
const destination = connect(successor);
const denied = { message: "custody-mismatch" };

function match(ok: unknown): asserts ok {
  if (!ok) throw Error("custody-mismatch");
}

async function trial(writer: "sv_lost" | "sv_previous") {
  const primary = connect(writer);
  const reservation = join(socket, writer + ".custody");
  const prefix = join(socket, writer + ".prefix");
  const decision = join(socket, writer + ".decision");
  const paths = { primary, reservation, prefix };
  let calls = 0;
  try {
    const first = openSqliteCustody(reservation, pins, { writer, head });
    const c: ReplacementCase = {
      writer,
      pins,
      head,
      pending,
      handle,
      oldCredential,
      newCredential,
      caseId: hash("sha256", writer),
      reservationId: first.id,
      revision: 1,
      expires: 200,
      sources: [item(prefixes, 0), item(prefixes, 2)],
    };
    try {
      (await openPrefix(prefix, pins, before)).close();
      (
        await openPostgresRecordingStore(primary, pins, before, { writer, authority: first })
      ).close();
    } finally {
      first.close();
    }
    const approvalDigest = reviewedCase(c);
    const approve = { finding: "displaced", registrar: approvalDigest, reviewer: approvalDigest };
    await rehearseDisplacement(paths, c, { approve }, () => 198);
    const reserve = () => rehearseDisplacement(paths, c, "reserve", () => 199);
    if (writer === "sv_lost") {
      // Independent spend committed, but PostgreSQL aborts the slot at COMMIT.
      await owner.query(`
        CREATE FUNCTION sv_format2.interrupt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'interrupted-reserve'; END $$;
        CREATE CONSTRAINT TRIGGER interrupt AFTER INSERT ON sv_format2.slots
          DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sv_format2.interrupt()`);
      try {
        await assert.rejects(reserve(), /interrupted-reserve/);
      } finally {
        await owner.query(
          "DROP TRIGGER interrupt ON sv_format2.slots; DROP FUNCTION sv_format2.interrupt()",
        );
      }
    } else await reserve();
    assert.deepEqual(readDisplacementUse(reservation, c), {
      approvalDigest,
      used: true,
      successor: null,
    });
    await assert.rejects(reserve(), denied);

    // Independent input, never derived from the candidate database. The
    // digest binds the original generation and both exact request fields.
    const permit = (to: string) => JSON.stringify([approvalDigest, to, 1]);
    const authorize = (to: string) =>
      writeFileSync(decision, permit(to), { flag: "wx", mode: 0o400 });
    function review() {
      checkDisplacementUse(reservation, c);
      match(existsSync(decision) && readFileSync(decision, "utf8") === permit(successor));
    }
    function authorityState() {
      const a = openSqliteCustody(reservation, pins);
      try {
        match(a.id === c.reservationId);
        return a.snapshot();
      } finally {
        a.close();
      }
    }
    async function exact(pool: Pool, login: string, state: CustodyState) {
      let copy: PendingCopy | undefined;
      const tip = await readPrimary(pool, pins, before, (row) => {
        copy = row;
      });
      const retained = await readRetainedSnapshot(prefix, pins, before);
      match(
        copy?.id === c.reservationId &&
          copy.writer === login &&
          !tip.frozen &&
          !retained.frozen &&
          tip.high === retained.high &&
          tip.history.equals(before) &&
          retained.history.equals(before),
      );
      review();
      const slot = copy.slot;
      checkDisplacement(
        { ...c, approvalDigest },
        { approvalDigest, used: true, successor: state.fenced ? null : successor },
        state,
        slot
          ? {
              position: slot.position,
              payload: Buffer.from(slot.payload),
              credential: Buffer.from(slot.credential),
            }
          : null,
      );
    }
    // The ordinary transfer API still refuses guarded polls. Move only
    // this test tenant's rows in the stopped cluster, under an owner lock.
    async function move() {
      await transaction(owner, async (client) => {
        await client.query(
          "LOCK TABLE sv_format2.election, sv_format2.history, sv_format2.slots, sv_format2.frozen, sv_format2.journal IN EXCLUSIVE MODE",
        );
        const state = authorityState();
        match(state.fenced);
        await exact(primary, writer, state);
        await moveElectionRows(client, [writer, pins.definition, pins.election], successor);
      });
    }
    authorize(successor);
    await assert.rejects(move(), denied); // No fence.
    const original = openSqliteCustody(reservation, pins);
    try {
      original.change(original.snapshot(), { kind: "fence" });
    } finally {
      original.close();
    }
    const fenced = authorityState();
    for (const actor of [writer, successor])
      assert.throws(() => guardSigning(fenced, pins, actor, head, pending), denied);
    if (writer === "sv_lost") {
      await assert.rejects(move(), denied);
      assert.deepEqual(authorityState(), fenced);
      assert.equal((await readPrimary(primary, pins, before)).pending, false);
      assert.equal((await destination.query("SELECT 1 FROM sv_format2.election")).rowCount, 0);
      return;
    }

    unlinkSync(decision);
    await assert.rejects(move(), denied);
    authorize("sv_other");
    await assert.rejects(move(), denied);
    unlinkSync(decision);
    authorize(successor);
    // Same predecessor and position but different credential bytes.
    const change = () =>
      owner.query(
        "UPDATE sv_format2.slots SET credential=set_byte(credential,0,get_byte(credential,0)#1) WHERE tenant=$1",
        [writer],
      );
    assert.equal((await change()).rowCount, 1);
    await assert.rejects(move(), denied);
    assert.equal((await change()).rowCount, 1);
    await move();
    await assert.rejects(readPrimary(primary, pins, before), /writer-retired/);
    // Restart after the SQL move, while neither writer can act. The moved
    // slot, original fenced generation and authorization must all still agree.
    await exact(destination, successor, fenced);
    const next = openSqliteCustody(reservation, pins);
    try {
      next.change(fenced, { kind: "promote", writer: successor, head, pending });
    } finally {
      next.close();
    }
    const promoted = authorityState();
    assert.throws(() => guardSigning(promoted, pins, writer, head, pending), denied);

    async function finish() {
      const state = authorityState();
      guardSigning(state, pins, successor, head, pending);
      await exact(destination, successor, state);
      const authority = openSqliteCustody(reservation, pins);
      const retained = await openPrefix(prefix, pins);
      try {
        const raw = await openPostgresRecordingStore(destination, pins, undefined, {
          writer: successor,
          authority,
        });
        const store = withRetention(raw, pins, retained);
        try {
          return await store.resume(async (text) => {
            review();
            guardSigning(authority.snapshot(), pins, successor, head, pending);
            calls++;
            return signed(reissueNote)(text);
          });
        } finally {
          store.close();
        }
      } finally {
        retained.close();
        authority.close();
      }
    }

    async function lookup(actor: string) {
      review();
      const state = authorityState();
      guardRelease(state, pins, actor, state.head);
      match(
        state.retired.length === 1 && state.retired[0] === writer && state.writer === successor,
      );
      const retained = await readRetainedSnapshot(prefix, pins, before);
      checkWinnerHistory(state, hash("sha256", retained.history));
      const row = await readOnlySnapshot(
        destination,
        async (client) =>
          (
            await client.query<{ history: Buffer; note: Buffer }>(
              `SELECT h.history,s.note FROM sv_format2.election e
         JOIN sv_format2.slots s USING (tenant,definition,code)
         JOIN sv_format2.history h USING (tenant,definition,code)
         WHERE e.tenant=session_user AND e.tenant=$1 AND e.definition=$2 AND e.code=$3 AND e.custody=$4
         AND s.position=$5 AND s.payload=$6 AND s.credential=$7 AND h.size=s.position+1`,
              [actor, pins.definition, pins.election, c.reservationId, head.size, body, key],
            )
          ).rows[0],
      );
      match(row && state.winner?.note.equals(row.note) && row.history.equals(retained.history));
      const result = await checkReissue(pins, before, body, key, row.note);
      match(result.history.equals(row.history));
      review();
      guardRelease(authorityState(), pins, actor, { size: result.position + 1, root: result.root });
      return result;
    }
    // A restored private review can lack its use even if the reservation
    // and the successor authorization survive. Simulate that one missing fact.
    async function withoutUse(operation: () => Promise<unknown>) {
      const db = new DatabaseSync(reservation);
      try {
        const used = db.prepare("SELECT used FROM displacement WHERE case_id=?").get(c.caseId)?.[
          "used"
        ];
        assert.equal(used, 199);
        db.prepare("UPDATE displacement SET used=NULL WHERE case_id=?").run(c.caseId);
        await assert.rejects(operation(), /approval-mismatch/);
        db.prepare("UPDATE displacement SET used=? WHERE case_id=?").run(used, c.caseId);
      } finally {
        db.close();
      }
    }
    await assert.rejects(lookup(successor), denied);
    await withoutUse(finish);
    unlinkSync(decision);
    await assert.rejects(finish(), denied);
    assert.equal(calls, 0);
    authorize(successor);
    assert.deepEqual(await finish(), expected);
    const acknowledged = authorityState();
    await assert.rejects(finish(), denied);
    await assert.rejects(lookup(writer), denied);
    await withoutUse(() => lookup(successor));
    unlinkSync(decision);
    await assert.rejects(lookup(successor), denied);
    authorize(successor);
    for (let i = 0; i < 2; i++) assert.deepEqual(await lookup(successor), expected);
    assert.equal(calls, 1);
    assert.deepEqual(authorityState(), acknowledged);
    assert.equal((await destination.query("SELECT 1 FROM sv_format2.slots")).rowCount, 1);
  } finally {
    await primary.end();
  }
}

try {
  await install(owner, "sv_lost", "sv_previous", successor);
  await trial("sv_lost");
  await trial("sv_previous");
  console.log(
    "PostgreSQL stopped on missing displacement slot, handed off one exact reservation and looked up its acknowledged result.",
  );
} finally {
  await Promise.all([owner.end(), destination.end()]);
}
