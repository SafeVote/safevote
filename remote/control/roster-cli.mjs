// Offline tools for separate issuer and reviewer workstations. Never expose
// their private keys to the organizer process, HTTP clients or shell arguments.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { validateBundle } from "./index.mjs";
import {
  digest,
  inspectReview,
  issuePayload,
  rosterPolicy,
  verifyApproval,
  verifyRoster,
} from "./roster.mjs";
process.umask(0o077);
const [action, ...files] = process.argv.slice(2);
const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));
const save = (path, body) => writeFileSync(path, body, { flag: "wx", mode: 0o600 });
const write = (path, value) => save(path, JSON.stringify(value, null, 2) + "\n");
const expected = (n) => {
  if (files.length !== n) throw Error("wrong-argument-count");
};
function attest(keyFile, pin, value) {
  const key = createPrivateKey(read(keyFile));
  if (
    key.asymmetricKeyType !== "ed25519" ||
    createPublicKey(key).export({ format: "jwk" }).x !== pin
  )
    throw Error("wrong-signing-key");
  return sign(null, Buffer.from(value, "hex"), key).toString("base64url");
}

function run() {
  if (action === "keygen") {
    expected(1);
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    save(files[0] + ".pem", privateKey.export({ format: "pem", type: "pkcs8" }));
    save(files[0] + ".pub", publicKey.export({ format: "jwk" }).x + "\n");
    return;
  }
  if (action === "policy") {
    expected(5);
    const [district, style, issuer, reviewer, out] = files;
    write(
      out,
      rosterPolicy({
        district,
        style,
        issuerKey: read(issuer).trim(),
        reviewerKey: read(reviewer).trim(),
      }),
    );
    return;
  }
  if (action === "issue") {
    expected(5);
    const [config, request, source, key, out] = files;
    const policy = rosterPolicy(json(config));
    const roster = issuePayload(policy, json(request), json(source));
    const signed = { roster, signature: attest(key, policy.issuerKey, digest("roster", roster)) };
    verifyRoster(policy, roster.request, signed);
    write(out, signed);
    return;
  }
  if (!["inspect", "approve", "verify"].includes(action)) throw Error("unknown-command");
  expected(action === "inspect" ? 3 : action === "approve" ? 6 : 5);
  const [config, input, packet, confirm, key, out] = files;
  const policy = rosterPolicy(json(config)),
    signed = json(input),
    review = json(packet);
  const reviewDigest = inspectReview(policy, signed, review, validateBundle);
  if (action === "inspect") {
    const { request, revision, rosterDigest, bundle } = review;
    console.log(
      JSON.stringify(
        {
          request,
          opensUTC: new Date(request.spec.start * 1000).toISOString(),
          closesUTC: new Date(request.spec.stop * 1000).toISOString(),
          voterIds: signed.roster.records.map((r) => r.id),
          enrolled: bundle.roll.length,
          revision,
          rosterDigest,
          packageDigest: bundle.digest,
          reviewDigest,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (action === "approve") {
    if (reviewDigest !== confirm) throw Error("review-changed");
    const approval = {
      version: "sv-approval-1",
      reviewDigest,
      signature: attest(key, policy.reviewerKey, reviewDigest),
    };
    verifyApproval(policy, review, approval);
    write(out, approval);
    return;
  }
  verifyApproval(policy, review, json(confirm));
  if (!isDeepStrictEqual(review.bundle, json(key))) throw Error("package-mismatch");
  console.log(review.bundle.digest);
}

try {
  run();
} catch (err) {
  // Avoid spilling roster fields or file contents from parse exceptions.
  console.error(
    /^[a-z]+(-[a-z]+)+$/.test(err.message)
      ? err.message
      : err.code === "EEXIST"
        ? "output-already-exists"
        : "invalid-roster-input",
  );
  process.exitCode = 1;
}
