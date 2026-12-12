// A separate TLS client holds the only device that can sign for the enrolled voter.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { openTestDevice, type TestDevice } from "../remote/format2/device.ts";
import {
  freshTestProposal,
  prepareTestRoll,
  type PendingRoll,
  type TestRoll,
} from "../remote/format2/enrollment.ts";
import {
  checkRecording,
  checkReissue,
  propose,
  proposeReissue,
  verifyHead,
} from "../remote/format2/recording.ts";
import { provisionTestElection, type PublicElection } from "../remote/format2/setup.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { connectHolder, listenHolder, type HolderChannel } from "../scripts/dev/holder-channel.ts";
import { activateHolder } from "../scripts/dev/holder-delivery.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { deliverAssignment, receiveEnrollment } from "../scripts/dev/holder-offer.ts";
import { readOriginalAssignmentInput } from "../ui/format2-voter/assignment.ts";
import { item } from "./helpers.ts";
import { holderIdentities } from "../scripts/dev/holder-identities.ts";

async function replacementAssignment(election: PublicElection) {
  const { pins, history, reissue, primary, replacement, operators } = election;
  const candidate = await proposeReissue(pins, history, reissue, replacement.credential);
  const note = Buffer.from(await operators.witness(candidate.checkpoint));
  const changed = await checkReissue(pins, history, reissue, replacement.credential, note);
  assert.equal(changed.handle, primary.handle.toString("hex"));
  return privateAssignment(
    pins,
    replacement.handle,
    { ...replacement, history: changed.history },
    { ...primary, history },
  );
}

async function exchange(substitute: boolean) {
  const identities = holderIdentities();
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), 120_000);
  const listener = await listenHolder(identities.authority, abort.signal);
  let voter: HolderChannel | undefined;
  let registrar: HolderChannel | undefined;
  let pending: PendingRoll | undefined;
  let roll: TestRoll | undefined;
  let device: TestDevice | undefined;
  let activated: ReturnType<typeof activateHolder> | undefined;
  try {
    [voter, registrar] = await Promise.all([
      connectHolder(listener.port, identities.voter, abort.signal),
      listener.accept(),
    ]);
    const local = await openTestDevice();
    device = local;
    const events: string[] = [];
    let messageDigest: string | undefined;
    const proposal = freshTestProposal();
    const expectedHandle = Buffer.from(item(proposal.registrations, 2).handle).toString("hex");
    let assignmentDigest: string | undefined;
    const holder: TestDevice = {
      publicKey: local.publicKey,
      async enroll(scope, message) {
        assert.deepEqual(scope, pending?.scope);
        assert.equal(hash("sha256", message), messageDigest);
        events.push("sign-enrollment");
        return local.enroll(scope, message);
      },
      async bind(code, handle) {
        assert.equal(code, pending?.scope.code);
        assert.equal(Buffer.from(handle).toString("hex"), expectedHandle);
        events.push("bind-device");
        return local.bind(code, handle);
      },
      sign: (message) => local.sign(message),
      close: () => local.close(),
    };
    activated = activateHolder(
      voter,
      holder,
      {
        async enroll(scope, digest) {
          assert.deepEqual(scope, pending?.scope);
          assert.match(digest, /^[0-9a-f]{64}$/);
          messageDigest = digest;
          events.push("approve-enrollment");
          return true;
        },
        async bind(handle, digest) {
          assert.equal(handle, expectedHandle);
          assert.match(digest, /^[0-9a-f]{64}$/);
          assignmentDigest = digest;
          events.push("approve-binding");
          return true;
        },
      },
      abort.signal,
    );
    // The authority and holder advance independently, including the intended refusal.
    void activated.catch(() => {});
    const external = await receiveEnrollment(registrar);
    assert.deepEqual(Buffer.from(external.publicKey), local.publicKey);
    const authorities = createTestAuthorities();
    pending = await prepareTestRoll(proposal, authorities, external);
    const approved = pending.scope;
    roll = await pending.enroll(approved, (scope, challenge) => {
      assert.deepEqual(scope, approved);
      assert.equal(challenge.length, 32);
      events.push("issue-challenge");
      return true;
    });
    assert.deepEqual(events, ["issue-challenge", "approve-enrollment", "sign-enrollment"]);
    const election = await provisionTestElection(roll.keys, authorities, pending.proposal);
    await roll.bind(election.pins.election);
    assert.equal(election.second.handle.toString("hex"), expectedHandle);
    await assert.rejects(roll.second.sign(Buffer.of(1)), { message: "external-device" });

    if (substitute) {
      const wrong = await replacementAssignment(election);
      await registrar.send(Buffer.from(hash("sha256", wrong), "hex"));
      await registrar.send(wrong);
      await assert.rejects(activated);
      assert.deepEqual(events, ["issue-challenge", "approve-enrollment", "sign-enrollment"]);
      return;
    }

    const [, assigned] = await Promise.all([deliverAssignment(registrar, election), activated]);
    assert.deepEqual(events, [
      "issue-challenge",
      "approve-enrollment",
      "sign-enrollment",
      "approve-binding",
      "bind-device",
    ]);
    assert.equal(assigned.expected, assignmentDigest);
    const { pins, input } = await readOriginalAssignmentInput(assigned.file, assigned.expected);
    assert.deepEqual(pins, election.pins);
    assert.deepEqual(Buffer.from(input.handle), election.second.handle);
    assert.deepEqual(Buffer.from(input.credential), election.second.credential);
    // Ballot preparation and the signing key remain on the holder once setup is over.
    voter.close();
    registrar.close();
    const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
    const sealed = await draft.prepare(input, "yes", (message) => local.sign(message));
    const signed = Buffer.from(sealed.submission);
    const candidate = await propose(pins, election.history, signed);
    const note = Buffer.from(await election.operators.witness(candidate.checkpoint));
    const recorded = await checkRecording(pins, election.history, signed, note);
    assert.equal(recorded.tracker, Buffer.from(sealed.tracker).toString("hex"));
    assert.equal(recorded.revision, 1);
    assert.deepEqual(await verifyHead(pins, recorded.history), {
      size: recorded.position + 1,
      root: recorded.root,
    });
  } finally {
    clearTimeout(deadline);
    abort.abort();
    voter?.close();
    registrar?.close();
    listener.close();
    await activated?.catch(() => {});
    await roll?.close();
    await pending?.close();
    await device?.close();
  }
}
await exchange(false);
await exchange(true);
console.log(
  "Verified TLS enrollment, original-key activation, a witnessed ballot, and refusal of a replacement assignment.",
);
