// A signed prefix can be recovered in contest order. Only a complete count
// can advance to a checkpoint, even when neither contest has any ballots.
import assert from "node:assert/strict";
import { checkCountPrefix, proposeCount } from "../remote/format2/close.ts";
import { closeElection } from "../remote/format2/operator.ts";
import { frame, matchSignedRow, operatorBytes, setupReport } from "../remote/format2/recording.ts";
import { finishSum, prepareSum } from "../remote/format2/sum.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode } from "./reference/cbor.ts";
import { readNote } from "./reference/log.ts";
import { frameElection } from "./tally-fixture.ts";
import { twoContestFixture } from "./two-contest-fixture.ts";

const { pins, history, operators, guardians } = await twoContestFixture();
const closed = await closeElection(pins, history, operators);
const request = await prepareSum(pins, closed);
const { statements } = await finishSum(pins, closed, await guardians(request));
assert.equal(statements.length, 2);
const city = item(statements, 0);
const library = item(statements, 1);
const first = await operators.count(city);
const second = await operators.count(library);
const both = [first, second];
assert.deepEqual(await checkCountPrefix(pins, closed, [first]), frame(city));
await assert.rejects(proposeCount(pins, closed, [first]), { message: "tally.rows" });
assert.deepEqual(
  await checkCountPrefix(pins, closed, both),
  Buffer.concat([frame(city), frame(library)]),
);
assert((await proposeCount(pins, closed, both)).length > 0);

await assert.rejects(checkCountPrefix(pins, closed, []), { message: "limits.exceeded" });
for (const rows of [[second], [second, first]]) {
  await assert.rejects(checkCountPrefix(pins, closed, rows), { message: "tally.rows" });
}
await assert.rejects(checkCountPrefix(pins, closed, [first, first]), { message: "row.duplicate" });
await assert.rejects(checkCountPrefix({ ...pins, election: "0".repeat(64) }, closed, [first]), {
  message: "lock.code",
});
await assert.rejects(checkCountPrefix(pins, closed, [first, { ...second, body: first.body }]), {
  message: "row.body-digest",
});

// Preserve the second row's claimed statement and recompute its entry. This
// isolates failed signature verification from the body digest check above.
const attached = await setupReport(
  pins,
  "attach-record",
  Buffer.concat([frame(library), frame(Buffer.alloc(19629))]),
);
const invalid = {
  entry: operatorBytes(attached["entry"], 65535),
  body: operatorBytes(attached["body"], 1048576),
};
await matchSignedRow(pins, library, invalid.entry, invalid.body);
await assert.rejects(checkCountPrefix(pins, closed, [first, invalid]), {
  message: "row.signature",
});

function vector(name: "districts" | "tally") {
  const lines = definitionLines("tests/fixtures/" + name + ".txt");
  const raw = (index: number) => item(lines, index);
  return {
    pins: { definition: raw(1).toString("hex"), election: raw(2).toString("hex") },
    raw,
    row: (index: number) => ({ entry: raw(index), body: raw(index + 1) }),
  };
}

// Remove only the signature list. The expected statement still includes the
// actual openings, totals and signed fingerprint of the preceding stream.
function unsignedFrame(body: Buffer) {
  const limits = { depth: 16, size: 16 * 1024 * 1024 };
  const decoded = decode(limits, body);
  assert(decoded.ok);
  const fields = decoded.value;
  assert(
    typeof fields !== "bigint" && typeof fields !== "string" && !(fields instanceof Uint8Array),
  );
  const statement = encode(limits, fields.slice(0, -1));
  assert(statement.ok);
  return frame(statement.bytes);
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
const cityRow = d.row(44);
const libraryRow = d.row(46);
assert.deepEqual(await checkCountPrefix(d.pins, districts, [cityRow]), unsignedFrame(cityRow.body));
assert.deepEqual(
  await checkCountPrefix(d.pins, districts, [cityRow, libraryRow]),
  Buffer.concat([unsignedFrame(cityRow.body), unsignedFrame(libraryRow.body)]),
);
// The library row signed for first place cannot follow this city row.
await assert.rejects(checkCountPrefix(d.pins, districts, [cityRow, d.row(48)]), {
  message: "log.fingerprint",
});
// Distinct signed entries for the same contest still violate producer order.
await assert.rejects(checkCountPrefix(d.pins, districts, [cityRow, d.row(56)]), {
  message: "tally.rows",
});

// General tally coverage accepts the independently witnessed reverse order.
// A recovering producer must follow the exact order of its own request.
const reversed = [d.row(48), d.row(50)];
assert.deepEqual(
  await proposeCount(d.pins, districts, reversed),
  Buffer.from(readNote(d.raw(59)).text),
);
await assert.rejects(checkCountPrefix(d.pins, districts, reversed), { message: "tally.rows" });

const t = vector("tally");
const election = frameElection(t.raw, {
  canvass: 95,
  checkpoint: 95,
  end: [38, 96],
  bodies: [43, 97],
  counts: [],
});
// A valid signature cannot rescue a total inconsistent with the opened groups.
await assert.rejects(checkCountPrefix(t.pins, election, [t.row(106)]), {
  message: "tally.combine",
});
console.log(
  "Verified ordered count prefixes, predecessor fingerprints and opened totals before a checkpoint.",
);
