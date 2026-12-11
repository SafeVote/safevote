// The holder replays the signed amended fixture locally. Its second ballot
// was prepared at prefix 12 and recorded as the very next entry.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { holderVerify } from "../scripts/dev/holder-verify.ts";
import { confirmedTracker } from "../ui/format2-voter/pending.ts";
import { readPresentation } from "../ui/draft/session.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { badWitness } from "./pending-fixture.ts";
import { treeHash } from "./reference/log.ts";

const binary = readFileSync("build/wasm/format2.wasm");
const verifier = holderVerify(binary);
let timedChecks = 0;
const timed = holderVerify(binary, (...durations) => {
  assert.equal(durations.length, 2);
  assert(durations.every((ms) => Number.isFinite(ms) && ms >= 0));
  timedChecks++;
});
binary.fill(0);
assert.deepEqual(Object.keys(verifier).toSorted(), [
  "assessObserverHistory",
  "checkPending",
  "checkPendingPair",
  "observerContinuity",
  "verifyObserverApproval",
]);
const { pin, code, submission, review, presentation, evidence, changedEvidence } = draftFixture();
const { size, root } = readPresentation(presentation);
const saved = { head: { size, root }, submission, tracker: review.subarray(4, 36) };
const prior = { pin, code, evidence };
const current = { pin, code, evidence: changedEvidence };
const pending = {
  position: 12,
  revision: 2,
  size: 12,
  root,
  status: "pending",
  resolution: "unresolved",
};
const exact = {
  position: 12,
  revision: 2,
  size: 13,
  root: Buffer.from(treeHash(amendedFixture().view.rules.entries)).toString("hex"),
  status: "exact",
  resolution: "seen",
};
const first = await timed.checkPending(prior, saved, { source: "history", revision: 2 });
assert.deepEqual(first, { ...pending, confirmed: false });
assert.equal(confirmedTracker(saved, first), undefined);
const receipt = await timed.checkPending(current, saved, { source: "cast", revision: 2 });
assert.equal(timedChecks, 2);
assert.deepEqual(receipt, { ...exact, confirmed: true });
assert.equal(confirmedTracker(saved, receipt), saved.tracker.toString("hex"));

// The caller may reuse all of these buffers while the module instantiates.
const buffers = [pin, code, evidence, submission, saved.tracker, changedEvidence].map((b) =>
  Buffer.from(b),
);
const [p, c, h, s, t, h2] = buffers;
assert(p && c && h && s && t && h2);
const pair = verifier.checkPendingPair(
  { pin: p, code: c, evidence: h },
  { head: { size, root }, submission: s, tracker: t },
  h2,
);
for (const b of buffers) b.fill(0);
assert.deepEqual(await pair, {
  first: pending,
  second: exact,
  relation: "first-shorter",
  firstDifference: null,
});
assert.deepEqual(await verifier.checkPendingPair(current, saved, evidence), {
  first: exact,
  second: pending,
  relation: "second-shorter",
  firstDifference: null,
});

await assert.rejects(verifier.checkPending(current, { ...saved, tracker: Buffer.alloc(32) }), {
  message: "row.id",
});
await assert.rejects(
  verifier.checkPending(current, { ...saved, head: { size, root: exact.root } }),
  { message: "log.consistency" },
);
await assert.rejects(verifier.checkPending({ ...current, pin: code }, saved), {
  message: "row.body-digest",
});
await assert.rejects(verifier.checkPending({ ...current, code: pin }, saved), {
  message: "lock.code",
});
await assert.rejects(verifier.checkPendingPair(prior, saved, badWitness(changedEvidence)), {
  message: "log.signature",
});
await assert.rejects(verifier.checkPendingPair(current, saved, Buffer.alloc(0)), {
  message: "invalid-format2-input",
});
await assert.rejects(verifier.checkPending(current, { ...saved, tracker: Buffer.alloc(31) }), {
  message: "retry-invalid",
});
assert.deepEqual(await verifier.checkPending(current, saved), exact);
console.log(
  "Holder verification: exact receipt, pending prefix, altered witness and independent pins",
);
