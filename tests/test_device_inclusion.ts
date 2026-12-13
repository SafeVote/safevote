// Check a tracker from independently signed intake and witness records through the public CLI.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { deviceInclusionFixture } from "./device-inclusion-fixture.ts";
import { parse } from "./helpers.ts";
import { printNote, readCheckpoint, readNote } from "./reference/log.ts";

type Fixture = ReturnType<typeof deviceInclusionFixture>;
function expect(args: string[], input: Buffer, expected: string | object) {
  const run = runPublicVerifier(".lake/build/bin/safevote", args, input);
  if (run.error) throw run.error;
  const answer = run.stdout.toString("utf8");
  if (typeof expected === "string") {
    assert.equal(run.status, 1, answer);
    assert.equal(answer, "refuse " + expected + "\n");
  } else {
    assert.equal(run.status, 0, answer);
    assert.deepEqual(parse(answer), expected);
  }
}
function verifyArgs(f: Fixture) {
  return ["verify-device-inclusion", "test", f.pins.definition, f.pins.election];
}
function flip(bytes: Buffer, pos: number) {
  const copy = Buffer.from(bytes);
  copy.writeUInt8(copy.readUInt8(pos) ^ 1, pos);
  return copy;
}
function word(value: number) {
  const w = Buffer.alloc(4);
  w.writeUInt32BE(value);
  return w;
}
function accepted(f: Fixture, window: number, fetches: number) {
  expect(verifyArgs(f), f.packet, {
    status: "present",
    root: f.root,
    size: f.size,
    received: f.received,
    window,
    fetches,
  });
  expect(
    ["verify-admissions", "test", f.pins.definition, f.pins.election],
    f.history,
    "class.unsupported",
  );
}

const flags = process.argv.slice(2);
if (flags.length) assert.deepEqual(flags, ["--fixed-vectors"]);
const ballot = deviceInclusionFixture(["second-device"], 60, 2, 15, flags.length === 1);
accepted(ballot, 60, 2);
const verify = verifyArgs(ballot);
const query = ballot.packet.subarray(0, 36);
const signed = ballot.receivedStatement;
const assemble = (q: Buffer, receipt: Buffer, history: Buffer) =>
  Buffer.concat([q, frame(receipt), frame(history)]);
expect(verify, assemble(query, flip(signed, signed.length - 1), ballot.history), "row.signature");
if (flags.length) {
  assert.equal(ballot.size, 8);
  console.log("Verified the fixed second-device inclusion and refused the altered receipt.");
  process.exit(0);
}
const combined = deviceInclusionFixture(["draft-check", "second-device"], 1, 1);
accepted(combined, 1, 1);
accepted(deviceInclusionFixture(["second-device", "draft-check"], 86400, 64), 86400, 64);
for (const [methods, window, fetches, code] of [
  [["draft-check"], 0, 0, "class.unsupported"],
  [["second-device", "second-device"], 60, 2, "class.unsupported"],
  [["second-device"], 0, 2, "definition.invalid"],
  [["second-device"], 60, 0, "definition.invalid"],
  [["second-device"], 86401, 2, "limits.exceeded"],
  [["second-device"], 60, 65, "limits.exceeded"],
] satisfies [string[], number, number, string][]) {
  const invalid = deviceInclusionFixture(methods, window, fetches);
  expect(verifyArgs(invalid), invalid.packet, code);
}

const otherPin = flip(Buffer.from(ballot.pins.definition, "hex"), 0).toString("hex");
const otherElection = flip(Buffer.from(ballot.pins.election, "hex"), 0).toString("hex");
expect(verify.with(2, otherPin), ballot.packet, "row.body-digest");
expect(verify.with(3, otherElection), ballot.packet, "lock.code");
expect(verify, assemble(query, combined.receivedStatement, ballot.history), "row.id");
expect(verify, assemble(flip(query, 0), signed, ballot.history), "row.missing");
const otherRevision = Buffer.from(query);
otherRevision.writeUInt32BE(ballot.revision + 1, 32);
expect(verify, assemble(otherRevision, signed, ballot.history), "row.id");
for (const revision of [0, 257]) {
  const malformed = Buffer.concat([query.subarray(0, 32), word(revision)]);
  expect(verify, assemble(malformed, signed, ballot.history), "invalid-wire");
}

// Change only a witness's signature in the note held in SVA1. Preserve the
// intake signature, checkpoint text, advertised root, row contents and lengths.
const note = readNote(ballot.note);
const origin = readCheckpoint(note.text).origin;
const witnessIndex = note.lines.findIndex((line) => line.name !== origin);
const witness = note.lines[witnessIndex];
assert(witness);
const changedNote = printNote({
  ...note,
  lines: note.lines.with(witnessIndex, {
    ...witness,
    signature: flip(Buffer.from(witness.signature), 0),
  }),
});
assert.equal(changedNote.byteLength, ballot.note.byteLength);
const position = ballot.history.indexOf(ballot.note);
assert(position >= 0 && position === ballot.history.lastIndexOf(ballot.note));
const badHistory = Buffer.from(ballot.history);
badHistory.set(changedNote, position);
expect(verify, assemble(query, signed, badHistory), "log.signature");

expect(verify.with(1, "live"), ballot.packet, "invalid-arguments");
expect(verify, query.subarray(0, 35), "invalid-wire");
expect(verify, Buffer.concat([query, word(signed.length), signed.subarray(0, -1)]), "invalid-wire");
expect(verify, ballot.packet.subarray(0, -1), "invalid-wire");
expect(verify, Buffer.concat([ballot.packet, Buffer.of(0)]), "invalid-wire");
expect(verify, Buffer.concat([query, word(0xffffffff)]), "limits.exceeded");
expect(verify, Buffer.concat([query, frame(signed), word(0xffffffff)]), "limits.exceeded");

// Six u64be words carry the signed parameters, durable state and current observation.
const decide = ["decide-device-fetch", "test"];
function budget(...values: number[]) {
  const bytes = Buffer.alloc(values.length * 8);
  values.forEach((n, i) => bytes.writeBigUInt64BE(BigInt(n), i * 8));
  return bytes;
}
function at(high: number, used: number, now: number) {
  return budget(15, 60, 2, high, used, now);
}
expect(decide, at(15, 0, 15), { status: "served", high: 15, used: 1 });
expect(decide, at(15, 1, 74), { status: "served", high: 74, used: 2 });
expect(decide, at(74, 2, 74), { status: "exhausted", high: 74, used: 2 });
expect(decide, at(74, 2, 75), { status: "expired", high: 75, used: 2 });
expect(decide, at(75, 2, 74), { status: "rollback", high: 75, used: 2 });
expect(decide, at(15, 0, 14), { status: "rollback", high: 15, used: 0 });
expect(decide, at(15, 0, 76), { status: "expired", high: 76, used: 0 });
const max = Number.MAX_SAFE_INTEGER;
expect(decide, budget(max, 86400, 64, max, 63, max), { status: "served", high: max, used: 64 });
for (const invalid of [
  budget(15, 0, 2, 15, 0, 15),
  budget(15, 86401, 2, 15, 0, 15),
  budget(15, 60, 0, 15, 0, 15),
  budget(15, 60, 65, 15, 0, 15),
  at(14, 0, 15),
  at(15, 3, 15),
  at(max + 1, 0, 15),
  at(15, 0, max + 1),
  at(15, 0, 15).subarray(1),
  Buffer.concat([at(15, 0, 15), Buffer.of(0)]),
])
  expect(decide, invalid, "invalid-wire");

console.log(
  "Second-device CLI verified signed inclusion, policy profiles, clock boundaries and fetch exhaustion.",
);
