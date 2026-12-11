// Private rehearsal. The original issuer and the four device keys outlive
// the coordinator. Neither the spent claim nor a set of public signatures
// can recreate the issuer's one-use completion capability.
import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { TestAuthorities } from "../format2/authorities.ts";
import type { CountSignerCheckpoint } from "../format2/count-signer-checkpoint.ts";
import type { TestDevice } from "../format2/device.ts";
import {
  beginEnrollment,
  prepareEnrollment,
  verifyEnrollment,
  verifyEnrollmentPart,
  type VoterKeys,
} from "../format2/enrollment-proof.ts";
import type { RosterGrant } from "../format2/roster-approval.ts";
import { rosterRows, type ApprovedRoster } from "../format2/roster.ts";
import { enrollmentScope, type TestProposal } from "../format2/setup.ts";
import { signWitnessRound } from "../format2/witness-signer.ts";
import { openWitnessStore } from "../format2/witness-store.ts";
import type { openApprovalStore } from "./approval-store.ts";
import type { openRosterGroup } from "./roster-authority.ts";
import { inspectRosterEnrollment, rosterEnrollmentClaim } from "./roster-enrollment.ts";
import type { RosterStage } from "./roster-recovery.ts";

interface Round {
  readonly path: string;
  readonly checkpoint: CountSignerCheckpoint;
  readonly journal: ReturnType<typeof openApprovalStore>;
  readonly group: ReturnType<typeof openRosterGroup>;
  readonly account: string;
  readonly stage: RosterStage;
}

function requireRound(ok: unknown): asserts ok {
  if (!ok) throw Error("enrollment-unavailable");
}

function publicKeys(keys: readonly Uint8Array[]) {
  requireRound(keys.length === 4);
  return Array.from(keys, (key) => {
    requireRound(key instanceof Uint8Array && key.length === 2049);
    return Buffer.from(key);
  });
}

// Bind the entire independently retained claim history, including registrar,
// revision, signature, scope and challenge, plus all four ordered keys.
// The future replacement key is not a member of the original roll.
function current(round: Round, keys: Buffer[]) {
  const { group, journal, account, stage } = round;
  const authority = group.authority(stage.policy.reference);
  const inspect = () => inspectRosterEnrollment(journal, account, authority);
  const head = inspect();
  const claim = head.log.at(-1);
  requireRound(
    claim?.id === stage.id &&
      head.path.at(-1) === "claim" &&
      isDeepStrictEqual(claim.scope, stage.scope) &&
      isDeepStrictEqual(claim.policy, stage.policy),
  );
  const scope = hash(
    "sha256",
    "SafeVote/enrollment-round/v1\0" + JSON.stringify([group.id, account, head]),
  );
  const digest = hash("sha256", Buffer.concat(keys));
  const authorize = () => requireRound(isDeepStrictEqual(inspect(), head));
  const open = (create = false) => openWitnessStore(round.path, round.checkpoint, scope, create, 4);
  return { claim, digest, authorize, open };
}

/** Spend the reviewed approval once and initialize the separate signer
 * checkpoint before releasing any request. There is no create-on-restart. */
export async function startEnrollmentRound(
  context: Round,
  grant: RosterGrant,
  roster: ApprovedRoster,
  proposal: TestProposal,
  authorities: TestAuthorities,
  voterKeys: readonly Uint8Array[],
): Promise<{ complete(): Promise<VoterKeys> }> {
  const round = { ...context, stage: structuredClone(context.stage) };
  const { journal, group, account, stage } = round;
  const authority = group.authority(stage.policy.reference);
  const keys = publicKeys(voterKeys);
  const rows = rosterRows(roster);
  requireRound(
    stage.policy.roster === roster.code &&
      rows.every(({ handle, style }, i) => {
        const entry = proposal.registrations[i];
        return entry?.style === style && Buffer.from(entry.handle).toString("hex") === handle;
      }),
  );
  const scope = await enrollmentScope(proposal, authorities, keys);
  requireRound(isDeepStrictEqual(scope, stage.scope));
  const release = rosterEnrollmentClaim(journal, account, authority, stage.id, grant);
  let nonce: string | undefined;
  const enrollment = await beginEnrollment(scope, keys, (pins, challenge) => {
    nonce = challenge.toString("hex");
    return release(pins, challenge);
  });
  const { claim, digest, authorize, open } = current(round, keys);
  requireRound(claim.challenge === nonce);
  const store = open(true);
  try {
    store.begin(digest, claim.claimed);
  } finally {
    store.close();
  }
  return {
    async complete() {
      authorize();
      const saved = open();
      try {
        const state = saved.snapshot();
        requireRound(
          state &&
            !state.pending &&
            state.requestDigest === digest &&
            state.signedAt === claim.claimed &&
            state.signatures.length === 4,
        );
        const result = await enrollment.complete(state.signatures);
        requireRound(isDeepStrictEqual(saved.snapshot(), state));
        authorize();
        return result;
      } finally {
        saved.close();
      }
    },
  };
}

/** A replacement coordinator reopens the original anchored signing round.
 * It may finish unused slots but cannot obtain the setup receipt. */
export async function collectEnrollmentRound(
  context: Round,
  devices: readonly Pick<TestDevice, "publicKey" | "enroll">[],
): Promise<void> {
  requireRound(devices.length === 4);
  const ports = Array.from(devices, (device) => ({
    publicKey: device.publicKey,
    enroll: device.enroll.bind(device),
  }));
  const keys = publicKeys(ports.map((device) => device.publicKey));
  const { claim, digest, authorize, open } = current({ ...context }, keys);
  const store = open();
  try {
    const prior = store.snapshot();
    requireRound(prior && prior.requestDigest === digest && prior.signedAt === claim.claimed);
    const challenge = Buffer.from(claim.challenge, "hex");
    const messages = await prepareEnrollment(claim.scope, challenge, keys);
    await signWitnessRound(
      store,
      {
        length: 4,
        digest,
        async sign(index) {
          const sign = ports[index]?.enroll,
            message = messages[index];
          requireRound(sign && message);
          const reply = await sign(claim.scope, new Uint8Array(message));
          requireRound(reply instanceof Uint8Array && reply.length === 3405);
          return Buffer.from(reply);
        },
        async verify(index, signature) {
          const key = keys[index],
            message = messages[index];
          requireRound(key && message);
          await verifyEnrollmentPart(claim.scope, key, message, signature);
        },
        finish: (signatures) => verifyEnrollment(claim.scope, challenge, keys, signatures),
      },
      digest,
      claim.claimed,
      authorize,
    );
  } finally {
    store.close();
  }
}
