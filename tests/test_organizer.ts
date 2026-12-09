// Real HTTP adapter with local-only credentials. Never follow a provider redirect.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { request } from "node:https";
import { randomBytes, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startOrganizer } from "../remote/organizer/server.ts";
const dir = mkdtempSync(join(tmpdir(), "sv-control-"));
const google = { clientId: "demo-client", clientSecret: "example-secret" };
let app;
const stop = () => new Promise((resolve) => app.server.close(resolve));
function send(path, body?: unknown, origin = app.origin) {
  return fetch(app.origin + path, {
    redirect: "manual",
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", origin },
          body: JSON.stringify(body),
        }),
  });
}
try {
  await assert.rejects(startOrganizer(dir, { port: 0, tls: {} }), /missing-auth-secret/);
  await assert.rejects(startOrganizer(dir, { port: 0, secret: "short" }), /missing-auth-secret/);
  await assert.rejects(
    startOrganizer(dir, { port: 0, google: { clientId: "misconfigured" } }),
    /incomplete-google-config/,
  );
  app = await startOrganizer(dir, { port: 0 });
  assert.equal(statSync(join(dir, "session-secret")).mode & 0o777, 0o600);
  const landing = await send("/");
  assert.equal(landing.status, 200);
  assert.match(landing.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal(landing.headers.get("referrer-policy"), "no-referrer");
  assert.deepEqual(await (await send("/manage/session")).json(), {
    name: null,
    google: false,
    boundOnly: false,
  });
  for (const path of [
    "/session-secret",
    "/identity.sqlite",
    "/roll.sqlite",
    "/manage/auth/get-session",
    "/manage/auth/keys",
    "/cast",
    "/status",
    "/election",
  ])
    assert.equal((await send(path)).status, 404);
  for (const path of [
    "invite",
    "freeze",
    "create",
    "export",
    "view",
    "join/preview",
    "roster-request",
    "import-roster",
    "review",
  ])
    assert.equal(
      (await send("/manage/" + path, { actor: { issuer: app.origin, subject: "spoofed" } })).status,
      401,
    );
  assert.equal((await send("/manage/create", {}, "https://untrusted.invalid")).status, 403);
  assert.equal((await send("/manage/auth/sign-in/social", { provider: "google" })).status, 404);
  assert.equal((await send("/manage/auth/sign-up/email", { email: "a@b.invalid" })).status, 404);
  assert.equal((await send("/join/preview", { token: "x".repeat(65537) })).status, 413);
  const options = await (await send("/manage/auth/passkey/generate-register-options")).json();
  assert.equal(options.rp.id, "localhost");
  assert.equal(options.authenticatorSelection.userVerification, "required");
  assert.equal(options.authenticatorSelection.residentKey, "required");
  await stop();
  app = await startOrganizer(dir, { port: 0, google });
  assert.equal((await (await send("/manage/session")).json()).google, true);
  const direct = await send("/manage/auth/sign-in/social", {
    provider: "google",
    idToken: { token: "unsupported-login-method" },
  });
  assert.equal(direct.status, 404);
  assert.equal((await direct.json()).code, "ID_TOKEN_NOT_SUPPORTED");
  assert.equal(direct.headers.has("set-cookie"), false);
  const signIn = (callbackURL) =>
    send("/manage/auth/sign-in/social", { provider: "google", callbackURL });
  const response = await signIn(app.origin + "/");
  assert.equal(response.status, 200);
  const url = new URL((await response.json()).url);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("client_id"), google.clientId);
  assert.equal(url.searchParams.get("redirect_uri"), app.origin + "/manage/auth/callback/google");
  assert(url.searchParams.get("state"));
  assert(!url.href.includes(google.clientSecret));
  assert.equal((await signIn("https://untrusted.invalid/")).status, 403);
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
      "subjectAltName=DNS:localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );
  const origin = "https://localhost";
  const hosted = {
    port: 0,
    tls: { bind: "127.0.0.1", origin, key, cert },
    secret: randomBytes(48).toString("hex"),
  };
  const pin = () => generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x;
  const policy = { issuerKey: pin(), reviewerKey: pin(), district: "Cedar", style: "North" };
  await assert.rejects(startOrganizer(dir, hosted), /missing-roster-policy/);
  await assert.rejects(startOrganizer(dir, { ...hosted, policy }), /practice-store-mismatch/);
  app = await startOrganizer(join(dir, "guarded"), { ...hosted, policy });
  const secure = (path, method = "GET") =>
    new Promise<{ code: number; body: string; headers: import("node:http").IncomingHttpHeaders }>(
      (resolve, reject) => {
        const req = request(
          {
            hostname: "127.0.0.1",
            servername: "localhost",
            port: app.server.address().port,
            ca: readFileSync(cert),
            path,
            method,
            headers: { host: "localhost", origin, "content-type": "application/json" },
          },
          (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (d) => (body += d));
            res.on("error", reject);
            res.on("end", () => resolve({ code: res.statusCode, body, headers: res.headers }));
          },
        );
        req.on("error", reject);
        req.end(method === "POST" ? "{}" : undefined);
      },
    );
  assert.equal(JSON.parse((await secure("/manage/session")).body).boundOnly, true);
  for (const step of ["preview", "challenge", "enroll"])
    assert.equal((await secure("/join/" + step, "POST")).code, 401);
  const registration = await secure("/manage/auth/passkey/generate-register-options");
  assert.equal(registration.code, 200);
  assert(
    registration.headers["set-cookie"].some(
      (s) => /; Secure/i.test(s) && /; HttpOnly/i.test(s) && /Path=\/manage/i.test(s),
    ),
  );
  console.log(
    "Organizer route isolation, session, origin, passkey policy and optional Google redirect checks passed.",
  );
} finally {
  if (app?.server.listening) await stop();
  rmSync(dir, { recursive: true, force: true });
}
