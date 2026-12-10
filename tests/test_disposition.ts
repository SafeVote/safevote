// The expected trackers come from independent signed header entries.
// The status of each return is fixed by the scenario, never its marks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { decode } from "./reference/cbor.ts";
import { districtsFixture } from "./districts-fixture.ts";
import { fieldsOf, item, parse } from "./helpers.ts";
import { tallyFixture } from "./tally-fixture.ts";

function run(
  fixture: { pin: string; election: string },
  input: Buffer,
  reason = "",
  mode = "test",
  operation = "verify-disposition",
) {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    [operation, mode, fixture.pin, fixture.election],
    input,
  );
  if (child.error) throw child.error;
  const text = child.stdout.toString();
  assert.equal(child.status, reason ? 1 : 0, text.slice(0, 180));
  assert.match(text, /^[^\r\n]+\n$/);
  if (reason) {
    assert.equal(text, "refuse " + reason + "\n");
    return {};
  }
  return fieldsOf(parse(text));
}

function expected(name: string, selected: boolean) {
  const fields = readFileSync("tests/fixtures/" + name + ".txt", "utf8")
    .trim()
    .split(/\r?\n/);
  function tracker(index: number) {
    const raw = Buffer.from(item(fields, index), "base64");
    const entry = decode({ depth: 16, size: 65536 }, raw);
    assert(entry.ok && Array.isArray(entry.value));
    const id: unknown = entry.value[3];
    assert(id instanceof Uint8Array && id.length === 32);
    return Buffer.from(id).toString("hex");
  }
  return [
    { position: 7, tracker: tracker(16), revision: 1, counted: false },
    { position: 9, tracker: tracker(18), revision: 1, counted: selected },
    { position: 10, tracker: tracker(19), revision: 2, counted: selected },
  ];
}

const tally = tallyFixture();
const districts = districtsFixture();
for (const [fixture, name, input] of [
  [tally, "tally", tally.valid],
  [tally, "tally", tally.empty],
  [districts, "districts", districts.reordered],
] as const) {
  const report = run(fixture, input, "", "test", "verify-tally");
  assert.deepEqual(run(fixture, input), {
    ...report,
    ballots: expected(name, input !== tally.empty),
  });
}

// Valid admitted histories alone cannot establish a disposition.
run(tally, tally.wrongTotal, "tally.combine");
run(tally, tally.wrongRoot, "proof.share");
run(tally, tally.valid, "invalid-arguments", "live");
run({ ...tally, pin: tally.election }, tally.valid, "row.body-digest");
run({ ...tally, election: tally.pin }, tally.valid, "lock.code");
run(tally, tally.valid.subarray(0, -1), "invalid-wire");
console.log(
  "Verified signed ballot dispositions in log order, credential replacement and zero counted ballots.",
);
