// Public review policies are supplied separately from either source's bytes.
import assert from "node:assert/strict";
import { verifyReview } from "../clients/typescript/safevote.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { fieldsOf, parse } from "./helpers.ts";
import {
  clockPolicy,
  reviewFixture,
  signedReview,
  digest,
  word,
  frameReview,
} from "./review-fixture.ts";
import { witnessQuorumsFixture } from "./witness-quorums-fixture.ts";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
const f = witnessQuorumsFixture();
const cli = ".lake/build/bin/safevote";
function run(
  policy: Buffer,
  left: Buffer,
  right: Buffer,
  pins: { pin: string; election: string } = f,
  mode: "test" | "live" = "test",
) {
  return Buffer.from(
    verifyReview(
      cli,
      mode,
      Buffer.from(pins.pin, "hex"),
      Buffer.from(pins.election, "hex"),
      policy,
      left,
      right,
    ),
  ).toString();
}
const p = clockPolicy();
function assess(right: Buffer, policy = p) {
  const report = fieldsOf(parse(run(policy, f.valid, right)));
  return [report["satisfied"], fieldsOf(report["assessment"])["right"]];
}
const current = {
  threshold: 2,
  stale: [],
  future: [],
  inWindow: [1, 2],
  quorum: true,
  source: null,
};
assert.deepEqual(assess(f.renewed), [true, current]);
assert.deepEqual(assess(f.old), [false, { ...current, inWindow: [1], stale: [0], quorum: false }]);
assert.deepEqual(assess(f.future), [
  false,
  { ...current, inWindow: [1], future: [0], quorum: false },
]);
assert.deepEqual(assess(f.oldExtra), [true, { ...current, stale: [0] }]);
assert.deepEqual(assess(f.renewed, clockPolicy(false, 1800000022, 10, 0)), [
  false,
  { ...current, inWindow: [1], future: [2], quorum: false },
]);
assert.deepEqual(assess(f.renewed, clockPolicy(false, 1800000022, 9, 1)), [false, current]);
assert.equal(run(p, f.valid, f.insufficient), "refuse log.cosignature");
assert.equal(run(p, f.duplicate, f.valid), "refuse log.signature");
assert.equal(run(clockPolicy(true), f.valid, f.valid), "refuse invalid-wire");
assert.equal(run(clockPolicy(false, 2 ** 53), f.valid, f.valid), "refuse invalid-arguments");
const g = reviewFixture();
const { policy, left, right } = g;
const report = fieldsOf(parse(run(policy, left, right)));
assert.equal(report["satisfied"], true);
const sides = fieldsOf(report["assessment"]);
for (const [name, pos, packet] of [
  ["left", 29, f.valid],
  ["right", 2110, f.renewed],
] as const) {
  assert.deepEqual(fieldsOf(sides[name])["source"], {
    issuedAt: 1800000022,
    inWindow: true,
    keyDigest: digest(policy.subarray(pos, pos + 2049)).toString("hex"),
    packetDigest: digest(packet).toString("hex"),
  });
}
const flip = (b: Buffer, i: number) => {
  const changed = Buffer.from(b);
  changed[i] = b.readUInt8(i) ^ 1;
  return changed;
};
// A second valid signature over the same tree changes the delivered file.
const replacement = Buffer.concat([left.subarray(0, 3417), f.renewed]);
for (const changed of [
  replacement,
  flip(left, 11),
  flip(left, 12),
  flip(left, 3416),
  left.subarray(0, -1),
]) {
  assert.equal(run(policy, changed, right), "refuse source.signature");
}
assert.equal(run(policy, left, flip(right, 12)), "refuse source.signature");
assert.equal(run(policy, right, left), "refuse source.signature");
assert.equal(run(policy, f.valid, right), "refuse source.wire");
assert.equal(run(policy, left, right, g, "live"), "refuse source.signature");
assert.equal(
  run(policy, left, right, { pin: g.election, election: g.pin }),
  "refuse source.signature",
);
for (const i of [4, 2078, 4190])
  assert.equal(run(flip(policy, i), left, right), "refuse source.signature");
for (const [offset, n] of [
  [0, 1952],
  [1952, 97],
  [2049, 32],
] as const) {
  const repeated = Buffer.from(policy);
  policy.copy(repeated, 2110 + offset, 29 + offset, 29 + offset + n);
  assert.equal(run(repeated, left, right), "refuse source.policy");
}
const empty = Buffer.from(policy);
empty.fill(0, 2078, 2110);
assert.equal(run(empty, left, right), "refuse source.policy");
const invalidTime = Buffer.from(left);
word(2 ** 53).copy(invalidTime, 4);
assert.equal(run(policy, invalidTime, right), "refuse source.time");
const x = amendedTallyFixture();
const late = signedReview(x, true, x.valid, 1800000024);
const oldReport = fieldsOf(parse(run(late.policy, late.left, late.right, x)));
assert.equal(oldReport["satisfied"], false);
const oldSide = fieldsOf(fieldsOf(oldReport["assessment"])["left"]);
assert.equal(oldSide["quorum"], true);
assert.equal(fieldsOf(oldSide["source"])["inWindow"], false);
for (const [packet, why] of [
  [x.accepted, "log.canvass-conflict"],
  [x.wrongTotal, "tally.combine"],
] as const) {
  const signed = signedReview(x, true, packet);
  assert.equal(run(signed.policy, signed.left, signed.right, x), "refuse " + why);
}
for (const bad of [p.subarray(1), Buffer.alloc(0), Buffer.alloc(4192)])
  assert.throws(() => run(bad, left, right), RangeError);
const child = runPublicVerifier(
  cli,
  ["verify-review", "test", f.pin, f.election, policy.toString("hex")],
  frameReview(left, Buffer.alloc(0)),
);
assert.equal(child.status, 1);
assert.equal(child.stdout.toString(), "refuse invalid-wire\n");
console.log(
  "Validated signed sources, challenge and key separation, lifetime bounds, and independent witness thresholds.",
);
