// Local issuer fixtures only. A live Login.gov or browser login is never invoked.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openLoginGovSandbox, sandboxIssuer } from "../remote/federation/login-gov.ts";
const { SignJWT, generateKeyPair, exportJWK } = createRequire(
  new URL("../remote/federation/package.json", import.meta.url),
)("jose");

const temp = mkdtempSync(join(tmpdir(), "sv-federation-")),
  file = join(temp, "replay.sqlite");
const previousFetch = globalThis.fetch;
let requests = 0;
globalThis.fetch = async () => {
  requests++;
  throw Error("network-forbidden");
};
let time = 1800000000;
const sandbox = sandboxIssuer,
  clientId = "urn:gov:gsa:openidconnect:synthetic-safevote";
const acr = "urn:acr.login.gov:verified",
  subject = randomUUID();
const accessToken = "synthetic-access-token",
  code = "synthetic-authorization-code";
const half = (value) => createHash("sha256").update(value).digest("hex").slice(0, 32);
const hash = (value) => Buffer.from(half(value), "hex").toString("base64url");
const error = /^Error: invalid-login$/;
let a, b;
try {
  const current = await generateKeyPair("RS256"),
    next = await generateKeyPair("RS256");
  const jwk = async (pair, kid) => ({
    ...(await exportJWK(pair.publicKey)),
    use: "sig",
    alg: "RS256",
    kid,
  });
  const keys = [await jwk(current, "current"), await jwk(next, "next")];
  const config = {
    enabled: true,
    issuer: sandbox,
    clientId,
    requiredAcr: acr,
    file,
    clock: () => time,
    jwks: { keys },
    keysExpireAt: time + 3600,
  };
  assert.throws(() => openLoginGovSandbox(), /login-disabled/);
  for (const changes of [
    { issuer: "https://secure.login.gov" },
    { issuer: sandbox + "/" },
    { clientId: "" },
    { requiredAcr: "" },
    { requiredAcr: "urn:acr.login.gov:verified-facial-match-preferred" },
    { file: ":memory:" },
    { keysExpireAt: time },
    { jwks: { keys: [] } },
    { jwks: { keys: [keys[0], keys[0]] } },
    { jwks: { keys: [{ ...keys[0], d: "private" }] } },
    { jwks: { keys: [{ ...keys[0], alg: "HS256" }] } },
    { jwks: { keys: [{ ...keys[0], n: "short" }] } },
    { enabled: JSON.parse('"true"') },
  ])
    assert.throws(() => openLoginGovSandbox({ ...config, ...changes }));
  a = openLoginGovSandbox(config);
  b = openLoginGovSandbox(config);
  assert.equal(statSync(file).mode & 0o077, 0);
  async function issue(
    tx,
    changes = {},
    header: Record<string, unknown> = { kid: "current" },
    key: CryptoKey | Uint8Array = current.privateKey,
  ) {
    const payload = {
      iss: sandbox,
      aud: clientId,
      sub: subject,
      iat: time,
      nbf: time,
      exp: time + 3600,
      nonce: tx.nonce,
      acr,
      jti: randomUUID(),
      at_hash: hash(accessToken),
      c_hash: hash(code),
      email: "unused@example.invalid",
      role: "admin",
      eligible: true,
      ...changes,
    };
    const idToken = await new SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", typ: "JWT", ...header })
      .sign(key);
    return { idToken, code, accessToken, state: tx.state, binding: tx.binding };
  }
  const tx = a.begin(),
    other = b.begin();
  const alt = openLoginGovSandbox({ ...config, requiredAcr: "urn:acr.login.gov:auth-only" });
  try {
    assert.throws(() => alt.checkState(tx.state, tx.binding), error);
  } finally {
    alt.close();
  }
  const singleton = openLoginGovSandbox({ ...config, jwks: { keys: [keys[0]] } });
  try {
    const test = singleton.begin();
    assert.deepEqual(await singleton.verify(await issue(test, {}, {})), {
      actor: { issuer: sandbox, subject },
      acr,
    });
  } finally {
    singleton.close();
  }
  assert(
    tx.state.length >= 22 &&
      tx.nonce.length >= 22 &&
      new Set([tx.nonce, tx.state, tx.binding]).size === 3,
  );
  assert.equal(b.checkState(tx.state, tx.binding), true);
  assert.throws(() => a.checkState(tx.state, other.binding), error);
  const good = await issue(tx, { jti: "once-only" });
  for (const changes of [
    { iss: "https://secure.login.gov" },
    { aud: "other" },
    { aud: [clientId, "other"] },
    { aud: [clientId] },
    { azp: "other-client" },
    { sub: "not-a-subject" },
    { sub: "00000000-0000-0000-0000-000000000000" },
    { iat: time - 1 },
    { iat: time + 1 },
    { nbf: time + 1 },
    { exp: time },
    { iat: time - 0.25 },
    { exp: time + 7.5 },
    { acr: "urn:acr.login.gov:auth-only", aal: "http://idmanagement.gov/ns/assurance/aal/2" },
    { acr: acr + " extra" },
    { nonce: other.nonce },
    { jti: 123 },
    { jti: "" },
    { c_hash: "x" },
    { at_hash: "x" },
  ])
    await assert.rejects(a.verify(await issue(tx, changes)), error);
  for (const claim of [
    "iss",
    "aud",
    "sub",
    "iat",
    "nbf",
    "exp",
    "nonce",
    "acr",
    "jti",
    "at_hash",
    "c_hash",
  ])
    await assert.rejects(a.verify(await issue(tx, { [claim]: undefined })), error);
  for (const header of [
    { kid: "missing" },
    {},
    { kid: "current", jku: "https://invalid.example/keys" },
    { kid: "current", jwk: keys[0] },
    { kid: "current", typ: "at+jwt" },
  ])
    await assert.rejects(a.verify(await issue(tx, {}, header)), error);
  await assert.rejects(a.verify(await issue(tx, {}, { kid: "current" }, next.privateKey)), error);
  await assert.rejects(
    a.verify(await issue(tx, {}, { kid: "current", alg: "HS256" }, randomBytes(32))),
    error,
  );
  const unsigned =
    Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url") +
    "." +
    good.idToken.split(".")[1] +
    ".";
  for (const changes of [
    { accessToken: "different" },
    { code: "different" },
    { state: other.state },
    { binding: other.binding },
    { idToken: unsigned },
    { idToken: "broken" },
    { idToken: "x".repeat(16385) },
  ])
    await assert.rejects(a.verify({ ...good, ...changes }), error);
  // Concurrent callbacks through independent SQLite connections can produce one principal only.
  const raced = await Promise.allSettled([a.verify(good), b.verify(good)]);
  assert.equal(raced.filter((r) => r.status === "rejected").length, 1);
  const expected = { actor: { issuer: sandbox, subject }, acr };
  assert.deepEqual(raced.find((r) => r.status === "fulfilled").value, expected);
  assert.throws(() => b.checkState(tx.state, tx.binding), error);
  a.close();
  a = openLoginGovSandbox(config);
  await assert.rejects(a.verify(good), error);
  await assert.rejects(a.verify(await issue(other, { jti: "once-only" })), error);
  // A different already-trusted rotation key passes without a network fetch.
  assert.deepEqual(
    await a.verify(await issue(other, { azp: clientId }, { kid: "next" }, next.privateKey)),
    expected,
  );
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    const saved = JSON.stringify(raw.prepare("SELECT * FROM sandbox_logins").all());
    for (const value of [
      good.idToken,
      tx.nonce,
      tx.state,
      tx.binding,
      accessToken,
      code,
      subject,
      "once-only",
    ])
      assert(!saved.includes(value));
  } finally {
    raw.close();
  }
  const expired = a.begin(),
    request = await issue(expired);
  time = expired.expires;
  await assert.rejects(a.verify(request), error);
  const racing = a.begin(),
    pending = a.verify(await issue(racing));
  time = racing.expires;
  await assert.rejects(pending, error);
  const nearExpiry = a.begin(),
    late = await issue(nearExpiry);
  time = config.keysExpireAt;
  await assert.rejects(b.verify(late), /expired-login-keys/);
  assert.throws(() => a.begin(), /expired-login-keys/);
  assert.equal(requests, 0);
  console.log(
    "Offline Login.gov sandbox checks passed for signature, exact claims, code binding, key rotation and replay.",
  );
} finally {
  globalThis.fetch = previousFetch;
  a?.close();
  b?.close();
  rmSync(temp, { recursive: true, force: true });
}
