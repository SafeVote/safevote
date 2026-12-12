// Local HTTP exercises the transport independently of the signed inclusion fixture.
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { createServer, type ServerResponse } from "node:http";
import { devicePacketLimit } from "../remote/format2/device-check.ts";
import { fetchDevicePacket } from "../scripts/dev/check-device.ts";

const query = Buffer.alloc(36, 0x4a);
query.writeUInt32BE(5, 32);
const packet = Buffer.concat([query, Buffer.from("transport fixture")]);
let respond: (response: ServerResponse) => void = (response) => response.end(packet);
let requests = 0;
let origin = "";
const server = createServer((request, response) => {
  requests++;
  assert.equal(request.method, "POST");
  assert.equal(request.url, "/api/check-inclusion");
  assert.equal(request.headers.origin, origin);
  assert.equal(request.headers.cookie, undefined);
  assert.equal(request.headers.authorization, undefined);
  assert.equal(request.headers["cache-control"], "no-store");
  assert.equal(request.headers["content-type"], "application/octet-stream");
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    assert.deepEqual(Buffer.concat(chunks), query);
    response.setHeader("Content-Type", "application/octet-stream");
    respond(response);
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert(address && typeof address !== "string");
origin = "http://127.0.0.1:" + address.port;

try {
  for (const url of [
    "http://localhost:80",
    "http://192.0.2.1",
    "http://127.1",
    "http://127.0.0.1.evil",
    "https://127.0.0.1",
    "http://user@127.0.0.1",
    "http://127.0.0.1:65536",
    origin + "/",
    origin + "?tracker=secret",
    origin + "#fragment",
  ])
    await assert.rejects(fetchDevicePacket(url, query), /invalid-origin/);
  for (const length of [35, 37])
    await assert.rejects(fetchDevicePacket(origin, Buffer.alloc(length)), /invalid-query/);
  for (const malformed of [query.subarray(0, 35), Buffer.concat([query, Buffer.from("\n")])]) {
    const run = spawnSync(
      process.execPath,
      ["scripts/dev/check-device.ts", origin, "01".repeat(32), "02".repeat(32)],
      {
        input: malformed,
        encoding: "utf8",
        timeout: 2500,
      },
    );
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.equal(run.stderr, "Could not verify ballot inclusion.\n");
  }
  assert.equal(requests, 0);
  const input = Buffer.from(query);
  const pending = fetchDevicePacket(origin, input);
  input.fill(0);
  assert.deepEqual(await pending, packet);

  respond = (res) => res.writeHead(307, { Location: origin + "/other" }).end();
  await assert.rejects(fetchDevicePacket(origin, query), /invalid-response/);
  assert.equal(requests, 2);

  for (const index of [0, 35]) {
    const wrong = Buffer.from(packet);
    wrong.writeUInt8(wrong.readUInt8(index) ^ 1, index);
    respond = (res) => res.end(wrong);
    await assert.rejects(fetchDevicePacket(origin, query), /invalid-response/);
  }
  respond = (res) => res.writeHead(200, { "Content-Type": "text/plain" }).end(packet);
  await assert.rejects(fetchDevicePacket(origin, query), /invalid-response/);
  respond = (res) => res.writeHead(200, { "Content-Length": devicePacketLimit + 1 }).flushHeaders();
  await assert.rejects(fetchDevicePacket(origin, query), /invalid-size/);
  respond = (res) => {
    res.write(query);
    res.end(Buffer.alloc(devicePacketLimit + 1 - query.length));
  };
  await assert.rejects(fetchDevicePacket(origin, query), /invalid-size/);
  const received = new AbortController();
  respond = (res) => {
    res.write(query);
    setTimeout(() => received.abort(), 25);
  };
  await assert.rejects(fetchDevicePacket(origin, query, received.signal));
  assert(received.signal.aborted);
} finally {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
console.log("Checked the second-device request, response bounds, query binding and body deadline.");
