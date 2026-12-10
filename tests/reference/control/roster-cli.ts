// Offline tools for separate issuer and reviewer workstations. Never expose
// their private keys to the organizer process, HTTP clients or shell arguments.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { validateBundle } from "./index.ts";
import {
  digest,
  inspectReview,
  issuePayload,
  rosterPolicy,
  verifyApproval,
  verifyRoster,
} from "./roster.ts";
process.umask(0o077);
const [action, ...files] = process.argv.slice(2);
const read = (path: string): string => readFileSync(path, "utf8");
const json = (path: string): unknown => JSON.parse(read(path));
const save = (path: string, body: string | Buffer): void =>
  writeFileSync(path, body, { flag: "wx", mode: 0o600 });
const write = (path: string, value: unknown): void =>
  save(path, JSON.stringify(value, null, 2) + "\n");
// Returns the file argument at each position once the count is known to be right.
function expected(n: number): (index: number) => string {
  if (files.length !== n) throw Error("wrong-argument-count");
  return (index) => {
    const file = files[index];
    if (file === undefined) throw Error("wrong-argument-count");
    return file;
  };
}
function attest(keyFile: string, pin: string, value: string): string {
  const key = createPrivateKey(read(keyFile));
  if (
    key.asymmetricKeyType !== "ed25519" ||
    createPublicKey(key).export({ format: "jwk" }).x !== pin
  )
    throw Error("wrong-signing-key");
  return sign(null, Buffer.from(value, "hex"), key).toString("base64url");
}

function run(): void {
  if (action === "keygen") {
    const file = expected(1);
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    save(file(0) + ".pem", privateKey.export({ format: "pem", type: "pkcs8" }));
    save(file(0) + ".pub", publicKey.export({ format: "jwk" }).x + "\n");
    return;
  }
  if (action === "policy") {
    const file = expected(5);
    write(
      file(4),
      rosterPolicy({
        district: file(0),
        style: file(1),
        issuerKey: read(file(2)).trim(),
        reviewerKey: read(file(3)).trim(),
      }),
    );
    return;
  }
  if (action === "issue") {
    const file = expected(5);
    const policy = rosterPolicy(json(file(0)));
    const roster = issuePayload(policy, json(file(1)), json(file(2)));
    const signed = {
      roster,
      signature: attest(file(3), policy.issuerKey, digest("roster", roster)),
    };
    verifyRoster(policy, roster.request, signed);
    write(file(4), signed);
    return;
  }
  if (action !== "inspect" && action !== "approve" && action !== "verify")
    throw Error("unknown-command");
  const file = expected(action === "inspect" ? 3 : action === "approve" ? 6 : 5);
  const policy = rosterPolicy(json(file(0)));
  const { reviewDigest, review, roster } = inspectReview(
    policy,
    json(file(1)),
    json(file(2)),
    validateBundle,
  );
  if (action === "inspect") {
    const { request, revision, rosterDigest, bundle } = review;
    console.log(
      JSON.stringify(
        {
          request,
          opensUTC: new Date(request.spec.start * 1000).toISOString(),
          closesUTC: new Date(request.spec.stop * 1000).toISOString(),
          voterIds: roster.records.map((r) => r.id),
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
    if (reviewDigest !== file(3)) throw Error("review-changed");
    const approval = {
      version: "sv-approval-1",
      reviewDigest,
      signature: attest(file(4), policy.reviewerKey, reviewDigest),
    };
    verifyApproval(policy, review, approval);
    write(file(5), approval);
    return;
  }
  verifyApproval(policy, review, json(file(3)));
  if (!isDeepStrictEqual(review.bundle, json(file(4)))) throw Error("package-mismatch");
  console.log(review.bundle.digest);
}

try {
  run();
} catch (err) {
  // Avoid spilling roster fields or file contents from parse exceptions.
  const message = err instanceof Error ? err.message : "";
  console.error(
    /^[a-z]+(-[a-z]+)+$/.test(message)
      ? message
      : err instanceof Error && "code" in err && err.code === "EEXIST"
        ? "output-already-exists"
        : "invalid-roster-input",
  );
  process.exitCode = 1;
}
