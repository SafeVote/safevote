// Only the disposable cluster from deploy/test-postgres.sh. Interrupt each
// close signature after the signer has committed but before the ledger and
// PostgreSQL can retain it. The second interruption depends on exact recovery
// of the first signed row.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import { openCountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
import { frame, verifyHead } from "../../remote/format2/recording.ts";
import { openPollRecording, type PollBackend } from "../../scripts/dev/poll-recording.ts";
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
const { pins, history, operators, votingKeyDigest, canvassKeyDigest } = await setupTestElection();
const head = await verifyHead(pins, history);
const prefix = join(socket, "prefix.sqlite");
const ledger = join(socket, "close.sqlite");
type Stage = "voting" | "canvass";
const calls = { voting: 0, canvass: 0 };

function disabled(): never {
  assert.fail("unexpected signature request");
}

function open(backend: PollBackend, restart: boolean) {
  return openPollRecording(
    socket,
    pins,
    history,
    backend,
    restart,
    votingKeyDigest,
    canvassKeyDigest,
  );
}

function checkpoint(stage: Stage) {
  const saved = openCountSignerCheckpoint(join(socket, stage + "-checkpoint.sqlite"));
  try {
    const anchor = saved.snapshot();
    assert(anchor);
    assert.equal(anchor.revision, 2);
    return anchor;
  } finally {
    saved.close();
  }
}

async function interrupt(stage: Stage) {
  const first = stage === "voting";
  const intent = first ? 4 : 7;
  const backend = await connectPollStore();
  let winner: Buffer | undefined;
  try {
    const poll = await open(backend, !first);
    try {
      if (first) await poll.store.freeze(head);
      async function issue(statement: Buffer) {
        assert.equal(++calls[stage], 1);
        // The intent already exists. Abort only the next UPDATE after
        // the signer has verified and saved its row on separate storage.
        const db = new DatabaseSync(ledger);
        try {
          db.exec(`CREATE TRIGGER interrupt AFTER UPDATE ON close_custody
            WHEN OLD.serial=${intent} AND NEW.serial=${intent + 1} AND NEW.${stage}_response IS NOT NULL
            BEGIN SELECT RAISE(ABORT,'interrupted-retain'); END`);
        } finally {
          db.close();
        }
        const row = await operators[stage](statement);
        winner = Buffer.concat([frame(row.entry), frame(row.body)]);
        return row;
      }
      await assert.rejects(
        poll.finish(head, {
          voting: first ? issue : disabled,
          canvass: first ? disabled : issue,
          count: disabled,
          witness: disabled,
        }),
        /interrupted-retain/,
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
            `SELECT 1 FROM close_custody WHERE serial=${intent}
            AND ${stage}_response IS NULL AND ${stage}_ack=0 AND ${first ? "freeze" : "voting"}_ack=1`,
          )
          .get(),
      );
      db.exec("DROP TRIGGER interrupt");
    } finally {
      db.close();
    }
    const stages = await owner.query("SELECT stage FROM sv_format2.journal ORDER BY stage");
    assert.deepEqual(
      stages.rows,
      first ? [{ stage: "freeze" }] : [{ stage: "freeze" }, { stage: "voting" }],
    );
    await assert.rejects(backend.replay(pins, prefix), /journal-incomplete/);
    return { winner, anchor: checkpoint(stage) };
  } finally {
    await backend.close();
  }
}

try {
  await install(owner);
  await owner.query("CREATE ROLE sv_poll LOGIN");
  await grantFormat2(owner, writer, "guarded");
  const voting = await interrupt("voting");
  const canvass = await interrupt("canvass");
  assert.deepEqual(checkpoint("voting"), voting.anchor);
  assert.notEqual(voting.anchor.identity, canvass.anchor.identity);

  // Reconnect with the original login and neither close signing key.
  const backend = await connectPollStore();
  try {
    const poll = await open(backend, true);
    const outcome = await poll
      .finish(head, { ...operators, voting: disabled, canvass: disabled })
      .finally(() => poll.close());
    assert.deepEqual(calls, { voting: 1, canvass: 1 });
    assert.deepEqual(checkpoint("voting"), voting.anchor);
    assert.deepEqual(checkpoint("canvass"), canvass.anchor);
    const signed = await owner.query(
      "SELECT stage,response FROM sv_format2.journal WHERE stage IN ('voting','canvass') ORDER BY stage",
    );
    assert.deepEqual(signed.rows, [
      { stage: "canvass", response: canvass.winner },
      { stage: "voting", response: voting.winner },
    ]);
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
    "PostgreSQL reused both retained close signatures without new key operations and replayed the verified tally.",
  );
} finally {
  await owner.end();
}
