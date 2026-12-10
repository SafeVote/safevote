// Exercise the shared host sampler and Node stdin transport against the Lean
// fixture. Only public example data and fixed test draws are used.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mock } from "node:test";
import { B, W } from "../remote/shared.ts";
import { item } from "./helpers.ts";
import { recordRowsOf } from "./reference/box/read.ts";

const record = recordRowsOf(readFileSync("examples/box-1/record.ndjson", "utf8"));
const header = item(record, 0);
const voter = item(record, 1);
assert(header[0] === "sv-box-1" && voter[0] === "key");
const pin = readFileSync("examples/box-1/fingerprint.txt", "utf8").trim();
const cfg = structuredClone(header[1]);
const election = await B.election(pin, cfg);
cfg[1] = "00"; // A later edit cannot replace the checked election snapshot.
const marks = [1, 2]; // A named selection, then the implicit blank.
const revision = 0xffffffff;
const lean = execFileSync(
  process.env["LAKE"] ?? "lake",
  ["env", "lean", "--run", "tests/Seal.lean"],
  {
    encoding: "utf8",
  },
);

// Private operations never enter through the public verifier. Refusals are
// fixed codes, with no request bytes in the result or process diagnostics.
const refuse = (args: string[], input: Uint8Array, expected: string): void => {
  const p = spawnSync(".lake/build/bin/safevote-reference", args, { input, encoding: "utf8" });
  assert.equal(p.status, 1);
  assert(p.stderr === "");
  assert(p.stdout === JSON.stringify({ error: expected, ok: false, version: 1 }) + "\n");
};
const local = ["private-box"];
for (const op of ["box-seal", "box-check-body", "box-challenge"]) {
  const request = B.json(["safevote-1", op, [], ["synthetic-marker"]]);
  refuse([], request, "unknown-operation");
  refuse(local, new Uint8Array([...request, 10]), "noncanonical-record");
}
refuse(local, B.json(["safevote-1", "box-config", [], []]), "invalid-wire");
refuse(local, new Uint8Array(1048577), "request-limit");
refuse([...local, "extra"], new Uint8Array(), "invalid-arguments");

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
assert.equal((await B.checkBody(election, draft.body)).length, election.width);
await B.challengeDraft(election, draft, marks);
await assert.rejects(B.checkBody({ ...election }, draft.body), /^Error: invalid-election$/);
await assert.rejects(B.checkBody(election, "x".repeat(1048576)), /^Error: request-limit$/);
await assert.rejects(B.challengeDraft(election, draft, [1, 0]), /opening-mismatch/);
await assert.rejects(
  B.checkBody(election, [voter[1], "1", draft.body[2]]),
  /invalid-selection-proof/,
);
console.log(
  "The Node ballot adapter matches the Lean fixture and keeps private requests on stdin.",
);
