// Keep this wire example independent of the packet writer and the Lean ballot codecs.
import assert from "node:assert/strict";
import {
  challengeLimit,
  decodeChallenge,
  encodeChallenge,
  type ChallengeFields,
} from "../scripts/dev/challenge-packet.ts";

const seedHex = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const handleHex = "e0e1e2e3e4e5e6e7e8e9eaebecedeeeff0f1f2f3f4f5f6f7f8f9fafbfcfdfeff";
const suffix = seedHex + handleHex + "00000001aa0000000200ff000000031020300000000442004344";
const yesWire = Buffer.from("5356513101" + suffix, "hex");
const fields = {
  seed: Buffer.from(seedHex, "hex"),
  handle: Buffer.from(handleHex, "hex"),
  credential: Buffer.from("aa", "hex"),
  evidence: Buffer.from("00ff", "hex"),
  presentation: Buffer.from("102030", "hex"),
  statement: Buffer.from("42004344", "hex"),
};
const names = ["seed", "handle", "credential", "evidence", "presentation", "statement"] as const;

for (const [choice, tag] of [
  [null, "00"],
  ["yes", "01"],
  ["no", "02"],
] as const) {
  const reference = Buffer.from("53565131" + tag + suffix, "hex");
  assert.deepEqual(Buffer.from(encodeChallenge({ choice, ...fields })), reference);
  // Decode borrows this slice; clearing the private packet must clear its opened fields.
  const source = Buffer.concat([Buffer.from([0xca]), reference, Buffer.from([0xfe])]);
  const decoded = decodeChallenge(source.subarray(1, 1 + reference.length));
  assert.equal(decoded.choice, choice);
  assert.deepEqual(Object.keys(decoded).toSorted(), ["choice", ...names].toSorted());
  for (const name of names) {
    assert.deepEqual(Buffer.from(decoded[name]), fields[name], name);
    assert.equal(decoded[name].buffer, source.buffer);
  }
  source.fill(0);
  for (const name of names)
    assert(
      decoded[name].every((byte) => byte === 0),
      name,
    );
}

const owned = decodeChallenge(Buffer.from(yesWire));
const encoded = encodeChallenge(owned);
for (const name of names) owned[name].fill(0);
assert.deepEqual(Buffer.from(encoded), yesWire);
assert.deepEqual(yesWire, Buffer.from("5356513101" + suffix, "hex"));

for (let end = 0; end < yesWire.length; end++)
  assert.throws(() => decodeChallenge(yesWire.subarray(0, end)), "truncation at " + end);
for (const index of [0, 1, 2, 3, 4]) {
  const mutated = Buffer.from(yesWire);
  mutated[index] = 0xff;
  assert.throws(() => decodeChallenge(mutated));
}
assert.throws(() => decodeChallenge(Buffer.concat([yesWire, Buffer.from([0])])));
for (const name of ["seed", "handle"] as const)
  for (const length of [0, 31, 33])
    assert.throws(() => encodeChallenge({ choice: null, ...fields, [name]: Buffer.alloc(length) }));

const mib = 2 ** 20;
const frames = [
  ["credential", 69, mib],
  ["evidence", 74, 16 * mib],
  ["presentation", 80, 16 * mib],
  ["statement", 87, mib],
] as const;
const allMax: ChallengeFields = { choice: null, ...fields };
for (const [name, offset, maximum] of frames) {
  for (const length of [0, maximum + 1, 0xffffffff]) {
    const malformed = Buffer.from(yesWire);
    malformed.writeUInt32BE(length, offset);
    assert.throws(() => decodeChallenge(malformed), name + " invalid frame length");
  }
  for (const length of [0, maximum + 1])
    assert.throws(() => encodeChallenge({ ...allMax, [name]: new Uint8Array(length) }), name);
  // Supply the entire oversized field and valid following frames so that only
  // the individual cap can refuse this packet.
  const oversized = Buffer.concat([
    yesWire.subarray(0, offset + 4),
    Buffer.alloc(maximum + 1),
    yesWire.subarray(offset + 4 + fields[name].length),
  ]);
  oversized.writeUInt32BE(maximum + 1, offset);
  assert.throws(() => decodeChallenge(oversized), name + " exceeds its field cap");
  allMax[name] = new Uint8Array(maximum).fill(offset);
}
assert.equal(challengeLimit, 85 + 34 * mib);
const largest = encodeChallenge(allMax);
assert.equal(largest.length, challengeLimit);
const decodedMax = decodeChallenge(largest);
for (const [name, , maximum] of frames) {
  assert.equal(decodedMax[name].length, maximum);
  assert.equal(Buffer.compare(decodedMax[name], allMax[name]), 0, name);
}
assert.throws(() => decodeChallenge(new Uint8Array(challengeLimit + 1)));
console.log(
  "SVQ1 choice tags, independent wire bytes, framing, field ownership and maximum packet verified.",
);
