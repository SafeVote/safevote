// Exercise the real native session on the public, signed tally vectors.
// The one-shot prefix command returns the same statements with length words.
import assert from "node:assert/strict";
import { checkCountPrefix, type SignedRow } from "../remote/format2/close.ts";
import { withCountStream } from "../remote/format2/count-stream.ts";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { frameElection } from "./tally-fixture.ts";

function vector(name: "districts" | "tally") {
  const fields = definitionLines("tests/fixtures/" + name + ".txt");
  const raw = (index: number) => item(fields, index);
  return {
    raw,
    pins: { definition: raw(1).toString("hex"), election: raw(2).toString("hex") },
    row: (index: number) => ({ entry: raw(index), body: raw(index + 1) }),
  };
}

function stream(pins: Pins, closed: Buffer, rows: SignedRow[]) {
  return withCountStream(pins, closed, async (accept) => {
    const statements: Buffer[] = [];
    for (const row of rows) statements.push(frame(await accept(row)));
    return Buffer.concat(statements);
  });
}

async function refusal(pins: Pins, closed: Buffer, rows: SignedRow[], message: string) {
  await assert.rejects(checkCountPrefix(pins, closed, rows), { message });
  await assert.rejects(stream(pins, closed, rows), { message });
}

const d = vector("districts");
const districts = frameElection(d.raw, {
  canvass: 37,
  checkpoint: 37,
  end: [38, 40],
  bodies: [39, 41],
  first: [42],
  second: [43],
  counts: [],
});
const city = d.row(44);
const library = d.row(46);
const first = await checkCountPrefix(d.pins, districts, [city]);
const both = await checkCountPrefix(d.pins, districts, [city, library]);

// A returned statement is usable before the second row exists. A failure
// to retain it must surface as that failure, even though EOF is premature.
const interrupted = Error("append-interrupted");
let expired: (() => void) | undefined;
await assert.rejects(
  withCountStream(d.pins, districts, async (accept, assertActive) => {
    assertActive();
    assert.deepEqual(frame(await accept(city)), first);
    assertActive();
    expired = assertActive;
    throw interrupted;
  }),
  (error) => error === interrupted,
);
assert(expired);
assert.throws(expired, { message: "verifier-failure" });
await assert.rejects(stream(d.pins, districts, [city]), { message: "tally.rows" });
assert.deepEqual(await stream(d.pins, districts, [city, library]), both);

await refusal(d.pins, districts, [city, city], "row.duplicate");
await refusal(d.pins, districts, [city, { ...library, body: city.body }], "row.body-digest");
await refusal(d.pins, districts, [city, d.row(48)], "log.fingerprint");
await refusal(d.pins, districts, [city, d.row(56)], "tally.rows");
await refusal(d.pins, districts, [d.row(48), d.row(50)], "tally.rows");
await assert.rejects(
  withCountStream({ ...d.pins, election: "0".repeat(64) }, districts, async () => {
    assert.fail("wrong election reached count dispatch");
  }),
  { message: "lock.code" },
);

const t = vector("tally");
const single = frameElection(t.raw, {
  canvass: 95,
  checkpoint: 95,
  end: [38, 96],
  bodies: [43, 97],
  counts: [],
});
assert.deepEqual(
  await stream(t.pins, single, [t.row(103)]),
  await checkCountPrefix(t.pins, single, [t.row(103)]),
);
await refusal(t.pins, single, [t.row(106)], "tally.combine");
// Once every contest has been accepted, Lean reads just one extra byte to
// refuse trailing input. The refusal must survive a pipe closing mid-write.
await assert.rejects(
  stream(t.pins, single, [
    t.row(103),
    { entry: t.row(103).entry, body: Buffer.alloc(1024 * 1024) },
  ]),
  { message: "invalid-wire" },
);
console.log(
  "Count sessions matched one-shot statements and refusals across restart and both public vectors.",
);
