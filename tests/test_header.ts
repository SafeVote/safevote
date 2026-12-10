// Bind a public-tag ballot header to an entry, then check its inclusion.
// The signature bytes stand in for the separate credential verifier.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { encode, type Value } from "./reference/cbor.ts";
import { build, inclusionFrom, leafHash, verifyInclusion } from "./reference/log.ts";
import { executable, hex, unhex } from "./cbor/lines.ts";

function bytes(value: Value): Uint8Array {
  const result = encode({ depth: 32, size: 2 ** 21 }, value);
  assert(result.ok);
  return result.bytes;
}

function hash(input: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(input).digest());
}

const cases: string[] = [];
const expected: (string | RegExp)[] = [];
const digest = (n: number): Uint8Array => new Uint8Array(32).fill(n);
const election = digest(1);
const handle = digest(2);
const credential = digest(3);
const parts = [
  ["mayor", digest(4)],
  ["council", digest(5)],
] as const;
const revision = (1n << 64n) - 1n;
const statement: Value[] = [["public", handle], credential, 0n, revision, "ward-2", parts];
const signature = Uint8Array.of(6, 7);
const body = bytes([...statement, signature]);
const exposed: Value[] = [handle, credential, 0n, revision];
// Pick a test version explicitly. No default version is assigned by this test.
const version = 7n;
const type = "ballot-header";
// Construct the exact transcript without using the CBOR encoder.
const signingInput = unhex(
  "7376322f69640084" +
    "5820" +
    "01".repeat(32) +
    "6d62616c6c6f742d68656164657207" +
    "8682667075626c69635820" +
    "02".repeat(32) +
    "5820" +
    "03".repeat(32) +
    "001bffffffffffffffff66776172642d32" +
    "8282656d61796f725820" +
    "04".repeat(32) +
    "8267636f756e63696c5820" +
    "05".repeat(32),
);
const tracker = hash(signingInput);
function entry(input: Uint8Array, id = tracker, projection: Value = exposed): Uint8Array {
  return bytes([type, version, 1n, id, hash(input), projection]);
}
const original = entry(body);
function compare(
  wire: Uint8Array,
  input: Uint8Array,
  refusal?: string | RegExp,
  context = election,
  supported = version,
): void {
  cases.push([String(supported), ...[context, wire, input].map((x) => hex(x) || "-")].join(" "));
  if (refusal instanceof RegExp) expected.push(refusal);
  else expected.push(refusal === undefined ? "accept " + hex(tracker) : "refuse " + refusal);
}

compare(original, body);
compare(original, body, "row.id", digest(9));
compare(original, body, "encoding.shape", digest(9).slice(1));
compare(original, body, "row.unknown-critical", election, 8n);
compare(bytes([type, version, 0n, tracker, hash(body), exposed]), body, "encoding.shape");
compare(bytes(["other", version, 1n, tracker, hash(body), exposed]), body, "row.unknown-critical");
compare(original.slice(0, -1), body, "encoding.truncated");
compare(entry(body, digest(8)), body, "row.id");
for (const [i, replacement] of [digest(9), digest(10), 1n, 0n].entries()) {
  const wrong = exposed.slice();
  wrong[i] = replacement;
  compare(entry(body, tracker, wrong), body, "row.public");
}

// Signature changes leave the tracker intact and invalidate the old entry's
// digest. A new entry for that body cannot reuse the old inclusion proof.
const changed = bytes([...statement, Uint8Array.of(7, 8)]);
compare(original, changed, "row.body-digest");
compare(entry(changed), changed);
const log = build([original, entry(body, digest(6))]);
const proof = inclusionFrom(log.hashes, 0, log.size);
for (const input of [body, changed]) {
  assert.equal(
    verifyInclusion(0, log.size, leafHash(entry(input)), proof, log.root),
    input === body,
  );
}

function rejects(input: Uint8Array, code: string): void {
  compare(entry(input), input, code);
}
for (const [index, value, code] of [
  [0, ["enc", handle], "encoding.shape"],
  [0, ["public", handle.slice(1)], "encoding.shape"],
  [1, credential.slice(1), "encoding.shape"],
  [2, "0", "encoding.shape"],
  [3, 0n, "row.id"],
  [4, "bad style", "encoding.token"],
  [5, [], "encoding.shape"],
  [5, [["", digest(5)]], "encoding.token"],
  [5, [["x", digest(4).slice(1)]], "encoding.shape"],
  [5, parts.toReversed(), "row.id"],
  [6, [], "encoding.shape"],
] as const) {
  const fields = [...statement, signature];
  fields[index] = value;
  rejects(bytes(fields), code);
}
rejects(bytes(statement), "encoding.shape");
rejects(new Uint8Array(0), "encoding.truncated");
rejects(Uint8Array.of(...body, 0), "encoding.trailing");
// Flip every bit in turn. Recompute the body digest so an edit must pass
// the schema and the tracker too. Only signature payload bits may change.
function mutations(input: Uint8Array, visit: (edited: Uint8Array, offset: number) => void): void {
  for (const [offset, byte] of input.entries()) {
    for (let bit = 0; bit < 8; bit++) {
      const edited = input.slice();
      edited[offset] = byte ^ (1 << bit);
      visit(edited, offset);
    }
  }
}
// A bit flip can fail any of the schema or binding checks. Require a named
// refusal, so a CLI parsing fault cannot count as a rejection.
function mustRefuse(wire: Uint8Array, input: Uint8Array): void {
  compare(wire, input, /^refuse (?:encoding|row)\.[a-z0-9-]+$/);
}
mutations(original, (wire) => mustRefuse(wire, body));
mutations(body, (input, offset) => {
  compare(original, input, "row.body-digest");
  if (offset < body.length - signature.length) mustRefuse(entry(input), input);
  else compare(entry(input), input);
});

// At exactly 1 MiB the signature has a five-byte CBOR head. Its bytes
// can change while the six signed fields and their tracker stay fixed.
const fullSignature = new Uint8Array(1048576 - (body.length - 3) - 5);
const full = bytes([...statement, fullSignature]);
assert.equal(full.length, 1048576);
compare(entry(full), full);
compare(original, new Uint8Array(1048577), "row.oversize");
const run = spawnSync(executable, ["ballot-header"], {
  input: cases.join("\n") + "\n",
  encoding: "utf8",
  timeout: 60000,
});
if (run.error) throw run.error;
assert.equal(run.status, 0, run.stderr);
const answers = run.stdout.trimEnd().split("\n");
assert.equal(answers.length, expected.length);
for (const [i, answer] of answers.entries()) {
  const want = expected[i];
  if (want instanceof RegExp) assert.match(answer, want, `header ${i}`);
  else assert.equal(answer, want, `header ${i}`);
}
console.log(`Lean matched ${expected.length} ballot header bindings and refusals.`);
