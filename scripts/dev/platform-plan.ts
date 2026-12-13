// Private registrar preparation for a supervised mixed test election. Role
// signatures are requested only when the lifecycle returns a reserved statement.
import { createHash, hash, randomBytes } from "node:crypto";
import type { TestAuthorities } from "../../remote/format2/authorities.ts";
import {
  attachPlatformReplacement,
  challengePlatformReplacement,
  verifyHead,
} from "../../remote/format2/recording.ts";
import type { PublicElection } from "../../remote/format2/setup.ts";
import {
  checkPlatformRequest,
  platformPermitCurrent,
  type PlatformEvidence,
  type PlatformPermit,
} from "../../remote/organizer/platform-replacement.ts";

export interface PlatformPlan {
  readonly permit: PlatformPermit;
  readonly evidence: PlatformEvidence;
  readonly statement: Buffer;
  readonly binding: Buffer;
  sign(reserved: Buffer): Promise<Buffer>;
  signed(): Buffer | undefined;
}

function refuse(): never {
  throw Error("platform-replacement.unavailable");
}

function readBase64url(text: string, maximum: number): Buffer {
  if (!text || text.length > Math.ceil((maximum * 4) / 3)) refuse();
  const bytes = Buffer.from(text, "base64url");
  if (!bytes.length || bytes.length > maximum || bytes.toString("base64url") !== text) refuse();
  return bytes;
}

function fresh(permit: PlatformPermit) {
  if (!platformPermitCurrent(permit)) refuse();
}

export async function preparePlatformPlan(
  election: PublicElection,
  authorities: TestAuthorities,
  prompt: (text: string) => Promise<string>,
): Promise<PlatformPlan> {
  const pins = Object.freeze({ ...election.pins });
  const history = Buffer.from(election.history);
  const handle = Buffer.from(election.primary.handle);
  const oldId = hash("sha256", election.primary.credential);
  const issuer = authorities.issuer.row,
    reviewer = authorities.reviewer.row;
  if (Buffer.from(issuer.publicKey).equals(reviewer.publicKey)) refuse();
  const signIssuer = issuer.sign.bind(issuer),
    signReviewer = reviewer.sign.bind(reviewer);
  const head = Object.freeze(await verifyHead(pins, history));
  const point = readBase64url(await prompt("Voting passkey public key (base64url)"), 65);
  if (point.length !== 65 || point[0] !== 4) refuse();
  const issuedAt = Date.now();
  const proof = await challengePlatformReplacement(pins, history, handle, randomBytes(32), point);
  if (proof.oldId !== oldId || proof.size !== head.size || proof.root !== head.root) refuse();
  const { statement, policy, credential } = proof;
  const permit: PlatformPermit = Object.freeze({
    ...pins,
    head,
    oldId,
    newId: proof.newId,
    handle: proof.handle,
    approved: proof.approved,
    nonce: proof.nonce,
    issuedAt,
    expiresAt: issuedAt + 5 * 60 * 1000,
  });
  fresh(permit);
  console.log("Voting passkey challenge " + proof.challenge.toString("hex"));
  const assertion = readBase64url(await prompt("Voting passkey assertion (base64url)"), 4213);
  fresh(permit);
  const checked = await checkPlatformRequest(permit, { history, policy, credential, assertion });
  if (!checked.equals(statement)) refuse();
  fresh(permit);
  const binding = createHash("sha256")
    .update("safevote/test-platform-plan/v1\0")
    .update(
      JSON.stringify([
        pins.definition,
        pins.election,
        head.size,
        head.root,
        permit.issuedAt,
        permit.expiresAt,
        permit.handle,
        permit.oldId,
        permit.newId,
        permit.nonce,
        permit.approved,
        hash("sha256", history),
        hash("sha256", statement),
        hash("sha256", assertion),
      ]),
    )
    .digest();
  let body: Buffer | undefined;
  let attempt: Promise<Buffer> | undefined;
  async function signOnce() {
    fresh(permit);
    const first = await signIssuer("roll-amend", Buffer.from(statement), pins.election);
    fresh(permit);
    const second = await signReviewer("roll-amend", Buffer.from(statement), pins.election);
    fresh(permit);
    const result = await attachPlatformReplacement(
      pins,
      history,
      handle,
      credential,
      statement,
      first,
      second,
    );
    fresh(permit);
    body = result;
    return result;
  }
  return Object.freeze({
    permit,
    get evidence() {
      return {
        history: Buffer.from(history),
        policy: Buffer.from(policy),
        credential: Buffer.from(credential),
        assertion: Buffer.from(assertion),
      };
    },
    get statement() {
      return Buffer.from(statement);
    },
    get binding() {
      return Buffer.from(binding);
    },
    signed() {
      return body && Buffer.from(body);
    },
    async sign(reserved: Buffer) {
      if (!Buffer.isBuffer(reserved) || !reserved.equals(statement)) refuse();
      fresh(permit);
      // Latch before invoking external signing callbacks, including on failure.
      attempt ??= Promise.resolve().then(signOnce);
      return Buffer.from(await attempt);
    },
  });
}
