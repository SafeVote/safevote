// Exercise the public observer transfer with distinct pinned TLS peers. The local
// Lean verifier still requires the election pins and observer trust code.
import assert from "node:assert/strict";
import { observerLimit } from "../clients/typescript/observer-input.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { connectHolder, listenHolder, type HolderIdentity } from "../scripts/dev/holder-channel.ts";
import { holderIdentities } from "../scripts/dev/holder-identities.ts";
import { serveObserver, fetchObserver } from "../scripts/dev/observer-delivery.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { item } from "./helpers.ts";
import { observerFixture } from "./observer-fixture.ts";

const { authority: custodian, voter } = holderIdentities();
const limit = () => AbortSignal.timeout(15_000);
const request = Buffer.from("safevote/observer/request/v1");
const response = Buffer.from("safevote/observer/report/v1");
const { pin: definition, election, prefixes } = amendedFixture();
const observer = observerFixture({ definition, election }, item(prefixes, 0));

async function authenticate(): Promise<void> {
  const signal = limit();
  const file = Buffer.from(observer.bundle);
  const listener = await serveObserver(custodian, file, signal);
  file.fill(0); // Caller reuse does not change the promised bundle.
  try {
    const serving = listener.serve();
    await assert.rejects(listener.serve(), /observer-used/);
    const [, delivered] = await Promise.all([serving, fetchObserver(voter, listener.port, signal)]);
    assert.deepEqual(delivered, observer.bundle);
    for (const [code, status, verdict] of [
      [observer.code, 0, '{"check":"authenticated"}'],
      ["00".repeat(32), 1, "refuse observer.identity"],
    ] as const) {
      const result = runPublicVerifier(
        ".lake/build/bin/safevote",
        ["verify-observer-history", "test", definition, election],
        Buffer.concat([Buffer.from(code, "hex"), delivered]),
      );
      assert.ifError(result.error);
      assert.equal(result.status, status, result.stderr.toString());
      assert.equal(result.stdout.toString(), verdict + "\n");
    }
  } finally {
    listener.close();
  }
}

async function wrongPeer(client: HolderIdentity): Promise<void> {
  const signal = limit();
  const server = await serveObserver(custodian, observer.bundle, signal);
  try {
    await Promise.all([
      assert.rejects(server.serve()),
      assert.rejects(fetchObserver(client, server.port, signal)),
    ]);
    signal.throwIfAborted();
  } finally {
    server.close();
  }
}

async function wrongRequest(marker: Buffer): Promise<void> {
  const signal = limit();
  const server = await serveObserver(custodian, observer.bundle, signal);
  try {
    const rejected = assert.rejects(server.serve());
    const client = await connectHolder(server.port, voter, signal);
    try {
      await client.send(marker);
      await Promise.all([rejected, assert.rejects(client.receive(observerLimit))]);
      signal.throwIfAborted();
    } finally {
      client.close();
    }
  } finally {
    server.close();
  }
}

async function badResponse(marker: Buffer, report?: Buffer): Promise<void> {
  const signal = limit();
  const server = await listenHolder(custodian, signal);
  try {
    const failed = assert.rejects(fetchObserver(voter, server.port, signal));
    const peer = await server.accept();
    assert.deepEqual(await peer.receive(2049), request);
    await peer.send(marker);
    if (report) {
      // The peer may close on the length header before the TLS write completes.
      await peer.send(report).catch(() => {});
    }
    await failed;
    signal.throwIfAborted();
  } finally {
    server.close();
  }
}

async function cancel(): Promise<void> {
  const stopped = new AbortController();
  const waiting = await serveObserver(custodian, observer.bundle, stopped.signal);
  const served = assert.rejects(waiting.serve());
  stopped.abort();
  await served;
  await assert.rejects(fetchObserver(voter, waiting.port, stopped.signal));
  waiting.close();

  const client = new AbortController();
  const signal = limit();
  const custodianSocket = await listenHolder(custodian, signal);
  try {
    const fetched = assert.rejects(
      fetchObserver(voter, custodianSocket.port, AbortSignal.any([client.signal, signal])),
    );
    const connection = await custodianSocket.accept();
    assert.deepEqual(await connection.receive(128), request);
    await connection.send(response);
    client.abort();
    await Promise.all([fetched, assert.rejects(connection.receive(1))]);
    signal.throwIfAborted();
  } finally {
    custodianSocket.close();
  }
}

await authenticate();
const stranger = holderIdentities();
await wrongPeer({ ...stranger.voter, peer: custodian.cert }); // Unapproved client with the correct custodian pin.
await wrongPeer({ ...voter, peer: stranger.authority.cert }); // Client refuses a substituted custodian.
await wrongRequest(Buffer.alloc(2049)); // Enrollment would send the voter public key here.
await wrongRequest(Buffer.from("safevote/observer/request/v2"));
await badResponse(request); // Echoing the voter role cannot authorize a report.
await badResponse(response, Buffer.from("SVA1 wrong family"));
await badResponse(response, Buffer.alloc(observerLimit + 1));
await assert.rejects(
  serveObserver(custodian, Buffer.alloc(observerLimit + 1), limit()),
  /observer-bundle/,
);
await cancel();
console.log(
  "Delivered a signed observer history over pinned TLS; independent code, peer, role, size and cancellation checks passed.",
);
