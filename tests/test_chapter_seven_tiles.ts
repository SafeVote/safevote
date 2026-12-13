// Compare served tile bytes with the signed checkpoint from the retained
// two-of-three witness tally, including its genuine undeclared ML-DSA-44 line.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { item } from "./helpers.ts";
import { leanReplies } from "./log/lean.ts";
import { build, readBundle } from "./reference/log.ts";
import { tallyLog } from "./results-export-fixture.ts";
import { witnessLineCases } from "./test_wire_undeclared_witness.ts";

const original = item(witnessLineCases(), 1);
assert.equal(original.id, "log-undeclared-mldsa44");
const { entries, checkpoint } = tallyLog(original.input);
const { tiles, bundles } = build(entries);
assert.equal(tiles.length, 1);
assert.equal(bundles.length, 1);
const tile = item(tiles, 0);
const signedRoot = Buffer.from(checkpoint.root).toString("hex");
const tileBytes = Buffer.from(tile.hashes);
const altered = Buffer.from(tileBytes);
altered.writeUInt8(altered.readUInt8(0) ^ 1, 0);
const roots = await leanReplies(
  [tileBytes, altered].map((b) => [
    "tiles-root",
    String(checkpoint.size),
    [[String(tile.level), String(tile.index), b.toString("hex")]],
  ]),
);
assert.deepEqual(roots[0], { ok: true, result: signedRoot });
const changed = item(roots, 1);
assert(changed.ok && typeof changed.result === "string");
assert.match(changed.result, /^[0-9a-f]{64}$/);
assert.notEqual(changed.result, signedRoot);

// Send the parsed entry bytes from the archived bundle through the public
// verifier. Flip a bit only in the final entry, keeping all size headers,
// signatures and checkpoint bytes identical.
const bundle = Buffer.from(item(bundles, 0).data);
const parsed = readBundle(bundle).map((bytes) => Buffer.from(bytes));
assert.deepEqual(parsed, entries);
bundle.writeUInt8(bundle.readUInt8(bundle.length - 1) ^ 1, bundle.length - 1);
const damaged = readBundle(bundle);
assert.deepEqual(
  damaged.slice(0, -1).map((bytes) => Buffer.from(bytes)),
  entries.slice(0, -1),
);
const last = item(entries, entries.length - 1);
const offset = last.byteOffset - original.input.byteOffset;
assert.equal(last.buffer, original.input.buffer);
for (const good of [true, false]) {
  const packet = Buffer.from(original.input);
  const row = good ? last : Buffer.from(item(damaged, damaged.length - 1));
  assert.equal(row.copy(packet, offset), last.length);
  const checked = runPublicVerifier(".lake/build/bin/safevote", original.args, packet, 1 << 20);
  assert.ifError(checked.error);
  assert.equal(checked.stderr.length, 0);
  assert.equal(checked.status, good ? 0 : 1, checked.stdout.toString());
  if (!good) assert.equal(checked.stdout.toString(), "refuse log.root\n");
}
console.log(
  "The signed tally accepted its tiles. A changed hash tile reconstructed a different root; a changed entry bundle failed with log.root.",
);
