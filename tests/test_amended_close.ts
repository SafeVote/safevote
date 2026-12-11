// Check final selected headers in registration order. Definition effects
// can remove all contest parts without removing the selected header.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { decode } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";
import { closedAmendedFixture, frameAmendedCanvass } from "./closed-amended-fixture.ts";
import { fieldsOf, item, parse } from "./helpers.ts";

const f = closedAmendedFixture();
const { pin, election, view, valid, bodies } = f;
const pins = ["test", pin, election];
function run(input: Buffer, reason?: string, args = pins): string {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-amended-canvass", ...args],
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

function tracker(position: number) {
  const decoded = decode({ depth: 16, size: 65536 }, item(view.rules.entries, position));
  assert(decoded.ok && Array.isArray(decoded.value));
  const id: unknown = decoded.value[3];
  assert(id instanceof Uint8Array && id.length === 32);
  return Buffer.from(id).toString("hex");
}
const west = { position: 12, tracker: tracker(12), state: 2, revision: 2, parts: ["city"] };
const east = { position: 9, tracker: tracker(9), state: 1, revision: 1, parts: [] };
const root = (entries: Buffer[]) => Buffer.from(treeHash(entries)).toString("hex");
// Rejecting West's first ballot does not suppress a valid second ballot.
// Rejecting the second cannot revive a ballot voided at credential reissue.
for (const [packet, entries, selected] of [
  [valid, view.rules.entries, [west, east]],
  [f.accepted, f.acceptedEntries, [west, east]],
  [f.rejected, f.rejectedEntries, [east]],
] as const) {
  assert.deepEqual(parse(run(packet)), {
    root: root(entries),
    size: 16,
    state: 2,
    votingRoot: root(entries.slice(0, 13)),
    canvassRoot: root(entries.slice(0, 15)),
    votingUnknown: [],
    canvassUnknown: [],
    selected,
  });
}
run(f.wrongVoting, "log.fingerprint");
run(f.wrongCanvass, "log.fingerprint");
run(f.late, "close.order");
run(f.wrongTarget, "decision.target");
run(frameAmendedCanvass(view, bodies.slice(0, -1)), "row.missing");
run(frameAmendedCanvass(view, [...bodies, item(bodies, 2)]), "encoding.shape");
run(frameAmendedCanvass(view, bodies.toReversed()), "row.body-digest");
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
  "Verified both signed closes, three canvass outcomes and amendment fingerprint refusals.",
);

// Every branch has real issuer/reviewer signatures, signed closes over the
// exact preceding rows and a fresh witnessed checkpoint. The retention
// change carries evidence. Each prefix also authenticates a pre-lock change
// of election ID through its version-two lock and the linked first draft.
const [pinBytes, codeBytes, ...branches] = parseDefinitionLines(
  execFileSync(process.execPath, ["tests/generate-views.ts", "--amendment-boundaries"], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  }),
);
assert(pinBytes && codeBytes);
const branchPins = ["test", pinBytes.toString("hex"), codeBytes.toString("hex")];
const results = [
  "lock.order", // amendment between the ceremony and the lock
  undefined, // after the lock, immediately before the signed voting close
  undefined, // after the voting close, immediately before the signed canvass close
  "close.order", // same permitted change immediately after the canvass close
  "close.order", // after canvass, even a signed change of immutable election ID is too late
  "amend.field", // immutable election ID before the voting close
  "amend.field", // same change between closes
  "amend.signature", // wrong issuer on the same forbidden change
  "row.unknown-critical", // reserved amendment version between closes
  "encoding.shape", // reserved evidence kind between closes
  "row.body-digest", // wrong attachment on the out-of-order row
  "row.missing", // missing attachment on the out-of-order row
  "amend.contests", // reordering options requires void before the voting close
  "amend.contests", // the same effect rule applies between closes
];
assert.equal(branches.length, results.length);
for (const [index, reason] of results.entries()) {
  const report = run(item(branches, index), reason, branchPins);
  if (!reason) {
    const result = fieldsOf(parse(report));
    assert.equal(result["state"], 1);
    assert.equal(result["size"], 10);
    assert.deepEqual(result["selected"], []);
  }
}
console.log("Replayed signed amendment permissions at the lock, voting close and canvass close.");

// Same private inventory and witnessed returns, two adjudications, with
// the authorized canvass role signing only the public consequence.
execFileSync(process.execPath, ["tests/generate-views.ts", "--private-canvass"], {
  stdio: "inherit",
});
