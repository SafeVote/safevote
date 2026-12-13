// Exercise the terminal's real private draft, local signing device, office
// approval and observer check against a synthetic loopback poll.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyHead } from "../remote/format2/recording.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { openRehearsal } from "../scripts/dev/election.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { holderVerify } from "../scripts/dev/holder-verify.ts";
import { runHolderVote } from "../scripts/dev/holder-vote.ts";
import { connectedSigning, trustedObserverClock } from "../ui/format2-voter/signing-freshness.ts";
import { amendmentPractice, draftFixture } from "./draft-fixture.ts";
import { observerFixture, observerHandout } from "./observer-fixture.ts";
import { witnessedPlatformFixture } from "./test_witnessed_platform.ts";

for (const bad of [NaN, 1.5, 99, Number.MAX_SAFE_INTEGER + 1]) {
  let time = 100;
  const clock = trustedObserverClock(() => time);
  assert.equal(clock(), 100);
  time = bad;
  assert.throws(clock);
  time = 101;
  assert.throws(clock);
}

// The real draft verifier authenticates an observer who has seen a later
// definition. The recorder must catch up before the review can authorize use.
{
  const { pin, code } = draftFixture();
  const { handle, credential, evidence, next } = amendmentPractice();
  const input = { pin, code, handle, credential, evidence };
  const pins = { definition: pin.toString("hex"), election: code.toString("hex") };
  const observer = observerFixture(pins, next, "2027-01-15T08:00:11Z");
  const replacement = observerFixture(pins, next, "2027-01-15T08:00:11Z");
  const successor = observerHandout(pins, replacement, observer);
  assert(successor.previous);
  const firstOffice = successor.previous;
  let current = { office: firstOffice, observer };
  const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
  let time = 1800000012;
  const gate = connectedSigning(
    {
      currentApproval: async () => current.office.digest,
      files: async () => ({ approval: current.office.handout, observer: current.observer.bundle }),
      nowSeconds: () => time,
    },
    holderVerify(readFileSync("build/wasm/format2.wasm")),
  );
  const checkHistory = async (history: Buffer, recorded?: () => Promise<void>) => {
    const head = await verifyHead(pins, history);
    return gate.check(
      input,
      async () => {
        await recorded?.();
        return { head, history };
      },
      (original, later) => draft.present(original, later),
    );
  };
  const ahead = await checkHistory(evidence);
  assert.equal(ahead.agree, false);
  assert(Buffer.from(ahead.latest.history).equals(next));
  const caughtUp = await checkHistory(next);
  assert.equal(caughtUp.agree, true);
  caughtUp.current();
  // Keep an older recheck in progress across the valid successor. It cannot
  // reinstate the former office approval when its awaited log read returns.
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const oldCheck = checkHistory(next, () => {
    paused.resolve();
    return resume.promise;
  });
  await paused.promise;
  current = { office: successor, observer: replacement };
  const rotated = await checkHistory(next);
  assert.equal(rotated.rotated, true);
  rotated.current();
  assert.throws(() => caughtUp.current(), { message: "signing-freshness" });
  resume.resolve();
  await assert.rejects(oldCheck, { message: "signing-freshness" });
  current = { office: firstOffice, observer };
  await assert.rejects(checkHistory(next), { message: "signing-freshness" });
  rotated.current();
  time += 301;
  assert.throws(() => rotated.current(), { message: "signing-freshness" });
  current = { office: successor, observer: replacement };
  await assert.rejects(checkHistory(next), { message: "signing-freshness" });
}

// An office-confirmed observer and the recorder both report the signed
// reissue. The draft must present exactly the assigned platform credential.
{
  const { pin, code, handle, credential, updated: history } = witnessedPlatformFixture();
  const pins = { definition: pin.toString("hex"), election: code.toString("hex") };
  const observer = observerFixture(pins, history, "2027-01-15T08:00:11Z");
  const office = observerHandout(pins, observer);
  const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
  const gate = connectedSigning(
    {
      currentApproval: async () => office.digest,
      files: async () => ({ approval: office.handout, observer: observer.bundle }),
      nowSeconds: () => 1800000012,
    },
    holderVerify(readFileSync("build/wasm/format2.wasm")),
  );
  const head = await verifyHead(pins, history);
  const check = (signer?: { credentialId: string }) =>
    gate.check(
      { pin, code, handle, credential, evidence: history },
      async () => ({ head, history }),
      (input, next) => draft.present(input, next),
      signer,
    );
  const current = await check({ credentialId: hash("sha256", credential) });
  assert.equal(current.agree, true);
  assert.deepEqual(current.latest.head, head);
  current.current();
  await assert.rejects(check(), { message: "presentation" });
  await assert.rejects(check({ credentialId: "00".repeat(32) }), { message: "presentation" });
}

const temp = mkdtempSync(join(tmpdir(), "sv-connected-"));
try {
  const poll = await openRehearsal(join(temp, "primary"));
  try {
    const { pins, voter, initial } = poll;
    const bytes = privateAssignment(pins, voter.handle, {
      credential: voter.credential,
      history: initial.history,
    });
    const observer = observerFixture(
      pins,
      initial.history,
      new Date(Math.floor(Date.now() / 1000) * 1000).toISOString().replace(".000Z", "Z"),
    );
    const office = observerHandout(pins, observer);
    const handout = join(temp, "approval.json"),
      bundle = join(temp, "copy.svj");
    writeFileSync(handout, office.handout);
    writeFileSync(bundle, observer.bundle);
    let calls = 0,
      casts = 0;
    const server = await startVoterServer({
      pins,
      voter: {
        head: async () => initial,
        cast: (head, submission) => {
          casts++;
          return poll.cast(head, submission);
        },
      },
    });
    try {
      for (const active of [false, true]) {
        let current = 0;
        const folder = mkdtempSync(join(temp, "voter-"));
        const result = runHolderVote({
          signal: AbortSignal.timeout(120000),
          origin: server.origin,
          connected: true,
          folder,
          file: new File([Uint8Array.from(bytes)], "assignment.json"),
          expected: hash("sha256", bytes),
          device: {
            sign: (statement) => {
              calls++;
              return poll.sign(1, statement);
            },
          },
          show() {},
          async prompt(question) {
            switch (question) {
              case "Type synchronized if you independently confirmed this device clock":
                return "synchronized";
              case "Current office-confirmed approval SHA-256":
                current++;
                return !active && current === 2 ? "withdrawn" : office.digest;
              case "Signed office approval file":
                return handout;
              case "Independent observer history (.svj)":
                return bundle;
              case "Choose yes, no or skip":
                return "yes";
              case "Type cast to approve":
                return "cast";
              default:
                throw Error("unexpected terminal prompt");
            }
          },
        });
        if (active) await result;
        else await assert.rejects(result, { message: "holder-unavailable" });
        assert.equal(current, 2);
        assert.equal(calls, Number(active));
        assert.equal(casts, Number(active));
        assert.equal(existsSync(join(folder, "receipt.json")), active);
      }
    } finally {
      await server.close();
    }
  } finally {
    await poll.close();
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(
  "Connected terminal rechecked the current office approval before signing and saved one verified receipt.",
);
