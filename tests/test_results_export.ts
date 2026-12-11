// Check the exact NIST fixture and independently construct detached export rows.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { operate } from "../remote/format2/operator.ts";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { contestFixture } from "./two-contest-fixture.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { fixtureKey } from "./sig/composite.ts";
import { tallyFixture } from "./tally-fixture.ts";
import { districtsFixture } from "./districts-fixture.ts";

const generated = "2026-01-02T12:00:00Z";
const root = "examples/sv2/rehearsal/";
const example = {
  definition: readFileSync(root + "definition.txt", "utf8").trim(),
  election: readFileSync(root + "election.txt", "utf8").trim(),
};
function run(pins: Pins, packet: Buffer, refusal?: string, signed = false, time = generated) {
  const args = [
    signed ? "verify-results-export" : "export-results",
    "test",
    pins.definition,
    pins.election,
    time,
  ];
  const result = runPublicVerifier(".lake/build/bin/safevote", args, packet);
  assert.equal(result.status, refusal ? 1 : 0, result.stdout.toString() + result.stderr.toString());
  if (refusal) assert.equal(result.stdout.toString(), "refuse " + refusal + "\n");
  return result.stdout;
}
const original = readFileSync(root + "record.svt");
const golden = readFileSync("examples/sv2/exchange/results-library.json");
assert.deepEqual(run(example, original), golden);
run(example, original, "invalid-arguments", false, "2026-02-30T12:00:00Z");
run({ ...example, election: "00".repeat(32) }, original, "lock.code");
const tally = tallyFixture();
run({ definition: tally.pin, election: tally.election }, tally.wrongTotal, "tally.combine");
const districts = districtsFixture();
run(
  { definition: districts.pin, election: districts.election },
  districts.valid,
  "class.unsupported",
);

const canvass = fixtureKey(true);
const other = fixtureKey(true);
const domain = (kind: string) => Buffer.from("sv2/mldsa65-p384-slh192s/" + kind);
const election = await contestFixture(1, {
  publicKey: canvass.pk,
  async sign(kind, message) {
    return canvass.sign(message, domain(kind)).sig;
  },
});
const { pins, history, operators, guardians } = election;
const { tally: svt } = await operate(pins, history, operators, guardians);
const file = run(pins, svt);
// The new election has two named options and zero ballots.
assert.deepEqual(file.toString().match(/"Count":[0-9]+/g), ['"Count":0', '"Count":0']);
function cbor(v: Value): Buffer {
  const result = encode({ size: 1048576, depth: 16 }, v);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
const sha = (b: Uint8Array) => Buffer.from(hash("sha256", b, "hex"), "hex");
function row(digest: Buffer, key = canvass, duplicate = false) {
  const fields = ["results", digest];
  const message = Buffer.concat([
    Buffer.from("sv2/id\0"),
    cbor([Buffer.from(pins.election, "hex"), "export-row", 1n, fields]),
  ]);
  const sig = [0n, key.sign(message, domain("export-row")).sig];
  const body = cbor([...fields, duplicate ? [sig, sig] : [sig]]);
  const id = sha(message);
  function attached(publicFields: Value[], critical = 0n, bodyDigest = sha(body)) {
    return Buffer.concat([
      frame(svt),
      frame(cbor(["export-row", 1n, critical, id, bodyDigest, publicFields])),
      frame(body),
    ]);
  }
  return { fields, attached };
}
const good = row(sha(file));
assert.deepEqual(run(pins, good.attached(good.fields), undefined, true), file);
run(pins, good.attached(["results", Buffer.alloc(32)]), "row.public", true);
run(pins, good.attached(good.fields, 1n), "encoding.shape", true);
run(pins, good.attached(good.fields, 0n, Buffer.alloc(32)), "row.body-digest", true);
run(pins, good.attached(good.fields), "export.mismatch", true, "2026-01-02T12:00:01Z");
const changed = row(sha(file.subarray(0, -1)));
run(pins, changed.attached(changed.fields), "export.mismatch", true);
const wrong = row(sha(file), other);
run(pins, wrong.attached(wrong.fields), "export.signature", true);
const repeated = row(sha(file), canvass, true);
run(pins, repeated.attached(repeated.fields), "export.signature", true);
console.log(
  "Verified the ERR v2 file bytes, normal tally failures, and the detached canvass signature.",
);
