// Exercise the supervisor's real file layout. Only move stopped databases,
// after the final SQLite handles have closed and checkpointed their WALs.
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openPollRecording } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { scheduledElection } from "./recording-window.ts";

const {
  pins,
  history,
  operators,
  reissue,
  replacement,
  votingKeyDigest,
  canvassKeyDigest,
  checkpointKeys,
} = await scheduledElection();
const key = replacement.credential;
const folder = mkdtempSync(join(tmpdir(), "sv-poll-recording-"));
const primary = join(folder, "primary.sqlite");
const reservation = join(folder, "reservation.sqlite");
const ledger = join(folder, "close.sqlite");
const mismatch = { message: "custody-mismatch" };
let now = 150;
const backend = sqlitePollBackend(primary, () => now);
const open = (restart = true, keys = checkpointKeys) =>
  openPollRecording(
    folder,
    pins,
    history,
    backend,
    restart,
    votingKeyDigest,
    canvassKeyDigest,
    keys,
  );

function unexpected(): never {
  assert.fail("unexpected signature request");
}
const blocked = { voting: unexpected, canvass: unexpected, count: unexpected };

// A fresh, valid journal for the same election and writer cannot take the
// place of a missing one. The failed restart must not create a replacement.
async function substitute(path: string, create: () => void) {
  renameSync(path, path + ".saved");
  await assert.rejects(open(), { code: "ENOENT" });
  assert(!existsSync(path));
  create();
  await assert.rejects(open(), mismatch);
  renameSync(path + ".saved", path);
}

async function refuseRollback(path: string) {
  renameSync(path, path + ".current");
  renameSync(path + ".earlier", path);
  await assert.rejects(open(), mismatch);
  renameSync(path + ".current", path);
}

function boundary(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      ...db
        .prepare(
          "SELECT high, (SELECT count(*) FROM slots WHERE note IS NULL) AS pending FROM election",
        )
        .get(),
    };
  } finally {
    db.close();
  }
}

async function recoverReplacement() {
  const fresh = await open(false);
  const initial = await fresh.store.head();
  try {
    await assert.rejects(fresh.finish(initial, blocked), /stale-head/);
    assert(!existsSync(ledger));
    // Persist the same second as the later reservation, with no slot yet.
    await assert.rejects(fresh.store.freeze(initial), /still-open/);
  } finally {
    fresh.close();
  }
  await substitute(reservation, () => {
    openSqliteCustody(reservation, pins, { writer: backend.writer, head: initial }).close();
  });
  for (const path of [primary, reservation]) copyFileSync(path, path + ".earlier");
  let interrupted: Buffer | undefined;
  const pending = await open();
  try {
    await assert.rejects(
      pending.store.reissue(initial, reissue, key, async (note) => {
        interrupted = Buffer.from(note);
        throw Error("witness-offline");
      }),
      /witness-offline/,
    );
    assert.deepEqual(await pending.store.head(), initial);
  } finally {
    pending.close();
  }

  assert.deepEqual(boundary(primary), { high: now, pending: 1 });
  assert.deepEqual(boundary(primary + ".earlier"), { high: now, pending: 0 });
  await refuseRollback(primary);
  await refuseRollback(reservation);

  let replies = 0;
  const resumed = await open();
  try {
    const recovered = await resumed.store.recoverPoll(history, reissue, key, async (note) => {
      replies++;
      assert.deepEqual(note, interrupted);
      return operators.witness(note);
    });
    assert.equal(replies, 1);
    assert.equal(recovered.frozen, false);
    assert.deepEqual(recovered.replacement?.before, initial);
    assert.deepEqual(
      recovered.replacement?.result,
      await resumed.store.reissue(initial, reissue, key, unexpected),
    );
    assert.equal(recovered.head.size, initial.size + 1);
    return recovered;
  } finally {
    resumed.close();
  }
}

try {
  const recovered = await recoverReplacement();
  const { head } = recovered;
  now = 200;
  const closing = await open(true, {
    ...checkpointKeys,
    now() {
      throw Error("clock-offline");
    },
  });
  try {
    assert.deepEqual(await closing.store.recoverPoll(history, reissue, key, unexpected), recovered);
    await closing.store.freeze(head);
    await assert.rejects(
      closing.finish(head, {
        ...blocked,
        voting: operators.voting,
        canvass: operators.canvass,
      }),
      /clock-offline/,
    );
  } finally {
    closing.close();
  }
  await substitute(ledger, () => {
    const authority = openSqliteCustody(reservation, pins);
    try {
      openSqliteCloseCustody(ledger, pins, authority, true).close();
    } finally {
      authority.close();
    }
  });

  for (const role of ["voting", "canvass", "close-witness"]) {
    const signing = [
      join(folder, role + "-signer.sqlite"),
      join(folder, role + "-checkpoint.sqlite"),
    ] as const;
    for (const missing of [[signing[0]], [signing[1]], signing]) {
      for (const path of missing) renameSync(path, path + ".missing");
      await assert.rejects(open(), { code: "ENOENT" });
      for (const path of missing) {
        assert(!existsSync(path));
        renameSync(path + ".missing", path);
      }
    }
  }
  for (const [first, second] of [
    [canvassKeyDigest, canvassKeyDigest],
    [votingKeyDigest, votingKeyDigest],
  ] as const)
    await assert.rejects(
      openPollRecording(folder, pins, history, backend, true, first, second, checkpointKeys),
      {
        message: "row.signature",
      },
    );
  for (const path of [primary, ledger]) copyFileSync(path, path + ".earlier");
  const restart = await open();
  let outcome;
  try {
    assert.deepEqual(await restart.store.recoverPoll(history, reissue, key, unexpected), {
      ...recovered,
      frozen: true,
    });
    assert(recovered.replacement);
    await assert.rejects(
      restart.store.reissue(recovered.replacement.before, reissue, key, unexpected),
      /recording-frozen/,
    );
    outcome = await restart.finish(head, {
      ...operators,
      voting: unexpected,
      canvass: unexpected,
    });
    assert(outcome.closed.length && outcome.tally.length);
  } finally {
    restart.close();
  }
  // Both backups have the right journal IDs and frozen head. Restoring
  // either alone would lose already acknowledged close stages.
  await refuseRollback(primary);
  await refuseRollback(ledger);
  const disabled = {
    ...checkpointKeys,
    now: unexpected,
    intake: { publicKey: checkpointKeys.intake.publicKey, sign: unexpected },
    witness: { publicKey: checkpointKeys.witness.publicKey, sign: unexpected },
  };
  for (const changed of [
    { ...disabled, origin: "log.example/other" },
    { ...disabled, name: "witness.example/other" },
    { ...disabled, intake: disabled.witness, witness: disabled.intake },
  ])
    await assert.rejects(open(true, changed), { message: "witness-signer-mismatch" });
  const replay = await open(true, disabled);
  try {
    assert.deepEqual(await replay.finish(head, blocked), outcome);
  } finally {
    replay.close();
  }
  console.log(
    "Supervised SQLite poll recovered its reserved replacement and interrupted close, refusing stale or substituted stores.",
  );
} finally {
  rmSync(folder, { recursive: true, force: true });
}
