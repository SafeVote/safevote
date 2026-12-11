// Replay one real voting-close request per scenario. Observe both signer
// commits at the authority reads immediately after them, before key use and
// before release. A thrown interruption followed by reopen models process
// loss. No signing key or election bytes come from the model.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareVotingClose, type SignedRow } from "../../remote/format2/close.ts";
import { openCountSignerCheckpoint } from "../../remote/format2/count-signer-checkpoint.ts";
import { frame, verifyHead } from "../../remote/format2/recording.ts";
import { openVotingSigner, type VotingSignerScope } from "../../remote/format2/voting-signer.ts";
import { item } from "../../tests/helpers.ts";
import { recorder } from "../../tests/recorder-crash.ts";
import { scheduledElection } from "../../tests/recording-window.ts";
import { trace } from "./trace.ts";

const { pins, history, operators, votingKeyDigest } = await scheduledElection();
const head = await verifyHead(pins, history);
const frozen = { ...head, history };
const statement = await prepareVotingClose(pins, history);
const dir = mkdtempSync(join(tmpdir(), "sv-voting-signer-traces-"));
const scenarios = [
  "lostReply",
  "grantCrash",
  "lostSignature",
  "revokedGrant",
  "fence",
  "delayed",
] as const;
const stopped = Error("interrupted");
let compared = 0;

async function replay(name: (typeof scenarios)[number]) {
  const states = trace(dir, "voting-signer", "votingSigner", name + "Test");
  const path = join(dir, name);
  const db = await recorder(path, pins, frozen);
  const { ledger, authority } = db;
  const file = path + ".signer";
  let checkpoint = openCountSignerCheckpoint(path + ".checkpoint", true);
  let index = 0;
  let calls = 0;
  let observed = 0;
  let candidate: SignedRow | undefined;
  let reply = "";
  let work = "";
  let abandoned = false;
  const label = name === "fence" ? "B" : "A";

  // Read committed bytes on other connections, including after a fence
  // when the normal ledger API correctly refuses the caller.
  function compare(event: string) {
    const signer = new DatabaseSync(file, { readOnly: true });
    const close = new DatabaseSync(path + ".ledger", { readOnly: true });
    try {
      const slot = signer.prepare("SELECT identity,revision,entry,body FROM voting").get();
      const voting = close
        .prepare("SELECT voting_request,voting_response FROM close_custody")
        .get();
      const anchor = checkpoint.snapshot();
      assert(slot && anchor && voting && voting["voting_request"] instanceof Uint8Array);
      assert.equal(slot["identity"], anchor.identity);
      assert.equal(slot["revision"], anchor.revision);
      const phase = item(["", "pending", label], anchor.revision);
      if (anchor.revision === 2) {
        assert(candidate);
        assert.deepEqual(slot["entry"], new Uint8Array(candidate.entry));
        assert.deepEqual(slot["body"], new Uint8Array(candidate.body));
      } else {
        assert.equal(slot["entry"], null);
        assert.equal(slot["body"], null);
      }
      const response = voting["voting_response"];
      if (response !== null) {
        assert(candidate);
        assert.deepEqual(
          response,
          new Uint8Array(Buffer.concat([frame(candidate.entry), frame(candidate.body)])),
        );
      }
      assert.deepEqual(
        {
          authority: authority.snapshot().fenced ? "fenced" : "active",
          slot: phase,
          checkpoint: phase,
          work,
          reply,
          ledger: response === null ? "" : label,
          event,
          calls: item(["never", "once"], calls),
          abandoned,
        },
        item(states, index),
        name + " " + String(index),
      );
      index++;
      compared++;
    } finally {
      signer.close();
      close.close();
    }
  }
  function fence() {
    authority.change(authority.snapshot(), { kind: "fence" });
    compare("authority");
  }
  const scope: VotingSignerScope = {
    authority,
    writer: authority.snapshot().writer,
    pins,
    frozen,
    mode: "rehearsal",
    keyDigest: votingKeyDigest,
    ledger: {
      ...ledger,
      snapshot() {
        const revision = checkpoint.snapshot()?.revision;
        if (revision === 1 && observed === 0) {
          observed = 1;
          work = "granted";
          compare("grant");
          if (name === "grantCrash") throw stopped;
          if (name === "revokedGrant") fence();
        } else if (revision === 2 && observed === 1) {
          observed = 2;
          work = "";
          compare("retain");
        }
        return ledger.snapshot();
      },
    },
  };
  async function key(message: Buffer) {
    assert.deepEqual(message, statement);
    calls++;
    work = "invoked";
    compare("invoke");
    if (name === "fence") fence();
    candidate = await operators.voting(message);
    work = label;
    compare("receive");
    if (name === "lostSignature") throw stopped;
    return candidate;
  }
  await db.bind(head, ledger);
  let signer = await openVotingSigner(file, checkpoint, scope, key, true);
  async function restart() {
    signer.close();
    checkpoint.close();
    checkpoint = openCountSignerCheckpoint(path + ".checkpoint");
    signer = await openVotingSigner(file, checkpoint, scope, key);
    abandoned = checkpoint.snapshot()?.revision === 1;
    work = reply = "";
    compare("restart");
  }
  const prepare = (loseReply = false) =>
    db.prepare(head, ledger, "rehearsal", async (message) => {
      assert.deepEqual(message, statement);
      if (index === 0) compare("init");
      const row = await signer.sign(message);
      assert.deepEqual(row, candidate);
      reply = label;
      compare("release");
      if (loseReply) throw stopped;
      if (name === "delayed") fence();
      return row;
    });
  try {
    if (name === "fence" || name === "revokedGrant" || name === "delayed") {
      await assert.rejects(prepare(), /custody-mismatch/);
      if (name === "revokedGrant") {
        work = "";
        abandoned = true;
      }
      compare("refused");
    } else {
      await assert.rejects(prepare(name === "lostReply"), (error) => error === stopped);
      await restart();
      if (name === "lostReply") {
        // A retained hit combines refusal to grant new work and release
        // in one API call. Only release is an observable transition.
        assert.deepEqual(item(states, index), { ...item(states, index - 1), event: "refused" });
        index++;
        await prepare();
        reply = "";
        compare("commit");
        await restart();
        await assert.rejects(signer.sign(statement), /custody-mismatch/);
        compare("refused");
      } else {
        // Both a new grant and a request for the response hit the same
        // unresolved slot. Neither can invoke the key again.
        await assert.rejects(signer.sign(statement), /voting-signer-unresolved/);
        compare("refused");
        if (name === "lostSignature") {
          await assert.rejects(signer.sign(statement), /voting-signer-unresolved/);
          compare("refused");
        }
      }
    }
    assert.equal(index, states.length, name);
  } finally {
    signer.close();
    checkpoint.close();
    db.close();
  }
}

try {
  for (const name of scenarios) await replay(name);
  console.log("Compared", compared, "voting signer states across", scenarios.length, "traces.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
