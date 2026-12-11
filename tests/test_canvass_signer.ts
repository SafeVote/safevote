// A canvass grant is specific to the acknowledged voting row. Even a second
// valid signature by the same voting key gives a different predecessor.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCanvassSigner, type CanvassSignerScope } from "../remote/format2/canvass-signer.ts";
import {
  prepareEnrolledCanvassClose,
  prepareVotingClose,
  proposeClose,
  type SignedRow,
} from "../remote/format2/close.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { openVotingSigner } from "../remote/format2/voting-signer.ts";
import { recorder, unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

const { pins, history, operators, votingKeyDigest, canvassKeyDigest } = await scheduledElection();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const mismatch = { message: "canvass-signer-mismatch" };
const dir = mkdtempSync(join(tmpdir(), "sv-canvass-key-"));

function packed(row: SignedRow) {
  return Buffer.concat([frame(row.entry), frame(row.body)]);
}

async function exercise() {
  const db = await recorder(join(dir, "recorder"), pins, frozen);
  const { authority, ledger } = db;
  const file = join(dir, "canvass");
  const checkpoint = openCountSignerCheckpoint(file + ".checkpoint", true);
  const votingFile = join(dir, "voting");
  const votingCheckpoint = openCountSignerCheckpoint(votingFile + ".checkpoint", true);
  const key = await prepareVotingClose(pins, history);
  const alternate = await operators.voting(key);
  let substitute = false;
  const scope: CanvassSignerScope = {
    authority,
    ledger: {
      ...ledger,
      snapshot() {
        const state = ledger.snapshot();
        if (substitute && state.voting) state.voting.response = packed(alternate);
        return state;
      },
    },
    writer: authority.snapshot().writer,
    pins,
    frozen,
    mode: "rehearsal",
    keyDigest: canvassKeyDigest,
  };
  try {
    await db.bind(head, ledger);
    await assert.rejects(openCanvassSigner(file, checkpoint, scope, unexpected, true), mismatch);
    const voting = await openVotingSigner(
      votingFile,
      votingCheckpoint,
      { ...scope, keyDigest: votingKeyDigest },
      operators.voting,
      true,
    );
    let vote: SignedRow | undefined;
    let message: Buffer;
    try {
      message = await db.prepare(head, ledger, "rehearsal", async (statement) => {
        vote = await voting.sign(statement);
        return vote;
      });
    } finally {
      voting.close();
    }
    assert(vote);
    assert.equal(ledger.snapshot().serial, 6);
    assert.deepEqual(
      await prepareEnrolledCanvassClose(pins, history, vote, canvassKeyDigest),
      message,
    );
    const rival = await prepareEnrolledCanvassClose(pins, history, alternate, canvassKeyDigest);
    assert.notDeepEqual(rival, message);
    await assert.rejects(
      openCanvassSigner(
        file,
        checkpoint,
        { ...scope, keyDigest: votingKeyDigest },
        unexpected,
        true,
      ),
      { message: "row.signature" },
    );
    assert(!existsSync(file));
    assert.equal(checkpoint.snapshot(), null);
    await assert.rejects(openCanvassSigner(votingFile, votingCheckpoint, scope, unexpected));
    let calls = 0;
    const signer = await openCanvassSigner(
      file,
      checkpoint,
      scope,
      async (statement) => {
        assert.equal(++calls, 1);
        assert.equal(checkpoint.snapshot()?.revision, 1);
        assert.deepEqual(statement, message);
        return operators.canvass(statement);
      },
      true,
    );
    let saved: SignedRow | undefined;
    try {
      // Even before the recorder writes a canvass request, the signer is
      // bound to the original voting winner. A new handle cannot switch it.
      substitute = true;
      await assert.rejects(openCanvassSigner(file, checkpoint, scope, unexpected), mismatch);
      substitute = false;
      await assert.rejects(
        db.closed(head, ledger, "rehearsal", {
          voting: unexpected,
          witness: unexpected,
          async canvass(statement) {
            assert.equal(ledger.snapshot().serial, 7);
            await assert.rejects(signer.sign(rival), mismatch);
            substitute = true;
            await assert.rejects(signer.sign(statement), mismatch);
            substitute = false;
            assert.equal(checkpoint.snapshot()?.revision, 0);
            saved = await signer.sign(statement);
            throw Error("canvass-reply-lost");
          },
        }),
        /canvass-reply-lost/,
      );
      assert(saved);
      assert.equal(ledger.snapshot().canvass?.response, null);
    } finally {
      signer.close();
    }
    const anchor = checkpoint.snapshot();
    assert.equal(anchor?.revision, 2);
    const resumed = await openCanvassSigner(file, checkpoint, scope, unexpected);
    try {
      substitute = true;
      await assert.rejects(resumed.sign(message), mismatch);
      substitute = false;
      const expected = await proposeClose(pins, history, vote, saved);
      const closed = await db.closed(head, ledger, "rehearsal", {
        voting: unexpected,
        canvass: resumed.sign,
        witness(text) {
          assert.deepEqual(text, expected);
          return operators.witness(text);
        },
      });
      assert(closed.length);
      assert.equal(ledger.snapshot().serial, 12);
      assert.deepEqual(ledger.snapshot().canvass?.response, packed(saved));
      assert.deepEqual(checkpoint.snapshot(), anchor);
      assert.equal(calls, 1);
    } finally {
      resumed.close();
    }
  } finally {
    votingCheckpoint.close();
    checkpoint.close();
    db.close();
  }
}

try {
  await exercise();
  console.log(
    "Canvass replay kept the exact signed row and refused a different valid voting winner.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
