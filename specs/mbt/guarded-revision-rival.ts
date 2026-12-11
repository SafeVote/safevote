// Unlike ordinary intake, the supervisor cannot invoke a key again after
// losing its reply. Exercise both contenders with a fresh key set per run.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import {
  createCheckpointSigner,
  signWithCheckpointPorts,
} from "../../remote/format2/checkpoint.ts";
import type { Slot } from "../../remote/format2/persistence.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { checkRecording, propose, verifyHead, type Pins } from "../../remote/format2/recording.ts";
import { createTestSigner } from "../../remote/format2/signing.ts";
import { openSqliteCustody } from "../../remote/format2/sqlite-custody.ts";
import { openPollRecording, type PollBackend } from "../../scripts/dev/poll-recording.ts";
import { item } from "../../tests/helpers.ts";
import { revisionInputs, revisionPackets, visible } from "./revision-rival-runner.ts";

interface Primary extends PollBackend {
  slots(pins: Pins): Promise<Slot[]>;
  disconnect(): void | Promise<void>;
}

type Interruption = "intake" | "witness" | "assembled";

export async function replayGuardedRivals(
  backend: string,
  root: string,
  connect: (folder: string) => Primary,
): Promise<void> {
  for (const first of ["a", "b"] as const)
    for (const cut of ["intake", "witness", "assembled"] as const) {
      const folder = mkdtempSync(join(root, "guarded-"));
      await replay(folder, () => connect(folder), first, cut);
      console.log(backend, "guarded", first, "interrupted after", cut, "checked on restart.");
    }
}

async function replay(folder: string, connect: () => Primary, first: "a" | "b", cut: Interruption) {
  const intake = createCheckpointSigner();
  const witness = createCheckpointSigner();
  const voting = createTestSigner("record").publicKey;
  const canvass = createTestSigner("record").publicKey;
  const fields = revisionInputs(
    Buffer.concat([intake.publicKey, witness.publicKey, voting, canvass]),
  );
  const origin = "log.example/lock";
  const name = "witness.example/review";
  const signedAt = 1800000009;
  const opening = await signWithCheckpointPorts({
    mode: "test",
    origin,
    text: item(fields, 35),
    intake: { signer: intake, signedAt },
    witnesses: [{ signer: witness, name, signedAt }],
  });
  const { pins, initial, oldTracker, a, b } = revisionPackets(fields, Buffer.from(opening));
  const head = await verifyHead(pins, initial);
  assert.equal(head.size, 9);
  // Lean validates both signed packets against H9. Only the first one
  // will ever get a checkpoint signature in this election.
  const [left, right] = await Promise.all([
    propose(pins, initial, a.submission),
    propose(pins, initial, b.submission),
  ]);
  for (const [candidate, ballot, index] of [
    [left, a, 6],
    [right, b, 31],
  ] as const) {
    assert.equal(candidate.revision, 2);
    assert.equal(candidate.position, head.size);
    assert.equal(candidate.root, head.root);
    assert.equal(candidate.tracker, ballot.tracker);
    assert.deepEqual(candidate.checkpoint, item(fields, index));
  }
  assert.notEqual(left.tracker, right.tracker);
  assert(!left.checkpoint.equals(right.checkpoint));
  const chosen = first === "a" ? a : b;
  const rival = first === "a" ? b : a;
  const expected = first === "a" ? left : right;
  const calls: string[] = [];
  let samples = 0;
  let note: Buffer | undefined;
  function key(role: "intake" | "witness") {
    const owner = role === "intake" ? intake : witness;
    return {
      publicKey: owner.publicKey,
      async sign(message: Uint8Array) {
        calls.push(role);
        assert.equal(calls.length, role === "intake" ? 1 : 2);
        const signature = await owner.sign(message);
        if (role === cut) throw Error("lost-key-reply");
        return signature;
      },
    };
  }
  const keys = {
    origin,
    name,
    intake: key("intake"),
    witness: key("witness"),
    now() {
      assert.equal(++samples, 1);
      return signedAt + 1;
    },
  };
  async function session(
    restart: boolean,
    use: (poll: Awaited<ReturnType<typeof openPollRecording>>) => Promise<void>,
  ) {
    const backend = connect();
    try {
      const poll = await openPollRecording(
        folder,
        pins,
        initial,
        backend,
        restart,
        hash("sha256", voting),
        hash("sha256", canvass),
        keys,
      );
      try {
        await use(poll);
      } finally {
        poll.close();
      }
    } finally {
      await backend.disconnect();
    }
  }

  // Independent connections inspect committed state while all poll
  // handles are closed, even when startup refuses to return a writer.
  const reservation = {
    position: head.size,
    payload: chosen.submission,
    credential: Buffer.alloc(0),
  };
  async function inspect(history: Buffer, savedNote: Buffer | null) {
    const observer = connect();
    try {
      const rows = await observer.slots(pins);
      assert.equal(rows.length, 1);
      const row = item(rows, 0);
      assert.equal(row.position, head.size);
      assert(chosen.submission.equals(row.payload));
      assert.equal(row.credential.byteLength, 0);
      if (savedNote === null) assert.equal(row.note, null);
      else assert(row.note && savedNote.equals(row.note));
    } finally {
      await observer.disconnect();
    }
    const prefix = await openPrefix(join(folder, "prefix.sqlite"), pins);
    try {
      const retained = await prefix.read();
      assert.deepEqual(retained.history, history);
      const ballots = [[7, 1, oldTracker]];
      if (savedNote) ballots.push([9, 2, chosen.tracker]);
      assert.deepEqual(visible(pins, retained), ballots);
    } finally {
      prefix.close();
    }
    const authority = openSqliteCustody(join(folder, "reservation.sqlite"), pins);
    try {
      return authority.snapshot();
    } finally {
      authority.close();
    }
  }
  const busy = { message: "recording-pending" };
  await session(false, async (poll) => {
    await assert.rejects(
      poll.store.record(head, chosen.submission, async (text) => {
        assert.deepEqual(text, expected.checkpoint);
        // The reservation is durable but no key has been dispatched.
        // Another supervisor opening this same election must see H9 and
        // reject the competing ballot without starting a signing round.
        await session(true, async (other) => {
          assert.deepEqual(await other.store.head(), { ...head, history: initial });
          await assert.rejects(other.store.record(head, rival.submission, other.witness), busy);
          assert.deepEqual(calls, []);
          assert.equal(samples, 0);
        });
        note = Buffer.from(await poll.witness(text));
        throw Error("lost-assembled-note");
      }),
      { message: cut === "assembled" ? "lost-assembled-note" : "lost-key-reply" },
    );
    await assert.rejects(poll.store.record(head, rival.submission, poll.witness), busy);
    assert.deepEqual(await poll.store.head(), { ...head, history: initial });
  });
  const pending = await inspect(initial, null);
  assert.deepEqual(pending.pending, reservation);
  assert.deepEqual(pending.head, head);
  assert.equal(pending.winner, null);
  assert.equal(pending.signer?.revision, cut === "intake" ? 2 : cut === "witness" ? 4 : 5);

  if (cut !== "assembled") {
    assert.equal(note, undefined);
    for (let i = 0; i < 2; i++) {
      await assert.rejects(
        session(true, async () => assert.fail("uncertain key grant reopened")),
        { message: "witness-signer-unresolved" },
      );
      assert.deepEqual(await inspect(initial, null), pending);
    }
  } else {
    assert(note);
    const receipt = await checkRecording(pins, initial, chosen.submission, note);
    await session(true, async (poll) => {
      await assert.rejects(poll.store.record(head, rival.submission, poll.witness), busy);
      assert.deepEqual(await poll.store.resume(poll.witness), receipt);
    });
    const settled = await inspect(receipt.history, note);
    assert.equal(settled.pending, null);
    assert.equal(settled.signer, null);
    assert.deepEqual(settled.winner?.note, note);
    assert.equal(settled.serial, pending.serial + 1);
    await session(true, async (poll) => {
      assert.deepEqual(await poll.store.record(head, chosen.submission, poll.witness), receipt);
      await assert.rejects(poll.store.record(head, rival.submission, poll.witness), {
        message: "stale-head",
      });
      await assert.rejects(
        poll.store.record(await poll.store.head(), rival.submission, poll.witness),
        { message: "ballot.revision" },
      );
      assert.equal(await poll.store.resume(poll.witness), undefined);
    });
    assert.deepEqual(await inspect(receipt.history, note), settled);
  }
  assert.equal(samples, 1);
  assert.deepEqual(calls, cut === "intake" ? ["intake"] : ["intake", "witness"]);
}
