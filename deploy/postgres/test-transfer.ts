// Run only via deploy/test-postgres.sh. Both writers connect directly to the
// same primary. The independently retained history stays with the supervisor.
import assert from "node:assert/strict";
import { join } from "node:path";
import type { Pool } from "pg";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { setupTestElection } from "../../tests/setup-election.ts";
import { openPostgresRecordingStore as open } from "./format2.ts";
import { replayPoll } from "./ordinary-replay-fixture.ts";
import { transferWriter } from "./transfer.ts";
import {
  ballotNote,
  before,
  body,
  changedEvidence,
  connect,
  evidence,
  install,
  key,
  pins,
  reissueNote,
  signed,
  socket,
  submission,
  unexpected,
} from "./transfer-fixture.ts";

const source = "sv_source";
const destination = "sv_destination";
const owner = connect("sv_owner");
const original = connect(source);
const next = connect(destination);

async function pendingTransfer() {
  const prefix = await openPrefix(join(socket, "pending.sqlite"), pins, before);
  const old = withRetention(await open(original, pins, before), pins, prefix);
  try {
    const initial = await old.head();
    const change = await old.reissue(initial, body, key, signed(reissueNote));
    const prior = await old.head();
    assert.deepEqual(prior, { size: 12, root: change.root, history: evidence });
    assert.deepEqual(await prefix.state(), { ...prior, frozen: false });

    // Pause after committing the reservation. The old signer returns a valid
    // note after transfer, but the old connection must no longer complete it.
    const requested = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const sign = signed(ballotNote);
    const slow = old.record(prior, submission, async (text) => {
      const note = await sign(text);
      requested.resolve();
      await release.promise;
      return note;
    });
    try {
      await Promise.race([requested.promise, slow.then(() => assert.fail("missing signer"))]);
      const moved = await transferWriter(owner, pins, source, destination, prefix);
      assert.deepEqual(moved, { size: prior.size, root: prior.root });
    } finally {
      release.resolve();
      await slow.catch(() => {});
    }
    await assert.rejects(slow, /writer-retired/);
    assert.deepEqual(await prefix.read(), prior);
    const writer = withRetention(await open(next, pins), pins, prefix);
    try {
      assert.deepEqual(await writer.head(), prior);
      await assert.rejects(writer.freeze(prior), /recording-pending/);
      let calls = 0;
      const receipt = await writer.resume(async (text) => {
        calls++;
        return sign(text);
      });
      assert.equal(calls, 1);
      assert(receipt && "tracker" in receipt);
      assert.equal(receipt.position, prior.size);
      assert.deepEqual(receipt.history, changedEvidence);
      const final = { size: 13, root: receipt.root, history: changedEvidence };
      assert.deepEqual(await prefix.read(), final);
      assert.equal(await writer.resume(unexpected), undefined);
      assert.deepEqual(await writer.record(prior, submission, unexpected), receipt);
      assert.deepEqual(await writer.reissue(initial, body, key, unexpected), change);
      assert.deepEqual(await prefix.read(), final);
    } finally {
      writer.close();
    }
  } finally {
    old.close();
    prefix.close();
  }
}

async function journal(pool: Pool) {
  return (
    await pool.query<{ stage: string; request: Buffer; response: Buffer }>(
      "SELECT stage,request,response FROM sv_format2.journal ORDER BY stage",
    )
  ).rows;
}

function disabled(): never {
  throw Error("unexpected signing");
}

async function frozenTransfer() {
  // A different election under the same logins. Complete the real signed
  // close, move its journal, then reproduce the result without any signers.
  const { pins: context, history, operators } = await setupTestElection();
  const prefix = await openPrefix(join(socket, "frozen.sqlite"), context, history);
  const old = withRetention(await open(original, context, history), context, prefix);
  try {
    const head = await old.head();
    const result = await old.finalize(head, operators, "rehearsal");
    assert.deepEqual(await prefix.state(), { ...head, frozen: true });
    const prior = await journal(original);
    assert.deepEqual(
      prior.map((row) => row.stage),
      ["canvass", "close-witness", "count-witness", "counts", "freeze", "guardians", "voting"],
    );
    assert.deepEqual(await transferWriter(owner, context, source, destination, prefix), {
      size: head.size,
      root: head.root,
    });
    // Check the freeze before finalize() can create one on its own.
    assert.deepEqual((await next.query("SELECT size,root FROM sv_format2.frozen")).rows, [
      { size: head.size, root: head.root },
    ]);
    assert.deepEqual(await journal(original), []);
    assert.deepEqual(await journal(next), prior);
    const writer = withRetention(await open(next, context), context, prefix);
    try {
      const noKeys = { voting: disabled, canvass: disabled, count: disabled, witness: disabled };
      assert.deepEqual(await writer.finalize(head, noKeys, "rehearsal"), result);
      assert.deepEqual(await journal(next), prior);
      assert.deepEqual(await prefix.state(), { ...head, frozen: true });
    } finally {
      writer.close();
    }
    // A complete, signed journal must not bypass guarded custody if either
    // marker survives a mixed restore. Only the disposable owner changes it.
    assert.deepEqual(await replayPoll(next, context, history), result.tally);
    const scope = [destination, context.definition, context.election];
    await owner.query(
      `UPDATE sv_format2.frozen SET close_id=repeat('a',64),history_digest=encode(sha256($4),'hex')
       WHERE tenant=$1 AND definition=$2 AND code=$3`,
      [...scope, history],
    );
    await assert.rejects(replayPoll(next, context, history), /custody-unsupported/);
    await owner.query(
      "UPDATE sv_format2.election SET custody=repeat('b',64) WHERE tenant=$1 AND definition=$2 AND code=$3",
      scope,
    );
    await assert.rejects(replayPoll(next, context, history), /custody-unsupported/);
    await owner.query(
      "UPDATE sv_format2.frozen SET close_id=NULL,history_digest=NULL WHERE tenant=$1 AND definition=$2 AND code=$3",
      scope,
    );
    await assert.rejects(replayPoll(next, context, history), /custody-unsupported/);
    assert.deepEqual(await journal(next), prior);
  } finally {
    old.close();
    prefix.close();
  }
}

try {
  await install(owner, source, destination);
  await pendingTransfer();
  await frozenTransfer();
} finally {
  await Promise.all([owner.end(), original.end(), next.end()]);
}
console.log(
  "PostgreSQL writer transfer preserved pending work, retained receipts and the signed close journal.",
);
