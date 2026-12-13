// The hashes cover the full canonical captures, including pins and all signed packets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { brotliDecompressSync } from "node:zlib";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parse } from "./helpers.ts";
import { openFaultCases } from "./wire-open-faults.ts";

function generate(mode: string, expected: string): Buffer {
  const limit = 4 << 20;
  const compressed = execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--fixed-vectors", mode],
    { maxBuffer: limit },
  );
  const capture = brotliDecompressSync(compressed, { maxOutputLength: limit });
  assert.equal(hash("sha256", capture), expected, mode);
  return capture;
}
const cases = openFaultCases(
  generate(
    "--open-unit-report-faults",
    "35fb85dc594403d3520e2199ad23279fef611b27656b1d623d275c8d4fa1e0cf",
  ),
  generate(
    "--open-unit-repeat-mixer",
    "fb814b59edcbd1f728dc5b769c86861bbf0d1ee4a6e7346679f648ffe7ea3b2a",
  ),
);
assert.equal(cases.length, 6);
for (const { id, args, input, refusal } of cases) {
  const reply = runPublicVerifier(".lake/build/bin/safevote", args, input);
  assert.ifError(reply.error);
  assert.equal(reply.stderr.length, 0, reply.stderr.toString());
  assert.equal(reply.status, refusal ? 1 : 0, id + " " + reply.stdout);
  if (refusal) {
    assert.equal(reply.stdout.toString(), "refuse " + refusal + "\n", id);
  } else {
    assert.deepEqual(
      parse(reply.stdout.toString()),
      { counted: 2, contests: [{ id: "city", totals: [1, 1], writeIns: [] }] },
      id,
    );
  }
  console.log(id, refusal ?? "accepted");
}
