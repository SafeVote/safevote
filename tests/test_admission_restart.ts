// Both checkpoint keys and the recorder have saved their replies, but
// SQLite loses the transaction that would have completed the reserved slot.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkAdmissionSigner } from "../remote/format2/admission-signer.ts";
import { openPrefix } from "../remote/format2/prefix.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openPollRecording } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

const { pins, history, reissue, replacement, checkpointKeys, votingKeyDigest, canvassKeyDigest } =
  await scheduledElection();
const folder = mkdtempSync(join(tmpdir(), "sv-admission-restart-"));
const primary = join(folder, "primary.sqlite");
const journal = join(folder, "reservation.sqlite");
const disabled = {
  ...checkpointKeys,
  now: unexpected,
  intake: { publicKey: checkpointKeys.intake.publicKey, sign: unexpected },
  witness: { publicKey: checkpointKeys.witness.publicKey, sign: unexpected },
};
function open(
  restart: boolean,
  keys: typeof checkpointKeys = disabled,
  now: () => number = unexpected,
  directory = folder,
) {
  return openPollRecording(
    directory,
    pins,
    history,
    sqlitePollBackend(join(directory, "primary.sqlite"), now),
    restart,
    votingKeyDigest,
    canvassKeyDigest,
    keys,
  );
}

// A genuine extension on a second connection also changes data_version.
// Its new tip cannot authorize another key for the old reservation.
async function changedHistory(after: Buffer) {
  const directory = mkdtempSync(join(folder, "ahead-"));
  const active = await open(
    false,
    {
      ...checkpointKeys,
      intake: {
        publicKey: checkpointKeys.intake.publicKey,
        async sign(message) {
          const signature = await checkpointKeys.intake.sign(message);
          const other = await openPrefix(join(directory, "prefix.sqlite"), pins);
          try {
            await other.retain(after);
          } finally {
            other.close();
          }
          return signature;
        },
      },
      witness: disabled.witness,
    },
    () => 199,
    directory,
  );
  try {
    const initial = await active.store.head();
    await assert.rejects(
      active.store.reissue(initial, reissue, replacement.credential, active.witness),
      { message: "stale-prefix" },
    );
  } finally {
    active.close();
  }
  const stopped = openSqliteCustody(join(directory, "reservation.sqlite"), pins);
  try {
    const state = stopped.snapshot();
    assert.equal(state.signer?.revision, 2);
    assert.equal(state.winner, null);
  } finally {
    stopped.close();
  }
}

try {
  let now = 199;
  const calls: string[] = [];
  const track = (role: "intake" | "witness") => ({
    publicKey: checkpointKeys[role].publicKey,
    async sign(message: Uint8Array) {
      const signature = await checkpointKeys[role].sign(message);
      calls.push(role);
      // The other handle commits the cutoff even on refusal. Its clock
      // write invalidates the first handle's cached SQLite data_version.
      now++;
      await assert.rejects(observer.store.freeze(head), { message: "recording-pending" });
      assert.equal(db.prepare("SELECT high FROM election").get()?.["high"], now);
      return signature;
    },
  });
  const first = await open(
    false,
    {
      ...checkpointKeys,
      intake: track("intake"),
      witness: track("witness"),
    },
    () => now,
  );
  const head = await first.store.head();
  const observer = await open(true, disabled, () => now);
  const db = new DatabaseSync(primary);
  try {
    // Fail only at COMMIT, after the real supervisor chose a verified note.
    db.exec(`
      CREATE TABLE fault(id INTEGER REFERENCES election(id) DEFERRABLE INITIALLY DEFERRED);
      CREATE TRIGGER reject_commit AFTER UPDATE OF note ON slots BEGIN
        INSERT INTO fault VALUES(2);
      END;
    `);
    await assert.rejects(
      first.store.reissue(head, reissue, replacement.credential, first.witness),
      /FOREIGN KEY constraint failed/,
    );
    assert.deepEqual(calls, ["intake", "witness"]);
    db.exec("DROP TRIGGER reject_commit; DROP TABLE fault");
    assert.deepEqual(await first.store.head(), head);
  } finally {
    db.close();
    observer.close();
    first.close();
  }

  const authority = openSqliteCustody(journal, pins);
  const prefix = await openPrefix(join(folder, "prefix.sqlite"), pins);
  const prior = authority.snapshot();
  const { winner } = prior;
  try {
    assert(prior.pending && winner);
    assert.equal(prior.signer?.revision, 5);
    assert.deepEqual((await prefix.read()).history, history);
    // The signatures and note remain genuine. Change only the claimed
    // resulting packet digest on the authority port, leaving disk untouched.
    const changed = {
      ...authority,
      snapshot() {
        const state = authority.snapshot();
        assert(state.winner);
        state.winner.historyDigest = hash("sha256", history);
        return state;
      },
    };
    await assert.rejects(
      checkAdmissionSigner(folder, pins, prior.writer, changed, prefix, disabled),
      { message: "witness-signer-mismatch" },
    );
    assert.deepEqual(authority.snapshot(), prior);
  } finally {
    prefix.close();
    authority.close();
  }

  // Reopen all original files. Neither a wall-clock sample, a signing key
  // nor even the assembled-note callback may be needed to finish this slot.
  const restored = await open(true);
  try {
    const recovered = await restored.store.recoverPoll(
      history,
      reissue,
      replacement.credential,
      unexpected,
    );
    assert(recovered.replacement);
    assert.deepEqual(recovered.replacement.before.history, history);
    assert.equal(hash("sha256", recovered.head.history), winner.historyDigest);
    assert.equal(recovered.head.root, winner.head.root);
    assert.equal(recovered.head.size, winner.head.size);
    assert.equal(await restored.store.resume(unexpected), undefined);
    await changedHistory(recovered.head.history);
  } finally {
    restored.close();
  }
  const acknowledged = openSqliteCustody(journal, pins);
  try {
    assert.deepEqual(acknowledged.snapshot(), {
      ...prior,
      head: winner.head,
      pending: null,
      signer: null,
      serial: prior.serial + 1,
    });
  } finally {
    acknowledged.close();
  }
  console.log("A rolled-back admission recovered its verified note without clock or key access.");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
