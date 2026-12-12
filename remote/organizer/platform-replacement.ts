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

/** Approval covers the exact keep-earlier/device-change statement on every
 * attempt. A signer must wait for a successful, committed reservation. */
export async function reservePlatformReplacement(
  store: ReturnType<typeof openPlatformClaims>,
  permit: PlatformPermit,
  evidence: PlatformEvidence,
  approve: (statement: Uint8Array) => boolean,
): Promise<Uint8Array> {
  const { definition, election, approved, handle, oldId, newId, nonce, issuedAt, expiresAt } =
    permit;
  const { size, root } = permit.head;
  if (
    ![definition, election, approved, handle, oldId, newId, nonce, root].every(digest) ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    !Number.isSafeInteger(issuedAt) ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt - issuedAt > lifetime
  )
    refuse();
  function fresh() {
    const now = Date.now();
    if (now < issuedAt || now >= expiresAt) refuse();
  }
  fresh();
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
  fresh();
  const consent: unknown = approve(Buffer.from(statement));
  if (consent !== true) refuse();

  // Recognize retries without retaining the private proof or full voter list.
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([definition, election, issuedAt, expiresAt]))
    .update(input)
    .digest();
  fresh();
  const decision = store.reserve(
    { election, handle, oldId, nonce, head: { size, root }, input: fingerprint },
    () => {
      fresh();
      return statement;
    },
  );
  fresh();
  if (!statement.equals(decision)) refuse();
  return statement;
}
