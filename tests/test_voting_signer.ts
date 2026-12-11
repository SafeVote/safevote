// Use the actual enrolled voting key and independent recorder journals.
// Process termination at the ledger commit is covered by test_recorder_signature_crash.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  prepareCanvassClose,
  prepareEnrolledVotingClose,
  prepareVotingClose,
  type SignedRow,
} from "../remote/format2/close.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { openVotingSigner, type VotingSignerScope } from "../remote/format2/voting-signer.ts";
import { recorder, unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

const { pins, history, operators, votingKeyDigest } = await scheduledElection();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const message = await prepareVotingClose(pins, history);
const wrongDigest = (votingKeyDigest.startsWith("0") ? "1" : "0") + votingKeyDigest.slice(1);
const dir = mkdtempSync(join(tmpdir(), "sv-voting-key-"));
const mismatch = { message: "voting-signer-mismatch" };
const unresolved = { message: "voting-signer-unresolved" };

async function fixture(name: string) {
  const path = join(dir, name);
  const db = await recorder(path, pins, frozen);
  await db.bind(head, db.ledger);
  const scope: VotingSignerScope = {
    authority: db.authority,
    ledger: db.ledger,
    writer: db.authority.snapshot().writer,
    pins,
    frozen,
    mode: "rehearsal",
    keyDigest: votingKeyDigest,
  };
  const file = path + ".signer";
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint", true);
  return {
    ...db,
    scope,
    file,
    checkpoint,
    close() {
      checkpoint.close();
      db.close();
    },
  };
}

async function replay() {
  const db = await fixture("replay");
  const { scope, file, checkpoint, ledger, authority } = db;
  let calls = 0;
  const wrong = { ...scope, keyDigest: wrongDigest };
  await assert.rejects(openVotingSigner(file, checkpoint, wrong, unexpected, true), {
    message: "row.signature",
  });
  assert(!existsSync(file));
  assert.equal(checkpoint.snapshot(), null);
  assert.equal(ledger.snapshot().serial, 0);
  const first = await openVotingSigner(
    file,
    checkpoint,
    scope,
    async (statement) => {
      calls++;
      assert.deepEqual(statement, message);
      assert.equal(checkpoint.snapshot()?.revision, 1);
      // A second connection cannot race the admitted operation.
      await assert.rejects(other.sign(message), unresolved);
      return operators.voting(statement);
    },
    true,
  );
  const other = await openVotingSigner(file, checkpoint, scope, unexpected);
  let winner: SignedRow | undefined;
  try {
    await assert.rejects(first.sign(message), /custody-mismatch/);
    assert.equal(checkpoint.snapshot()?.revision, 0);
    await assert.rejects(
      db.prepare(head, ledger, "rehearsal", async (statement) => {
        await assert.rejects(first.sign(Buffer.from("different")), mismatch);
        assert.equal(checkpoint.snapshot()?.revision, 0);
        const row = await first.sign(statement);
        winner = { entry: Buffer.from(row.entry), body: Buffer.from(row.body) };
        row.body.fill(0);
        throw Error("lost-reply");
      }),
      /lost-reply/,
    );
    assert(winner);
    assert.equal(calls, 1);
    assert.equal(ledger.snapshot().serial, 4);
    assert.deepEqual(await other.sign(message), winner);
  } finally {
    first.close();
    other.close();
  }

  const retained = checkpoint.snapshot();
  assert.equal(retained?.revision, 2);
  const stale = authority.snapshot();
  stale.retired.push("sv_retired");
  stale.serial += 2;
  await assert.rejects(openVotingSigner(file, checkpoint, wrong, unexpected), {
    message: "row.signature",
  });
  for (const changed of [
    { ...scope, mode: "external" as const },
    { ...scope, ledger: { ...ledger, id: "bb".repeat(32) } },
    { ...scope, authority: { ...authority, snapshot: () => stale } },
  ])
    await assert.rejects(openVotingSigner(file, checkpoint, changed, unexpected), mismatch);

  const current = await openVotingSigner(file, checkpoint, scope, unexpected);
  try {
    const expected = await prepareCanvassClose(pins, history, winner);
    assert.deepEqual(await db.prepare(head, ledger, "rehearsal", current.sign), expected);
    assert.deepEqual(
      ledger.snapshot().voting?.response,
      Buffer.concat([frame(winner.entry), frame(winner.body)]),
    );
    // Only the recorder may return the row after its own ledger retained it.
    await assert.rejects(current.sign(message), /custody-mismatch/);
    assert.deepEqual(checkpoint.snapshot(), retained);
  } finally {
    current.close();
    db.close();
  }
}

async function interrupted(fence: boolean) {
  const db = await fixture(fence ? "fence" : "invalid");
  const { scope, file, ledger, authority, checkpoint } = db;
  let calls = 0;
  const signer = await openVotingSigner(
    file,
    checkpoint,
    scope,
    async (statement) => {
      calls++;
      const row = await operators.voting(statement);
      if (fence) authority.change(authority.snapshot(), { kind: "fence" });
      else row.body.fill(0);
      return row;
    },
    true,
  );
  try {
    let released = false;
    await assert.rejects(
      db.prepare(head, ledger, "rehearsal", async (input) => {
        const reply = await signer.sign(input);
        released = true;
        return reply;
      }),
    );
    assert(!released);
    if (fence) {
      // The key ran before the fence. Preserve its verified result without releasing it.
      assert.equal(checkpoint.snapshot()?.revision, 2);
      await assert.rejects(signer.sign(message), /custody-mismatch|voting-signer-mismatch/);
    } else {
      assert.equal(checkpoint.snapshot()?.revision, 1);
      assert.equal(ledger.snapshot().voting?.response, null);
      await assert.rejects(signer.sign(message), unresolved);
    }
    assert.equal(calls, 1);
  } finally {
    signer.close();
    db.close();
  }
}

// A checkpoint commit without the corresponding signer commit must never
// look like a fresh, unoccupied slot on restart.
async function splitCommit() {
  const db = await fixture("split");
  const { scope, file, checkpoint, ledger } = db;
  const signer = await openVotingSigner(
    file,
    {
      snapshot: () => checkpoint.snapshot(),
      change(prior, next) {
        checkpoint.change(prior, next);
        if (next.revision === 1) throw Error("checkpoint-reply-lost");
      },
    },
    scope,
    unexpected,
    true,
  );
  try {
    await assert.rejects(
      db.prepare(head, ledger, "rehearsal", signer.sign),
      /checkpoint-reply-lost/,
    );
    assert.equal(checkpoint.snapshot()?.revision, 1);
    assert.equal(ledger.snapshot().serial, 4);
    await assert.rejects(signer.sign(message), mismatch);
    await assert.rejects(openVotingSigner(file, checkpoint, scope, unexpected), mismatch);
  } finally {
    signer.close();
    db.close();
  }
}

try {
  assert.deepEqual(await prepareEnrolledVotingClose(pins, history, votingKeyDigest), message);
  for (const invalid of [
    "",
    "A".repeat(64),
    "x".repeat(64),
    votingKeyDigest.slice(1),
    votingKeyDigest + "\n",
  ])
    await assert.rejects(prepareEnrolledVotingClose(pins, history, invalid), {
      message: "invalid-pin",
    });
  await replay();
  await interrupted(false);
  await interrupted(true);
  await splitCommit();
  console.log("Voting close reused one verified winner and withheld unresolved or fenced replies.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
