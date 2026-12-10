// The reports expose the two independently checked notes on each side.
// Read the public fixture timestamps directly, without verifying signatures here.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { printNote, readCheckpoint, readNote } from "./reference/log.ts";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { districtsFixture } from "./districts-fixture.ts";
import { item, parse } from "./helpers.ts";

const hex = (text: string) => Buffer.from(text, "utf8").toString("hex");
function checkpoint(note: Buffer) {
  const { text, lines } = readNote(note);
  const { origin, size, root } = readCheckpoint(text);
  // Both test elections have one witness, at authority index zero.
  assert.equal(lines.length, 2);
  const intake = item(lines, 0);
  const witness = item(lines, 1);
  assert.equal(intake.name, origin);
  return {
    origin: hex(origin),
    size,
    root: Buffer.from(root).toString("hex"),
    intakeSignedAt: Number(Buffer.from(intake.signature).readBigUInt64BE()),
    witnesses: [
      {
        index: 0,
        name: hex(witness.name),
        signedAt: Number(Buffer.from(witness.signature).readBigUInt64BE()),
      },
    ],
  };
}

function tamperTime(packet: Buffer, note: Buffer, signer: number) {
  const { text, lines } = readNote(note);
  const line = item(lines, signer);
  const signature = Buffer.from(line.signature);
  signature.writeBigUInt64BE(signature.readBigUInt64BE() + 1n);
  const changed = printNote({ text, lines: lines.with(signer, { ...line, signature }) });
  assert.equal(changed.length, note.length);
  const offset = packet.indexOf(note);
  assert(offset >= 0);
  const result = Buffer.from(packet);
  result.set(changed, offset);
  return result;
}

function verifier(command: string, fixture: { pin: string; election: string }) {
  return (left: Buffer, right: Buffer, expected: object | string) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(left.length);
    const child = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", fixture.pin, fixture.election],
      Buffer.concat([size, left, right]),
      64 * 1024,
    );
    if (child.error) throw child.error;
    const text = child.stdout.toString();
    assert.equal(
      child.status,
      typeof expected === "string" ? 1 : 0,
      child.stderr.toString() + text,
    );
    assert.match(text, /^[^\r\n]+\n$/);
    if (typeof expected === "string") assert.equal(text, "refuse " + expected + "\n");
    else assert.deepEqual(parse(text), expected);
  };
}

const districts = districtsFixture();
const compare = verifier("verify-agreement-report", districts);
const original = definitionLines("tests/fixtures/districts.txt");
const throughCanvass = checkpoint(item(original, 37));
const first = { throughCanvass, final: checkpoint(item(original, 58)) };
const refreshed = { throughCanvass, final: checkpoint(item(original, 74)) };
assert.equal(first.final.root, refreshed.final.root);
assert.notDeepEqual(first.final.witnesses, refreshed.final.witnesses);
compare(districts.valid, districts.valid, { left: first, right: first });
compare(districts.valid, districts.freshWitness, { left: first, right: refreshed });
compare(districts.freshWitness, districts.valid, { left: refreshed, right: first });
compare(districts.valid, districts.alternateVoting, "log.voting-conflict");
compare(districts.valid, districts.reordered, "log.tally-conflict");
compare(
  districts.valid,
  tamperTime(districts.freshWitness, item(original, 74), 1),
  "log.signature",
);

const amended = amendedTallyFixture();
const compareAmended = verifier("verify-amended-agreement-report", amended);
const history = definitionLines("tests/fixtures/amended-close.txt");
const view = {
  throughCanvass: checkpoint(item(history, 64)),
  final: checkpoint(item(history, 99)),
};
compareAmended(amended.valid, amended.valid, { left: view, right: view });
compareAmended(amended.accepted, amended.valid, "log.canvass-conflict");
compareAmended(tamperTime(amended.valid, item(history, 64), 0), amended.valid, "log.signature");
compareAmended(amended.valid, amended.wrongTotal, "tally.combine");
compareAmended(amended.valid, amended.valid.subarray(0, -1), "invalid-wire");
console.log(
  "Verified both checkpoint reports, refreshed witness times and signed-history refusals.",
);
