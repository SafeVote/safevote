// Real HTTP adapter with local-only credentials. Never follow a provider redirect.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { request } from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import { createHash, createHmac, randomBytes, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { clientAddress, clientNetwork, startOrganizer } from "../remote/organizer/server.ts";
import type { Organizer } from "../remote/organizer/server.ts";
import { openApprovalStore } from "../remote/organizer/approval-store.ts";
import { stageReview, type StagedReview } from "../remote/organizer/review.ts";
import { isReviewReply } from "../remote/organizer/logic/review.ts";
import { statement } from "../remote/sqlite.ts";
const dir = mkdtempSync(join(tmpdir(), "sv-organizer-"));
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
// Stands in for a completed passkey sign-in, which needs a browser authenticator:
// stores an account and a session, then signs the session cookie as the portal does.
function signIn(directory: string, user: string, createdAt = Date.now()): Record<string, string> {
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
      .run(
        "session-" + user,
        new Date(Date.now() + 3600000).toISOString(),
        token,
        new Date(createdAt).toISOString(),
        at,
        user,
      );
  } finally {
    accounts.close();
  }
  const mac = createHmac("sha256", secret).update(token).digest("base64");
  return { cookie: "sv-organizer.session_token=" + encodeURIComponent(token + "." + mac) };
}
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

// The source the portal runs: its own module and every module under remote/ that it imports.
const remote = new URL("../remote/", import.meta.url);
function serviceSource(file: URL, seen = new Map<string, string>()): Map<string, string> {
  if (seen.has(file.href)) return seen;
  const source = readFileSync(file, "utf8");
  seen.set(file.href, source);
  for (const [, specifier = ""] of source.matchAll(
    /^(?:import|export)\b(?! type\b)[^"]*?\bfrom "(\.[^"]+)"/gm,
  )) {
    const next = new URL(specifier, file);
    // The Format 2 panel maps transport status codes to review states.
    // Check the bridge and the other portal routes against the catalogue.
    if (
      file.href === new URL("organizer/format2.ts", remote).href &&
      next.href === new URL("format2/routes.ts", remote).href
    )
      continue;
    if (next.href.startsWith(remote.href)) serviceSource(next, seen);
  }
  return seen;
}
// A code is lowercase words joined by hyphens. Refusals written directly
// by the portal can also consist of one word.
function codeTexts(): Set<string> {
  const texts = new Set<string>();
  for (const source of serviceSource(new URL("organizer/server.ts", remote)).values())
    for (const shape of [/"([a-z]+(?:-[a-z]+)+)"/g, /(?:\bproblem\(|\berror: )"([a-z]+)"/g])
      for (const [, text = ""] of source.matchAll(shape)) texts.add(text);
  return texts;
}
// Header names, replacement effects and other service literals that are not response codes.
const otherTexts = [
  "better-auth",
  "if-match",
  "keep-earlier",
  "void-earlier",
  "mixed-test", // Ballot profile carried in organizer proposals.
  "content-length",
  "content-type",
  "no-referrer",
  "no-store",
  "same-origin",
  "session-secret",
  "set-cookie",
  "sv-organizer",
  "x-forwarded-for",
  "x-retry-after",
  "x-safevote-peer",
];
// Codes in that source that no request is answered with, and why.
const startup = "The service does not start, and the person who started it reads the reason.";
const unanswered: Readonly<Record<string, string>> = {
  "incomplete-google-config": startup,
  "invalid-wire":
    "Only the enrollment encoder throws this. The portal returns invalid-request for malformed schedules.",
  "invalid-origin": startup + " Requests reuse the origin that was checked then.",
  "invalid-rate-limits": startup,
  "invalid-trusted-proxies": startup,
  "missing-auth-secret": startup,
  "missing-tls-files": startup,
  "not-listening": startup,
};
const answerable = [...codeTexts()].filter(
  (text) => !otherTexts.includes(text) && !Object.hasOwn(unanswered, text),
);
// Check every shipped organizer catalogue. Other tools can ship more locales.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const catalogues = new Map<string, Readonly<Record<string, unknown>>>();
const locales = new URL("../ui/i18n/locales/", import.meta.url);
for (const locale of readdirSync(locales)) {
  const file = new URL(locale + "/organizer.ts", locales);
  if (!statSync(file, { throwIfNoEntry: false })) continue;
  const module: unknown = await import(file.href);
  const catalogue = isRecord(module) ? Object.values(module)[0] : undefined;
  assert(isRecord(catalogue), locale);
  catalogues.set(locale, catalogue);
}
// A refusal is a status and one code, and the page has a sentence for that code.
async function refused(
  response: Response | Promise<Response>,
  expected: number,
  code: string,
): Promise<void> {
  const answer = await response;
  assert.equal(answer.status, expected, code);
  assert.deepEqual(await json(answer), { error: code });
  assert.match(answer.headers.get("content-type") ?? "", /^application\/json/);
  assert(answerable.includes(code), code + " is read from the source of the service");
}

// Both signed-in and anonymous requests must see the same removed routes.
async function removedRoutes(directory: string, headers: Record<string, string>) {
  for (const path of ["/manage/elections", "/protocol.js", "/verifier.js", "/example.js"])
    await refused(send(path, undefined, undefined, headers), 404, "not-found");
  for (const path of [
    "create",
    "view",
    "invite",
    "withdraw",
    "reissue",
    "freeze",
    "export",
    "roster-request",
    "import-roster",
    "review",
    "join/preview",
    "join/challenge",
    "join/enroll",
  ])
    await refused(send("/manage/" + path, { id: "old" }, undefined, headers), 404, "not-found");
  for (const step of ["preview", "challenge", "enroll"])
    await refused(send("/join/" + step, { token: "old" }, undefined, headers), 404, "not-found");
  assert(!readdirSync(directory).includes("roll.sqlite"));
}

const approval = { definition: "12".repeat(32), roll: "34".repeat(32), code: "56".repeat(32) };
// A valid request from an unassigned account reaches the permission check
// unless throttled. Use a new account per request to isolate the address limit.
function approvalRequests(directory: string) {
  let user = 0;
  return (chain?: string, account = signIn(directory, "request-" + ++user)) =>
    send("/manage/approve", approval, undefined, {
      ...account,
      ...(chain === undefined ? {} : forwarded(chain)),
    });
}

// Use a fixed enrollment scope to check the HTTP round trip and the separate
// display-field comparison, independently of Lean binding the schedule to the pins.
async function scheduledApproval(): Promise<void> {
  const directory = join(dir, "scheduled");
  const store = openApprovalStore(join(dir, "scheduled.sqlite"));
  const schedule = {
    opens: 1_900_000_000,
    closes: 1_900_000_100,
    publicUntil: 1_900_000_200,
    archiveUntil: 1_900_000_300,
  };
  const proposal = {
    title: "Library hours",
    question: "Open on Sundays?",
    styles: ["east", "west", "east"],
  };
  let staged: StagedReview | undefined;
  try {
    app = await startOrganizer(directory, {
      port: 0,
      review: (issuer, ref) => staged?.resolve(issuer, ref),
      propose: (issuer, ref) => ({
        async propose(input) {
          assert(input.schedule && Object.isFrozen(input.schedule));
          const mutable = { ...input.schedule };
          staged = stageReview(store, "town", issuer, ref, {
            scope: approval,
            proposal: {
              title: input.title,
              question: input.question,
              registrations: input.styles.map((style, i) => ({
                handle: Buffer.alloc(32, i + 1),
                style,
              })),
              salt: Buffer.alloc(32),
              schedule: mutable,
            },
          });
          mutable.closes++;
          const snapshot = staged.resolve(issuer, ref)?.read();
          assert(snapshot && Object.isFrozen(snapshot) && Object.isFrozen(snapshot.schedule));
          return true;
        },
      }),
    });
    const account = signIn(directory, "scheduled");
    const propose = (body: unknown) => send("/manage/propose", body, undefined, account);
    const approve = (body: unknown) => send("/manage/approve", body, undefined, account);
    await refused(propose({ ...proposal, schedule: null }), 400, "invalid-request");
    const response = await json(propose({ ...proposal, schedule }));
    assert(isReviewReply(response) && response.review);
    assert.deepEqual(response.review.schedule, schedule);
    assert.equal(response.review.approved, false);
    const { schedule: shown, ...manual } = response.review;
    assert(!isReviewReply({ review: manual, schedule: shown }));
    assert(!isReviewReply({ review: { ...manual, schedule: undefined } }));
    assert(!isReviewReply({ review: { ...manual, ...schedule } }));
    await refused(
      approve({ ...approval, schedule: { ...schedule, opens: null } }),
      400,
      "invalid-request",
    );
    await refused(approve(approval), 409, "stale-review");
    for (const field of ["opens", "closes", "publicUntil", "archiveUntil"] as const)
      await refused(
        approve({ ...approval, schedule: { ...schedule, [field]: schedule[field] + 1 } }),
        409,
        "stale-review",
      );
    assert.deepEqual(await json(send("/manage/review", undefined, undefined, account)), response);
    for (let attempt = 0; attempt < 2; attempt++)
      assert.deepEqual(await json(approve({ ...approval, schedule })), {
        review: { ...response.review, approved: true },
      });
    await refused(approve(approval), 409, "stale-review");
    assert.deepEqual(staged?.approvedScope(), approval);
    await stop();
  } finally {
    store.close();
  }
}

// Real Better Auth sessions with narrow stand-in service ports. No election,
// invitation, roster or signing key is created in this organizer's database.
async function managedActions(): Promise<void> {
  const directory = join(dir, "managed");
  const pins = { definition: "ab".repeat(32), election: "cd".repeat(32) };
  const head = { size: 8, root: "ef".repeat(32) };
  const payload = { ...pins, head };
  const history = Buffer.from("signed reissue"),
    tally = Buffer.from("signed count");
  const grants: string[] = [],
    calls: string[] = [];
  const references = new Map<string, unknown>();
  app = await startOrganizer(directory, {
    port: 0,
    trustedProxies: 1,
    rateLimits: { manage: 3 },
    review: () => {
      throw Error("unexpected-review");
    },
    format2: async (actor, action, reference) => {
      grants.push(actor.subject + ":" + action);
      assert.equal(actor.issuer, live().origin);
      assert.equal(reference, references.get(actor.subject));
      // Intentionally grant by subject alone. The transport must still check the action.
      if (actor.subject === "registrar" || actor.subject === "unreviewed")
        return {
          role: "registrar",
          pins,
          ...(actor.subject === "registrar" && {
            review: {
              title: "Library hours",
              question: "Open on Sundays?",
              target: "01".repeat(32),
              replacement: "03".repeat(32),
              effect: "void-earlier",
              head: async () => head,
            },
          }),
          port: {
            async replace(expected) {
              calls.push("replace");
              assert.deepEqual(expected, head);
              return {
                position: head.size,
                root: head.root,
                handle: "01".repeat(32),
                oldCredential: "02".repeat(32),
                newCredential: "03".repeat(32),
                effect: "void-earlier",
                history,
              };
            },
          },
        };
      if (actor.subject === "operator")
        return {
          role: "operator",
          pins,
          port: {
            async finish(expected) {
              calls.push("finish");
              assert.deepEqual(expected, head);
              return { closed: Buffer.from("intermediate"), tally };
            },
          },
        };
      if (actor.subject === "fault") throw Error("private " + actor.subject + reference);
      return undefined;
    },
  });
  const account = async (name: string, ip: number, age = 0) => {
    const headers = {
      ...signIn(directory, name, Date.now() - age * 1000),
      ...forwarded("203.0.113." + ip),
    };
    const { reference } = await json(send("/manage/reference", undefined, undefined, headers));
    assert.equal(typeof reference, "string");
    references.set(name, reference);
    return headers;
  };
  const registrar = {
      ...(await account("registrar", 1)),
      "If-Match": '"' + "01".repeat(32) + "." + "03".repeat(32) + '.void-earlier"',
    },
    operator = await account("operator", 2);
  const replace = "/manage/api/replace",
    finish = "/manage/api/finish";
  await refused(send(replace, payload), 401, "sign-in-required");
  await refused(send(finish, payload, "https://untrusted.invalid", operator), 403, "wrong-origin");
  await refused(
    fetch("http://127.0.0.1:" + port() + finish, {
      method: "POST",
      headers: { ...operator, origin: live().origin },
    }),
    403,
    "wrong-host",
  );
  await refused(send(replace, undefined, undefined, registrar), 404, "not-found");
  for (const alias of [
    replace + "?x=1",
    finish + "/",
    "/manage/api/sign",
    "/manage/api/cast",
    "/manage/api/head",
    "/api/sign",
  ])
    await refused(send(alias, payload, undefined, registrar), 404, "not-found");
  await refused(
    send(replace, payload, undefined, await account("past", 3, 1000)),
    403,
    "fresh-sign-in-required",
  );
  await refused(
    send(finish, payload, undefined, await account("future", 4, -60)),
    403,
    "fresh-sign-in-required",
  );
  const review = { definition: pins.definition, roll: head.root, code: pins.election };
  await refused(send("/manage/review"), 401, "sign-in-required");
  await refused(send("/manage/approve", review), 401, "sign-in-required");
  await refused(
    send("/manage/approve", review, "https://elsewhere.invalid", registrar),
    403,
    "wrong-origin",
  );
  await refused(
    send("/manage/approve", review, undefined, await account("old-review", 10, 1000)),
    403,
    "fresh-sign-in-required",
  );
  await refused(
    send("/manage/approve", review, undefined, await account("future-review", 11, -60)),
    403,
    "fresh-sign-in-required",
  );
  await refused(
    send(
      "/manage/approve",
      { ...review, code: "f".repeat(513) },
      undefined,
      await account("oversize", 12),
    ),
    413,
    "request-too-large",
  );
  assert.deepEqual(grants, []);
  const check = async (
    path: string,
    headers: Record<string, string>,
    expectedStatus: number,
    result: unknown,
    data: unknown = payload,
  ) => {
    const response = await send(path, data, undefined, headers);
    assert.equal(response.status, expectedStatus);
    assert.deepEqual(await json(response), result);
  };
  await check(replace, await account("unassigned", 5), 403, { error: "unauthorized" });
  await check(replace, await account("unreviewed", 13), 409, { error: "stale-review" });
  await check(finish, await account("fault", 6), 500, { error: "service-failed" });
  await check(finish, registrar, 403, { error: "unauthorized" });
  await check(replace, operator, 403, { error: "unauthorized" });
  await check(
    replace,
    registrar,
    400,
    { error: "invalid-request" },
    { ...payload, actor: "registrar" },
  );
  await check(
    finish,
    operator,
    409,
    { error: "stale-election" },
    { ...payload, election: pins.definition },
  );
  assert.deepEqual(calls, []);
  await check(replace, registrar, 200, { history: history.toString("base64") });
  await check(finish, operator, 200, { tally: tally.toString("base64") });
  await refused(
    send(finish, payload, undefined, { ...operator, ...forwarded("203.0.113.9") }),
    429,
    "slow-down",
  );
  await refused(send(replace, payload, undefined, await account("other", 1)), 429, "slow-down");
  assert.deepEqual(calls, ["replace", "finish"]);
  assert.deepEqual(grants, [
    "unassigned:replace",
    "unreviewed:replace",
    "fault:finish",
    "registrar:finish",
    "operator:replace",
    "registrar:replace",
    "operator:finish",
    "registrar:replace",
    "operator:finish",
  ]);
  await stop();
}

try {
  // Every code the service can answer has a sentence in the organizer catalogue
  // of every locale, so no refusal is shown as the page's fallback.
  const texts = codeTexts();
  for (const text of [...otherTexts, ...Object.keys(unanswered)])
    assert(texts.has(text), text + " is no longer in the source of the service");
  // Check coverage of the portal, account and review handlers.
  for (const code of ["starting", "already-signed-in", "review-forbidden", "stale-review"])
    assert(answerable.includes(code), code + " was not read from the source of the service");
  assert(catalogues.has("en"));
  for (const [locale, catalogue] of catalogues) {
    const pageCodes = [
      "failed",
      "invalid-response",
      "invalid-redirect",
      "no-passkeys",
      "cancelled",
      "cancelled-create",
      "connection",
      "unmounted-field",
      "google-sign-in-failed",
    ];
    const lacking = [...answerable, ...pageCodes].filter((code) => {
      const sentence = catalogue["error." + code];
      return typeof sentence !== "string" || !/\p{L}/u.test(sentence);
    });
    assert.deepEqual(lacking, [], "codes without a sentence in " + locale);
    // A sentence for a code that is never answered would only mislead its translators.
    for (const code of Object.keys(unanswered))
      assert(!Object.hasOwn(catalogue, "error." + code), locale + " has a sentence for " + code);
  }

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
  const observed: [string, number][] = [];
  app = await startOrganizer(dir, {
    port: 0,
    onReference(reference, authenticatedAt) {
      observed.push([reference, authenticatedAt]);
    },
  });
  assert.equal(statSync(join(dir, "session-secret")).mode & 0o777, 0o600);
  const landing = await send("/");
  assert.equal(landing.status, 200);
  assert.match(landing.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.equal(landing.headers.get("referrer-policy"), "no-referrer");
  // A browser must never be told to pin plain loopback HTTP.
  assert.equal(landing.headers.has("strict-transport-security"), false);
  assert.deepEqual(await json(send("/manage/session")), {
    signedIn: false,
    google: false,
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
  const dashboard = readFileSync(new URL("../build/organizer-review/index.html", import.meta.url));
  assert.deepEqual(Buffer.from(await landing.arrayBuffer()), dashboard);
  assert.deepEqual(Buffer.from(await (await send("/register")).arrayBuffer()), dashboard);
  await removedRoutes(dir, {});
  const signedAt = Math.floor(Date.now() / 1000) - 120;
  const signed = signIn(dir, "signed", signedAt * 1000 + 789);
  await removedRoutes(dir, signed);
  for (const path of ["operation", "review", "reference", "account-code"])
    await refused(send("/manage/" + path), 401, "sign-in-required");
  assert.deepEqual(await json(send("/manage/review", undefined, undefined, signed)), {
    review: null,
  });
  assert.deepEqual(await json(send("/manage/operation", undefined, undefined, signed)), {
    operation: null,
  });
  await refused(send("/manage/reference", {}, undefined, signed), 404, "not-found");
  assert.deepEqual(await json(send("/manage/session", undefined, undefined, signed)), {
    signedIn: true,
    google: false,
  });
  assert.deepEqual(observed, []);
  const referenceResponse = await send("/manage/reference", undefined, undefined, signed);
  assert.equal(referenceResponse.status, 200);
  const referenceBody = await json(referenceResponse);
  const { reference } = referenceBody;
  assert(typeof reference === "string" && /^[A-Za-z0-9_-]{43}$/.test(reference));
  assert.deepEqual(referenceBody, { reference });
  // Dashboard reads must never volunteer an account for succession.
  assert.deepEqual(
    await json(send("/manage/reference?dashboard", undefined, undefined, signed)),
    referenceBody,
  );
  for (const path of ["/manage/account-code?dashboard", "/manage/account-code/"])
    await refused(send(path, undefined, undefined, signed), 404, "not-found");
  await refused(send("/manage/account-code", {}, undefined, signed), 404, "not-found");
  assert.equal(
    await status(
      fetch(live().origin + "/manage/account-code", { method: "HEAD", headers: signed }),
    ),
    404,
  );
  assert.deepEqual(observed, []);
  const codeResponse = await send("/manage/account-code", undefined, undefined, signed);
  assert.equal(codeResponse.status, 200);
  assert.deepEqual(await json(codeResponse), referenceBody);
  assert.deepEqual(observed, [[reference, signedAt]]);
  for (const path of ["api/finish", "api/replace", "approve", "propose"])
    await refused(send("/manage/" + path, {}, undefined, signed), 404, "not-found");
  await refused(send("/manage/approve", {}, "https://untrusted.invalid"), 403, "wrong-origin");
  await refused(fetch("http://127.0.0.1:" + port() + "/manage/session"), 403, "wrong-host");
  // An account route that is not offered is refused as any unknown path is.
  await refused(send("/manage/auth/get-session"), 404, "not-found");
  await refused(send("/manage/auth/sign-in/social", { provider: "google" }), 404, "not-found");
  await refused(send("/manage/auth/sign-up/email", { email: "a@b.invalid" }), 404, "not-found");
  await refused(
    send("/manage/auth/passkey/verify-registration", { response: "x".repeat(65537) }),
    413,
    "request-too-large",
  );
  assert.partialDeepStrictEqual(
    await json(send("/manage/auth/passkey/generate-register-options")),
    {
      rp: { id: "localhost" },
      authenticatorSelection: { userVerification: "required", residentKey: "required" },
    },
  );
  await stop();

  // With no trusted proxy the header is ignored, so rotating it buys nothing.
  const directLimit = join(dir, "direct");
  app = await startOrganizer(directLimit, {
    port: 0,
    review: () => undefined,
    rateLimits: { manage: 2 },
  });
  const directApproval = approvalRequests(directLimit);
  for (const ip of ["203.0.113.1", "203.0.113.2"])
    await refused(directApproval(ip), 403, "review-forbidden");
  await refused(directApproval("203.0.113.3"), 429, "slow-down");
  await stop();

  await scheduledApproval();
  await managedActions();

  // A management-only instance also refuses every retired route.
  const management = join(dir, "management-only");
  app = await startOrganizer(management, { port: 0, format2: async () => undefined });
  const managedSession = signIn(management, "registrar", Date.now());
  await removedRoutes(management, managedSession);
  await stop();

  // One trusted proxy: the address it appended is the client, whatever the client claimed.
  const limited = join(dir, "limited");
  app = await startOrganizer(limited, {
    port: 0,
    trustedProxies: 1,
    rateLimits: { manage: 3 },
    review: () => undefined,
  });
  const approve = approvalRequests(limited);
  for (const ip of ["203.0.113.9", "2001:db8:1:2::1", undefined]) {
    assert.deepEqual(await statuses(times(3, () => approve(ip))), [403, 403, 403]);
    await refused(approve(ip), 429, "slow-down");
  }
  await refused(approve("198.51.100.77, 203.0.113.9"), 429, "slow-down");
  await refused(approve("203.0.113.9, 203.0.113.10"), 403, "review-forbidden");
  await refused(approve("2001:db8:1:2:ffff:ffff:ffff:9"), 429, "slow-down");
  await refused(approve("2001:db8:1:3::1"), 403, "review-forbidden");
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

  // Changing addresses does not reset an account. A second account on a
  // throttled address cannot write either. Reads remain available.
  const first = signIn(limited, "first");
  for (let n = 0; n < 3; n++)
    await refused(approve("203.0.113.50", first), 403, "review-forbidden");
  await refused(approve("203.0.113.51", first), 429, "slow-down");
  await refused(approve("203.0.113.50"), 429, "slow-down");
  await refused(approve("203.0.113.52"), 403, "review-forbidden");
  assert.deepEqual(
    await json(
      send("/manage/review", undefined, undefined, {
        ...first,
        ...forwarded("203.0.113.50"),
      }),
    ),
    { review: null },
  );
  await stop();

  // A browser that is signed in to no account makes one with a passkey.
  const accounts = join(dir, "accounts");
  app = await startOrganizer(accounts, { port: 0, review: () => undefined });
  const offer = (cookie = ""): Promise<Response> =>
    send("/manage/auth/passkey/generate-register-options", undefined, undefined, { cookie });
  const register = (passkey: Record<string, unknown>, cookie: string): Promise<Response> =>
    send(
      "/manage/auth/passkey/verify-registration",
      { response: passkey, createSession: true },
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
  const passkey = newPasskey((await json(offered))["challenge"], live().origin);
  const made = await register(passkey, cookiesOf(offered));
  assert.equal(made.status, 200);
  const signedIn = cookiesOf(made);
  assert.match(signedIn, /sv-organizer\.session_token=/);
  const account = await json(send("/manage/session", undefined, undefined, { cookie: signedIn }));
  assert.deepEqual(account, { signedIn: true, google: false });
  assert.deepEqual([stored("user"), stored("passkey")], [1, 1]);
  // The same browser cannot make a second account. It is refused before a
  // browser would ask its owner for a passkey, in words the page has.
  const again = await offer(signedIn);
  assert.deepEqual(again.headers.getSetCookie(), []);
  await refused(again, 409, "already-signed-in");
  // A session that appeared while the passkey prompt was open is refused as
  // well, and the passkey made meanwhile is not kept.
  const prompt = await offer();
  const late = newPasskey((await json(prompt))["challenge"], live().origin);
  await refused(register(late, cookiesOf(prompt) + "; " + signedIn), 409, "already-signed-in");
  assert.deepEqual([stored("user"), stored("passkey")], [1, 1]);

  // The account routes are Better Auth’s, and it names its refusals in its own
  // words. The portal answers each of them in a code its page has a sentence for.
  const signInWith = "/manage/auth/passkey/verify-authentication";
  const answer = async (response: Record<string, unknown>): Promise<Response> => {
    const asked = await send("/manage/auth/passkey/generate-authenticate-options");
    return send(signInWith, { response }, undefined, { cookie: cookiesOf(asked) });
  };
  // No step is waiting for an answer that arrives without the cookie of one.
  await refused(send(signInWith, { response: { id: "any" } }), 400, "passkey-step-expired");
  // A passkey that no account here holds.
  await refused(answer({ id: "unknown" }), 401, "unknown-passkey");
  // A passkey of this account whose answer cannot be verified.
  const { id: held } = passkey;
  await refused(
    answer({ id: held, rawId: held, type: "public-key", response: {} }),
    400,
    "passkey-refused",
  );
  // A new passkey that answers another challenge than the one it was given.
  const other = await offer();
  await refused(
    register(newPasskey("another-challenge", live().origin), cookiesOf(other)),
    400,
    "passkey-refused",
  );
  assert.deepEqual([stored("user"), stored("passkey")], [1, 1]);
  // A request the library cannot read.
  await refused(send("/manage/auth/passkey/verify-registration", {}), 400, "invalid-request");

  // Check the review boundary with the actual newly registered session.
  const own = { cookie: signedIn };
  await refused(
    send("/manage/approve", approval, undefined, { ...own, "Content-Type": "text/plain" }),
    415,
    "invalid-request",
  );
  await refused(send("/manage/approve", [], undefined, own), 400, "invalid-request");
  await refused(
    send("/manage/approve", { ...approval, actor: "spoofed" }, undefined, own),
    400,
    "invalid-request",
  );
  await refused(send("/manage/approve", approval, undefined, own), 403, "review-forbidden");
  await removedRoutes(accounts, own);
  await stop();

  app = await startOrganizer(dir, { port: 0, google, trustedProxies: 1 });
  assert.equal((await json(send("/manage/session")))["google"], true);
  const direct = await send("/manage/auth/sign-in/social", {
    provider: "google",
    idToken: { token: "unsupported-login-method" },
  });
  assert.equal(direct.headers.has("set-cookie"), false);
  await refused(direct, 404, "invalid-request");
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
  // Denial never exchanges a code or contacts Google. Strip provider details
  // before redirecting, including when no state survived the round trip.
  const denial =
    "/manage/auth/callback/google?error=access_denied&error_description=private-marker";
  const denied = await send(
    denial + "&state=" + encodeURIComponent(url.searchParams.get("state") ?? ""),
    undefined,
    undefined,
    { cookie: cookiesOf(response) },
  );
  const missingState = await send(denial);
  const directFailure = await send(
    "/manage/auth/error?error=private-marker&next=https://untrusted.invalid/",
  );
  for (const failed of [denied, missingState, directFailure]) {
    assert.equal(failed.status, 303);
    assert.equal(failed.headers.get("location"), "/#signin=failed");
    assert.equal(await failed.text(), "");
  }
  assert.deepEqual(await json(send("/manage/session")), { signedIn: false, google: true });
  // Registration is a second client with its own sign-in rate limit.
  const voterAddress = forwarded("192.0.2.42");
  const voterSignIn = await send(
    "/manage/auth/sign-in/social",
    {
      provider: "google",
      callbackURL: live().origin + "/register",
      errorCallbackURL: live().origin + "/manage/auth/error/register",
    },
    undefined,
    voterAddress,
  );
  assert.equal(voterSignIn.status, 200);
  const voterUrl = new URL(String((await json(voterSignIn))["url"]));
  const rejected = await send(
    denial + "&state=" + encodeURIComponent(voterUrl.searchParams.get("state") ?? ""),
    undefined,
    undefined,
    { ...voterAddress, cookie: cookiesOf(voterSignIn) },
  );
  assert.equal(rejected.status, 303);
  assert.equal(rejected.headers.get("location"), "/register#signin=failed");
  await refused(social("https://untrusted.invalid/"), 403, "invalid-request");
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
  await assert.rejects(
    startOrganizer(dir, { ...hosted, tls: { ...hosted.tls, origin: "localhost" } }),
    /invalid-origin/,
  );
  await assert.rejects(
    startOrganizer(dir, { ...hosted, tls: { origin, bind: "127.0.0.1" } }),
    /missing-tls-files/,
  );
  app = await startOrganizer(join(dir, "guarded"), hosted);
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
  assert.equal(session.code, 200);
  assert.deepEqual(JSON.parse(session.body), { signedIn: false, google: false });
  // Every response over TLS pins the registration host to HTTPS, errors included.
  assert.equal(session.headers["strict-transport-security"], "max-age=63072000");
  const steps = await Promise.all(
    ["preview", "challenge", "enroll"].map((step) => secure("/join/" + step, "POST")),
  );
  for (const step of steps) {
    assert.equal(step.code, 404);
    assert.deepEqual(JSON.parse(step.body), { error: "not-found" });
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
    tls: { ...hosted.tls, origin: "https://localhost" },
  });
  const loopback = await secure("/manage/session", "GET", "localhost");
  assert.equal(loopback.code, 200);
  assert.deepEqual(JSON.parse(loopback.body), { signedIn: false, google: false });
  assert.equal(loopback.headers["strict-transport-security"], undefined);
  console.log(
    "Organizer route isolation, session, origin, passkey policy, sign-up, a sentence for every code, client address, rate limits, retired routes, HSTS and optional Google redirect checks passed.",
  );
} finally {
  if (app?.server.listening) await stop();
  rmSync(dir, { recursive: true, force: true });
}
