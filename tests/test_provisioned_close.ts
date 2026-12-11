// Drive real voting and canvass statements through a separately retained
// issuance decision. The recorder receives only the signing callback.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { prepareVotingClose, type SignedRow } from "../remote/format2/close.ts";
import {
  openCloseProvisioning,
  type CloseSignerFiles,
} from "../remote/format2/provisioned-close.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { recorder, unexpected } from "./recorder-crash.ts";
import { scheduledElection } from "./recording-window.ts";

const { pins, history, operators, votingKeyDigest, canvassKeyDigest } = await scheduledElection();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const dir = mkdtempSync(join(tmpdir(), "sv-issued-"));

function files(role: string): CloseSignerFiles {
  return {
    decisionPath: join(dir, role + ".outside"),
    checkpointPath: join(dir, role + ".checkpoint"),
    signerPath: join(dir, role + ".signer"),
  };
}

async function exercise() {
  const db = await recorder(join(dir, "primary"), pins, frozen);
  const { authority, ledger } = db;
  const scope = {
    authority,
    ledger,
    writer: authority.snapshot().writer,
    pins,
    frozen,
    mode: "rehearsal" as const,
    keyDigest: votingKeyDigest,
  };
  const voting = files("voting");
  const canvass = files("canvass");
  const second = { ...scope, keyDigest: canvassKeyDigest };
  const message = await prepareVotingClose(pins, history);
  let calls = 0;
  try {
    await db.bind(head, ledger);
    // Neither a different enrolled role nor an unacknowledged predecessor
    // may cause even the outside decision to be created.
    await assert.rejects(openCloseProvisioning("voting", voting, second, true), /row.signature/);
    await assert.rejects(
      openCloseProvisioning("canvass", canvass, second, true),
      /canvass-signer-mismatch/,
    );
    assert(!existsSync(voting.decisionPath) && !existsSync(canvass.decisionPath));
    const initial = await openCloseProvisioning("voting", voting, scope, true);
    try {
      initial.createCheckpoint();
      assert.equal(initial.snapshot().phase, "planned");
      assert.throws(() => initial.issue(unexpected), /provisioning-mismatch/);
    } finally {
      initial.close();
    }
    // Only the explicit custodian can resume from this point. Reopening
    // a signer alone never creates an instance or a signing grant.
    const pending = await openCloseProvisioning("voting", voting, scope);
    const empty = readFileSync(voting.checkpointPath);
    let winner: SignedRow | undefined;
    try {
      assert.throws(() => pending.reopen(unexpected), /provisioning-mismatch/);
      assert(!existsSync(voting.signerPath));
      pending.confirmEmpty();
      assert.equal(pending.snapshot().phase, "unused");
      pending.issue(unexpected).close();
      // No request exists yet. Restoring just the two local files to the
      // unused state still cannot authorize a replacement signer.
      const installed = readFileSync(voting.signerPath);
      const anchored = readFileSync(voting.checkpointPath);
      rmSync(voting.signerPath);
      writeFileSync(voting.checkpointPath, empty);
      assert.equal(ledger.snapshot().voting, null);
      assert.throws(() => pending.issue(unexpected), /provisioning-mismatch/);
      assert.throws(() => pending.reopen(unexpected), /provisioning-mismatch/);
      assert(!existsSync(voting.signerPath));
      writeFileSync(voting.signerPath, installed, { flag: "wx", mode: 0o600 });
      writeFileSync(voting.checkpointPath, anchored);
      const signer = pending.reopen(async (input) => {
        calls++;
        assert.deepEqual(input, message);
        return operators.voting(input);
      });
      try {
        assert.equal(pending.snapshot().anchor?.revision, 0);
        assert.throws(() => pending.issue(unexpected), /provisioning-mismatch/);
        await assert.rejects(signer.sign(message), /custody-mismatch/);
        assert.equal(calls, 0);
        await assert.rejects(
          db.prepare(head, ledger, "rehearsal", async (input) => {
            winner = await signer.sign(input);
            throw Error("lost-voting-reply");
          }),
          /lost-voting-reply/,
        );
        assert.equal(calls, 1);
        assert.equal(pending.snapshot().anchor?.revision, 2);
      } finally {
        signer.close();
      }
    } finally {
      pending.close();
    }

    const recovered = await openCloseProvisioning("voting", voting, scope);
    try {
      const signer = recovered.reopen(unexpected);
      try {
        assert(winner);
        assert.deepEqual(await signer.sign(message), winner);
        await db.prepare(head, ledger, "rehearsal", signer.sign);
        assert.equal(ledger.snapshot().voting?.acknowledged, true);
      } finally {
        signer.close();
      }
    } finally {
      recovered.close();
    }

    const decision = await openCloseProvisioning("canvass", canvass, second, true);
    const rival = await openCloseProvisioning("canvass", canvass, second);
    let canvassCalls = 0;
    let retained: SignedRow | undefined;
    let signedInput: Buffer | undefined;
    try {
      decision.createCheckpoint();
      decision.confirmEmpty();
      const signer = decision.issue(async (input) => {
        canvassCalls++;
        signedInput = Buffer.from(input);
        const reply = await operators.canvass(input);
        retained = { entry: Buffer.from(reply.entry), body: Buffer.from(reply.body) };
        rival.fence();
        return reply;
      });
      try {
        await assert.rejects(
          db.closed(head, ledger, "rehearsal", {
            voting: unexpected,
            canvass: signer.sign,
            witness: unexpected,
          }),
          /provisioning-mismatch/,
        );
        assert(signedInput && retained);
        await assert.rejects(signer.sign(signedInput), /provisioning-mismatch/);
        assert.equal(canvassCalls, 1);
        assert.equal(decision.snapshot().fenced, true);
        const anchor = decision.snapshot().anchor;
        assert(anchor && anchor.revision === 2);
        // The authority commits first. Read both later commits separately
        // so an interruption before either save cannot pass this check.
        const cp = new DatabaseSync(canvass.checkpointPath, { readOnly: true });
        try {
          assert.deepEqual(
            { ...cp.prepare("SELECT identity,revision,digest FROM checkpoint WHERE id=1").get() },
            anchor,
          );
        } finally {
          cp.close();
        }
        const saved = new DatabaseSync(canvass.signerPath, { readOnly: true });
        try {
          const row = saved
            .prepare("SELECT identity,revision,entry,body FROM canvass WHERE id=1")
            .get();
          assert.deepEqual(
            { ...row },
            {
              identity: anchor.identity,
              revision: 2,
              entry: new Uint8Array(retained.entry),
              body: new Uint8Array(retained.body),
            },
          );
        } finally {
          saved.close();
        }
        assert.equal(ledger.snapshot().canvass?.response, null);
        assert.throws(() => rival.reopen(unexpected), /provisioning-mismatch/);
      } finally {
        signer.close();
      }
    } finally {
      rival.close();
      decision.close();
    }

    // Restoring both local files cannot roll the issuance record back.
    rmSync(voting.signerPath);
    writeFileSync(voting.checkpointPath, empty);
    const restored = await openCloseProvisioning("voting", voting, scope);
    try {
      assert.throws(
        () => restored.issue(unexpected),
        /voting-signer-mismatch|provisioning-mismatch/,
      );
      assert.throws(() => restored.reopen(unexpected), /provisioning-mismatch/);
      assert(!existsSync(voting.signerPath));
      assert.equal(restored.snapshot().anchor?.revision, 2);
      assert.equal(calls, 1);
    } finally {
      restored.close();
    }
  } finally {
    db.close();
  }
}
try {
  await exercise();
  console.log(
    "Voting setup resumed, a saved reply avoided a second key call, and fencing withheld the canvass reply.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
