// Run the shipped reactor directly in Node; the companion browser suite drives the worker.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openTallyLimit } from "../clients/typescript/open-tally-response.ts";
import { tallyLimit } from "../clients/typescript/tally-response.ts";
import { fieldsOf, itemsOf, parse, textOf } from "../tests/helpers.ts";
import { createFormat2 } from "./format2.ts";

const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
function fixture(name: string) {
  const entry = cases.find((value) => value["name"] === name);
  assert(entry, name);
  return {
    evidence: readFileSync(textOf(entry["packet"])),
    pin: Buffer.from(textOf(entry["definitionPin"]), "hex"),
    code: Buffer.from(textOf(entry["electionCode"]), "hex"),
  };
}

const client = await createFormat2(Uint8Array.from(readFileSync("build/wasm/format2.wasm")));
const decoder = new TextDecoder("utf-8", { fatal: true });
const writeIn = fixture("write-in");
const { pin, code } = writeIn;
const report = client.verifyOpenTally("test", pin, code, writeIn.evidence);
const saved = Uint8Array.from(report);
assert.deepEqual(parse(decoder.decode(report)), {
  counted: 2,
  contests: [{ id: "city", totals: [1, 0, 1], writeIns: [{ name: "A", votes: 1 }] }],
});
const ordinary = fixture("replacement");
const counted = client.verifyOpenTally("test", ordinary.pin, ordinary.code, ordinary.evidence);
assert.deepEqual(parse(decoder.decode(counted)), {
  counted: 2,
  contests: [{ id: "city", totals: [1, 1], writeIns: [] }],
});

for (const name of ["wrong-open-total", "renamed-write-in"]) {
  const f = fixture(name);
  assert.equal(
    decoder.decode(client.verifyOpenTally("test", f.pin, f.code, f.evidence)),
    "refuse tally.totals",
    name,
  );
}
for (const [mode, d, e, evidence, expected] of [
  ["live", pin, code, writeIn.evidence, "invalid-arguments"],
  ["test", code, code, writeIn.evidence, "row.body-digest"],
  ["test", pin, pin, writeIn.evidence, "lock.code"],
  ["test", pin, code, writeIn.evidence.subarray(0, -1), "invalid-wire"],
] as const) {
  assert.equal(decoder.decode(client.verifyOpenTally(mode, d, e, evidence)), "refuse " + expected);
}

const bytes = new Uint8Array(openTallyLimit + 1);
const bounds = { name: "RangeError", message: "invalid-format2-input" };
assert.throws(() => client.verifyOpenTally("test", pin, code, bytes), bounds);
assert.throws(
  () => client.verifyOpenTally("test", pin.subarray(1), code, writeIn.evidence),
  bounds,
);
assert.throws(
  () => client.verifyTally("test", pin, code, bytes.subarray(0, tallyLimit + 1)),
  bounds,
);
const maximum = bytes.subarray(0, openTallyLimit);
assert.equal(
  decoder.decode(client.verifyOpenTally("test", pin, code, maximum)),
  "refuse invalid-wire",
);
// A later replay and memory growth leave earlier caller-owned responses usable.
assert.deepEqual(report, saved);
const again = client.verifyOpenTally("test", pin, code, writeIn.evidence);
again.fill(0);
assert.deepEqual(report, saved);
console.log(
  "Direct Wasm verified signed open counts, write-ins, refusal codes, independent size limits and retained replies.",
);
