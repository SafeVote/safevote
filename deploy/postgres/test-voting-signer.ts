// Only the disposable cluster from deploy/test-postgres.sh. Interrupt each
// signed close row and checkpoint after the signer has committed but before
// the ledger and PostgreSQL can retain it. Each restart must recover every
// earlier winner without asking the corresponding keys to sign again.
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runPublicVerifier } from "../../clients/typescript/public-input.ts";
import { closeStages } from "../../remote/format2/close-custody.ts";
import { openCountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
import { closeContext } from "../../remote/format2/finalize.ts";
import { frame, verifyHead } from "../../remote/format2/recording.ts";
import { openPollRecording, type PollBackend } from "../../scripts/dev/poll-recording.ts";
import { freshHistory } from "../../tests/fresh-recording.ts";
import { fieldsOf, item, parse } from "../../tests/helpers.ts";
import { printNote, readNote, signedMessage } from "../../tests/reference/log.ts";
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
const { pins, history, operators, votingKeyDigest, canvassKeyDigest, checkpointKeys } =
  await setupTestElection();
const head = await verifyHead(pins, history);
const roster = readNote((await freshHistory(pins, history)).rules.note).lines;
assert.deepEqual(
  roster.map((line) => line.name),
  [checkpointKeys.origin, checkpointKeys.name],
);
const prefix = join(socket, "prefix.sqlite");
const ledger = join(socket, "close.sqlite");
type Stage = "voting" | "canvass" | "close-witness" | "count-witness";
const calls = { voting: 0, canvass: 0, count: 0, intake: 0, witness: 0 };

function disabled(): never {
  assert.fail("unexpected signature request");
}

function open(backend: PollBackend, restart: boolean, keys: typeof checkpointKeys) {
  return openPollRecording(
    socket,
    pins,
    history,
    backend,
    restart,
    votingKeyDigest,
    canvassKeyDigest,
    keys,
  );
}

function checkpoint(stage: Stage) {
  const saved = openCountSignerCheckpoint(join(socket, stage + "-checkpoint.sqlite"));
  try {
    const anchor = saved.snapshot();
    assert(anchor);
    assert.equal(anchor.revision, stage.endsWith("-witness") ? 5 : 2);
    return anchor;
  } finally {
    saved.close();
  }
}

async function interrupt(stage: Stage) {
  const first = stage === "voting";
  const index = closeStages.indexOf(stage);
  const intent = 3 * index + 1;
  const column = stage.replace("-", "_");
  const previous = item(closeStages, index - 1).replace("-", "_");
  const backend = await connectPollStore();
  let winner: Buffer | undefined;
  // Each restart sees a later clock. The note must retain its first time and
  // both original signatures, even when that time is no longer available.
  const signedAt = 1800000000 + index;
  const parts: { message: Buffer; signature: Buffer }[] = [];
  function onSigning() {
    const db = new DatabaseSync(ledger);
    try {
      db.exec(`CREATE TRIGGER interrupt AFTER UPDATE ON close_custody
        WHEN OLD.serial=${intent} AND NEW.serial=${intent + 1} AND NEW.${column}_response IS NOT NULL
        BEGIN SELECT RAISE(ABORT,'interrupted-retain'); END`);
    } finally {
      db.close();
    }
  }
  function port(role: "intake" | "witness") {
    const key = checkpointKeys[role];
    return {
      publicKey: key.publicKey,
      async sign(message: Uint8Array) {
        assert(stage === "close-witness" || stage === "count-witness");
        assert.equal(++calls[role], stage === "close-witness" ? 1 : 2);
        assert.equal(parts.length, role === "intake" ? 0 : 1);
        if (role === "witness") onSigning();
        const signature = await key.sign(message);
        parts.push({ message: Buffer.from(message), signature: Buffer.from(signature) });
        return signature;
      },
    };
  }
  try {
    const poll = await open(backend, !first, {
      ...checkpointKeys,
      now: () => signedAt,
      intake: port("intake"),
      witness: port("witness"),
    });
    try {
      if (first) await poll.store.freeze(head);
      async function issue(statement: Buffer) {
        assert(stage === "voting" || stage === "canvass");
        assert.equal(++calls[stage], 1);
        onSigning();
        const row = await operators[stage](statement);
        winner = Buffer.concat([frame(row.entry), frame(row.body)]);
        return row;
      }
      await assert.rejects(
        poll.finish(head, {
          voting: first ? issue : disabled,
          canvass: stage === "canvass" ? issue : disabled,
          count(statement) {
            assert.equal(stage, "count-witness");
            assert.equal(++calls.count, 1);
            return operators.count(statement);
          },
        }),
        /interrupted-retain/,
      );
    } finally {
      poll.close();
    }
    const db = new DatabaseSync(ledger);
    try {
      const request = db
        .prepare(`SELECT ${column}_request AS request FROM close_custody
        WHERE serial=${intent} AND ${column}_response IS NULL AND ${column}_ack=0
        AND ${previous}_ack=1`)
        .get()?.["request"];
      assert(request instanceof Uint8Array);
      if (stage === "close-witness" || stage === "count-witness") {
        // Rebuild the exact note independently from the intent text, the
        // enrolled key IDs and the bytes returned by the two original keys.
        const context = closeContext(pins, head, "rehearsal");
        const label = frame(Buffer.from(stage));
        const text = new Uint8Array(request.subarray(context.length + label.length + 4));
        assert.deepEqual(Buffer.from(request), Buffer.concat([context, label, frame(text)]));
        const stamp = Buffer.alloc(8);
        stamp.writeBigUInt64BE(BigInt(signedAt));
        const lines = roster.map(({ name, id }, i) => {
          const { message, signature } = item(parts, i);
          assert.deepEqual(message, Buffer.from(signedMessage("subtree/v1", name, signedAt, text)));
          return { name, id, signature: new Uint8Array(Buffer.concat([stamp, signature])) };
        });
        winner = Buffer.from(printNote({ text, lines }));
      }
      db.exec("DROP TRIGGER interrupt");
    } finally {
      db.close();
    }
    assert(winner);
    const stages = await owner.query("SELECT stage FROM sv_format2.journal ORDER BY stage");
    assert.deepEqual(
      stages.rows,
      closeStages
        .slice(0, index)
        .toSorted()
        .map((name) => ({ stage: name })),
    );
    await assert.rejects(backend.replay(pins, prefix), /journal-incomplete/);
    return { stage, winner, anchor: checkpoint(stage) };
  } finally {
    await backend.close();
  }
}

try {
  await install(owner);
  await owner.query("CREATE ROLE sv_poll LOGIN");
  await grantFormat2(owner, writer, "guarded");
  const saved = [
    await interrupt("voting"),
    await interrupt("canvass"),
    await interrupt("close-witness"),
    await interrupt("count-witness"),
  ];
  assert.equal(new Set(saved.map(({ anchor }) => anchor.identity)).size, saved.length);

  // Reconnect with the original login and every signing operation disabled.
  const backend = await connectPollStore();
  try {
    const poll = await open(backend, true, {
      ...checkpointKeys,
      now: () => 1800000100,
      intake: { publicKey: checkpointKeys.intake.publicKey, sign: disabled },
      witness: { publicKey: checkpointKeys.witness.publicKey, sign: disabled },
    });
    const outcome = await poll
      .finish(head, { voting: disabled, canvass: disabled, count: disabled })
      .finally(() => poll.close());
    assert.deepEqual(calls, { voting: 1, canvass: 1, count: 1, intake: 2, witness: 2 });
    for (const { stage, winner, anchor } of saved) {
      assert.deepEqual(checkpoint(stage), anchor);
      const signed = await owner.query("SELECT response FROM sv_format2.journal WHERE stage=$1", [
        stage,
      ]);
      assert.deepEqual(signed.rows, [{ response: winner }]);
      if (stage.endsWith("-witness")) assert(outcome.tally.includes(winner));
    }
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
    "PostgreSQL recovered both close signatures and both timed notes without signing again, then replayed the verified tally.",
  );
} finally {
  await owner.end();
}
