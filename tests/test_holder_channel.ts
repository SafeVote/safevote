// Loopback TLS sockets exercise certificate pins, frame boundaries and cancellation.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, type TLSSocket } from "node:tls";
import {
  connectHolder,
  listenHolder,
  type HolderChannel,
  type HolderIdentity,
} from "../scripts/dev/holder-channel.ts";
import { holderIdentities } from "../scripts/dev/holder-identities.ts";

const { authority, voter } = holderIdentities();
const other = holderIdentities();

async function validPair(): Promise<void> {
  const life = new AbortController();
  const server = await listenHolder(authority, life.signal);
  try {
    const [a, b] = await Promise.all([
      server.accept(),
      connectHolder(server.port, voter, life.signal),
    ]);
    await assert.rejects(server.accept());
    await assert.rejects(connectHolder(server.port, voter, life.signal));
    await assert.rejects(a.send(Buffer.alloc(0)));
    await assert.rejects(a.receive(46 * 1024 * 1024 + 1));
    const first = Buffer.from([1, 2, 0, 3]);
    const second = Buffer.alloc(256 * 1024, 72);
    const pending = b.receive(4);
    await assert.rejects(b.receive(4), "only one receive at a time");
    await a.send(first);
    await a.send(second);
    assert.deepEqual(await pending, first);
    assert.deepEqual(await b.receive(second.length), second);
    const reply = Buffer.from("received");
    await b.send(reply);
    assert.deepEqual(await a.receive(reply.length), reply);
    const waiting = assert.rejects(a.receive(1));
    life.abort();
    await waiting;
    await assert.rejects(b.send(reply));
    a.close();
    b.close();
  } finally {
    server.close();
  }
}

async function largestFrame(): Promise<void> {
  const limit = 46 * 1024 * 1024;
  const life = new AbortController();
  const server = await listenHolder(authority, life.signal);
  try {
    const [sender, receiver] = await Promise.all([
      server.accept(),
      connectHolder(server.port, voter, life.signal),
    ]);
    const original = Buffer.alloc(limit + 1, 73);
    await assert.rejects(sender.send(original));
    const delivery = sender.send(original.subarray(0, limit));
    await assert.rejects(sender.send(Buffer.of(1)));
    const receive = receiver.receive(limit);
    await delivery;
    sender.close();
    const bytes = await receive;
    assert.equal(bytes.length, limit);
    assert(original.subarray(0, limit).equals(bytes));
    receiver.close();
  } finally {
    server.close();
  }
}

async function wrongPeer(
  client: HolderIdentity,
  enrolled: HolderIdentity = authority,
): Promise<void> {
  const life = new AbortController();
  const server = await listenHolder(enrolled, life.signal);
  try {
    await Promise.all([
      assert.rejects(server.accept()),
      assert.rejects(connectHolder(server.port, client, life.signal)),
    ]);
  } finally {
    server.close();
  }
}

async function malformed(
  inspect: (raw: TLSSocket, channel: HolderChannel) => Promise<void>,
): Promise<void> {
  const life = new AbortController();
  const server = await listenHolder(authority, life.signal);
  const raw = connect({
    host: "127.0.0.1",
    port: server.port,
    ca: voter.peer,
    cert: voter.cert,
    key: voter.key,
    minVersion: "TLSv1.3",
    maxVersion: "TLSv1.3",
  });
  try {
    raw.on("error", () => {});
    await once(raw, "secureConnect");
    assert.equal(raw.getProtocol(), "TLSv1.3");
    const channel = await server.accept();
    await inspect(raw, channel);
  } finally {
    raw.destroy();
    server.close();
  }
}
async function shortFrame(data: Buffer) {
  await malformed(async (raw, channel) => {
    const rejected = assert.rejects(channel.receive(8));
    raw.end(data);
    await rejected;
    await assert.rejects(channel.receive(8));
  });
}
async function badLength(size: number, limit: number) {
  await malformed(async (raw, channel) => {
    const header = Buffer.alloc(4);
    header.writeUInt32BE(size);
    raw.write(header);
    await assert.rejects(channel.receive(limit));
  });
}

await validPair();
await largestFrame();
await wrongPeer({ ...voter, peer: other.authority.cert });
await wrongPeer({ ...other.voter, peer: authority.cert });
// A PEM bundle can authorize more than one TLS chain. Only its enrolled leaf pin may speak.
await wrongPeer({ ...voter, peer: Buffer.concat([other.authority.cert, authority.cert]) });
await wrongPeer(voter, { ...authority, peer: Buffer.concat([other.voter.cert, voter.cert]) });
await shortFrame(Buffer.from([0, 0]));
await shortFrame(Buffer.from([0, 0, 0, 4, 1]));
await badLength(0, 4);
await badLength(6, 5);
await badLength(46 * 1024 * 1024 + 1, 46 * 1024 * 1024);

const stop = new AbortController();
const idle = await listenHolder(authority, stop.signal);
const pending = assert.rejects(idle.accept());
stop.abort();
await pending;
await assert.rejects(connectHolder(idle.port, voter, stop.signal));
await assert.rejects(listenHolder(authority, stop.signal));
idle.close();

const startup = new AbortController();
const opening = listenHolder(authority, startup.signal);
startup.abort();
await assert.rejects(opening);

console.log("Pinned mutual TLS, bounded holder frames, interrupted reads and cancellation passed.");
