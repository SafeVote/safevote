// The organizer pins these public inputs independently of the signed file.
// Lean builds the exact registrar statement and checks the detached signature.
import type { EnrollmentScope } from "./enrollment-proof.ts";
import { operatorBytes, setupReport } from "./recording.ts";

export interface RosterPolicy {
  readonly issuer: string;
  readonly reference: string;
  readonly roster: string;
  readonly revision: number;
}

function pin(value: string): Buffer {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw Error("invalid-roster");
  return Buffer.from(value, "hex");
}

export function rosterPolicy(value: RosterPolicy): RosterPolicy {
  const { issuer, reference, roster, revision } = value;
  pin(issuer);
  pin(reference);
  pin(roster);
  if (!Number.isSafeInteger(revision) || revision < 1) throw Error("invalid-roster");
  return Object.freeze({ issuer, reference, roster, revision });
}

function number(value: number): Buffer {
  if (!Number.isSafeInteger(value) || value < 0) throw Error("invalid-roster");
  const result = Buffer.alloc(8);
  result.writeBigUInt64BE(BigInt(value));
  return result;
}

function binding(policy: RosterPolicy, scope: EnrollmentScope): Buffer {
  return Buffer.concat([
    pin(policy.issuer),
    pin(policy.reference),
    pin(policy.roster),
    pin(scope.definition),
    pin(scope.roll),
    pin(scope.code),
    number(policy.revision),
  ]);
}

export interface RosterGrant {
  readonly expires: number;
}

interface SignedApproval {
  statement: Buffer;
  signature: Buffer;
}
const verified = new WeakMap<RosterGrant, SignedApproval & { expected: Buffer; issued: number }>();

export interface RosterRequest {
  readonly statement: Buffer;
  verify(signature: Uint8Array): Promise<RosterGrant>;
}

const now = () => Math.floor(Date.now() / 1000);

// Both paths require Lean to reconstruct the statement from the pinned
// policy and scope. A replay compares evidence without creating a grant.
async function checkApproval(
  input: Buffer,
  time: number,
  { statement, signature }: SignedApproval,
) {
  if (signature.length !== 64) throw Error("roster.signature");
  const checked = await setupReport(
    undefined,
    "verify-roster-approval",
    Buffer.concat([input, number(time), signature]),
  );
  if (!operatorBytes(checked["statement"], 1024).equals(statement)) throw Error("verifier-failure");
  return checked["expires"];
}

export async function replayRosterApproval(
  policy: RosterPolicy,
  scope: EnrollmentScope,
  evidence: { issued: number; claimed: number; statement: string; signature: string },
): Promise<void> {
  if (
    !/^(?:[a-f0-9]{2}){1,1024}$/.test(evidence.statement) ||
    !/^[a-f0-9]{128}$/.test(evidence.signature)
  )
    throw Error("roster.unavailable");
  const input = Buffer.concat([binding(rosterPolicy(policy), scope), number(evidence.issued)]);
  await checkApproval(input, evidence.claimed, {
    statement: Buffer.from(evidence.statement, "hex"),
    signature: Buffer.from(evidence.signature, "hex"),
  });
}

export async function requestRosterApproval(
  policy: RosterPolicy,
  scope: EnrollmentScope,
): Promise<RosterRequest> {
  const expected = binding(rosterPolicy(policy), scope);
  const issued = now();
  const input = Buffer.concat([expected, number(issued)]);
  const reply = await setupReport(undefined, "prepare-roster-approval", input);
  const statement = operatorBytes(reply["statement"], 1024);
  const expires = reply["expires"];
  if (typeof expires !== "number" || !Number.isSafeInteger(expires) || expires <= issued)
    throw Error("verifier-failure");
  return Object.freeze({
    statement: Buffer.from(statement),
    async verify(bytes: Uint8Array): Promise<RosterGrant> {
      if (!(bytes instanceof Uint8Array) || bytes.length !== 64) throw Error("roster.signature");
      const signature = Buffer.from(bytes);
      if ((await checkApproval(input, now(), { statement, signature })) !== expires)
        throw Error("verifier-failure");
      const grant = Object.freeze({ expires });
      verified.set(grant, { expected, issued, signature, statement });
      return grant;
    },
  });
}

// Recheck the clock and the locked journal's binding *after* acquiring the
// SQLite writer lock. A failed transaction may retry during the same window.
export function rosterEvidence(
  grant: RosterGrant,
  policy: RosterPolicy,
  scope: EnrollmentScope,
): SignedApproval & { issued: number; claimed: number } {
  const stored = verified.get(grant);
  const time = now();
  if (
    !stored ||
    !Number.isSafeInteger(time) ||
    time < stored.issued ||
    time >= grant.expires ||
    !stored.expected.equals(binding(policy, scope))
  )
    throw Error("roster.unavailable");
  return {
    issued: stored.issued,
    claimed: time,
    statement: Buffer.from(stored.statement),
    signature: Buffer.from(stored.signature),
  };
}
