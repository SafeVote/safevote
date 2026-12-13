// Reproducible software assertion for the frozen Chapter 5 signature case.
// The separate Chromium capture exercises real navigator.credentials.get.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createECDH, createPrivateKey, hash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyGeneratedPlatformElection } from "./test_witnessed_platform.ts";
import { generateWitnessedVectors } from "./webauthn-witnessed-vectors.ts";

const dir = mkdtempSync(join(tmpdir(), "sv-seeded-assertion-"));
try {
  const priv = hash("sha256", "SafeVote/WIRE-04/public-test-seed/v1/platform-assertion", "buffer");
  const ec = createECDH("prime256v1");
  ec.setPrivateKey(priv);
  const pk = ec.getPublicKey();
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: pk.subarray(1, 33).toString("base64url"),
      y: pk.subarray(33).toString("base64url"),
      d: priv.toString("base64url"),
    },
  });
  const path = join(dir, "synthetic.pem");
  writeFileSync(path, key.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 });
  const rp = "vote.example.test";
  let counter = 0;
  async function sign(challenge: number[]) {
    const client = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: Buffer.from(challenge).toString("base64url"),
        origin: "https://" + rp,
        crossOrigin: false,
      }),
    );
    const auth = Buffer.concat([hash("sha256", rp, "buffer"), Buffer.of(5, 0, 0, 0, ++counter)]);
    const sig = execFileSync(
      process.env["OPENSSL"] ?? "openssl",
      ["dgst", "-sha256", "-sign", path, "-sigopt", "nonce-type:1"],
      { input: Buffer.concat([auth, hash("sha256", client, "buffer")]) },
    );
    return [[...auth], [...client], [...sig]];
  }
  const fields = await generateWitnessedVectors([...pk], sign, true);
  assert.equal(
    hash("sha256", fields),
    "7d9a2641a2fc3133458ead429ca0132ba4c1fe8f1d3314c331ac1881c3eac191",
  );
  await verifyGeneratedPlatformElection(fields);
  console.log("Seeded ES256 election reproduced", Buffer.byteLength(fields), "bytes.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
