// Private registrar format. Neither an account claim nor this signed document
// crosses the public ballot interface. Sign only domain-separated digests.
import { createHash, createPublicKey, verify } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

function check(ok, code) {
  if (!ok) throw Object.assign(Error(code), { code });
}
const exact = (obj, fields) =>
  !!obj &&
  typeof obj === "object" &&
  !Array.isArray(obj) &&
  Object.keys(obj).length === fields.length &&
  fields.every((key) => Object.hasOwn(obj, key));
const hashValue = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const encoded = (s, n) =>
  typeof s === "string" &&
  s.length === Math.ceil((n * 8) / 6) &&
  Buffer.from(s, "base64url").toString("base64url") === s;
const ordered = (_, value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, value[key]]),
      )
    : value;

export function digest(kind, value) {
  return createHash("sha256")
    .update("SafeVote/registration-v1/" + kind + "\0")
    .update(JSON.stringify(value, ordered))
    .digest("hex");
}

function publicKey(encodedKey) {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: encodedKey }, format: "jwk" });
}

export function rosterPolicy(input) {
  const code = "invalid-roster-policy";
  check(exact(input, ["district", "style", "issuerKey", "reviewerKey"]), code);
  const { district, style, issuerKey, reviewerKey } = input;
  for (const name of [district, style])
    check(typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(name), code);
  for (const key of [issuerKey, reviewerKey]) {
    check(encoded(key, 32) && key !== "A".repeat(43), code);
    check(publicKey(key).asymmetricKeyType === "ed25519", code);
  }
  check(issuerKey !== reviewerKey, code);
  return Object.freeze({ district, style, issuerKey, reviewerKey });
}

export function validateOrigin(origin) {
  let url;
  try {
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

export function rosterRequest(policy, origin, id, spec) {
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

// The issuer alone handles account codes. The portal can recompute a match for
// the signed-in principal, without receiving a reusable account code in the file.
export function accountCommitment(request, code) {
  check(encoded(code, 32), "invalid-reference");
  return digest("account", [request.origin, request.id, request.spec.epoch, code]);
}

function checkRecords(request, records) {
  check(Array.isArray(records) && records.length > 0 && records.length <= 2048, "invalid-roster");
  let previous = "";
  const accounts = new Set();
  for (const item of records) {
    check(exact(item, ["id", "account", "district", "style"]), "invalid-roster");
    check(
      typeof item.id === "string" &&
        /^[0-9a-f]{32}$/.test(item.id) &&
        item.id > previous &&
        hashValue(item.account) &&
        !accounts.has(item.account),
      "invalid-roster",
    );
    check(item.district === request.district && item.style === request.style, "wrong-ballot-style");
    previous = item.id;
    accounts.add(item.account);
  }
}

export function issuePayload(policy, request, source) {
  check(
    isDeepStrictEqual(request, rosterRequest(policy, request.origin, request.id, request.spec)),
    "wrong-roster-scope",
  );
  check(Array.isArray(source), "invalid-roster");
  const records = source
    .map((item) => {
      check(exact(item, ["id", "accountCode", "district", "style"]), "invalid-roster");
      return {
        id: item.id,
        account: accountCommitment(request, item.accountCode),
        district: item.district,
        style: item.style,
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  checkRecords(request, records);
  return { version: "sv-roster-1", request, records };
}

function verifySignature(key, value, signature, error) {
  check(
    encoded(signature, 64) &&
      verify(null, Buffer.from(value, "hex"), publicKey(key), Buffer.from(signature, "base64url")),
    error,
  );
}

export function verifyRoster(policy, request, signed) {
  check(
    exact(signed, ["roster", "signature"]) &&
      exact(signed.roster, ["version", "request", "records"]) &&
      signed.roster.version === "sv-roster-1",
    "invalid-roster",
  );
  check(
    isDeepStrictEqual(request, signed.roster.request) &&
      isDeepStrictEqual(request, rosterRequest(policy, request.origin, request.id, request.spec)),
    "wrong-roster-scope",
  );
  checkRecords(request, signed.roster.records);
  const rosterDigest = digest("roster", signed.roster);
  verifySignature(policy.issuerKey, rosterDigest, signed.signature, "invalid-roster-signature");
  return rosterDigest;
}

export function reviewPacket(request, revision, historyHead, rosterDigest, bundle) {
  return { version: "sv-review-1", request, revision, historyHead, rosterDigest, bundle };
}

export function verifyApproval(policy, review, approval) {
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
export function inspectReview(policy, signed, review, validateBundle) {
  const request = signed.roster.request;
  const rosterDigest = verifyRoster(policy, request, signed);
  const bundle = validateBundle(review.bundle, review.bundle.digest);
  check(
    Number.isSafeInteger(review.revision) &&
      review.revision >= 2 &&
      hashValue(review.historyHead) &&
      isDeepStrictEqual(bundle.spec, request.spec) &&
      bundle.roll.length === signed.roster.records.length &&
      isDeepStrictEqual(
        review,
        reviewPacket(request, review.revision, review.historyHead, rosterDigest, bundle),
      ),
    "invalid-review",
  );
  return digest("review", review);
}
