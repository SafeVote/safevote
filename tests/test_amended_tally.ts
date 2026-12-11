// The final count includes selected ballots even if a definition amendment
// removed every one of their contest parts. Turnout per group is separate.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { treeHash } from "./reference/log.ts";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { parse } from "./helpers.ts";

const f = amendedTallyFixture();
const { pin, election, valid } = f;
const pins = ["test", pin, election];
function run(input: Buffer, reason?: string, args = pins): string {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-amended-tally", ...args],
    input,
    1 << 20,
  );
  if (result.error) throw result.error;
  const text = result.stdout.toString();
  assert.equal(result.status, reason ? 1 : 0, result.stderr.toString() + text);
  assert.match(text, /^[^\r\n]+\n$/);
  if (reason) assert.equal(text, "refuse " + reason + "\n");
  return text.slice(0, -1);
}

const root = (entries: Buffer[]) => Buffer.from(treeHash(entries)).toString("hex");
// West's second ballot is the only surviving contribution, in [no, yes]
// order. Rejecting it leaves East selected and the city contest empty.
const group = { cells: [{ unit: "ward", category: "voter" }], ballots: 1, totals: [0, 1] };
for (const [packet, entries, counted, groups] of [
  [valid, f.entries, 2, [group]],
  [f.accepted, f.acceptedEntries, 2, [group]],
  [f.empty, f.emptyEntries, 1, []],
] as const) {
  assert.deepEqual(parse(run(packet)), {
    root: root(entries),
    size: 17,
    canvassRoot: root(entries.slice(0, 15)),
    counted,
    votingUnknown: [],
    canvassUnknown: [],
    contests: [{ id: "city", unknown: [], groups }],
  });
}
// Each signed alternate has a correct final checkpoint and entry digest.
// The last two cases independently exchange its final note or its body.
run(f.wrongTotal, "tally.combine");
// Omitting an attachment preserves both authentic checkpoint roots. The SVC1
// close must finish before the SVX1 verifier can reject the signed wrong total.
run(f.missingClose, "row.missing");
run(f.missingCloseWrongTotal, "row.missing");
run(f.extraPart, "tally.group");
run(f.substituted, "proof.share");
run(f.wrongFingerprint, "log.fingerprint");
run(f.staleShares, "proof.share");
run(f.wrongNote, "log.root");
run(f.wrongBody, "row.body-digest");
run(valid, "definition.invalid", ["live", pin, election]);
run(valid, "row.body-digest", ["test", election, election]);
run(valid, "lock.code", ["test", pin, pin]);
run(valid.subarray(0, -1), "invalid-wire");
run(Buffer.concat([valid, Buffer.of(0)]), "invalid-wire");
run(Buffer.alloc(16 * 1024 * 1024 + 1), "limits.exceeded");
for (const offset of [4, 8]) {
  const over = Buffer.from(valid);
  over.writeUInt32BE(0xffffffff, offset);
  run(over, "limits.exceeded");
}
console.log(
  "Verified reordered totals and zero groups after rejection, including both witnessed roots.",
);
