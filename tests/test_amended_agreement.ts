// Public SVX1 comparison must replay both packets before comparing their logs.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { treeHash } from "./reference/log.ts";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { mixedAmendedFixture } from "./mixed-amended-fixture.ts";

const f = amendedTallyFixture();
const pins = ["test", f.pin, f.election];

function pair(a: Buffer, b: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(a.length);
  return Buffer.concat([size, a, b]);
}

function check(input: Buffer, expected: string, args = pins): void {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-amended-agreement", ...args],
    input,
  );
  if (child.error) throw child.error;
  const output = child.stdout.toString();
  assert.equal(
    child.status,
    expected.startsWith("agreed ") ? 0 : 1,
    child.stderr.toString() + output,
  );
  assert.equal(output, expected + "\n");
}

for (const [packet, entries] of [
  [f.valid, f.entries],
  [f.empty, f.emptyEntries],
  [f.accepted, f.acceptedEntries],
] as const) {
  check(
    pair(packet, packet),
    `agreed ${Buffer.from(treeHash(entries)).toString("hex")} ${entries.length}`,
  );
}

// Same voting close. The accepted alternative even has identical totals,
// but the signed decisions differ and therefore so do the canvass histories.
for (const [other, reason] of [
  [f.accepted, "log.canvass-conflict"],
  [f.empty, "log.canvass-conflict"],
  [f.staleShares, "proof.share"],
  [f.wrongTotal, "tally.combine"],
  [f.wrongNote, "log.root"],
  [f.valid.subarray(0, -1), "invalid-wire"],
  [Buffer.alloc(0), "invalid-wire"],
  [Buffer.alloc(16 * 1024 * 1024 + 1), "limits.exceeded"],
] as const) {
  check(pair(f.valid, other), "refuse " + reason);
  check(pair(other, f.valid), "refuse " + reason);
}
// Both orders are individually valid. A common tally requires the same signed log.
const mixed = mixedAmendedFixture();
const otherPins = ["test", mixed.pin, mixed.election];
check(pair(mixed.valid, mixed.reversed), "refuse log.tally-conflict", otherPins);
check(pair(mixed.reversed, mixed.valid), "refuse log.tally-conflict", otherPins);
const same = pair(f.valid, f.valid);
check(same, "refuse definition.invalid", ["live", f.pin, f.election]);
check(same, "refuse row.body-digest", ["test", f.election, f.election]);
check(same, "refuse lock.code", ["test", f.pin, f.pin]);
check(Buffer.alloc(3), "refuse invalid-wire");
check(Buffer.from("ffffffff", "hex"), "refuse invalid-wire");
check(Buffer.concat([same, Buffer.of(0)]), "refuse invalid-wire");
console.log(
  "Verified two amended histories against common pins and refused conflicting signed decisions.",
);
