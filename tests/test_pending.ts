// Compare a saved signed submission locally. No tracker or ballot bytes
// should be echoed in the report, including on malformed input.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item, parse } from "./helpers.ts";
import { pendingFixture, pendingInput, type PendingCase } from "./pending-fixture.ts";
import { decode } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";

const { pins, cases } = await pendingFixture();
const args = ["test", pins.definition, pins.election];

function check(
  input: Buffer,
  expected: PendingCase["expected"],
  parameters = args,
  label = "check-pending",
) {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["check-pending", ...parameters],
    input,
  );
  if (result.error) throw result.error;
  assert.equal(result.stderr.length, 0, label);
  assert.equal(result.status, typeof expected === "string" ? 1 : 0, label);
  const reply = result.stdout.toString();
  assert.match(reply, /^[^\r\n]+\n$/, label);
  if (typeof expected === "string") assert.equal(reply, "refuse " + expected + "\n", label);
  else assert.deepEqual(parse(reply), expected, label);
}
for (const test of cases) check(test.input, test.expected, args, test.label);

// A later amendment and credential change must not change the rules at the
// saved head. Recheck the first and replacement ballots in the final history.
const { view, valid, pin, election } = amendedFixture();
const changed = ["test", pin, election];
const head = (size: number) => ({
  size,
  root: Buffer.from(treeHash(view.rules.entries.slice(0, size))).toString("hex"),
});
const [body, key, parts] = item(view.ballots, 0);
const entry = item(view.rules.entries, 7);
const decoded = decode({ depth: 16, size: 65535 }, entry);
assert(decoded.ok && Array.isArray(decoded.value));
const oldTracker: unknown = decoded.value[3];
assert(oldTracker instanceof Uint8Array);
assert.equal(parts.length, 1);
const original = Buffer.concat([
  Buffer.from("SVB1"),
  frame(entry),
  frame(body),
  frame(key),
  Buffer.from([0, 0, 0, 1]),
  frame(item(parts, 0)),
]);
check(
  pendingInput(head(7), Buffer.from(oldTracker), original, valid),
  { ...head(13), status: "exact", position: 7, revision: 1 },
  changed,
);
const draft = draftFixture();
const replacement = draft.review.subarray(4, 36);
// An authenticated root alone cannot authorize a future key or a duplicate
// revision. The submitted bytes are valid only at the intervening boundary.
check(pendingInput(head(11), replacement, draft.submission, valid), "ballot.credential", changed);
check(pendingInput(head(13), replacement, draft.submission, valid), "ballot.revision", changed);
check(pendingInput(head(6), Buffer.from(oldTracker), original, valid), "log.consistency", changed);
check(
  pendingInput(head(12), replacement, draft.submission, draft.evidence),
  { ...head(12), status: "pending", position: 12, revision: 2 },
  changed,
);
check(
  pendingInput(head(12), replacement, draft.submission, valid),
  { ...head(13), status: "exact", position: 12, revision: 2 },
  changed,
);

const { input } = item(cases, 0);
check(input, "invalid-arguments", ["live", pins.definition, pins.election]);
check(input, "invalid-arguments", ["test", pins.definition]);
check(input, "row.body-digest", ["test", pins.election, pins.election]);
check(input, "lock.code", ["test", pins.definition, pins.definition]);
function word(offset: number, value: number) {
  const copy = Buffer.from(input);
  copy.writeUInt32BE(value, offset);
  return copy;
}
check(word(0, 0), "invalid-wire");
check(word(0, 256), "log.consistency");
check(word(0, 257), "limits.exceeded");
check(word(68, 0), "invalid-wire");
check(input.subarray(0, 71), "invalid-wire");
check(input.subarray(0, 72 + input.readUInt32BE(68)), "invalid-wire");
check(input.subarray(0, -1), "invalid-wire");
check(Buffer.concat([input, Buffer.of(0)]), "invalid-wire");
const cap = 16 * 1024 * 1024;
check(word(68, cap + 1), "limits.exceeded");
const full = Buffer.alloc(72 + 2 * cap + 1);
full.writeUInt32BE(7);
full.writeUInt32BE(cap, 68);
check(full.subarray(0, -1), "invalid-wire");
check(full, "limits.exceeded");
full.writeUInt32BE(1, 68);
check(full.subarray(0, 74 + cap), "limits.exceeded");
console.log(
  "Verified pending, exact and occupied slots across signed forks, later appends, amendments and key replacement.",
);
