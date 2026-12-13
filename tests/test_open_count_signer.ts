// Exercise real canvass, intake and witness signatures on the fixed write-in election.
import assert from "node:assert/strict";
import { verifyOpenTally } from "../clients/typescript/safevote.ts";
import { finishOpenCount } from "../remote/format2/open-operator.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { item } from "./helpers.ts";
import { fixedOpenCountAuthorities, signOpenCountRow } from "./open-count-authorities.ts";
import { openCountPrefix } from "./open-count-prefix.ts";

const { pins, original, canvass, canvassKey, witness } = fixedOpenCountAuthorities();
const definition = Buffer.from(pins.definition, "hex");
const election = Buffer.from(pins.election, "hex");
const sample = openCountPrefix(original);
assert.equal(sample.rows.length, 1);
const expected = item(sample.rows, 0);

let countCalls = 0;
let witnessCalls = 0;
const result = await finishOpenCount(pins, sample.prefix, {
  async count(statement) {
    countCalls++;
    assert.deepEqual(statement, expected.statement);
    const row = await signOpenCountRow(pins, statement, canvass);
    // The fixed signer must reproduce the exact winning row from this election.
    assert.deepEqual(row.entry, expected.entry);
    assert.deepEqual(row.body, expected.body);
    return row;
  },
  witness(request) {
    witnessCalls++;
    assert.deepEqual(request, sample.checkpoint);
    return witness(request);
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
assert.notDeepEqual(outsider.publicKey, canvassKey);
let outsiderCalls = 0;
await assert.rejects(
  finishOpenCount(pins, sample.prefix, {
    count(statement) {
      outsiderCalls++;
      assert.deepEqual(statement, expected.statement);
      return signOpenCountRow(pins, statement, (message) =>
        outsider.sign("count-row", message, pins.election),
      );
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
