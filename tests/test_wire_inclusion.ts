// Replay the signed §11.2 method lists through the real loopback service.
// Only the test clock is supplied by the harness. Each profile has fresh keys.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyDevicePacket } from "../remote/format2/device-check.ts";
import { startDeviceServer } from "../remote/format2/device-server.ts";
import { openDeviceStore } from "../remote/format2/device-store.ts";
import { deviceInclusionFixture } from "./device-inclusion-fixture.ts";
import { itemsOf, parse } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";

async function exercise(methods: string[]) {
  const received = 15,
    window = 60,
    fetches = 2;
  const sample = deviceInclusionFixture(methods, window, fetches, received);
  assert.equal(hash("sha256", sample.definition), sample.pins.definition);
  const definition = decode({ size: sample.definition.length, depth: 16 }, sample.definition);
  assert(definition.ok);
  const policy = itemsOf(itemsOf(definition.value)[11]);
  assert.deepEqual(policy[4], methods);
  assert.deepEqual(policy[5], [BigInt(window), BigInt(fetches)]);
  const selector = sample.packet.subarray(0, 36);
  const other = Buffer.from(selector);
  other.writeUInt8(other.readUInt8(0) ^ 1, 0);
  const wrongRevision = Buffer.from(selector);
  wrongRevision.writeUInt32BE(sample.revision + 1, 32);

  let now = received;
  const requests: { observation: string; now: number; status: number; body: string }[] = [];
  async function query(origin: string, observation: string, bytes: Buffer, expected: number) {
    const response = await fetch(origin + "/api/check-inclusion", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/octet-stream" },
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(10000),
    });
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, expected, observation);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("content-length"), String(body.length));
    if (expected === 200) {
      assert.equal(response.headers.get("content-type"), "application/octet-stream");
      assert(body.equals(sample.packet), "service returned different signed evidence");
      const report = await verifyDevicePacket(sample.pins, body);
      assert.deepEqual(report, {
        status: "present",
        size: 8,
        root: sample.root,
        received,
        window,
        fetches,
      });
    } else {
      assert.equal(body.length, 0, observation);
      assert.equal(response.headers.get("content-type"), null);
    }
    requests.push({
      observation,
      now,
      status: response.status,
      body: body.length ? "verified signed packet" : "empty",
    });
  }

  const dir = await mkdtemp(join(tmpdir(), "safevote-wire-inclusion-"));
  async function serve(database: string, install: boolean, run: (origin: string) => Promise<void>) {
    const store = openDeviceStore(
      join(dir, database),
      sample.pins,
      () => now,
      install ? "install" : "existing",
    );
    try {
      if (install) await store.install(sample.packet);
      const server = await startDeviceServer(store);
      try {
        await run(server.origin);
      } finally {
        await server.close();
      }
    } finally {
      store.close();
    }
  }
  try {
    await serve("allowance.sqlite", true, async (origin) => {
      await query(origin, "unknown tracker", other, 404);
      await query(origin, "wrong revision", wrongRevision, 404);
      await query(origin, "first fetch", selector, 200);
    });
    await serve("allowance.sqlite", false, async (origin) => {
      await query(origin, "second fetch after restart", selector, 200);
      await query(origin, "exhausted allowance", selector, 404);
    });
    await serve("expiry.sqlite", true, async (origin) => {
      now = received + window - 1;
      await query(origin, "last open second", selector, 200);
      now++;
      await query(origin, "expired with one fetch remaining", selector, 404);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return { methods, requests };
}

const results = [];
for (const methods of [
  ["second-device"],
  ["draft-check", "second-device"],
  ["second-device", "draft-check"],
]) {
  results.push(await exercise(methods));
}
const [first] = results;
assert(first);
for (const result of results) assert.deepEqual(result.requests, first.requests);
const observed = {
  method: "POST",
  path: "/api/check-inclusion",
  methods: results.map((r) => r.methods),
  requestsPerProfile: first.requests,
};
const retained = await readFile(new URL("./fixtures/wire-inclusion.json", import.meta.url), "utf8");
assert.deepEqual(observed, parse(retained));
console.log(
  "Verified 21 inclusion HTTP responses for all three signed method lists. Nine returned the signed packet and twelve returned an empty 404.",
);
