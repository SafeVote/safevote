// Only the disposable cluster from deploy/test-postgres.sh. The signing
// checkpoint can commit before either the close ledger or PostgreSQL.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import { openCountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
import { frame, verifyHead } from "../../remote/format2/recording.ts";
import { openPollRecording } from "../../scripts/dev/poll-recording.ts";
import { fieldsOf, parse } from "../../tests/helpers.ts";
import { setupTestElection } from "../../tests/setup-election.ts";
import { grantFormat2 } from "./format2.ts";
import { connectPollStore } from "./poll-store.ts";
import { connect, install, socket } from "./transfer-fixture.ts";

const owner = connect("sv_owner");
const writer = "sv_poll";
Object.assign(process.env, {
  SV_POLL_SOCKET: socket,
  SV_POLL_DATABASE: "postgres",
  SV_POLL_USER: writer,
});
const { pins, history, operators, votingKeyDigest } = await setupTestElection();
const head = await verifyHead(pins, history);
const prefix = join(socket, "prefix.sqlite");
const ledger = join(socket, "close.sqlite");
let calls = 0;

function checkpoint() {
  const saved = openCountSignerCheckpoint(join(socket, "voting-checkpoint.sqlite"));
  try {
    const anchor = saved.snapshot();
    assert.equal(anchor?.revision, 2);
    return anchor;
  } finally {
    saved.close();
  }
}

async function interrupt() {
  const backend = await connectPollStore();
  let winner: Buffer | undefined;
  try {
    const poll = await openPollRecording(socket, pins, history, backend, false, votingKeyDigest);
    try {
      await poll.store.freeze(head);
      await assert.rejects(
        poll.finish(head, {
          ...operators,
          async voting(statement) {
            assert.equal(++calls, 1);
            // The voting intent already exists. Abort only the next UPDATE,
            // after the signer itself has durably verified and saved its row.
            const db = new DatabaseSync(ledger);
            try {
              db.exec(`CREATE TRIGGER interrupt AFTER UPDATE ON close_custody
              WHEN OLD.serial=4 AND NEW.serial=5 AND NEW.voting_response IS NOT NULL
              BEGIN SELECT RAISE(ABORT,'interrupted-voting-retain'); END`);
            } finally {
              db.close();
            }
            const row = await operators.voting(statement);
            winner = Buffer.concat([frame(row.entry), frame(row.body)]);
            return row;
          },
        }),
        /interrupted-voting-retain/,
      );
    } finally {
      poll.close();
    }
    assert(winner);
    const db = new DatabaseSync(ledger);
    try {
      assert(
        db
          .prepare(
            "SELECT 1 FROM close_custody WHERE serial=4 AND voting_response IS NULL AND voting_ack=0",
          )
          .get(),
      );
      db.exec("DROP TRIGGER interrupt");
    } finally {
      db.close();
    }
    assert.deepEqual((await owner.query("SELECT stage FROM sv_format2.journal")).rows, [
      { stage: "freeze" },
    ]);
    await assert.rejects(backend.replay(pins, prefix), /journal-incomplete/);
    return { winner, anchor: checkpoint() };
  } finally {
    await backend.close();
  }
}

try {
  await install(owner);
  await owner.query("CREATE ROLE sv_poll LOGIN");
  await grantFormat2(owner, writer, "guarded");
  const { winner, anchor } = await interrupt();

  // Reconnect with the same approved login and no voting key operation.
  const backend = await connectPollStore();
  try {
    const poll = await openPollRecording(socket, pins, history, backend, true, votingKeyDigest);
    const outcome = await poll
      .finish(head, {
        ...operators,
        voting() {
          calls++;
          throw Error("voting-key-offline");
        },
      })
      .finally(() => poll.close());
    assert.equal(calls, 1);
    assert.deepEqual(checkpoint(), anchor);
    assert.deepEqual(
      (await owner.query("SELECT response FROM sv_format2.journal WHERE stage='voting'")).rows,
      [{ response: winner }],
    );
    const verified = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-tally", "test", pins.definition, pins.election],
      outcome.tally,
      1024 * 1024,
    );
    assert.equal(verified.status, 0, verified.stdout.toString());
    assert.equal(fieldsOf(parse(verified.stdout.toString()))["counted"], 0);
    assert.deepEqual(await backend.replay(pins, prefix), outcome.tally);
  } finally {
    await backend.close();
  }
  console.log(
    "PostgreSQL resumed a retained voting signature without the key and replayed the verified tally.",
  );
} finally {
  await owner.end();
}
