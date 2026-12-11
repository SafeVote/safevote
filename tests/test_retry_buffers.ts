import assert from "node:assert/strict";
import { pack, pendingEvidence } from "../ui/format2-voter/pending.ts";
import { openRetry, type RetryStorage } from "../ui/format2-voter/retry.ts";

const packet = {
  head: { size: 256, root: "ab".repeat(32) },
  tracker: new Uint8Array(32).fill(17),
  submission: new Uint8Array(16 * 1024 * 1024).fill(31),
};
const one = Uint8Array.of(53, 54);
const two = Uint8Array.of(71);
const header = 68;
for (const next of [undefined, two]) {
  const cap = header + 4 + packet.submission.length + one.length + (next ? 4 + next.length : 0);
  // Permit one full-size allocation, as on a host with room for the final
  // evidence only. Small allocations such as the head and tracker still fit.
  const Bytes = Uint8Array;
  const allocations: number[] = [];
  let evidence;
  try {
    globalThis.Uint8Array = new Proxy(Bytes, {
      construct(target, args: [number]) {
        if (args[0] >= packet.submission.length) {
          allocations.push(args[0]);
          if (allocations.length > 1) throw RangeError("second packet-sized allocation");
        }
        return new target(...args);
      },
    });
    evidence = pendingEvidence(packet, one, next);
  } finally {
    globalThis.Uint8Array = Bytes;
  }
  assert.deepEqual(allocations, [cap]);
  // The durable retry encoding remains unframed. Derive the expected
  // evidence independently by inserting the public lengths around its bytes.
  const stored = pack(packet);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(packet.submission.length);
  const expected = [stored.subarray(0, header), size, stored.subarray(header)];
  if (next) expected.push(Buffer.from([0, 0, 0, one.length]));
  expected.push(one);
  if (next) expected.push(next);
  assert.equal(Buffer.compare(evidence, Buffer.concat(expected)), 0);
}

const scope = "12".repeat(32);
const key = new Uint8Array(32);
const encrypted = Promise.withResolvers<void>();
const resume = Promise.withResolvers<void>();
const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
let writes = 0;
const retry = await openRetry(scope, key, async () => ({
  async access(change) {
    if (change) writes++;
    return undefined;
  },
  close() {},
}));
try {
  crypto.subtle.encrypt = async (...args) => {
    const result = await encrypt(...args);
    encrypted.resolve();
    await resume.promise;
    return result;
  };
  const saving = retry.save({ ...packet, submission: one });
  await encrypted.promise;
  retry.close();
  resume.resolve();
  await assert.rejects(saving, /retry-unavailable/);
  await assert.rejects(retry.read(), /retry-unavailable/);
  assert.equal(writes, 0);
} finally {
  resume.resolve();
  crypto.subtle.encrypt = encrypt;
  retry.close();
}

const reading = Promise.withResolvers<void>();
const releaseRead = Promise.withResolvers<undefined>();
const waiting = await openRetry(scope, key, async () => ({
  access() {
    reading.resolve();
    return releaseRead.promise;
  },
  close() {},
}));
const result = waiting.read();
await reading.promise;
waiting.close();
releaseRead.resolve(undefined);
await assert.rejects(result, /retry-unavailable/);
// Refuse the allocation that combines IV and encrypted bytes. The
// uncommitted packet leaves an empty slot available for an exact retry.
{
  const Bytes = Uint8Array;
  const original = { ...packet, submission: one };
  const length = 12 + header + one.length + 16;
  let stored: Uint8Array<ArrayBuffer> | undefined;
  const slot = await openRetry(scope, key, async () => ({
    async access(change) {
      if (change) {
        assert("add" in change && !stored);
        stored = change.add;
      }
      return stored;
    },
    close() {},
  }));
  const denied = new RangeError("allocation denied");
  try {
    globalThis.Uint8Array = new Proxy(Bytes, {
      construct(target, args: [number]) {
        if (args[0] === length) throw denied;
        return new target(...args);
      },
    });
    await assert.rejects(slot.save(original), (error) => error === denied);
  } finally {
    globalThis.Uint8Array = Bytes;
  }
  assert.equal(await slot.read(), undefined);
  await slot.save(original);
  assert.deepEqual(await slot.read(), original);
  slot.close();
}

// Storage can commit just before the old review closes. A new review must
// see the committed state even if the old promise has yet to settle.
for (const pause of ["add", "remove"]) {
  const committed = Promise.withResolvers<void>();
  const acknowledge = Promise.withResolvers<void>();
  let stored: Uint8Array<ArrayBuffer> | undefined;
  let commits = 0;
  const storage: RetryStorage = {
    async access(change) {
      if (!change) return stored;
      const adding = "add" in change;
      if (adding) {
        assert.equal(stored, undefined);
        stored = change.add;
      } else {
        assert.deepEqual(stored, change.remove);
        stored = undefined;
      }
      commits++;
      if (commits === (pause === "add" ? 1 : 2)) {
        committed.resolve();
        await acknowledge.promise;
      }
      return undefined;
    },
    close() {},
  };
  const original = { ...packet, submission: one };
  const replacement = { ...packet, submission: two };
  const previous = await openRetry(scope, key, async () => storage);
  if (pause === "remove") await previous.save(original);
  const pending = pause === "add" ? previous.save(original) : previous.clear(original);
  await committed.promise;
  previous.close();
  const reopened = await openRetry(scope, key, async () => storage);
  try {
    if (pause === "add") {
      assert.deepEqual(await reopened.read(), original);
      await reopened.clear(original);
    } else {
      assert.equal(await reopened.read(), undefined);
    }
    await reopened.save(replacement);
    acknowledge.resolve();
    await assert.rejects(pending, /retry-unavailable/);
    assert.deepEqual(await reopened.read(), replacement);
    assert.equal(commits, 3);
  } finally {
    acknowledge.resolve();
    reopened.close();
  }
}

console.log("One packet-sized allocation per replay and no stale retry completions after close.");
