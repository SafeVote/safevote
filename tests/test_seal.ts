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

// Exercise failed and cycling sources without ever waiting on an unbounded loop.
for (const mode of ["zero", "large", "repeat", "cycle", "exception"]) {
  const buffers: Uint8Array[] = [];
  const broken = mock.method(crypto, "getRandomValues", (bytes: unknown) => {
    assert(bytes instanceof Uint8Array);
    buffers.push(bytes);
    if (mode === "exception" || buffers.length > 8) throw Error("private platform error");
    return bytes.fill(
      mode === "zero"
        ? 0
        : mode === "large"
          ? 255
          : mode === "cycle"
            ? 1 + (buffers.length % 3)
            : 1,
    );
  });
  try {
    await assert.rejects(
      B.prepare(election, voter[1], revision, marks),
      /^Error: invalid-randomness$/,
    );
    const expected = mode === "exception" ? 1 : mode === "repeat" ? 2 : mode === "cycle" ? 4 : 8;
    assert.equal(buffers.length, expected);
    assert(buffers.every((b) => b.every((n) => n === 0)));
  } finally {
    broken.mock.restore();
  }
}

// Rejected samples never become a scalar through modular reduction.
let attempts = 0;
const retries = mock.method(crypto, "getRandomValues", (bytes: unknown) => {
  assert(bytes instanceof Uint8Array);
  const n = [0n, W.Q, 13n][attempts++];
  assert(n !== undefined);
  bytes.set(W.raw(W.scalar(n), 32));
  return bytes;
});
try {
  assert.equal(W.coin(), 13n);
  assert.equal(attempts, 3);
} finally {
  retries.mock.restore();
}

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
