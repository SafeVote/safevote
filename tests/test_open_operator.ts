// Use the retained election authorities' exact public replies to finish each signed count.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { finishOpenCount } from "../remote/format2/open-operator.ts";
import type { Operators } from "../remote/format2/operator.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { openCountPrefix } from "./open-count-prefix.ts";

const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
function fixture(name: string) {
  const c = cases.find((entry) => entry["name"] === name);
  assert(c, name);
  const record = readFileSync(textOf(c["packet"]));
  assert.equal(hash("sha256", record), c["sha256"]);
  const pins = { definition: textOf(c["definitionPin"]), election: textOf(c["electionCode"]) };
  return { record, pins, ...openCountPrefix(record) };
}

for (const [name, expectedRows] of [
  ["replacement", 1],
  ["write-in", 1],
  ["district-distinct", 2],
] as const) {
  const trial = fixture(name);
  const prefix = Buffer.from(trial.prefix);
  const pins = { ...trial.pins };
  const observed: string[] = [];
  const released: Buffer[] = [];
  const signed = await finishOpenCount(pins, prefix, {
    async count(statement) {
      const row = item(trial.rows, observed.length);
      assert.deepEqual(statement, row.statement);
      const reply = await trial.operators.count(statement);
      observed.push("count");
      statement.fill(0); // The signer's message is a borrowed copy.
      prefix.fill(0); // The caller can release its submitted evidence.
      pins.definition = "ff".repeat(32);
      const entry = Buffer.from(reply.entry),
        body = Buffer.from(reply.body);
      released.push(entry, body);
      return { entry, body };
    },
    async witness(checkpoint) {
      assert.deepEqual(observed, Array<string>(expectedRows).fill("count"));
      assert.deepEqual(checkpoint, trial.checkpoint);
      const reply = await trial.operators.witness(checkpoint);
      observed.push("witness");
      checkpoint.fill(0);
      for (const bytes of released) bytes.fill(0);
      return reply;
    },
  });
  assert.deepEqual(observed, [...Array<string>(expectedRows).fill("count"), "witness"]);
  assert.deepEqual(signed, trial.record, name);
}

// Independent refusal before any count authority or witness is consulted.
const noSigners: Pick<Operators, "count" | "witness"> = {
  count() {
    return assert.fail("unexpected count request");
  },
  witness() {
    return assert.fail("unexpected checkpoint request");
  },
};
const replacement = fixture("replacement");
const { pins, prefix } = replacement;
await assert.rejects(finishOpenCount({ ...pins, definition: pins.election }, prefix, noSigners), {
  message: "row.body-digest",
});
await assert.rejects(finishOpenCount({ ...pins, election: pins.definition }, prefix, noSigners), {
  message: "lock.code",
});
await assert.rejects(finishOpenCount(pins, prefix.subarray(0, -1), noSigners), {
  message: "invalid-wire",
});
await assert.rejects(finishOpenCount(pins, replacement.record, noSigners), {
  message: "invalid-wire",
});
for (const unfinished of [
  replacement.draft([], replacement.note),
  replacement.draft(replacement.rows),
]) {
  await assert.rejects(finishOpenCount(pins, unfinished, noSigners), { message: "invalid-wire" });
}
const displaced = fixture("displaced-write-in");
await assert.rejects(finishOpenCount(displaced.pins, displaced.prefix, noSigners), {
  message: "proof.shuffle",
});

// This is a validly signed row for the same election. Its count differs from the proposed one.
const wrong = fixture("wrong-open-total");
assert.deepEqual(wrong.pins, pins);
const altered = item(wrong.rows, 0),
  intended = item(replacement.rows, 0);
assert.notDeepEqual(altered.statement, intended.statement);
let requested = 0;
await assert.rejects(
  finishOpenCount(pins, prefix, {
    count(statement) {
      assert.deepEqual(statement, intended.statement);
      requested++;
      return altered;
    },
    witness: noSigners.witness,
  }),
  { message: "row.mismatch" },
);
assert.equal(requested, 1);

const earlier = fixture("premature-checkpoint"),
  exchange = fixture("exchange");
assert.deepEqual(earlier.pins, exchange.pins);
assert.notDeepEqual(earlier.note, exchange.note);
let witnessed = 0;
await assert.rejects(
  finishOpenCount(exchange.pins, exchange.prefix, {
    count: exchange.operators.count,
    witness(checkpoint) {
      assert.deepEqual(checkpoint, exchange.checkpoint);
      witnessed++;
      return earlier.note;
    },
  }),
  { message: "log.root" },
);
assert.equal(witnessed, 1);

console.log(
  "Open-count operators reproduced the retained replacement, write-in and two-contest records, and rejected invalid prefixes, a mismatched signed count and a stale witnessed checkpoint.",
);
