// Private registrar format. Neither an account claim nor this signed document
// crosses the public ballot interface. Sign only domain-separated digests.
import { createHash, createPublicKey, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

/** One vote-for-one contest: its name and the printed options, without the blank. */
export type Contest = [name: string, options: string[]];
/** The ballot definition fixed when the organizer creates an election. */
export interface ElectionSpec {
  epoch: string;
  title: string;
  contests: Contest[];
  start: number;
  stop: number;
}
/** The only package that leaves the registrar: manifest, sorted public keys and their digest. */
export interface ElectionBundle {
  spec: ElectionSpec;
  roll: string[];
  digest: string;
}
/** Trust policy pinned in a signed-roster store. Both keys are unpadded base64url Ed25519. */
export type RosterPolicy = Readonly<{
  district: string;
  style: string;
  issuerKey: string;
  reviewerKey: string;
}>;
/** The exact scope an issuer signs a roster for. */
export interface RosterRequest {
  version: "sv-request-1";
  origin: string;
  id: string;
  spec: ElectionSpec;
  district: string;
  style: string;
  policyDigest: string;
}
/** One eligible person: an opaque ID and a commitment to their account code. */
export interface RosterRecord {
  id: string;
  account: string;
  district: string;
  style: string;
}
export interface RosterPayload {
  version: "sv-roster-1";
  request: RosterRequest;
  records: RosterRecord[];
}
export interface SignedRoster {
  roster: RosterPayload;
  signature: string;
}
/** A roster whose scope, records and issuer signature have all been checked. */
export interface VerifiedRoster {
  digest: string;
  roster: RosterPayload;
}
/** What the independent reviewer approves before the organizer can lock the list. */
export interface ReviewPacket {
  version: "sv-review-1";
  request: RosterRequest;
  revision: number;
  historyHead: string;
  rosterDigest: string;
  bundle: ElectionBundle;
}
export interface Approval {
  version: "sv-approval-1";
  reviewDigest: string;
  signature: string;
}
/** The row an issuer writes for each person before account codes are committed. */
export interface RosterSource {
  id: string;
  accountCode: string;
  district: string;
  style: string;
}
export interface InspectedReview {
  reviewDigest: string;
  review: ReviewPacket;
  roster: RosterPayload;
}
export type DigestDomain = "policy" | "store" | "account" | "roster" | "review";
export type BundleValidator = (bundle: unknown, expectedDigest?: string) => ElectionBundle;

function check(ok: unknown, code: string): asserts ok {
  if (!ok) throw Object.assign(Error(code), { code });
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isArray = (value: unknown): value is unknown[] => Array.isArray(value);
function exact<Key extends string>(
  obj: unknown,
  fields: readonly Key[],
): obj is Record<Key, unknown> {
  return (
    isRecord(obj) &&
    Object.keys(obj).length === fields.length &&
    fields.every((key) => Object.hasOwn(obj, key))
  );
}
const hashValue = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const encoded = (s: unknown, n: number): s is string =>
  typeof s === "string" &&
  s.length === Math.ceil((n * 8) / 6) &&
  Buffer.from(s, "base64url").toString("base64url") === s;
const ordered = (_: string, value: unknown): unknown =>
  isRecord(value)
    ? Object.fromEntries(
        Object.keys(value)
          .toSorted()
          .map((key) => [key, value[key]]),
      )
    : value;

export function digest(kind: DigestDomain, value: unknown): string {
  return createHash("sha256")
    .update("SafeVote/registration-v1/" + kind + "\0")
    .update(JSON.stringify(value, ordered))
    .digest("hex");
}

function publicKey(encodedKey: string): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: encodedKey }, format: "jwk" });
}

export function rosterPolicy(input: unknown): RosterPolicy {
  const code = "invalid-roster-policy";
  check(exact(input, ["district", "style", "issuerKey", "reviewerKey"]), code);
  const name = (value: unknown): string => {
    check(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(value), code);
    return value;
  };
  const pin = (key: unknown): string => {
    check(encoded(key, 32) && key !== "A".repeat(43), code);
    check(publicKey(key).asymmetricKeyType === "ed25519", code);
    return key;
  };
  const district = name(input.district),
    style = name(input.style);
  const issuerKey = pin(input.issuerKey),
    reviewerKey = pin(input.reviewerKey);
  check(issuerKey !== reviewerKey, code);
  return Object.freeze({ district, style, issuerKey, reviewerKey });
}

export function validateOrigin(origin: unknown): asserts origin is string {
  let url;
  try {
    if (typeof origin !== "string") throw TypeError("invalid-origin");
    url = new URL(origin);
  } catch {
    throw Error("invalid-origin");
  }
  check(
    url.origin === origin &&
      (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost")),
    "invalid-origin",
  );
}

const text = (item: unknown): item is string => typeof item === "string";
/** Structural check only. `specification` in the domain module enforces the ballot rules. */
export function isElectionSpec(value: unknown): value is ElectionSpec {
  return (
    isRecord(value) &&
    text(value["epoch"]) &&
    text(value["title"]) &&
    typeof value["start"] === "number" &&
    typeof value["stop"] === "number" &&
    isArray(value["contests"]) &&
    value["contests"].every(
      (contest) =>
        isArray(contest) &&
        contest.length === 2 &&
        text(contest[0]) &&
        isArray(contest[1]) &&
        contest[1].every(text),
    )
  );
}

export function rosterRequest(
  policy: RosterPolicy,
  origin: unknown,
  id: unknown,
  spec: ElectionSpec,
): RosterRequest {
  validateOrigin(origin);
  check(
    typeof id === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id),
    "invalid-roster-request",
  );
  return {
    version: "sv-request-1",
    origin,
    id,
    spec,
    district: policy.district,
    style: policy.style,
    policyDigest: digest("policy", policy),
  };
}

// A request read from a file is accepted only when it is exactly what this
// policy would have produced for the same origin, election and manifest.
function scopedRequest(policy: RosterPolicy, value: unknown): RosterRequest {
  check(isRecord(value) && isElectionSpec(value["spec"]), "wrong-roster-scope");
  const request = rosterRequest(policy, value["origin"], value["id"], value["spec"]);
  check(isDeepStrictEqual(value, request), "wrong-roster-scope");
  return request;
}

// The issuer alone handles account codes. The portal can recompute a match for
// the signed-in principal, without receiving a reusable account code in the file.
export function accountCommitment(request: RosterRequest, code: unknown): string {
  check(encoded(code, 32), "invalid-reference");
  return digest("account", [request.origin, request.id, request.spec.epoch, code]);
}

function checkRecords(request: RosterRequest, records: unknown): asserts records is RosterRecord[] {
  check(isArray(records) && records.length > 0 && records.length <= 2048, "invalid-roster");
  let previous = "";
  const accounts = new Set<string>();
  for (const item of records) {
    check(exact(item, ["id", "account", "district", "style"]), "invalid-roster");
    const { id, account } = item;
    check(
      typeof id === "string" &&
        /^[0-9a-f]{32}$/.test(id) &&
        id > previous &&
        hashValue(account) &&
        !accounts.has(account),
      "invalid-roster",
    );
    check(item.district === request.district && item.style === request.style, "wrong-ballot-style");
    previous = id;
    accounts.add(account);
  }
}

export function issuePayload(policy: RosterPolicy, scope: unknown, source: unknown): RosterPayload {
  const request = scopedRequest(policy, scope);
  check(isArray(source), "invalid-roster");
  const records = source
    .map((item) => {
      check(exact(item, ["id", "accountCode", "district", "style"]), "invalid-roster");
      const { id, district, style } = item;
      const account = accountCommitment(request, item.accountCode);
      // Only text sorts meaningfully. checkRecords enforces the full ID format below.
      check(typeof id === "string", "invalid-roster");
      return { id, account, district, style };
    })
    .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  checkRecords(request, records);
  return { version: "sv-roster-1", request, records };
}

function verifySignature(key: string, value: string, signature: unknown, error: string): void {
  check(
    encoded(signature, 64) &&
      verify(null, Buffer.from(value, "hex"), publicKey(key), Buffer.from(signature, "base64url")),
    error,
  );
}

// With a scope, the signed request must equal it exactly. Without one (the
// offline reviewer), the file's own request is checked against the policy.
function verifySigned(
  policy: RosterPolicy,
  signed: unknown,
  scope?: RosterRequest,
): VerifiedRoster {
  check(exact(signed, ["roster", "signature"]), "invalid-roster");
  const { roster, signature } = signed;
  check(
    exact(roster, ["version", "request", "records"]) && roster.version === "sv-roster-1",
    "invalid-roster",
  );
  check(scope === undefined || isDeepStrictEqual(scope, roster.request), "wrong-roster-scope");
  const request = scopedRequest(policy, roster.request);
  const { records } = roster;
  checkRecords(request, records);
  const rosterDigest = digest("roster", roster);
  verifySignature(policy.issuerKey, rosterDigest, signature, "invalid-roster-signature");
  return { digest: rosterDigest, roster: { version: "sv-roster-1", request, records } };
}

export function verifyRoster(
  policy: RosterPolicy,
  request: RosterRequest,
  signed: unknown,
): VerifiedRoster {
  return verifySigned(policy, signed, request);
}

export function reviewPacket(
  request: RosterRequest,
  revision: number,
  historyHead: string,
  rosterDigest: string,
  bundle: ElectionBundle,
): ReviewPacket {
  return { version: "sv-review-1", request, revision, historyHead, rosterDigest, bundle };
}

export function verifyApproval(
  policy: RosterPolicy,
  review: ReviewPacket,
  approval: unknown,
): asserts approval is Approval {
  check(
    exact(approval, ["version", "reviewDigest", "signature"]) &&
      approval.version === "sv-approval-1" &&
      approval.reviewDigest === digest("review", review),
    "approval-required",
  );
  verifySignature(
    policy.reviewerKey,
    approval.reviewDigest,
    approval.signature,
    "invalid-approval",
  );
}

// Offline reviewer validation. validateBundle checks the existing public format
// including key order, distinctness, contest boundaries and the frozen digest.
export function inspectReview(
  policy: RosterPolicy,
  signed: unknown,
  review: unknown,
  validateBundle: BundleValidator,
): InspectedReview {
  const { digest: rosterDigest, roster } = verifySigned(policy, signed);
  check(isRecord(review) && isRecord(review["bundle"]), "invalid-review");
  const claimed = review["bundle"]["digest"];
  const bundle = validateBundle(
    review["bundle"],
    typeof claimed === "string" ? claimed : undefined,
  );
  const revision = review["revision"],
    historyHead = review["historyHead"];
  check(
    typeof revision === "number" &&
      Number.isSafeInteger(revision) &&
      revision >= 2 &&
      hashValue(historyHead) &&
      isDeepStrictEqual(bundle.spec, roster.request.spec) &&
      bundle.roll.length === roster.records.length,
    "invalid-review",
  );
  const packet = reviewPacket(roster.request, revision, historyHead, rosterDigest, bundle);
  check(isDeepStrictEqual(review, packet), "invalid-review");
  return { reviewDigest: digest("review", review), review: packet, roster };
}
