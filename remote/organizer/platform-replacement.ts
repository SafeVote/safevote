// Offline registrar authority. Only the trusted registrar supplies a permit,
// independently of the device's proof. Nothing here signs or changes the roll.
import { createHash, randomBytes } from "node:crypto";
import { digest } from "../format2/count-signer-checkpoint.ts";
import { frame, preparePlatformReplacement, type Pins } from "../format2/recording.ts";
import type { openPlatformClaims, PlatformHead } from "./platform-claim.ts";

interface Replacement extends Pins {
  readonly approved: string;
  readonly head: PlatformHead;
  readonly handle: string;
  readonly oldId: string;
  readonly newId: string;
}

export interface PlatformPermit extends Replacement {
  readonly nonce: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

export interface PlatformEvidence {
  readonly history: Uint8Array;
  readonly policy: Uint8Array;
  readonly credential: Uint8Array;
  readonly assertion: Uint8Array;
}

const lifetime = 5 * 60 * 1000;

function refuse(): never {
  throw Error("platform-replacement.unavailable");
}

/** Issue only after checking the voter, registration, policy and witnessed head.
 * Keep this record with the registrar. Never reconstruct it from a device reply. */
export function issuePlatformPermit(target: Replacement): PlatformPermit {
  const issuedAt = Date.now();
  return Object.freeze({
    ...target,
    head: Object.freeze({ ...target.head }),
    nonce: randomBytes(32).toString("hex"),
    issuedAt,
    expiresAt: issuedAt + lifetime,
  });
}

/** A closed authorization window still permits an audit of an existing claim. */
export function platformPermitCurrent(
  permit: Pick<PlatformPermit, "issuedAt" | "expiresAt">,
): boolean {
  const now = Date.now();
  return now >= permit.issuedAt && now < permit.expiresAt;
}

async function checkedClaim(permit: PlatformPermit, evidence: PlatformEvidence) {
  const { definition, election, approved, handle, oldId, newId, nonce, issuedAt, expiresAt } =
    permit;
  const { size, root } = permit.head;
  if (
    ![definition, election, approved, handle, oldId, newId, nonce, root].every(digest) ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    !Number.isSafeInteger(issuedAt) ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= issuedAt ||
    expiresAt - issuedAt > lifetime
  )
    refuse();
  const input = Buffer.concat([
    frame(evidence.history),
    frame(evidence.policy, 1024),
    frame(Buffer.from(approved, "hex")),
    frame(Buffer.from(handle, "hex")),
    frame(Buffer.from(nonce, "hex")),
    frame(evidence.credential, 256),
    frame(evidence.assertion, 4213),
  ]);
  const result = await preparePlatformReplacement({ definition, election }, input);
  if (
    Object.keys(result).length !== 7 ||
    result["handle"] !== handle ||
    result["oldId"] !== oldId ||
    result["newId"] !== newId ||
    result["nonce"] !== nonce ||
    result["size"] !== size ||
    result["root"] !== root ||
    typeof result["statement"] !== "string" ||
    result["statement"].length > 2048 ||
    !/^(?:[a-f0-9]{2})+$/.test(result["statement"])
  )
    refuse();
  const statement = Buffer.from(result["statement"], "hex");

  // Recognize retries without retaining the private proof or full voter list.
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([definition, election, issuedAt, expiresAt]))
    .update(input)
    .digest();
  return {
    statement,
    request: { election, handle, oldId, nonce, head: { size, root }, input: fingerprint },
  };
}

/** Check possession before offering the statement for review. No reservation is made. */
export async function checkPlatformRequest(
  permit: PlatformPermit,
  evidence: PlatformEvidence,
): Promise<Buffer> {
  const { statement } = await checkedClaim(permit, evidence);
  return statement;
}

/** Authenticate an exact existing reservation, including its original permit times.
 * The miss callback aborts the transaction. Recovery cannot authorize a new row. */
export async function verifyReservedPlatformReplacement(
  store: ReturnType<typeof openPlatformClaims>,
  permit: PlatformPermit,
  evidence: PlatformEvidence,
  reviewed: Buffer,
): Promise<void> {
  const { statement, request } = await checkedClaim(permit, evidence);
  if (!reviewed.equals(statement)) refuse();
  const saved = store.reserve(request, () => {
    throw Error("missing-reservation");
  });
  if (!statement.equals(saved)) refuse();
}

/** Approval covers the exact keep-earlier/device-change statement on every
 * attempt. A signer must wait for a successful, committed reservation. */
export async function reservePlatformReplacement(
  store: ReturnType<typeof openPlatformClaims>,
  permit: PlatformPermit,
  evidence: PlatformEvidence,
  approve: (statement: Uint8Array) => boolean,
): Promise<Uint8Array> {
  const window = { issuedAt: permit.issuedAt, expiresAt: permit.expiresAt };
  function fresh() {
    if (!platformPermitCurrent(window)) refuse();
  }
  fresh();
  const { statement, request } = await checkedClaim(permit, evidence);
  fresh();
  const consent: unknown = approve(Buffer.from(statement));
  if (consent !== true) refuse();
  fresh();
  const decision = store.reserve(request, () => {
    fresh();
    return statement;
  });
  fresh();
  if (!statement.equals(decision)) refuse();
  return statement;
}
