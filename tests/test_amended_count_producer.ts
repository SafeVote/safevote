// Rebuild the signed mixed-contest tally from the authenticated SVC1 under
// its original pins. After the option change, only library keeps both ballots.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { checkCount, checkCountPrefix, proposeCount } from "../remote/format2/close.ts";
import { withCountStream } from "../remote/format2/count-stream.ts";
import { checkCountKey, frame } from "../remote/format2/recording.ts";
import { finishSum, prepareSum, rehearseSum } from "../remote/format2/sum.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { mixedAmendedFixture } from "./mixed-amended-fixture.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { readNote } from "./reference/log.ts";

const fields = definitionLines("tests/fixtures/mixed-amended-tally.txt");
const f = mixedAmendedFixture(false, fields);
const pins = { definition: f.pin, election: f.election };
const request = await prepareSum(pins, f.canvass);
assert.equal(request.counted, 2);
assert.deepEqual(
  request.contests.map((c) => [c.id, c.groups.map((g) => g.ballots)]),
  [
    ["library", [2]],
    ["city", [1]],
  ],
);

const limits = { depth: 16, size: 16 * 1024 * 1024 };
function list(v: Value): readonly Value[] {
  assert(typeof v !== "bigint" && typeof v !== "string" && !(v instanceof Uint8Array));
  return v;
}
function bytes(v: Value): Buffer {
  const x = encode(limits, v);
  assert(x.ok);
  return Buffer.from(x.bytes);
}
function unpack(raw: Buffer): readonly Value[] {
  const x = decode(limits, raw);
  assert(x.ok);
  return list(x.value);
}
const field = (n: number) => item(fields, n);
const row = (n: number) => ({ entry: field(n), body: field(n + 1) });
const rows = [row(40), row(43)];
const bodies = rows.map((r) => unpack(r.body));
const statements = bodies.map((b) => bytes(b.slice(0, -1)));
const answers = bodies.map((b) => [item(b, 0), list(item(b, 2)).map((g) => item(list(g), 3))]);
const crossed = answers.map((a, i) => [item(a, 0), item(item(answers, 1 - i), 1)]);
await assert.rejects(finishSum(pins, f.canvass, bytes(crossed)), { message: "proof.share" });
const external = await finishSum(pins, f.canvass, bytes(answers));
assert.deepEqual(
  external.statements,
  bodies.map((b) => bytes([...b.slice(0, 3), []])),
);
const rehearsal = await rehearseSum(pins, f.canvass);
assert.deepEqual(
  rehearsal.statements.map((s) => {
    const b = unpack(s);
    return [item(b, 0), list(item(b, 2)).map((g) => item(list(g), 2))];
  }),
  [
    ["library", [[1n, 1n]]],
    ["city", [[0n, 1n]]],
  ],
);
await assert.rejects(finishSum(pins, f.canvass, bytes(answers.toReversed())), {
  message: "tally.rows",
});

await withCountStream(pins, f.canvass, async (accept) => {
  for (const [index, r] of rows.entries())
    assert.deepEqual(await accept(r), item(statements, index));
});
assert.deepEqual(
  await checkCountPrefix(pins, f.canvass, rows),
  Buffer.concat(statements.map((s) => frame(s))),
);
const note = field(42);
assert.deepEqual(await proposeCount(pins, f.canvass, rows), Buffer.from(readNote(note).text));
assert.deepEqual(await checkCount(pins, f.canvass, note, rows), f.valid);
await assert.rejects(proposeCount(pins, f.canvass, [row(40)]), { message: "tally.rows" });
await assert.rejects(checkCount(pins, f.canvass, field(53), rows), { message: "log.checkpoint" });

// These are authentic signatures and a valid alternate final. They cover
// all contests, but the first row is out of order for the staged signer.
const reversed = [row(51), row(54)];
assert.deepEqual(await checkCount(pins, f.canvass, field(53), reversed), f.reversed);
await assert.rejects(checkCountPrefix(pins, f.canvass, reversed), { message: "tally.rows" });
await assert.rejects(
  withCountStream(pins, f.canvass, (accept) => accept(row(51))),
  { message: "tally.rows" },
);
// The original lock's first canvass record key is the only enrolled signer.
const recordKey = [10, 4, 0, 0, 1, 1].reduce<Value>(
  (value, index) => item(list(value), index),
  unpack(field(0)),
);
assert(recordKey instanceof Uint8Array);
await checkCountKey(pins, createHash("sha256").update(recordKey).digest("hex"), f.canvass);
await assert.rejects(checkCountKey(pins, "00".repeat(32), f.canvass), { message: "row.signature" });
await assert.rejects(prepareSum({ ...pins, definition: "00".repeat(32) }, f.canvass), {
  message: "row.body-digest",
});
console.log(
  "Verified external and rehearsal sums, signed count prefixes and exact amended tally bytes.",
);
