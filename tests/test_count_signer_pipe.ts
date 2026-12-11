import assert from "node:assert/strict";
import { PassThrough, Readable, Writable } from "node:stream";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  countSignerPipeClient,
  serveCountSignerPipe,
} from "../remote/format2/count-signer-pipe.ts";
import type { CountObservation, CountSignRequest } from "../remote/format2/count-signer.ts";

function word(n: number) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function framed(bytes: Buffer) {
  return Buffer.concat([word(bytes.length), bytes]);
}
const hashes = Array.from({ length: 7 }, (_, i) => Buffer.alloc(32, i + 1).toString("hex"));
const hex = (n: number) => {
  const value = hashes[n];
  assert(value);
  return value;
};
const binding = {
  pins: { definition: hex(0), election: hex(1) },
  head: { size: 12, root: hex(2) },
  historyDigest: hex(3),
  reservationId: hex(4),
  closeId: hex(5),
  keyDigest: hex(6),
};
const prior = [Buffer.concat([framed(Buffer.of(11)), framed(Buffer.of(12))])];
const command: CountSignRequest = {
  binding,
  request: Buffer.of(21, 22),
  index: 1,
  prior,
  statement: Buffer.of(31, 32),
};
const row = { entry: Buffer.of(41), body: Buffer.of(42, 43) };
const observation: CountObservation = {
  binding,
  request: command.request,
  pairs: [...prior, Buffer.concat([framed(row.entry), framed(row.body)])],
  compacted: false,
};
const compacted = { ...observation, compacted: true };
async function unexpected(): Promise<never> {
  throw Error("unexpected host operation");
}
if (process.argv[2] === "--stdio-host") {
  await serveCountSignerPipe(
    binding,
    {
      sign: async () => row,
      async observe(seen) {
        assert.deepEqual(seen, seen.compacted ? compacted : observation);
      },
    },
    process.stdin,
    process.stdout,
  );
  process.exit(0);
}

const child = spawn(process.execPath, [import.meta.filename, "--stdio-host"], {
  stdio: ["pipe", "pipe", "pipe"],
});
const exited = once(child, "close");
try {
  const remote = countSignerPipeClient(binding.keyDigest, child.stdout, child.stdin);
  assert.deepEqual(await remote.sign(command), row);
  await remote.observe(observation);
  assert.deepEqual(await remote.sign(command), row);
  await remote.observe(compacted);
  child.stdin.end();
  assert.deepEqual(await exited, [0, null]);
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill();
}
const sink = () =>
  new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });
const failed = { message: "count-signer-pipe" };
const sent: Buffer[] = [];
const results: Buffer[] = [];
const fromWriter = new PassThrough();
const fromHost = new PassThrough();
const started = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
let calls = 0;
const seen: CountObservation[] = [];
fromWriter.on("data", (bytes: Buffer) => sent.push(Buffer.from(bytes)));
fromHost.on("data", (bytes: Buffer) => results.push(Buffer.from(bytes)));
const server = serveCountSignerPipe(
  binding,
  {
    async sign(request) {
      calls++;
      assert.deepEqual(request, command);
      started.resolve();
      await release.promise;
      if (calls === 2) throw Error("sensitive host detail");
      return row;
    },
    async observe(value) {
      if (!value.request.equals(command.request)) throw Error("sensitive observation refusal");
      seen.push(value);
    },
  },
  fromWriter,
  fromHost,
);
const client = countSignerPipeClient(binding.keyDigest, fromHost, fromWriter);
const mutable = { ...command, request: Buffer.from(command.request) };
const first = client.sign(mutable);
mutable.request.fill(0);
await started.promise;
await assert.rejects(client.sign(command), { message: "count-signer-busy" });
await assert.rejects(client.observe(observation), { message: "count-signer-busy" });
release.resolve();
assert.deepEqual(await first, row);
await assert.rejects(client.sign(command), { message: "count-signer-refused" });
assert.deepEqual(await client.sign(command), row);
assert.equal(calls, 3);
assert.equal(results[1]?.length, 4 + 33);
const detached = { ...observation, pairs: observation.pairs.map((pair) => Buffer.from(pair)) };
const observing = client.observe(detached);
for (const pair of detached.pairs) pair.fill(0);
await observing;
await client.observe(compacted);
const empty = { ...observation, pairs: [] };
await client.observe(empty);
const max = { ...compacted, pairs: Array.from({ length: 256 }, () => Buffer.concat(prior)) };
await client.observe(max);
await assert.rejects(client.observe({ ...empty, compacted: true }), failed);
await assert.rejects(
  client.observe({ ...max, pairs: [...max.pairs, Buffer.concat(prior)] }),
  failed,
);
await assert.rejects(client.observe({ ...observation, request: Buffer.of(90) }), {
  message: "count-signer-refused",
});
await client.observe(observation);
assert.deepEqual(seen, [observation, compacted, empty, max, observation]);
assert.equal(calls, 3);
const observed = sent[3],
  ack = results[3],
  emptyRequest = sent[5];
assert(observed && ack && emptyRequest);
assert.deepEqual(
  ack,
  framed(Buffer.concat([Buffer.of(2), createHash("sha256").update(observed.subarray(4)).digest()])),
);
fromWriter.end();
await server;
const packet = sent[0],
  reply = results[0];
assert(packet && reply);
// This peer closes its read side before handing a valid command to the child.
const disconnected = spawn(process.execPath, [import.meta.filename, "--stdio-host"], {
  stdio: ["pipe", "pipe", "pipe"],
});
const disconnectedExit = once(disconnected, "close");
try {
  disconnected.stdout.destroy();
  disconnected.stdin.end(packet);
  assert.deepEqual(await disconnectedExit, [1, null]);
} finally {
  if (disconnected.exitCode === null && disconnected.signalCode === null) disconnected.kill();
}
assert(!packet.equals(sent[1] ?? Buffer.alloc(0)));
await assert.rejects(client.sign(command), failed);

async function malformed(bytes: Buffer, expected = binding) {
  let dispatched = false;
  const input = Readable.from([bytes], { objectMode: false });
  await assert.rejects(
    serveCountSignerPipe(
      expected,
      {
        async sign() {
          dispatched = true;
          return row;
        },
        async observe() {
          dispatched = true;
        },
      },
      input,
      sink(),
    ),
    failed,
  );
  assert.equal(dispatched, false);
}
function change(off: number, b: Buffer, original = packet) {
  assert(original);
  const changed = Buffer.from(original);
  b.copy(changed, off);
  return changed;
}
await malformed(word(0xffffffff));
await malformed(word(0));
await malformed(Buffer.of(0, 0));
await malformed(packet.subarray(0, -1));
await malformed(change(4 + 16, Buffer.alloc(32))); // substituted binding
for (const different of [
  { ...binding, pins: { ...binding.pins, definition: hex(6) } },
  { ...binding, pins: { ...binding.pins, election: hex(6) } },
  { ...binding, head: { ...binding.head, root: hex(6) } },
  { ...binding, head: { ...binding.head, size: binding.head.size + 1 } },
  { ...binding, historyDigest: hex(6) },
  { ...binding, reservationId: hex(6) },
  { ...binding, closeId: hex(6) },
  { ...binding, keyDigest: hex(0) },
])
  await malformed(packet, different);
const operation = 4 + 16 + 32,
  count = operation + 1;
await malformed(change(operation, Buffer.of(2)));
await malformed(change(operation, Buffer.of(1))); // a statement cannot be a compaction flag
await malformed(change(operation, Buffer.of(0), observed));
await malformed(change(count, word(257), observed));
await malformed(change(observed.length - 1, Buffer.of(2), observed));
await malformed(change(emptyRequest.length - 1, Buffer.of(1), emptyRequest)); // empty compact batch
await malformed(observed.subarray(0, -1));
await malformed(observed, { ...binding, closeId: hex(6) });
await malformed(change(count, word(256)));
await malformed(change(count + 4, word(0xffffffff))); // oversized batch
await malformed(change(count + 4 + 4 + 2 + 4, word(0))); // malformed inner entry of a prior pair
await malformed(change(count, word(0))); // trailing fields after a false index
const framedExtra = Buffer.concat([word(packet.length - 3), packet.subarray(4), Buffer.of(1)]);
await malformed(Buffer.concat([framedExtra, packet])); // cannot resync at a good request
for (const bytes of [packet, Buffer.concat([packet, packet])]) {
  let signed = 0;
  await serveCountSignerPipe(
    binding,
    {
      async sign(decoded) {
        assert.deepEqual(decoded, command);
        signed++;
        return row;
      },
      observe: unexpected,
    },
    Readable.from(
      Array.from(bytes, (b) => Buffer.of(b)),
      { objectMode: false },
    ),
    sink(),
  );
  assert.equal(signed, bytes.length / packet.length);
}

// A nonce binds even an exact retry to this exchange. Truncation, an old
// response or a malformed signed pair kills the client session.
for (const badReply of [
  () => word(0xffffffff),
  () => reply,
  (id: Buffer) => framed(Buffer.concat([Buffer.of(0), id, Buffer.of(1)])),
  (id: Buffer) => framed(Buffer.concat([Buffer.of(1), id, word(65536)])),
  (id: Buffer) =>
    framed(Buffer.concat([Buffer.of(1), id, framed(row.entry), framed(row.body), Buffer.of(1)])),
  (id: Buffer) => framed(Buffer.concat([Buffer.of(2), id])),
  () => word(100),
]) {
  const requests = new PassThrough(),
    responses = new PassThrough();
  requests.once("data", (b: Buffer) =>
    responses.end(badReply(createHash("sha256").update(b.subarray(4)).digest())),
  );
  const c = countSignerPipeClient(binding.keyDigest, responses, requests);
  await assert.rejects(c.sign(command), failed);
  await assert.rejects(c.sign(command), failed);
}

for (const badAck of [
  () => ack,
  (id: Buffer) => framed(Buffer.concat([Buffer.of(1), id])),
  (id: Buffer) => framed(Buffer.concat([Buffer.of(2), id, Buffer.of(0)])),
]) {
  const requests = new PassThrough(),
    responses = new PassThrough();
  requests.once("data", (b: Buffer) =>
    responses.end(badAck(createHash("sha256").update(b.subarray(4)).digest())),
  );
  const c = countSignerPipeClient(binding.keyDigest, responses, requests);
  await assert.rejects(c.observe(observation), failed);
  await assert.rejects(c.sign(command), failed);
}

// An output failure must wake a pending input read, without relaying its text.
const requests = new PassThrough(),
  responses = new PassThrough();
const faulted = serveCountSignerPipe(
  binding,
  { sign: unexpected, observe: unexpected },
  requests,
  responses,
);
responses.destroy(Error("sensitive output path"));
await assert.rejects(faulted, failed);
// The host must still reject a premature close while its reply awaits the
// writable callback, even after the peer has sent clean EOF on the input.
const pendingWrite = Promise.withResolvers<void>();
const stalled = new Writable({
  write() {
    pendingWrite.resolve();
  },
});
const interrupted = serveCountSignerPipe(
  binding,
  { sign: async () => row, observe: unexpected },
  Readable.from([packet]),
  stalled,
);
await pendingWrite.promise;
stalled.destroy();
await assert.rejects(interrupted, failed);
const writing = new Writable({
  write(_c, _e, cb) {
    cb(Error("sensitive write failure"));
  },
});
const broken = countSignerPipeClient(binding.keyDigest, new PassThrough(), writing);
await assert.rejects(broken.sign(command), failed);
await assert.rejects(broken.sign(command), failed);
console.log(
  "Count signer pipe checked signing, prefix and compaction observations, correlated replies and failures.",
);
