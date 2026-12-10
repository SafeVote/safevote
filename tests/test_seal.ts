// Compare the complete unsigned body with the production TypeScript path. This
// process uses only the public example and fixed test draws. It signs nothing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { B, W } from "../remote/shared.ts";
import { item, recordRowsOf } from "./helpers.ts";

const record = recordRowsOf(readFileSync("examples/box-1/record.ndjson", "utf8"));
const header = item(record, 0);
const voter = item(record, 1);
assert(header[0] === "sv-box-1" && voter[0] === "key");
const pin = readFileSync("examples/box-1/fingerprint.txt", "utf8").trim();
const election = await B.election(pin, header[1]);
const marks = [1, 2]; // A named selection, then the implicit blank.
const revision = 0xffffffff;
const lean = execFileSync(
  process.env["LAKE"] ?? "lake",
  ["env", "lean", "--run", "tests/Seal.lean"],
  {
    encoding: "utf8",
  },
);

// Exercise the normal rejection sampler with the same descending draws as Lean.
let draws = 0;
const random = mock.method(crypto, "getRandomValues", (bytes: unknown) => {
  assert(bytes instanceof Uint8Array && bytes.length === 32);
  bytes.set(W.raw(W.scalar(W.Q - BigInt(++draws)), 32));
  return bytes;
});
const draft = await B.prepare(election, voter[1], revision, marks).finally(() =>
  random.mock.restore(),
);
assert.equal(draws, 30);
assert.equal(lean, JSON.stringify(draft.body) + "\n");
await B.challengeDraft(election, draft, marks);
await assert.rejects(B.challengeDraft(election, draft, [1, 0]), /opening-mismatch/);
await assert.rejects(
  B.checkBody(election, [voter[1], "1", draft.body[2]]),
  /invalid-selection-proof/,
);
console.log("Lean and browser sealing agree byte for byte on both contests and the blank choice.");
