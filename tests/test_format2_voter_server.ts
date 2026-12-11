// HTTP boundary only. The service tests independently exercise a real signed
// ballot. This port double lets us hold and interrupt individual requests.
import assert from "node:assert/strict";
import { request, type IncomingMessage } from "node:http";
import { binary } from "../remote/format2/routes.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import type { ElectionService } from "../remote/format2/service.ts";
import { parse } from "./helpers.ts";

// Round-trip across the reader's base64 block boundary, including both
// padding lengths and noncanonical encodings accepted by Buffer.from.
const block = 3 * 16384;
for (const size of [block - 1, block, block + 1, block + 2, 2 * block + 3]) {
  const expected = Buffer.alloc(size, 0xff);
  const encoded = expected.toString("base64");
  assert.deepEqual(binary(encoded, size), expected);
  assert.throws(() => binary(encoded, size - 1), { status: 413 });
  const at = encoded.lastIndexOf("/");
  const alias = encoded.slice(0, at) + "_" + encoded.slice(at + 1);
  assert(Buffer.from(alias, "base64").equals(expected));
  assert.throws(() => binary(alias, size), { status: 400 });
  assert.throws(() => binary(encoded + "    ", size + 3), { status: 400 });
}
const twoBlocks = Buffer.alloc(block + 1).toString("base64");
assert.throws(() => binary(twoBlocks.slice(0, -3) + "B==", block + 1), { status: 400 });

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
for (const maxActiveBodyBytes of [0, 1.5, 1024 ** 3 + 1]) {
  await assert.rejects(
    startVoterServer({ pins, voter, maxActiveBodyBytes }),
    /invalid-server-options/,
  );
}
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

// The large final field can bypass JSON re-encoding only when it could
// contain no JSON syntax. Keep the full checks and refusal order on both paths.
const large = Buffer.alloc(2 * block + 1, 0xff);
const encoded = large.toString("base64");
const normal = JSON.stringify({ ...pins, head, submission: encoded });
let delivered = 0;
const reader = await startVoterServer({
  pins,
  voter: {
    head: voter.head,
    async cast(expected, submission) {
      delivered++;
      assert.deepEqual(expected, head);
      assert(large.equals(submission));
      return voter.cast(expected, Buffer.of(1, 2));
    },
  },
});
try {
  const endpoint = reader.origin + "/api/cast";
  const fields = { origin: reader.origin, ...json };
  const sendRaw = (body: string | Buffer<ArrayBuffer>) =>
    fetch(endpoint, { method: "POST", headers: fields, body });
  for (const body of [
    normal.replace('"size":7', '"size":7.0'),
    normal.replace('"size":7', '"size":7,"size":7'),
    normal.replace('"submission":', '"submission":"","submission":'),
    normal.replace('"submission":', '"submission": '),
    normal.replace("/", "\\/"),
    normal.slice(0, -5) + 'x=="}',
    Buffer.concat([Buffer.of(0xff), Buffer.from(normal)]),
  ]) {
    await check(sendRaw(body), 400, { error: "invalid-request" });
  }
  await check(
    sendRaw(JSON.stringify({ ...input, definition: pins.election, submission: "AB==" })),
    409,
    {
      error: "stale-election",
    },
  );
  assert.equal(delivered, 0);
  await check(sendRaw(normal), 200, { history: "BQ==" });
  await check(sendRaw(JSON.stringify({ submission: encoded, head, ...pins })), 200, {
    history: "BQ==",
  });
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(endpoint, { method: "POST", headers: fields }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.once("error", reject);
    req.write(normal.slice(0, 77));
    req.end(normal.slice(77));
  });
  assert.equal(status, 200);
  assert.equal(delivered, 3);
} finally {
  await reader.close();
}

// Two simultaneous casts exactly fill the byte budget, with spare request slots.
// Hold one inside the voter port and the other partway through its upload.
const packet = JSON.stringify(input);
const bytes = Buffer.byteLength(packet);
const entered = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
const finished = Promise.withResolvers<void>();
let dispatched = 0;
const limited = await startVoterServer({
  pins,
  maxActiveBodyBytes: 2 * bytes,
  voter: {
    head: voter.head,
    async cast(expected, submission) {
      if (++dispatched === 1) {
        entered.resolve();
        await release.promise;
        const result = await voter.cast(expected, submission);
        finished.resolve();
        return result;
      }
      return voter.cast(expected, submission);
    },
  },
});
const url = limited.origin + "/api/cast";
const headers = { origin: limited.origin, ...json };
const send = (body: string) => fetch(url, { method: "POST", headers, body });
async function busy(reply: Promise<Response>) {
  const response = await reply;
  assert.equal(response.headers.get("retry-after"), "1");
  await check(reply, 503, { error: "busy" });
}
function castUpload(length?: number) {
  const req = request(url, {
    method: "POST",
    headers: length === undefined ? headers : { ...headers, "content-length": length },
  });
  const response = new Promise<IncomingMessage>((resolve, reject) => {
    req.once("response", (res) => {
      res.resume();
      resolve(res);
    });
    req.once("error", reject);
  });
  return { req, response };
}
const controller = new AbortController();
try {
  const closed = Promise.withResolvers<void>();
  limited.server.once("request", (_req, res) => res.once("close", () => closed.resolve()));
  const first = fetch(url, { method: "POST", headers, body: packet, signal: controller.signal });
  await Promise.race([
    entered.promise,
    first.then(() => assert.fail("cast did not reach the port")),
  ]);
  // Just one byte too many. Head size 10 has one more digit than 7.
  const larger = JSON.stringify({ ...input, head: { ...head, size: 10 } });
  assert.equal(Buffer.byteLength(larger), bytes + 1);
  await busy(send(larger));
  const received = Promise.withResolvers<void>();
  limited.server.once("request", () => received.resolve());
  const second = castUpload(bytes);
  second.req.write("{");
  await received.promise;
  await busy(send(packet));
  await check(
    fetch(limited.origin + "/api/head", { method: "POST", headers, body: JSON.stringify(pins) }),
    200,
    { ...head, history: answer.history.toString("base64") },
  );
  const page = await fetch(limited.origin);
  assert.equal(page.status, 200);
  await page.arrayBuffer();
  await check(fetch(url, { method: "POST", headers: json, body: packet }), 403, {
    error: "unauthorized",
  });
  await check(
    fetch(url, { method: "POST", headers: { origin: limited.origin }, body: packet }),
    415,
    { error: "content-type" },
  );
  // An excessive declaration must keep its route-specific 413 even under pressure.
  const oversized = castUpload(32 * 1024 * 1024);
  oversized.req.end("{}");
  assert.equal((await oversized.response).statusCode, 413);
  controller.abort();
  await assert.rejects(first, { name: "AbortError" });
  await closed.promise;
  await busy(send(packet));
  assert.equal(dispatched, 1);
  second.req.end(packet.slice(1));
  assert.equal((await second.response).statusCode, 200);
  await busy(send(larger));
  await check(send(packet), 200, { history: "BQ==" });
  assert.equal(dispatched, 3);
  release.resolve();
  await finished.promise;
  // A legitimate, larger body now reaches the port and its rejection releases capacity too.
  const rejected = JSON.stringify({ ...input, submission: Buffer.alloc(64).toString("base64") });
  await check(send(rejected), 422, { error: "cast-rejected" });
  await check(send(rejected), 422, { error: "cast-rejected" });
  assert.equal(dispatched, 5);
  // No declared length reserves the route maximum, even for a tiny actual body.
  const chunked = castUpload();
  chunked.req.write(packet);
  chunked.req.end();
  const refusal = await chunked.response;
  assert.equal(refusal.statusCode, 503);
  assert.equal(refusal.headers["retry-after"], "1");
  assert.equal(dispatched, 5);
} finally {
  controller.abort();
  release.resolve();
  await limited.close();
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
  await busy(fetch(slow.origin + "/api/head", options));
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
  "Format 2 voter origin: only head and cast, exact origin, no login or signing, bounded uploads and work, clean shutdown",
);
