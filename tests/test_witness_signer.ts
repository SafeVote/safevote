// An issued operation may finish after the writer is fenced. Its verified
// result belongs in the signer journal but must not escape to the recorder.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import type { CheckpointKeys } from "../remote/format2/setup.ts";
import { openWitnessSigner } from "../remote/format2/witness-signer.ts";
import { openPollRecording } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { recorder, unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

const { pins, history, operators, votingKeyDigest, canvassKeyDigest, checkpointKeys } =
  await scheduledElection();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const { intake, witness } = checkpointKeys;
const dir = mkdtempSync(join(tmpdir(), "sv-witness-key-"));
const mismatch = { message: "witness-signer-mismatch" };

async function fenceDuring(role: "intake" | "witness") {
  const path = join(dir, role);
  const db = await recorder(path, pins, frozen);
  const { authority, ledger } = db;
  const checkpoint = openCountSignerCheckpoint(path + ".checkpoint", true);
  const calls: string[] = [];
  function key(name: "intake" | "witness") {
    const original = checkpointKeys[name];
    return {
      publicKey: original.publicKey,
      async sign(message: Uint8Array) {
        calls.push(name);
        assert.equal(checkpoint.snapshot()?.revision, name === "intake" ? 2 : 4);
        const signature = await original.sign(message);
        if (name === role) authority.change(authority.snapshot(), { kind: "fence" });
        return signature;
      },
    };
  }
  try {
    await db.bind(head, ledger);
    await db.prepare(head, ledger, "rehearsal", operators.voting);
    const scope = {
      authority,
      ledger,
      pins,
      frozen,
      writer: authority.snapshot().writer,
      keys: { ...checkpointKeys, intake: key("intake"), witness: key("witness") },
    };
    const file = path + ".signer";
    await assert.rejects(
      openWitnessSigner(
        "close-witness",
        file,
        checkpoint,
        { ...scope, keys: { ...scope.keys, witness: scope.keys.intake } },
        true,
      ),
      mismatch,
    );
    assert.equal(checkpoint.snapshot(), null);
    assert.deepEqual(calls, []);
    const signer = await openWitnessSigner("close-witness", file, checkpoint, scope, true);
    try {
      let released = false;
      let requested: Buffer | undefined;
      const blocked = /custody-mismatch|witness-signer-mismatch/;
      await assert.rejects(
        db.closed(head, ledger, "rehearsal", {
          ...operators,
          async witness(text) {
            requested = text;
            const note = await signer.sign(text);
            released = true;
            return note;
          },
        }),
        blocked,
      );
      assert(requested);
      assert(!released);
      assert(authority.snapshot().fenced);
      const retained = checkpoint.snapshot();
      assert.equal(retained?.revision, role === "intake" ? 3 : 5);
      await assert.rejects(signer.sign(requested), blocked);
      await assert.rejects(openWitnessSigner("close-witness", file, checkpoint, scope), blocked);
      assert.deepEqual(checkpoint.snapshot(), retained);
      assert.deepEqual(calls, role === "intake" ? ["intake"] : ["intake", "witness"]);
    } finally {
      signer.close();
    }
  } finally {
    checkpoint.close();
    db.close();
  }
}

async function supervised() {
  const folder = mkdtempSync(join(dir, "poll-"));
  const backend = sqlitePollBackend(join(folder, "primary.sqlite"), () => 200);
  function open(keys: CheckpointKeys, restart = false) {
    return openPollRecording(
      folder,
      pins,
      history,
      backend,
      restart,
      votingKeyDigest,
      canvassKeyDigest,
      keys,
    );
  }
  const disabled = {
    ...checkpointKeys,
    now: unexpected,
    intake: { publicKey: intake.publicKey, sign: unexpected },
    witness: { publicKey: witness.publicKey, sign: unexpected },
  };
  // Refuse even before provisioning a file that could block a corrected launch.
  await assert.rejects(
    open({ ...disabled, intake: disabled.witness, witness: disabled.intake }),
    mismatch,
  );
  assert.deepEqual(readdirSync(folder), []);

  // The first note succeeds. Corrupt only the count witness's genuine
  // signature, after both grants. The caller cannot try the key again.
  let calls = 0;
  const poll = await open({
    ...checkpointKeys,
    witness: {
      publicKey: witness.publicKey,
      async sign(message) {
        const bytes = Buffer.from(await witness.sign(message));
        if (++calls === 2) bytes[0] = bytes.readUInt8(0) ^ 1;
        return bytes;
      },
    },
  });
  try {
    await poll.store.freeze(head);
    await assert.rejects(poll.finish(head, operators), { message: "log.signature" });
    assert.equal(calls, 2);
  } finally {
    poll.close();
  }

  const checkpoint = openCountSignerCheckpoint(join(folder, "count-witness-checkpoint.sqlite"));
  try {
    const pending = checkpoint.snapshot();
    assert.equal(pending?.revision, 4);
    const restart = await open(disabled, true);
    try {
      await assert.rejects(
        restart.finish(head, { voting: unexpected, canvass: unexpected, count: unexpected }),
        { message: "witness-signer-unresolved" },
      );
      assert.deepEqual(checkpoint.snapshot(), pending);
    } finally {
      restart.close();
    }
  } finally {
    checkpoint.close();
  }
}

try {
  await fenceDuring("intake");
  await fenceDuring("witness");
  await supervised();
  console.log(
    "Witness signer refused an unapproved roster, fenced replies and an invalid count signature.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
