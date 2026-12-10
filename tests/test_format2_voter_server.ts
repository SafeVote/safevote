// HTTP boundary only. The service tests independently exercise a real signed
// ballot. This port double lets us hold and interrupt individual requests.
import assert from "node:assert/strict";
import { request } from "node:http";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import type { ElectionService } from "../remote/format2/service.ts";
import { parse } from "./helpers.ts";

const pins = { definition: "12".repeat(32), election: "34".repeat(32) };
const head = { size: 7, root: "56".repeat(32) };
const answer = { ...head, history: Buffer.from("verified") };
const input = { ...pins, head, submission: "AQI=" };
let heads = 0,
  casts = 0;
const voter: ElectionService["voter"] = {
  async head() {
    heads++;
    return answer;
  },
  async cast(expected, submission) {
    casts++;
    if (expected.root !== head.root) throw Error("stale-head");
    if (submission[0] === 0) throw Error("ballot.signature");
    if (submission[0] === 3) throw Error("database connection details");
    if (submission[0] === 5) throw Error("outside-window");
    if (submission[0] === 4) throw Error("verifier-unavailable");
    assert.deepEqual(expected, head);
    assert.deepEqual(Buffer.from(submission), Buffer.of(1, 2));
    return {
      position: 7,
      revision: 1,
      tracker: "78".repeat(32),
      root: "90".repeat(32),
      history: Buffer.of(5),
    };
  },
};

await assert.rejects(startVoterServer({ pins, voter, maxActive: 0 }), /invalid-server-options/);
for (const path of ["/api/head", "/api/sign", "/assets/../file", "/file?x"]) {
  await assert.rejects(
    startVoterServer({
      pins,
      voter,
      assets: new Map([[path, { type: "text/plain", bytes: Buffer.of(1) }]]),
    }),
    /invalid-asset/,
  );
}
const source = Buffer.from("void 0;");
const assets = new Map([["/app.js", { type: "text/javascript", bytes: source }]]);
const given = { ...pins };
const app = await startVoterServer({ pins: given, voter, assets });
assets.clear();
source.fill(0);
given.election = "00".repeat(32);
const { origin } = app;
const json = { "content-type": "application/json" };
function post(path: string, value: unknown, headers: Record<string, string> = { origin, ...json }) {
  return fetch(origin + path, { method: "POST", headers, body: JSON.stringify(value) });
}
async function check(reply: Promise<Response>, status: number, value: unknown) {
  const response = await reply;
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.deepEqual(parse(await response.text()), value);
}
try {
  const addr = app.server.address();
  assert(addr && typeof addr !== "string" && addr.address === "127.0.0.1");
  const shell = await fetch(origin);
  assert.equal(shell.status, 200);
  assert.equal(shell.headers.get("referrer-policy"), "no-referrer");
  assert.equal(shell.headers.get("cross-origin-resource-policy"), "same-origin");
  const csp = shell.headers.get("content-security-policy") ?? "";
  for (const rule of [
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src blob:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
  ])
    assert(csp.split("; ").includes(rule));
  assert(!csp.includes("'unsafe-inline'"));
  assert((await shell.text()).includes("<body></body>"));
  const script = await fetch(origin + "/app.js");
  assert.equal(script.headers.get("content-type"), "text/javascript");
  assert.equal(await script.text(), "void 0;");
  const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(origin + "/", { headers: { host: "wrong.invalid" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(wrongHost, 403);
  for (const path of [
    "/api/head",
    "/api/cast",
    "/app.js?x",
    "/organizer",
    "/remote/format2/voter-server.ts",
  ]) {
    await check(fetch(origin + path), 404, { error: "not-found" });
  }
  for (const path of [
    "/api/head?x",
    "/api/head/",
    "/api/sign",
    "/api/start",
    "/api/replace",
    "/api/finish",
    "/api/resume",
    "/app.js",
  ]) {
    await check(post(path, pins), 404, { error: "not-found" });
  }
  await check(fetch(origin + "/api/head", { method: "OPTIONS" }), 404, { error: "not-found" });
  await check(post("/api/head", pins, json), 403, { error: "unauthorized" });
  await check(post("/api/cast", input, { ...json, origin: origin + "/" }), 403, {
    error: "unauthorized",
  });
  await check(post("/api/head", pins, { origin, "content-type": "text/plain" }), 415, {
    error: "content-type",
  });
  await check(post("/api/head", "x".repeat(513)), 413, { error: "request-too-large" });
  await check(post("/api/head", given), 409, { error: "stale-election" });
  await check(post("/api/cast", { ...input, identity: "abc" }), 400, { error: "invalid-request" });
  await check(post("/api/cast", { ...input, submission: "AB==" }), 400, {
    error: "invalid-request",
  });
  assert.deepEqual([heads, casts], [0, 0]);
  const history = answer.history.toString("base64");
  await check(post("/api/head", pins), 200, { ...head, history });
  await check(
    post("/api/head", pins, { origin, ...json, cookie: "ignored=true", authorization: "ignored" }),
    200,
    { ...head, history },
  );
  await check(post("/api/cast", input), 200, { history: "BQ==" });
  await check(post("/api/cast", { ...input, head: { ...head, root: pins.election } }), 409, {
    error: "stale-head",
  });
  await check(post("/api/cast", { ...input, submission: "AA==" }), 422, { error: "cast-rejected" });
  await check(post("/api/cast", { ...input, submission: "Aw==" }), 500, {
    error: "service-failed",
  });
  await check(post("/api/cast", { ...input, submission: "BA==" }), 503, {
    error: "verifier-unavailable",
  });
  await check(post("/api/cast", { ...input, submission: "BQ==" }), 409, {
    error: "outside-window",
  });
  assert.deepEqual([heads, casts], [2, 6]);

  // An upload still missing bytes must not delay shutdown or reach the port.
  const received = Promise.withResolvers<void>();
  app.server.once("request", () => received.resolve());
  const upload = request(origin + "/api/cast", {
    method: "POST",
    headers: { origin, ...json, "Content-Length": "256" },
  });
  const disconnected = Promise.withResolvers<void>();
  upload.once("error", () => disconnected.resolve());
  upload.write("{");
  await received.promise;
  await app.close();
  await disconnected.promise;
  assert.equal(casts, 6);
} finally {
  await app.close();
}

// A disconnected caller cannot release the work slot prematurely. Shutdown
// waits for the outstanding operation even after its HTTP socket is gone.
const started = Promise.withResolvers<void>();
const gate = Promise.withResolvers<void>();
const slow = await startVoterServer({
  pins,
  maxActive: 1,
  voter: {
    cast: voter.cast,
    async head() {
      started.resolve();
      await gate.promise;
      return answer;
    },
  },
});
const abort = new AbortController();
const options = {
  method: "POST",
  body: JSON.stringify(pins),
  headers: { origin: slow.origin, ...json },
};
try {
  const pending = fetch(slow.origin + "/api/head", { ...options, signal: abort.signal });
  await started.promise;
  abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await check(fetch(slow.origin + "/api/head", options), 503, { error: "busy" });
  const stopping = slow.close();
  assert.equal(stopping, slow.close());
  assert.equal(slow.server.listening, false);
  const state = await Promise.race([
    stopping.then(() => "closed"),
    new Promise<string>((resolve) => setImmediate(() => resolve("waiting"))),
  ]);
  assert.equal(state, "waiting");
} finally {
  gate.resolve();
  await slow.close();
}
console.log(
  "Format 2 voter origin: only head and cast, exact origin, no login or signing, bounded work and clean shutdown",
);
