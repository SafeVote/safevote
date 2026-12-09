// Post-code-exchange boundary only. No HTTP, key discovery or session issuance.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createLocalJWKSet, jwtVerify } from "jose";
import type { JWK } from "jose";
import { statement } from "../sqlite.ts";

export const sandboxIssuer = "https://idp.int.identitysandbox.gov";
const services = new Set([
  "urn:acr.login.gov:auth-only",
  "urn:acr.login.gov:verified",
  "urn:acr.login.gov:verified-facial-match-required",
]);
const transactionSeconds = 300;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const secret = () => randomBytes(32).toString("base64url");
const opaque = (s: unknown, limit: number): s is string =>
  typeof s === "string" && s.length <= limit && /^[!-~]+$/.test(s);
const token = (s: unknown): s is string => typeof s === "string" && /^[a-zA-Z0-9_-]{43}$/.test(s);
const isArray = (value: unknown): value is unknown[] => Array.isArray(value);
const safeInteger = (n: unknown): n is number => Number.isSafeInteger(n);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const digest = (...fields: unknown[]): string =>
  createHash("sha256").update(JSON.stringify(fields)).digest("hex");

function requireCheck(test: unknown, code = "invalid-login"): asserts test {
  if (!test) throw Error(code);
}

export interface LoginGovOptions {
  /** Must be exactly `true`. The verifier is off unless a deployment opts in. */
  enabled?: boolean;
  /** Unix seconds. Tests supply a fixed clock. */
  clock?: () => number;
  issuer?: string;
  clientId?: string;
  requiredAcr?: string;
  /** A reviewed local snapshot of the issuer's signing keys. It is never fetched. */
  jwks?: unknown;
  /** Unix seconds after which the snapshot must be replaced. */
  keysExpireAt?: number;
  /** SQLite file that records pending and spent sign-in transactions. */
  file?: string;
}
/** Send state and nonce to the IdP. Keep binding in a separate secure browser session. */
export interface LoginTransaction {
  state: string;
  nonce: string;
  binding: string;
  expires: number;
}
/** What the callback and the back-channel code exchange returned. All of it is untrusted. */
export interface LoginCallback {
  state?: unknown;
  binding?: unknown;
  idToken?: unknown;
  code?: unknown;
  accessToken?: unknown;
}
export interface VerifiedLogin {
  actor: { issuer: string; subject: string };
  acr: string;
}
export interface LoginGovSandbox {
  begin(): LoginTransaction;
  checkState(state: unknown, binding: unknown): true;
  verify(callback?: LoginCallback): Promise<VerifiedLogin>;
  close(): void;
}

// Login.gov's RS256 ID tokens bind both the authorization code and access token.
function matchesHash(value: unknown, claim: unknown): boolean {
  if (!opaque(value, 8192) || typeof claim !== "string" || !/^[a-zA-Z0-9_-]{22}$/.test(claim))
    return false;
  const expected = createHash("sha256")
    .update(value, "ascii")
    .digest()
    .subarray(0, 16)
    .toString("base64url");
  return timingSafeEqual(Buffer.from(claim), Buffer.from(expected));
}

// The checks that concern one key alone: RS256 verification only, public parts only.
function isVerificationKey(k: unknown): k is JWK & { n: string } {
  return (
    isRecord(k) &&
    k["kty"] === "RSA" &&
    (k["use"] === undefined || k["use"] === "sig") &&
    (k["alg"] === undefined || k["alg"] === "RS256") &&
    (k["key_ops"] === undefined ||
      (isArray(k["key_ops"]) && k["key_ops"].length === 1 && k["key_ops"][0] === "verify")) &&
    !["d", "p", "q", "dp", "dq", "qi", "oth"].some((name) => Object.hasOwn(k, name)) &&
    k["e"] === "AQAB" &&
    typeof k["n"] === "string" &&
    /^[a-zA-Z0-9_-]{342,1366}$/.test(k["n"])
  );
}

function trustedKeys(jwks: unknown): ReturnType<typeof createLocalJWKSet> {
  const listed: unknown = isRecord(jwks) ? jwks["keys"] : undefined;
  requireCheck(isArray(listed) && listed.length >= 1 && listed.length <= 16, "invalid-login-keys");
  const ids = new Set<unknown>();
  const keys: JWK[] = [];
  for (const k of listed) {
    requireCheck(
      isVerificationKey(k) &&
        (k.kid === undefined ? listed.length === 1 : opaque(k.kid, 256)) &&
        !ids.has(k.kid),
      "invalid-login-keys",
    );
    const n = Buffer.from(k.n, "base64url");
    requireCheck(
      n.toString("base64url") === k.n && (n[0] ?? 0) >= 128 && (n.at(-1) ?? 0) % 2 === 1,
      "invalid-login-keys",
    );
    ids.add(k.kid);
    keys.push(k);
  }
  // A local snapshot never follows a token's jku, jwk, or x5u.
  return createLocalJWKSet({ keys });
}

export function openLoginGovSandbox({
  enabled = false,
  issuer: configuredIssuer,
  clientId: configuredClient,
  requiredAcr: configuredAcr,
  jwks,
  keysExpireAt: configuredExpiry,
  file,
  clock = () => Math.floor(Date.now() / 1000),
}: LoginGovOptions = {}): LoginGovSandbox {
  // Callers may pass configuration read from JSON, so a truthy non-boolean must not enable it.
  requireCheck(typeof enabled === "boolean" && enabled, "login-disabled");
  requireCheck(
    configuredIssuer === sandboxIssuer &&
      opaque(configuredClient, 512) &&
      typeof configuredAcr === "string" &&
      services.has(configuredAcr) &&
      typeof file === "string" &&
      file.length > 0 &&
      file !== ":memory:" &&
      safeInteger(configuredExpiry),
    "invalid-login-config",
  );
  // Checked values, bound once so that every function below sees their types.
  const issuer = configuredIssuer,
    clientId = configuredClient,
    requiredAcr = configuredAcr,
    keysExpireAt = configuredExpiry;
  const now = (): number => {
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
    if (!(err instanceof Error && "code" in err && err.code === "EEXIST")) throw err;
  }
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS sandbox_logins(
      session TEXT PRIMARY KEY, nonce TEXT NOT NULL, created INTEGER NOT NULL,
      expires INTEGER NOT NULL, spent TEXT UNIQUE
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sandbox_expiry ON sandbox_logins(expires)`);
  const sessionKey = (state: string, binding: string): string =>
    digest("request", issuer, clientId, requiredAcr, state, binding);
  interface PendingLogin {
    session: string;
    nonce: string;
    created: number;
  }
  function begin(): LoginTransaction {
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
  function pending(state: unknown, binding: unknown, time: number): PendingLogin {
    requireCheck(token(state) && token(binding));
    const row = statement<PendingLogin>(
      db,
      `SELECT session,nonce,created FROM sandbox_logins
      WHERE session=? AND spent IS NULL AND created<=? AND expires>?`,
    ).get(sessionKey(state, binding), time, time);
    requireCheck(row);
    return row;
  }
  function checkState(state: unknown, binding: unknown): true {
    pending(state, binding, now());
    return true;
  }
  async function verify({
    state,
    binding,
    idToken,
    code,
    accessToken,
  }: LoginCallback = {}): Promise<VerifiedLogin> {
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
        (p["azp"] === undefined || p["azp"] === clientId) &&
        p["acr"] === requiredAcr,
    );
    const { sub, jti, iat, nbf, exp } = p,
      nonce = p["nonce"];
    requireCheck(
      typeof sub === "string" &&
        uuid.test(sub) &&
        sub !== "00000000-0000-0000-0000-000000000000" &&
        opaque(jti, 256),
    );
    requireCheck(
      typeof nonce === "string" &&
        digest("nonce", nonce) === row.nonce &&
        matchesHash(code, p["c_hash"]) &&
        matchesHash(accessToken, p["at_hash"]),
    );
    requireCheck(
      safeInteger(iat) &&
        safeInteger(nbf) &&
        safeInteger(exp) &&
        nbf >= 0 &&
        iat >= row.created &&
        iat <= time,
    );
    // Check time again after signature verification and acquiring the writer
    // lock. One callback can spend each nonce and issuer/token ID.
    db.exec("BEGIN IMMEDIATE");
    try {
      const checkedAt = now();
      requireCheck(checkedAt >= time && exp > checkedAt);
      const result = db
        .prepare(
          `UPDATE OR IGNORE sandbox_logins SET spent=?, expires=max(expires,?)
        WHERE session=? AND nonce=? AND spent IS NULL AND expires>?`,
        )
        .run(digest("spent", issuer, jti), exp, row.session, row.nonce, checkedAt);
      requireCheck(result.changes === 1);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return { actor: { issuer, subject: sub }, acr: requiredAcr };
  }
  return { begin, checkState, verify, close: () => db.close() };
}
