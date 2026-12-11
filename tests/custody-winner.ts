// Replay the same pair of real signed requests on both guarded backends.
// The independent authority survives a rollback of the primary's completion.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { join } from "node:path";
import type { RecordingStore, Witness } from "../remote/format2/coordinator.ts";
import type { CustodyBinding } from "../remote/format2/custody-dispatch.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { verifyHead, type Pins } from "../remote/format2/recording.ts";
import { withRetention } from "../remote/format2/retained-store.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { expectRecordingCalls } from "./recording-calls.ts";
import { readNote } from "./reference/log.ts";

interface Primary {
  store: RecordingStore;
  interrupt(enabled: boolean): Promise<void>;
  inspect(position: number, note: Buffer | null, histories: number): Promise<void>;
  disconnect(): Promise<void>;
}

export async function checkWinnerRestart(
  folder: string,
  writer: string,
  open: (pins: Pins, initial: Buffer | undefined, binding: CustodyBinding) => Promise<Primary>,
): Promise<void> {
  const fields = definitionLines("tests/fixtures/amended-audit.txt");
  const { pin, election, prefixes, view } = amendedFixture(fields);
  const pins = { definition: pin, election };
  const { submission, evidence, changedEvidence } = draftFixture();
  const [, body, key] = item(view.replacements, 0);
  const opening = item(prefixes, 3);
  const rounds = [
    { payload: body, credential: key, note: item(fields, 47), after: evidence },
    {
      payload: submission,
      credential: Buffer.alloc(0),
      note: view.rules.note,
      after: changedEvidence,
    },
  ];
  const journal = join(folder, "winner-custody.sqlite");
  const retained = join(folder, "winner-prefix.sqlite");
  let before = opening;
  for (const [i, { payload, credential, note, after }] of rounds.entries()) {
    const head = await verifyHead(pins, before);
    const reservation = { position: head.size, payload, credential };
    const winner = {
      beforeDigest: hash("sha256", before),
      note,
      head: await verifyHead(pins, after),
      historyDigest: hash("sha256", after),
    };
    let calls = 0;
    const offline = (): never => {
      calls++;
      assert.fail("unexpected second witness request");
    };
    for (const restart of [false, true]) {
      const create = !restart && i === 0;
      const authority = openSqliteCustody(journal, pins, create ? { writer, head } : undefined);
      const prefix = await openPrefix(retained, pins, create ? opening : undefined);
      const db = await open(pins, create ? opening : undefined, { writer, authority });
      const store = withRetention(db.store, pins, prefix);
      const submit = async (sign: Witness) =>
        credential.length
          ? store.reissue(head, payload, credential, sign)
          : store.record(head, payload, sign);
      try {
        if (!restart) {
          if (i) assert.deepEqual(authority.snapshot().winner?.note, item(rounds, i - 1).note);
          await db.interrupt(true);
          try {
            await assert.rejects(
              submit(async (checkpoint) => {
                assert.equal(++calls, 1);
                assert.equal(authority.snapshot().winner, null);
                assert.deepEqual(checkpoint, readNote(note).text);
                return Buffer.from(note);
              }),
              /interrupted-completion/,
            );
          } finally {
            await db.interrupt(false);
          }
        }
        const pending = authority.snapshot();
        assert.equal(pending.serial, 2 * i + 1);
        assert.deepEqual(pending.pending, reservation);
        assert.deepEqual(pending.winner, winner);
        assert.deepEqual(pending.head, head);
        await db.inspect(head.size, null, i + 1);
        assert.deepEqual(await prefix.read(), { ...head, history: before });
        assert.deepEqual(await store.head(), { ...head, history: before });
        if (!restart) continue;

        // A saved winner goes through the original proposal and confirmation
        // checks on restart. No new streaming attempt or signer is needed.
        const [propose, check] = credential.length
          ? (["propose-reissue", "check-reissue"] as const)
          : (["propose-recording", "check-recording"] as const);
        const receipt = await expectRecordingCalls(
          pins,
          [propose, check, "verify-admission-prefix"],
          () => store.resume(offline),
        );
        assert(receipt);
        assert.equal(receipt.position, head.size);
        assert.deepEqual(receipt.history, after);
        assert.deepEqual(await expectRecordingCalls(pins, [check], () => submit(offline)), receipt);
        assert.equal(await store.resume(offline), undefined);
        assert.equal(calls, 1);
        await db.inspect(head.size, note, i + 2);
        assert.deepEqual(await prefix.read(), { ...winner.head, history: after });
        assert.deepEqual(authority.snapshot(), {
          ...pending,
          pending: null,
          serial: pending.serial + 1,
          head: winner.head,
        });
      } finally {
        store.close();
        prefix.close();
        authority.close();
        await db.disconnect();
      }
    }
    before = after;
  }
}
