// Post-code-exchange boundary only. No HTTP, key discovery or session issuance.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createLocalJWKSet, jwtVerify } from "jose";

export const sandboxIssuer = "https://idp.int.identitysandbox.gov";
const services = new Set([
  "urn:acr.login.gov:auth-only",
  "urn:acr.login.gov:verified",
  "urn:acr.login.gov:verified-facial-match-required",
]);
const transactionSeconds = 300;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const secret = () => randomBytes(32).toString("base64url");
const opaque = (s, limit) => typeof s === "string" && s.length <= limit && /^[!-~]+$/.test(s);
const digest = (...fields) => createHash("sha256").update(JSON.stringify(fields)).digest("hex");

function requireCheck(test, code = "invalid-login") {
  if (!test) throw Error(code);
}

// Login.gov's RS256 ID tokens bind both the authorization code and access token.
function matchesHash(value, claim) {
  if (!opaque(value, 8192) || typeof claim !== "string" || !/^[a-zA-Z0-9_-]{22}$/.test(claim))
    return false;
  const expected = createHash("sha256")
    .update(value, "ascii")
    .digest()
    .subarray(0, 16)
    .toString("base64url");
  return timingSafeEqual(Buffer.from(claim), Buffer.from(expected));
}

function trustedKeys(jwks) {
  requireCheck(
    Array.isArray(jwks?.keys) && jwks.keys.length >= 1 && jwks.keys.length <= 16,
    "invalid-login-keys",
  );
  const ids = new Set();
  for (const k of jwks.keys) {
    requireCheck(
      k?.kty === "RSA" &&
        (k.use === undefined || k.use === "sig") &&
        (k.alg === undefined || k.alg === "RS256") &&
        (k.key_ops === undefined ||
          (Array.isArray(k.key_ops) && k.key_ops.length === 1 && k.key_ops[0] === "verify")) &&
        (k.kid === undefined ? jwks.keys.length === 1 : opaque(k.kid, 256)) &&
        !ids.has(k.kid) &&
        !["d", "p", "q", "dp", "dq", "qi", "oth"].some((name) => Object.hasOwn(k, name)) &&
        k.e === "AQAB" &&
        typeof k.n === "string" &&
        /^[a-zA-Z0-9_-]{342,1366}$/.test(k.n),
      "invalid-login-keys",
    );
    const n = Buffer.from(k.n, "base64url");
    requireCheck(
      n.toString("base64url") === k.n && n[0] >= 128 && n.at(-1) % 2 === 1,
      "invalid-login-keys",
    );
    ids.add(k.kid);
  }
  // A local snapshot never follows a token's jku, jwk, or x5u.
  return createLocalJWKSet(jwks);
}

export function openLoginGovSandbox({
  enabled = false,
  issuer,
  clientId,
  requiredAcr,
  jwks,
  keysExpireAt,
  file,
  clock = () => Math.floor(Date.now() / 1000),
}: {
  enabled?: boolean;
  clock?: () => number;
  issuer?: string;
  clientId?: string;
  requiredAcr?: string;
  jwks?: unknown;
  keysExpireAt?: number;
  file?: string;
} = {}) {
  requireCheck(enabled === true, "login-disabled");
  requireCheck(
    issuer === sandboxIssuer &&
      opaque(clientId, 512) &&
      services.has(requiredAcr) &&
      typeof file === "string" &&
      file.length > 0 &&
      file !== ":memory:" &&
      Number.isSafeInteger(keysExpireAt),
    "invalid-login-config",
  );
  const now = () => {
    const time = clock();
    requireCheck(
      Number.isSafeInteger(time) && time > 0 && time < keysExpireAt,
      "expired-login-keys",
    );
    return time;
  };
  now();
  const keys = trustedKeys(jwks);
  try {
    closeSync(openSync(file, "wx", 0o600));
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS sandbox_logins(
      session TEXT PRIMARY KEY, nonce TEXT NOT NULL, created INTEGER NOT NULL,
      expires INTEGER NOT NULL, spent TEXT UNIQUE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sandbox_expiry ON sandbox_logins(expires)`);
  const sessionKey = (state, binding) =>
    digest("request", issuer, clientId, requiredAcr, state, binding);
  function begin() {
    const time = now(),
      expires = time + transactionSeconds;
    const state = secret(),
      nonce = secret(),
      binding = secret();
    db.prepare("DELETE FROM sandbox_logins WHERE expires<=?").run(time);
    db.prepare("INSERT INTO sandbox_logins VALUES (?,?,?,?,NULL)").run(
      sessionKey(state, binding),
      digest("nonce", nonce),
      time,
      expires,
    );
    // Only state and nonce go to the IdP. Keep binding in a separate secure browser session.
    return { state, nonce, binding, expires };
  }
  function pending(state, binding, time) {
    for (const s of [state, binding])
      requireCheck(typeof s === "string" && /^[a-zA-Z0-9_-]{43}$/.test(s));
    const row = db
      .prepare(
        `SELECT session,nonce,created FROM sandbox_logins
      WHERE session=? AND spent IS NULL AND created<=? AND expires>?`,
      )
      .get(sessionKey(state, binding), time, time);
    requireCheck(row);
    return row;
  }
  function checkState(state, binding) {
    pending(state, binding, now());
    return true;
  }
  async function verify({
    state,
    binding,
    idToken,
    code,
    accessToken,
  }: {
    state?: string;
    binding?: string;
    idToken?: string;
    code?: string;
    accessToken?: string;
  } = {}) {
    const time = now(),
      row = pending(state, binding, time);
    requireCheck(opaque(idToken, 16384));
    let verified;
    try {
      verified = await jwtVerify(idToken, keys, {
        algorithms: ["RS256"],
        issuer,
        audience: clientId,
        currentDate: new Date(time * 1000),
        maxTokenAge: transactionSeconds,
        clockTolerance: 0,
        requiredClaims: [
          "iss",
          "aud",
          "sub",
          "iat",
          "nbf",
          "exp",
          "jti",
          "nonce",
          "acr",
          "at_hash",
          "c_hash",
        ],
      });
    } catch {
      // Library errors may retain a decoded payload. Never forward them to callers or logs.
      throw Error("invalid-login");
    }
    const { payload: p, protectedHeader: h } = verified;
    requireCheck(
      Object.keys(h).every((k) => ["kid", "typ", "alg"].includes(k)) &&
        (h.typ === undefined || h.typ === "JWT") &&
        p.aud === clientId &&
        (p.azp === undefined || p.azp === clientId) &&
        p.acr === requiredAcr,
    );
    requireCheck(
      typeof p.sub === "string" &&
        uuid.test(p.sub) &&
        p.sub !== "00000000-0000-0000-0000-000000000000" &&
        opaque(p.jti, 256),
    );
    requireCheck(
      typeof p.nonce === "string" &&
        digest("nonce", p.nonce) === row.nonce &&
        matchesHash(code, p.c_hash) &&
        matchesHash(accessToken, p.at_hash),
    );
    requireCheck(
      [p.iat, p.nbf, p.exp].every(Number.isSafeInteger) &&
        p.nbf >= 0 &&
        p.iat >= row.created &&
        p.iat <= time,
    );
    // Check time again after signature verification and acquiring the writer
    // lock. One callback can spend each nonce and issuer/token ID.
    db.exec("BEGIN IMMEDIATE");
    try {
      const checkedAt = now();
      requireCheck(checkedAt >= time && p.exp > checkedAt);
      const result = db
        .prepare(
          `UPDATE OR IGNORE sandbox_logins SET spent=?, expires=max(expires,?)
        WHERE session=? AND nonce=? AND spent IS NULL AND expires>?`,
        )
        .run(digest("spent", issuer, p.jti), p.exp, row.session, row.nonce, checkedAt);
      requireCheck(result.changes === 1);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return { actor: { issuer, subject: p.sub }, acr: p.acr };
  }
  return { begin, checkState, verify, close: () => db.close() };
}
