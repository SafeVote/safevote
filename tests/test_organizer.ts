// Real HTTP adapter with local-only credentials. Never follow a provider redirect.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { request } from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import { createHash, createHmac, randomBytes, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { clientAddress, clientNetwork, startOrganizer } from "../remote/organizer/server.ts";
import type { Organizer } from "../remote/organizer/server.ts";
import { statement } from "../remote/sqlite.ts";
import { en as organizerMessages } from "../ui/i18n/locales/en/organizer.ts";
const dir = mkdtempSync(join(tmpdir(), "sv-control-"));
const google = { clientId: "demo-client", clientSecret: "example-secret" };
let app: Organizer | undefined;
function live(): Organizer {
  assert(app);
  return app;
}
function port(): number {
  const address = live().server.address();
  assert(address !== null && typeof address !== "string");
  return address.port;
}
const stop = (): Promise<unknown> => new Promise((resolve) => live().server.close(resolve));
function send(
  path: string,
  body?: unknown,
  origin = live().origin,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(live().origin + path, {
    redirect: "manual",
    headers,
    ...(body !== undefined && {
      method: "POST",
      headers: { "Content-Type": "application/json", origin, ...headers },
      body: JSON.stringify(body),
    }),
  });
}
async function json(response: Response | Promise<Response>): Promise<Record<string, unknown>> {
  const value: unknown = await (await response).json();
  assert(typeof value === "object" && value !== null && !Array.isArray(value));
  return { ...value };
}
const status = async (response: Promise<Response>): Promise<number> => (await response).status;
// Run a list of independent requests together and report each status.
const statuses = (responses: Promise<Response>[]): Promise<number[]> =>
  Promise.all(responses.map(status));
const times = <Item>(n: number, make: () => Item): Item[] => Array.from({ length: n }, make);
const forwarded = (chain: string): Record<string, string> => ({ "X-Forwarded-For": chain });
const preview = (chain?: string): Promise<Response> =>
  send("/join/preview", { token: "x" }, undefined, chain === undefined ? {} : forwarded(chain));

// Stands in for a completed passkey sign-in, which needs a browser authenticator:
// stores an account and a session, then signs the session cookie as the portal does.
function signIn(directory: string, user: string): Record<string, string> {
  const secret = readFileSync(join(directory, "session-secret"), "utf8");
  const token = randomBytes(24).toString("base64url"),
    at = new Date().toISOString();
  const accounts = new DatabaseSync(join(directory, "identity.sqlite"));
  try {
    accounts
      .prepare(
        "INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,0,?,?)",
      )
      .run(user, "Organizer " + user, user + "@organizer.invalid", at, at);
    accounts
      .prepare(
        "INSERT INTO session (id,expiresAt,token,createdAt,updatedAt,userId) VALUES (?,?,?,?,?,?)",
      )
      .run("session-" + user, new Date(Date.now() + 3600000).toISOString(), token, at, at, user);
  } finally {
    accounts.close();
  }
  const mac = createHmac("sha256", secret).update(token).digest("base64");
  return { cookie: "sv-organizer.session_token=" + encodeURIComponent(token + "." + mac) };
}
const pin = (): string | undefined =>
  generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x;

// A new passkey, made here in software and reported as a browser reports one
// that carries no attestation. It lets the whole sign-up run over HTTP.
const cborHead = (major: number, length: number): Buffer =>
  length < 24 ? Buffer.from([major | length]) : Buffer.from([major | 24, length]);
const cborBytes = (value: Uint8Array): Buffer =>
  Buffer.concat([cborHead(0x40, value.length), value]);
const cborText = (value: string): Buffer =>
  Buffer.concat([cborHead(0x60, value.length), Buffer.from(value)]);
function newPasskey(challenge: unknown, origin: string): Record<string, unknown> {
  const { x = "", y = "" } = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({
    format: "jwk",
  });
  const id = randomBytes(32);
  const authenticatorData = Buffer.concat([
    createHash("sha256").update(new URL(origin).hostname).digest(),
    // The person was present and verified, and a new credential follows.
    Buffer.from([0x45]),
    Buffer.alloc(4),
    Buffer.alloc(16),
    Buffer.from([0, id.length]),
    id,
    // The public key as COSE: an ES256 key on P-256 with its two coordinates.
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
    cborBytes(Buffer.from(x, "base64url")),
    Buffer.from([0x22]),
    cborBytes(Buffer.from(y, "base64url")),
  ]);
  const attestation = Buffer.concat([
    Buffer.from([0xa3]),
    cborText("fmt"),
    cborText("none"),
    cborText("attStmt"),
    Buffer.from([0xa0]),
    cborText("authData"),
    cborBytes(authenticatorData),
  ]);
  const clientData = { type: "webauthn.create", challenge, origin, crossOrigin: false };
  return {
    id: id.toString("base64url"),
    rawId: id.toString("base64url"),
    type: "public-key",
    response: {
      clientDataJSON: Buffer.from(JSON.stringify(clientData)).toString("base64url"),
      attestationObject: attestation.toString("base64url"),
      transports: ["internal"],
    },
    authenticatorAttachment: "platform",
  };
}
// The cookies a reply set, as the next request sends them back.
const cookiesOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");

try {
  // Rate limits are keyed on one address or, for IPv6, on the /64 a subscriber controls.
  assert.equal(clientNetwork("192.0.2.7"), "192.0.2.7");
  assert.equal(clientNetwork("::ffff:192.0.2.7"), "192.0.2.7");
  assert.equal(clientNetwork("::FFFF:c000:207"), "192.0.2.7");
  assert.equal(clientNetwork("2001:DB8:1:2:3:4:5:6"), "2001:db8:1:2::");
  assert.equal(clientNetwork("2001:db8:1:2::192.0.2.7"), "2001:db8:1:2::");
  assert.equal(clientNetwork("2001:db8::1"), "2001:db8:0:0::");
  assert.equal(clientNetwork("fe80::1%en0"), "fe80:0:0:0::");
  assert.equal(clientNetwork("::1"), "0:0:0:0::");
  for (const text of ["", "unknown", "203.0.113.9:443", "[::1]", "1.2.3", "2001:db8::/64"])
    assert.equal(clientNetwork(text), null);
  // Only the configured number of nearest hops is believed. Everything else is the peer.
  const chain = "198.51.100.1, 203.0.113.9";
  assert.equal(clientAddress("10.0.0.1", chain, 0), "10.0.0.1");
  assert.equal(clientAddress("10.0.0.1", chain, 1), "203.0.113.9");
  assert.equal(clientAddress("10.0.0.1", chain, 2), "198.51.100.1");
  assert.equal(clientAddress("10.0.0.1", chain, 3), "10.0.0.1");
  assert.equal(clientAddress("10.0.0.1", ["192.0.2.1", chain], 1), "203.0.113.9");
  assert.equal(clientAddress("10.0.0.1", "203.0.113.9, spoofed", 1), "10.0.0.1");
  assert.equal(clientAddress("10.0.0.1", "2001:db8:1:2::9", 1), "2001:db8:1:2::");
  // Some proxies append the source port or bracket an IPv6 address.
  assert.equal(clientAddress("10.0.0.1", "192.0.2.1, 198.51.100.9:55123", 1), "198.51.100.9");
  assert.equal(clientAddress("10.0.0.1", "[2001:db8:1:2::9]:443", 1), "2001:db8:1:2::");
  assert.equal(clientAddress("10.0.0.1", "[2001:db8:1:2::9]", 1), "2001:db8:1:2::");
  assert.equal(clientAddress("10.0.0.1", "[::ffff:192.0.2.7]:8443", 1), "192.0.2.7");
  for (const odd of ["198.51.100.9:", "198.51.100.9:port", "[2001:db8::9", "[spoofed]:1", ":443"])
    assert.equal(clientAddress("10.0.0.1", odd, 1), "10.0.0.1");
  assert.equal(clientAddress("::ffff:10.0.0.1", undefined, 1), "10.0.0.1");
  assert.equal(clientAddress(undefined, undefined, 0), "0.0.0.0");

  await assert.rejects(startOrganizer(dir, { port: 0, tls: {} }), /missing-auth-secret/);
  await assert.rejects(startOrganizer(dir, { port: 0, secret: "short" }), /missing-auth-secret/);
  await assert.rejects(
    startOrganizer(dir, { port: 0, google: { clientId: "misconfigured" } }),
    /incomplete-google-config/,
  );
  await Promise.all(
    [-1, 1.5, 17].map((trustedProxies) =>
      assert.rejects(startOrganizer(dir, { port: 0, trustedProxies }), /invalid-trusted/),
    ),
  );
  await assert.rejects(
    startOrganizer(dir, { port: 0, rateLimits: { manage: 0 } }),
    /invalid-rate-limits/,
  );
  await assert.rejects(
    startOrganizer(join(dir, "unlimited"), { port: 0, limits: { elections: 0 } }),
    /invalid-limits/,
  );
  app = await startOrganizer(dir, { port: 0, rateLimits: { join: 3 } });
  assert.equal(statSync(join(dir, "session-secret")).mode & 0o777, 0o600);
  const landing = await send("/");
  assert.equal(landing.status, 200);
  assert.match(landing.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(landing.headers.get("referrer-policy"), "no-referrer");
  // A browser must never be told to pin plain loopback HTTP.
  assert.equal(landing.headers.has("strict-transport-security"), false);
  assert.deepEqual(await json(send("/manage/session")), {
    name: null,
    google: false,
    boundOnly: false,
  });
  assert.deepEqual(
    await statuses(
      [
        "/session-secret",
        "/identity.sqlite",
        "/roll.sqlite",
        "/manage/auth/get-session",
        "/manage/auth/keys",
        "/cast",
        "/status",
        "/election",
      ].map((path) => send(path)),
    ),
    times(8, () => 404),
  );
  assert.deepEqual(
    await statuses(
      [
        "invite",
        "freeze",
        "create",
        "export",
        "view",
        "join/preview",
        "roster-request",
        "import-roster",
        "review",
      ].map((path) =>
        send("/manage/" + path, { actor: { issuer: live().origin, subject: "spoofed" } }),
      ),
    ),
    times(9, () => 401),
  );
  assert.equal((await send("/manage/create", {}, "https://untrusted.invalid")).status, 403);
  assert.equal((await send("/manage/auth/sign-in/social", { provider: "google" })).status, 404);
  assert.equal((await send("/manage/auth/sign-up/email", { email: "a@b.invalid" })).status, 404);
  assert.equal((await send("/join/preview", { token: "x".repeat(65537) })).status, 413);
  assert.partialDeepStrictEqual(
    await json(send("/manage/auth/passkey/generate-register-options")),
    {
      rp: { id: "localhost" },
      authenticatorSelection: { userVerification: "required", residentKey: "required" },
    },
  );
  // With no trusted proxy the header is ignored, so rotating it buys nothing.
  // The oversized request above was the first of three allowed for this peer.
  assert.deepEqual(await statuses([preview("203.0.113.1"), preview("203.0.113.2")]), [400, 400]);
  const refused = await preview("203.0.113.3");
  assert.equal(refused.status, 429);
  assert.deepEqual(await json(refused), { error: "slow-down" });
  await stop();

  // One trusted proxy: the address it appended is the client, whatever the client claimed.
  const limited = join(dir, "limited");
  app = await startOrganizer(limited, {
    port: 0,
    trustedProxies: 1,
    rateLimits: { join: 3, manage: 6 },
    limits: { elections: 2, invitations: 2 },
  });
  assert.deepEqual(await statuses(times(3, () => preview("203.0.113.9"))), [400, 400, 400]);
  assert.equal(await status(preview("203.0.113.9")), 429);
  assert.equal(await status(preview("198.51.100.77, 203.0.113.9")), 429);
  assert.equal(await status(preview("203.0.113.9, 203.0.113.10")), 400);
  assert.deepEqual(await statuses(times(3, () => preview("2001:db8:1:2::1"))), [400, 400, 400]);
  assert.equal(await status(preview("2001:db8:1:2:ffff:ffff:ffff:9")), 429);
  assert.equal(await status(preview("2001:db8:1:3::1")), 400);
  // A request that skipped the proxy is counted against its own connection.
  assert.deepEqual(await statuses(times(3, () => preview())), [400, 400, 400]);
  assert.equal(await status(preview()), 429);
  // The account limiter sees the same derived address, not the shared proxy.
  const registerOptions = (client: string): Promise<Response> =>
    send("/manage/auth/passkey/generate-register-options", undefined, undefined, forwarded(client));
  const flood = await statuses(times(80, () => registerOptions("203.0.113.20")));
  assert(flood.includes(200) && flood.includes(429));
  // It answers with the portal’s own code, and says when to come back.
  const flooded = await registerOptions("203.0.113.20");
  assert.equal(flooded.status, 429);
  assert.deepEqual(await json(flooded), { error: "slow-down" });
  assert.match(flooded.headers.get("content-type") ?? "", /^application\/json/);
  assert.match(flooded.headers.get("retry-after") ?? "", /^[1-9]\d?$/);
  assert.equal(await status(registerOptions("203.0.113.21")), 200);

  // Organizer writes are limited for each account and address, and capped in the store.
  const first = { ...signIn(limited, "first"), ...forwarded("203.0.113.50") };
  const manage = (
    path: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = first,
  ): Promise<Response> => send("/manage/" + path, body, undefined, headers);
  const opening = Math.floor(Date.now() / 1000) + 86400;
  const ballot = {
    title: "Cedar County election",
    contests: [["Library", ["Yes", "No"]]],
    start: opening,
    stop: opening + 3600,
  };
  const created = await manage("create", ballot);
  assert.equal(created.status, 201);
  const { id } = await json(created);
  assert.equal(await status(manage("create", ballot)), 201);
  const third = await manage("create", ballot);
  assert.equal(third.status, 400);
  assert.deepEqual(await json(third), { error: "election-limit-reached" });
  const invited = await manage("invite", { id, label: "Resident A" });
  assert.equal(invited.status, 201);
  const { seatId } = await json(invited);
  assert.equal(await status(manage("reissue", { id, seatId })), 200);
  const overdrawn = await manage("invite", { id, label: "Resident B" });
  assert.equal(overdrawn.status, 400);
  assert.deepEqual(await json(overdrawn), { error: "invitation-limit-reached" });
  // That was the sixth write. The seventh is refused before it reaches the store.
  const seventh = await manage("withdraw", { id, seatId });
  assert.equal(seventh.status, 429);
  assert.deepEqual(await json(seventh), { error: "slow-down" });
  // Reading is unaffected, and nothing was withdrawn.
  assert.partialDeepStrictEqual(await json(manage("view", { id })), {
    counts: { invited: 1, enrolled: 0, withdrawn: 0 },
  });
  // Moving to another address does not reset the account, and a second
  // account does not reset the address.
  const moved = { ...first, ...forwarded("203.0.113.51") };
  assert.equal(await status(manage("withdraw", { id, seatId }, moved)), 429);
  const second = signIn(limited, "second");
  const sameAddress = { ...second, ...forwarded("203.0.113.50") };
  assert.equal(await status(manage("create", ballot, sameAddress)), 429);
  // An unrelated account at an unrelated address has its own allowance and its own cap.
  const elsewhere = { ...second, ...forwarded("203.0.113.52") };
  assert.equal(await status(manage("create", ballot, elsewhere)), 201);
  await stop();

  // A browser that is signed in to no account makes one with a passkey.
  const accounts = join(dir, "accounts");
  app = await startOrganizer(accounts, { port: 0 });
  const offer = (cookie = ""): Promise<Response> =>
    send("/manage/auth/passkey/generate-register-options", undefined, undefined, { cookie });
  const register = (challenge: unknown, cookie: string): Promise<Response> =>
    send(
      "/manage/auth/passkey/verify-registration",
      { response: newPasskey(challenge, live().origin), createSession: true },
      undefined,
      { cookie },
    );
  const stored = (table: string): number | undefined => {
    const identities = new DatabaseSync(join(accounts, "identity.sqlite"), { readOnly: true });
    try {
      return statement<{ n: number }>(identities, "SELECT count(*) n FROM " + table).get()?.n;
    } finally {
      identities.close();
    }
  };
  const offered = await offer();
  const made = await register((await json(offered))["challenge"], cookiesOf(offered));
  assert.equal(made.status, 200);
  const signedIn = cookiesOf(made);
  assert.match(signedIn, /sv-organizer\.session_token=/);
  const account = await json(send("/manage/session", undefined, undefined, { cookie: signedIn }));
  assert.match(String(account["name"]), /^Organizer [0-9a-f]{8}$/);
  assert.deepEqual([stored("user"), stored("passkey")], [1, 1]);
  // The same browser cannot make a second account. It is refused before a
  // browser would ask its owner for a passkey, in words the page has.
  const again = await offer(signedIn);
  assert.equal(again.status, 409);
  assert.deepEqual(await json(again), { error: "already-signed-in" });
  assert.deepEqual(again.headers.getSetCookie(), []);
  assert.equal(typeof organizerMessages["error.already-signed-in"], "string");
  // A session that appeared while the passkey prompt was open is refused as
  // well, and the passkey made meanwhile is not kept.
  const prompt = await offer();
  const late = await register(
    (await json(prompt))["challenge"],
    cookiesOf(prompt) + "; " + signedIn,
  );
  assert.equal(late.status, 409);
  assert.deepEqual(await json(late), { error: "already-signed-in" });
  assert.deepEqual([stored("user"), stored("passkey")], [1, 1]);
  await stop();

  app = await startOrganizer(dir, { port: 0, google });
  assert.equal((await json(send("/manage/session")))["google"], true);
  const direct = await send("/manage/auth/sign-in/social", {
    provider: "google",
    idToken: { token: "unsupported-login-method" },
  });
  assert.equal(direct.status, 404);
  assert.equal(direct.headers.has("set-cookie"), false);
  assert.equal((await json(direct))["code"], "ID_TOKEN_NOT_SUPPORTED");
  const social = (callbackURL: string): Promise<Response> =>
    send("/manage/auth/sign-in/social", { provider: "google", callbackURL });
  const response = await social(live().origin + "/");
  assert.equal(response.status, 200);
  const redirect = (await json(response))["url"];
  assert(typeof redirect === "string");
  const url = new URL(redirect);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("client_id"), google.clientId);
  assert.equal(
    url.searchParams.get("redirect_uri"),
    live().origin + "/manage/auth/callback/google",
  );
  assert(url.searchParams.get("state"));
  assert(!url.href.includes(google.clientSecret));
  assert.equal((await social("https://untrusted.invalid/")).status, 403);
  await stop();
  const key = join(dir, "test-key.pem"),
    cert = join(dir, "test-cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:register.example,DNS:localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );
  const origin = "https://register.example";
  const hosted = {
    port: 0,
    tls: { bind: "127.0.0.1", origin, key, cert },
    secret: randomBytes(48).toString("hex"),
  };
  const policy = { issuerKey: pin(), reviewerKey: pin(), district: "Cedar", style: "North" };
  await assert.rejects(startOrganizer(dir, hosted), /missing-roster-policy/);
  await assert.rejects(startOrganizer(dir, { ...hosted, policy }), /practice-store-mismatch/);
  await assert.rejects(
    startOrganizer(dir, { ...hosted, policy, tls: { ...hosted.tls, origin: "localhost" } }),
    /invalid-origin/,
  );
  app = await startOrganizer(join(dir, "guarded"), { ...hosted, policy });
  const secure = (
    path: string,
    method = "GET",
    name = "register.example",
  ): Promise<{ code: number | undefined; body: string; headers: IncomingHttpHeaders }> =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          servername: name,
          port: port(),
          ca: readFileSync(cert),
          path,
          method,
          headers: { host: name, origin: "https://" + name, "content-type": "application/json" },
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (d: string) => (body += d));
          res.on("error", reject);
          res.on("end", () => resolve({ code: res.statusCode, body, headers: res.headers }));
        },
      );
      req.on("error", reject);
      req.end(method === "POST" ? "{}" : undefined);
    });
  const session = await secure("/manage/session");
  assert.match(session.body, /"boundOnly":true/);
  // Every response over TLS pins the registration host to HTTPS, errors included.
  assert.equal(session.headers["strict-transport-security"], "max-age=63072000");
  const steps = await Promise.all(
    ["preview", "challenge", "enroll"].map((step) => secure("/join/" + step, "POST")),
  );
  for (const step of steps) {
    assert.equal(step.code, 401);
    assert.equal(step.headers["strict-transport-security"], "max-age=63072000");
  }
  const registration = await secure("/manage/auth/passkey/generate-register-options");
  assert.equal(registration.code, 200);
  assert.equal(registration.headers["strict-transport-security"], "max-age=63072000");
  assert(
    registration.headers["set-cookie"]?.some(
      (s) => /; Secure/i.test(s) && /; HttpOnly/i.test(s) && /Path=\/manage/i.test(s),
    ),
  );
  await stop();
  // A pinned localhost would break every plain HTTP service on the machine,
  // on any port. Only a DNS name is pinned.
  app = await startOrganizer(join(dir, "loopback"), {
    ...hosted,
    policy,
    tls: { ...hosted.tls, origin: "https://localhost" },
  });
  const loopback = await secure("/manage/session", "GET", "localhost");
  assert.match(loopback.body, /"boundOnly":true/);
  assert.equal(loopback.headers["strict-transport-security"], undefined);
  console.log(
    "Organizer route isolation, session, origin, passkey policy, client address, rate limits, growth caps, HSTS and optional Google redirect checks passed.",
  );
} finally {
  if (app?.server.listening) await stop();
  rmSync(dir, { recursive: true, force: true });
}
