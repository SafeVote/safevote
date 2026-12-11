// Exercise the actual Host/Origin guard, then use a second local listener
// for replies the voter server would never produce.
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { holderTransport } from "../scripts/dev/holder-transport.ts";

for (const origin of [
  "",
  "127.0.0.1:1234",
  "http://127.0.0.1",
  "https://127.0.0.1:1234",
  "http://localhost:1234",
  "http://127.1:1234",
  "http://127.0.0.2:1234",
  "http://[::1]:1234",
  "http://2130706433:1234",
  "http://user@127.0.0.1:1234",
  ...[
    "0",
    "01",
    "65536",
    "100000",
    "+1",
    "1/",
    "1/api/head",
    "1?x",
    "1#x",
    "1\n",
    "1@localhost:1234",
  ].map((port) => "http://127.0.0.1:" + port),
])
  assert.throws(() => holderTransport(origin), { message: "invalid-origin" });

const pins = { definition: "12".repeat(32), election: "ab".repeat(32) };
const head = { size: 7, root: "cd".repeat(32) };
const history = Uint8Array.of(0, 251, 255, 7);
const submission = Uint8Array.of(0, 1, 2);
const calls: string[] = [];
let closed = false;
const poll = await startVoterServer({
  pins,
  voter: {
    async head() {
      return { ...head, history: Buffer.from(history) };
    },
    async cast(expected, bytes) {
      assert.deepEqual(expected, head);
      assert.deepEqual(new Uint8Array(bytes), submission);
      if (closed) throw Error("outside-window");
      return {
        position: 7,
        revision: 1,
        tracker: "ee".repeat(32),
        root: "ff".repeat(32),
        history: Buffer.from(history),
      };
    },
  },
});
poll.server.on("request", (request) => {
  calls.push(request.url ?? "");
  assert.equal(request.method, "POST");
  assert.equal(request.headers.origin, poll.origin);
  assert.equal(request.headers.host, new URL(poll.origin).host);
  assert.equal(request.headers["content-type"], "application/json");
  assert.equal(request.headers.cookie, undefined);
  assert.equal(request.headers.authorization, undefined);
  assert.equal(request.headers.referer, undefined);
});

const headers = { "Cache-Control": "no-store", "Content-Type": "application/json" };
let respond: (response: ServerResponse) => void = (res) => res.end("{}");
const peer = createServer((req, res) => {
  req.resume();
  req.once("end", () => respond(res));
});
try {
  const transport = holderTransport(poll.origin);
  const context = {
    ...pins,
    origin: "http://127.0.0.1:1",
    secret: "private",
    toJSON: () => "private",
  };
  const expected = { ...head, secret: "private" };
  // The real route rejects extra fields. Mutations after the call must
  // not alter the submitted request while the connection is opening.
  assert.deepEqual(await transport.current(context), { head, history });
  const copy = submission.slice();
  const receipt = transport.cast(context, expected, copy);
  copy.fill(42);
  expected.size++;
  context.definition = "";
  assert.deepEqual(await receipt, history);
  closed = true;
  await assert.rejects(transport.cast(pins, head, submission), { message: "outside-window" });
  await assert.rejects(transport.current({ ...pins, election: "ee".repeat(32) }), {
    message: "invalid-response",
  });
  await assert.rejects(transport.current(context), { message: "invalid-request" });
  await assert.rejects(transport.cast(pins, head, new Uint8Array(0)), {
    message: "invalid-request",
  });
  assert.deepEqual(calls, ["/api/head", "/api/cast", "/api/cast", "/api/head"]);

  peer.listen(0, "127.0.0.1");
  await once(peer, "listening");
  const address = peer.address();
  assert(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const other = holderTransport(origin);
  for (const status of [302, 307, 308]) {
    respond = (res) => res.writeHead(status, { Location: poll.origin + "/api/cast" }).end();
    await assert.rejects(other.cast(pins, head, submission), { message: "invalid-response" });
  }
  assert.equal(calls.length, 4);
  const valid = JSON.stringify({ ...head, history: Buffer.from(history).toString("base64") });
  respond = (res) => {
    res.writeHead(200, headers);
    res.write(valid.slice(0, 8));
    res.end(valid.slice(8));
  };
  assert.deepEqual(await other.current(pins), { head, history });
  respond = (res) => res.writeHead(200, headers).end(valid + "\n");
  await assert.rejects(other.current(pins), { message: "invalid-response" });
  respond = (res) => res.writeHead(409, headers).end('{"error":"outside-window","unexpected":1}');
  await assert.rejects(other.cast(pins, head, submission), { message: "invalid-response" });

  function expectDisconnect() {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("uncancelled response")), 10000);
      peer.once("connection", (socket) =>
        socket.once("close", () => {
          clearTimeout(timer);
          resolve();
        }),
      );
    });
  }

  // A terminal shutdown stops both waiting for headers and a stalled read.
  // An already stopped holder must not open another poll connection.
  for (const partial of [false, true]) {
    const controller = new AbortController();
    const stopped = holderTransport(origin, controller.signal);
    const disconnected = expectDisconnect();
    respond = (res) => {
      if (partial) res.writeHead(200, headers).write('{"history":"');
      setImmediate(() => controller.abort(Error("private terminal detail")));
    };
    const operation = partial ? stopped.cast(pins, head, submission) : stopped.current(pins);
    await Promise.all([
      assert.rejects(operation, { message: /^(unavailable|invalid-response)$/ }),
      disconnected,
    ]);
    const refused = holderTransport(poll.origin, controller.signal);
    await assert.rejects(refused.current(pins), { message: "unavailable" });
    assert.equal(calls.length, 4);
  }

  // Neither an oversized declaration nor an unbounded chunked body gets
  // to hold a connection open until the ordinary two-minute poll deadline.
  for (const declared of [true, false]) {
    const disconnected = expectDisconnect();
    respond = (res) => {
      if (declared)
        res.writeHead(200, { ...headers, "Content-Length": "999999999" }).flushHeaders();
      else res.writeHead(200, headers).write(Buffer.alloc(23 * 1024 * 1024, 32));
      // Deliberately leave the response open. The holder must cancel it.
    };
    await Promise.all([
      assert.rejects(other.current(pins), { message: "invalid-response" }),
      disconnected,
    ]);
  }
} finally {
  peer.closeAllConnections();
  await Promise.all([poll.close(), new Promise<void>((resolve) => peer.close(() => resolve()))]);
}
console.log(
  "Holder loopback origin, exact poll requests, redirects, reply limits and cancellation passed.",
);
