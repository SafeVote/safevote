// Mock only fetch so malformed and interrupted responses never need a network.
import assert from "node:assert/strict";
import { castBallot, decode, encode, readHead } from "../ui/format2-voter/transport.ts";

const pins = { definition: "12".repeat(32), election: "ab".repeat(32) };
const head = { size: 7, root: "cd".repeat(32) };
const history = Uint8Array.of(0, 251, 255, 7);
const base64 = Buffer.from(history).toString("base64");
const submission = Uint8Array.of(0, 1, 2);
const limit = 16 * 1024 * 1024;
const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const valid = JSON.stringify({ ...head, history: base64 });
const reply = (body: string) => new Response(body, { headers });

for (const length of [1, 2, 3, 4, 24575, 24576, 24577, 100001]) {
  const bytes = Uint8Array.from({ length }, (_, i) => i % 256);
  const text = Buffer.from(bytes).toString("base64");
  assert.equal(encode(bytes), text);
  assert.deepEqual(decode(text, length), bytes);
  assert.throws(() => decode(text, length - 1), /invalid-response/);
}
for (const text of [
  "",
  "A",
  "AQ",
  "AQ=",
  "AQ==\n",
  "AQ==AAAA",
  "AQ  ",
  "_w==",
  "AB==",
  "AAB=",
  "💩==",
])
  assert.throws(() => decode(text, limit), /invalid-response/);
for (const cap of [0, -1, 1.5, NaN, Infinity])
  assert.throws(() => decode("AA==", cap), /invalid-response/);

const original = globalThis.fetch;
const requests: { path: unknown; options: RequestInit | undefined }[] = [];
let respond = () => reply(valid);
globalThis.fetch = async (path, options) => {
  requests.push({ path, options });
  return respond();
};
try {
  // Only the protocol fields may leave, even if callers hold extra local state.
  const context = { ...pins, privateField: "private", toJSON: () => "private" };
  const current = { ...head, privateField: "private" };
  assert.deepEqual(await readHead(context), { head, history });
  respond = () => reply(JSON.stringify({ history: base64 }));
  const sent = castBallot(context, current, submission);
  context.definition = "";
  current.root = "";
  submission.fill(1);
  assert.deepEqual(await sent, history);
  assert.deepEqual(
    requests.map(({ path, options }) => [path, options?.body]),
    [
      ["/api/head", JSON.stringify(pins)],
      ["/api/cast", JSON.stringify({ ...pins, head, submission: "AAEC" })],
    ],
  );
  for (const { options } of requests) {
    assert(options?.signal instanceof AbortSignal);
    assert.equal(options.method, "POST");
    assert.equal(options.mode, "same-origin");
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    assert.equal(options.referrerPolicy, "origin");
    assert.deepEqual(options.headers, { "Content-Type": "application/json" });
  }
  for (const bad of ["", "aa".repeat(31), "aa".repeat(33), "AA".repeat(32), "z".repeat(64)]) {
    await assert.rejects(readHead({ ...pins, election: bad }), /invalid-request/);
    await assert.rejects(
      castBallot({ ...pins, definition: bad }, head, submission),
      /invalid-request/,
    );
    await assert.rejects(castBallot(pins, { ...head, root: bad }, submission), /invalid-request/);
  }
  for (const size of [0, 1.1, 257, Infinity])
    await assert.rejects(castBallot(pins, { ...head, size }, submission), /invalid-request/);
  for (const bytes of [new Uint8Array(), new Uint8Array(limit + 1)])
    await assert.rejects(castBallot(pins, head, bytes), /invalid-request/);
  assert.equal(requests.length, 2);

  for (const body of [
    valid + "\n",
    valid.replace('"size":7', '"size":1,"size":7'),
    valid.replace('"size":7', '"size":7.0'),
    valid.replace(base64, "AA== "),
    "null",
    "[]",
    "{}",
    "{",
    JSON.stringify({ history: base64 }),
    ...[
      { size: 257 },
      { size: 0 },
      { size: "7" },
      { root: "bad" },
      { extra: 1 },
      { history: null },
      { history: "AB==" },
    ].map((change) => JSON.stringify({ ...head, history: base64, ...change })),
  ]) {
    respond = () => reply(body);
    await assert.rejects(readHead(pins), /invalid-response/);
  }
  respond = () => reply(valid);
  await assert.rejects(castBallot(pins, head, submission), /invalid-response/);
  for (const overrides of [
    { "Cache-Control": "public" },
    { "Content-Type": "text/html" },
    { "Content-Length": "2" },
    { "Content-Length": "-1" },
    { "Content-Length": "999999999" },
  ]) {
    respond = () => new Response(valid, { headers: { ...headers, ...overrides } });
    await assert.rejects(readHead(pins), /invalid-response/);
  }
  const outside = '{"error":"outside-window"}';
  respond = () => new Response(outside, { status: 409, headers });
  await assert.rejects(castBallot(pins, head, submission), { message: "outside-window" });
  await assert.rejects(readHead(pins), /invalid-response/);
  for (const body of ['{"error":"outside-window","extra":true}', outside + "\n", valid]) {
    respond = () => new Response(body, { status: 409, headers });
    await assert.rejects(castBallot(pins, head, submission), /invalid-response/);
  }
  for (const status of [201, 302, 409, 422, 503]) {
    respond = () => new Response('{"error":"private"}', { status, headers });
    await assert.rejects(castBallot(pins, head, submission), { message: "invalid-response" });
  }
  respond = () => new Response(Uint8Array.of(255), { headers });
  await assert.rejects(readHead(pins), /invalid-response/);
  respond = () => {
    throw Error("private network detail");
  };
  await assert.rejects(readHead(pins), { message: "unavailable" });

  const bytes = new TextEncoder().encode(valid);
  respond = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      }),
      { headers },
    );
  assert.deepEqual(await readHead(pins), { head, history });

  // Refuse and cancel while decoding a stream without Content-Length.
  let cancelled = false;
  const block = new Uint8Array(1024 * 1024);
  let pulls = 0;
  respond = () =>
    new Response(
      new ReadableStream({
        pull(controller) {
          if (++pulls > 25) controller.close();
          else controller.enqueue(block);
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers },
    );
  await assert.rejects(readHead(pins), /invalid-response/);
  assert(cancelled && pulls <= 23);
} finally {
  globalThis.fetch = original;
}
console.log(
  "Format 2 voter transport checked origin, public fields, binary bounds, canonical replies and stream cancellation.",
);
