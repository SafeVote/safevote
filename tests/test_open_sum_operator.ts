// The guardians answer for the signed close; the canvass signs the derived sum and final open count.
import assert from "node:assert/strict";
import { verifyOpenTally } from "../clients/typescript/safevote.ts";
import { finishOpenCount, openCountPacket } from "../remote/format2/open-operator.ts";
import { produceOpenSums } from "../remote/format2/open-sum.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { item, parse } from "./helpers.ts";
import { fixedOpenCountAuthorities, signOpenCountRow } from "./open-count-authorities.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { openSumResponse } from "./open-sum-response.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { cbor } from "./results-export-fixture.ts";

function list(value: Value): readonly Value[] {
  assert(typeof value !== "bigint" && typeof value !== "string" && !(value instanceof Uint8Array));
  return value;
}
function fields(bytes: Buffer): readonly Value[] {
  const parsed = decode({ depth: 16, size: bytes.length }, bytes);
  assert(parsed.ok);
  return list(parsed.value);
}
const authority = fixedOpenCountAuthorities();
const { pins, original } = authority;
const source = openCountPrefix(original);
assert.deepEqual(openCountPacket(source.closed, source.sums, source.units), source.prefix);
assert.throws(() => openCountPacket(source.closed, source.sums, [Buffer.alloc(11)]), {
  message: "invalid-wire",
});
assert.throws(
  () =>
    openCountPacket(
      source.closed,
      [{ entry: Buffer.alloc(0), body: item(source.sums, 0).body }],
      source.units,
    ),
  { message: "limits.exceeded" },
);
const manyUnits = Array<Uint8Array>(257).fill(item(source.units, 0));
assert.throws(() => openCountPacket(source.closed, source.sums, manyUnits), {
  message: "limits.exceeded",
});
const response = openSumResponse(source.sums);
const contest = list(item(fields(response), 0));
assert.equal(contest[0], "city");
const shares = list(item(list(item(contest, 1)), 0));
assert.equal(shares.length, 2);
const first = list(item(shares, 0)),
  second = list(item(shares, 1));
assert.deepEqual([first[0], second[0]], [1n, 2n]);
const a = item(first, 1),
  b = item(second, 1);
async function refuseShares(changed: readonly Value[], reason: string) {
  const wire = cbor([["city", [changed]]]);
  const noCount = {
    count() {
      return assert.fail("requested a count signature for invalid guardian evidence");
    },
  };
  await assert.rejects(
    produceOpenSums(pins, source.closed, noCount, () => wire),
    { message: reason },
  );
}
// Keep both guardians' original proofs. First claim an unenrolled index, then swap the two.
await refuseShares(
  [
    [1n, a],
    [3n, b],
  ],
  "tally.quorum",
);
await refuseShares(
  [
    [1n, b],
    [2n, a],
  ],
  "proof.share",
);

const calls: string[] = [];
const sums = await produceOpenSums(
  pins,
  source.closed,
  {
    count(statement) {
      calls.push("sign sum");
      // Compare the full grouping, totals and guardian proofs; optional fingerprints belong to this run.
      assert.deepEqual(
        fields(statement).slice(0, 3),
        fields(item(source.sums, 0).statement).slice(0, 3),
      );
      return signOpenCountRow(pins, statement, authority.canvass);
    },
  },
  (request) => {
    calls.push("request shares");
    assert.equal(request.counted, 2);
    assert.match(request.canvassRoot, /^[0-9a-f]{64}$/);
    assert.deepEqual(
      request.contests.map(({ id, groups }) => [
        id,
        groups.map(({ ballots, columns }) => [ballots, columns.length]),
      ]),
      [["city", [[2, 3]]]],
    );
    return response;
  },
);
assert.equal(sums.length, 1);
const result = await finishOpenCount(pins, openCountPacket(source.closed, sums, source.units), {
  count(statement) {
    calls.push("sign open count");
    // Same plaintext and opened name; the signed sum row is included in the new fingerprint.
    assert.deepEqual(
      fields(statement).slice(0, 5),
      fields(item(source.rows, 0).statement).slice(0, 5),
    );
    return signOpenCountRow(pins, statement, authority.canvass);
  },
  witness(checkpoint) {
    calls.push("witness");
    return authority.witness(checkpoint);
  },
});
assert.deepEqual(calls, ["request shares", "sign sum", "sign open count", "witness"]);
assert.notDeepEqual(result, original);
const final = openCountPrefix(result);
assert.deepEqual(final.closed, source.closed);
assert.deepEqual(final.units, source.units);
assert.deepEqual(
  final.sums.map(({ entry, body }) => ({ entry, body })),
  sums,
);
assert.notDeepEqual(final.note, source.note);
const report = verifyOpenTally(
  ".lake/build/bin/safevote",
  "test",
  Buffer.from(pins.definition, "hex"),
  Buffer.from(pins.election, "hex"),
  result,
);
assert.deepEqual(parse(Buffer.from(report).toString()), {
  counted: 2,
  contests: [{ id: "city", totals: [1, 0, 1], writeIns: [{ name: "A", votes: 1 }] }],
});

const outsider = createTestSigner("record");
assert.notDeepEqual(outsider.publicKey, authority.canvassKey);
let outsiderCalls = 0;
await assert.rejects(
  produceOpenSums(
    pins,
    source.closed,
    {
      count(statement) {
        outsiderCalls++;
        return signOpenCountRow(pins, statement, (message) =>
          outsider.sign("count-row", message, pins.election),
        );
      },
    },
    () => response,
  ),
  { message: "row.signature" },
);
assert.equal(outsiderCalls, 1);
console.log(
  "The open sum operator checked the guardian quorum and proofs before signing. The enrolled canvass signed the sum and open count, a new checkpoint covered both, and Lean recounted two ballots including write-in A.",
);
