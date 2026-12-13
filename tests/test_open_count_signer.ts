// Exercise real canvass, intake and witness signatures on the fixed write-in election.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { verifyOpenTally } from "../clients/typescript/safevote.ts";
import { finishOpenCount } from "../remote/format2/open-operator.ts";
import { frame, matchSignedRow, operatorBytes, setupReport } from "../remote/format2/recording.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { makeComposite } from "./log/checkpoint.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { printNote, readCheckpoint } from "./reference/log.ts";
import { fixedVectors } from "./sig/fixed-vectors.ts";

const options = ["--open-unit-write-in", "good"];
const fixed = fixedVectors(options);
const pair = () => ({ row: fixed.key(), record: fixed.key(true) });
// generate-views provisions issuer, reviewer, witness, canvass, both guardians,
// then the intake key. Keep the new private keys inside this synthetic test.
pair();
pair();
const witness = pair().row;
const canvass = pair().record;
pair();
pair();
const intake = fixed.key();
const fields = parseDefinitionLines(
  execFileSync(process.execPath, ["tests/generate-views.ts", "--fixed-vectors", ...options], {
    maxBuffer: 2 << 20,
  }).toString("ascii"),
);
const definition = item(fields, 0);
const election = item(fields, 1);
const pins = { definition: definition.toString("hex"), election: election.toString("hex") };
const original = item(fields, 2);
const sample = openCountPrefix(original);
assert.equal(sample.rows.length, 1);
const expected = item(sample.rows, 0);

async function signed(statement: Buffer, sign: (message: Buffer) => Uint8Array) {
  assert.deepEqual(statement, expected.statement);
  const request = frame(statement);
  const prepared = await setupReport(pins, "prepare-record", request);
  assert.equal(prepared["role"], "count");
  const signature = sign(operatorBytes(prepared["message"], 1 << 20));
  const result = await setupReport(
    pins,
    "attach-record",
    Buffer.concat([request, frame(signature)]),
  );
  const entry = operatorBytes(result["entry"], 65535);
  const body = operatorBytes(result["body"], 1 << 20);
  await matchSignedRow(pins, statement, entry, body);
  return { entry, body };
}
let countCalls = 0;
let witnessCalls = 0;
const result = await finishOpenCount(pins, sample.prefix, {
  async count(statement) {
    countCalls++;
    const row = await signed(
      statement,
      (message) => canvass.sign(message, Buffer.from("sv2/mldsa65-p384-slh192s/count-row")).sig,
    );
    // The fixed signer must reproduce the exact winning row from this election.
    assert.deepEqual(row.entry, expected.entry);
    assert.deepEqual(row.body, expected.body);
    return row;
  },
  witness(request) {
    witnessCalls++;
    const text = Uint8Array.from(request);
    assert.deepEqual(request, sample.checkpoint);
    const { origin, size } = readCheckpoint(text);
    // Issue a later cosignature over the same verified tree; replaying the old
    // checkpoint would produce the original packet byte for byte.
    const time = 1800000100 + size;
    return printNote({
      text,
      lines: [
        makeComposite(text, time, origin, intake.sign).line,
        makeComposite(text, time + 1, "witness.example/review", witness.sign).line,
      ],
    });
  },
});
assert.equal(countCalls, 1);
assert.equal(witnessCalls, 1);
assert.notDeepEqual(result, original);
const replay = (bytes: Uint8Array) =>
  Buffer.from(
    verifyOpenTally(".lake/build/bin/safevote", "test", definition, election, bytes),
  ).toString("utf8");
const report = replay(original);
assert(report.startsWith("{"));
assert.equal(replay(result), report);

const outsider = createTestSigner("record");
assert.notDeepEqual(outsider.publicKey, canvass.pk);
let outsiderCalls = 0;
await assert.rejects(
  finishOpenCount(pins, sample.prefix, {
    count(statement) {
      outsiderCalls++;
      return signed(statement, (message) => outsider.sign("count-row", message, pins.election));
    },
    witness() {
      assert.fail("requested a checkpoint before authenticating the canvass key");
    },
  }),
  /row\.signature/,
);
assert.equal(outsiderCalls, 1);
console.log(
  "Freshly signed open count matched the write-in tally. An outsider was refused before witnessing.",
);
