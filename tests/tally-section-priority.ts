// Exercise the complete SVT1 verifier using the generator's one-ballot
// election. The checkpoint signer covers even deliberately malformed bytes.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { item } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { frameTally } from "./tally-fixture.ts";

export function checkSectionPriority(
  pins: { pin: string; election: string },
  base: Omit<Parameters<typeof frameTally>[0], "checkpoint" | "counts">,
  count: { entry: Uint8Array; body: Uint8Array },
  witness: (entries: Uint8Array[]) => Uint8Array,
): void {
  const args = ["verify-tally", "test", pins.pin, pins.election];
  const first = item(base.entries, 0);
  const malformed = Buffer.from([0x18, 0x00]); // zero encoded with a redundant argument byte
  const nonminimal = "encoding.not-shortest";
  const decoded = decode({ depth: 16, size: 65535 }, malformed);
  assert(!decoded.ok && decoded.code === nonminimal);

  function packet(entries: Uint8Array[], suffix: Uint8Array[], final?: Uint8Array) {
    return frameTally({
      ...base,
      entries,
      canvass: witness(entries),
      checkpoint: final ?? witness([...entries, ...suffix]),
      counts: suffix.map((entry) => [entry, count.body]),
    });
  }
  function refuse(input: Buffer, reason: string, parameters = args) {
    const child = runPublicVerifier(".lake/build/bin/safevote", parameters, input, 4096);
    if (child.error) throw child.error;
    assert.equal(child.status, 1);
    assert.equal(child.stdout.toString(), `refuse ${reason}\n`);
  }
  const duplicatePrefix = base.entries.with(1, first);
  const malformedPrefix = base.entries.with(1, malformed);
  const originalFinal = witness([...base.entries, count.entry]);

  // Isolate each fault with accurate witness notes before combining them.
  refuse(packet(duplicatePrefix, [count.entry]), "row.duplicate");
  refuse(packet(base.entries, [malformed]), nonminimal);
  refuse(packet(malformedPrefix, [count.entry]), nonminimal);
  refuse(packet(base.entries, [first]), "row.duplicate");

  const combined = packet(duplicatePrefix, [malformed]);
  refuse(combined, "row.duplicate");
  refuse(packet(malformedPrefix, [first]), nonminimal);
  // Within the witnessed suffix, structural checks take log order even
  // when the number of supplied contests is independently wrong.
  refuse(packet(base.entries, [first, malformed]), "row.duplicate");
  refuse(packet(base.entries, [malformed, first]), nonminimal);
  // An authentic note on different bytes refuses before the suffix scan.
  refuse(packet(base.entries, [malformed], originalFinal), "log.root");
  // Framing and the definition pin precede the prefix scan. The election
  // code is checked at the lock, before the count section is examined.
  refuse(Buffer.concat([combined, Buffer.of(0)]), "invalid-wire");
  refuse(combined, "row.body-digest", ["verify-tally", "test", pins.election, pins.election]);
  refuse(packet(base.entries, [malformed]), "lock.code", [
    "verify-tally",
    "test",
    pins.pin,
    pins.pin,
  ]);
}
