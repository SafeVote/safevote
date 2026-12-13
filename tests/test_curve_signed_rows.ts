// Index the retained public row bytes. The Lean row tests authenticate their signatures.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";

const fixtures = "tests/fixtures/";
const main = "curve-rows.txt";
const shares = "curve-ceremony-share.txt";
const suites = ["sv2-int4096-sha256", "sv2-p384-sha512"];
const kinds = [
  "ceremony-commit",
  "ceremony-share",
  "ceremony-final",
  "lock",
  "ballot-header",
  "affidavit-commit",
  "count-row",
  "roll-amend",
  "definition-amend",
  "decision",
  "zero-report",
  "close-row",
  "export-row",
  "check-report",
  "received",
  "refusal",
];
const auxiliary = new Set([
  "context",
  "ceremony-commit-damaged-proof",
  "ballot-evidence",
  "replacement",
  "successor",
  "export-file",
]);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
function fields(value: Value): readonly Value[] {
  assert(
    typeof value !== "string" && typeof value !== "bigint" && !(value instanceof Uint8Array),
    "expected a CBOR array",
  );
  return value;
}
function canonical(bytes: Buffer): readonly Value[] {
  const limits = { depth: 16, size: bytes.length };
  const parsed = decode(limits, bytes);
  assert(parsed.ok, "invalid CBOR");
  const encoded = encode(limits, parsed.value);
  assert(encoded.ok && bytes.equals(encoded.bytes), "noncanonical CBOR");
  return fields(parsed.value);
}
function base64(text: string): Buffer {
  const bytes = Buffer.from(text, "base64");
  assert(bytes.length && bytes.toString("base64") === text, "invalid fixture base64");
  return bytes;
}
function inventory(kind: string, file: string, lines: number[], first: Buffer, body: Buffer) {
  const bodyFields = canonical(body);
  const source = { kind, file, lines, bodyBytes: body.length, bodySha256: sha(body) };
  if (kind === "received" || kind === "refusal") {
    const subject = item(bodyFields, 0);
    assert(first.length === 32 && subject instanceof Uint8Array && first.equals(subject));
    assert(bodyFields.at(-1) instanceof Uint8Array);
    return { ...source, subject: hex(first) };
  }
  const entry = canonical(first);
  assert.equal(entry.length, 6);
  const [type, version, critical, id, bodyHash, projection] = entry;
  assert(type === kind && version === 1n && (critical === 0n || critical === 1n));
  assert(id instanceof Uint8Array && id.length === 32);
  assert(bodyHash instanceof Uint8Array && hex(bodyHash) === source.bodySha256);
  assert(projection !== undefined);
  const encoded = encode({ depth: 16, size: first.length }, fields(projection));
  assert(encoded.ok);
  return {
    ...source,
    entryBytes: first.length,
    entrySha256: sha(first),
    rowId: hex(id),
    projectionCbor: hex(encoded.bytes),
  };
}
const mainBytes = readFileSync(fixtures + main),
  shareBytes = readFileSync(fixtures + shares);
const groups = new Map(
  suites.map((suite) => [suite, new Map<string, ReturnType<typeof inventory>>()]),
);
const seen = new Set<string>();
for (const [i, line] of mainBytes.toString("utf8").trimEnd().split("\n").entries()) {
  const [suite, kind, ...values] = line.split(" ");
  assert(suite && kind);
  const group = groups.get(suite);
  assert(group && !seen.has(suite + " " + kind), "unexpected suite or duplicate fixture");
  seen.add(suite + " " + kind);
  if (auxiliary.has(kind)) continue;
  assert(kinds.includes(kind) && kind !== "ceremony-share", "unexpected signed fixture kind");
  assert.equal(values.length, 2);
  group.set(kind, inventory(kind, main, [i + 1], base64(item(values, 0)), base64(item(values, 1))));
}
const shareLines = shareBytes.toString("utf8").trimEnd().split("\n").map(base64);
assert.equal(shareLines.length, 5); // Shared guardian public key, followed by one entry/body per suite.
const cases = suites.map((suite, i) => {
  const group = groups.get(suite);
  assert(group);
  const offset = 1 + 2 * i;
  group.set(
    "ceremony-share",
    inventory(
      "ceremony-share",
      shares,
      [offset + 1, offset + 2],
      item(shareLines, offset),
      item(shareLines, offset + 1),
    ),
  );
  assert.deepEqual([...group.keys()].toSorted(), kinds.toSorted());
  return {
    suite,
    cases: kinds.map((kind) => {
      const row = group.get(kind);
      assert(row);
      return row;
    }),
  };
});
assert.equal(cases.flatMap((s) => s.cases).length, 32);
const manifest = {
  version: 1,
  files: { [main]: sha(mainBytes), [shares]: sha(shareBytes) },
  suites: cases,
};
if (process.argv.length === 3 && process.argv[2] === "--print") {
  process.stdout.write(JSON.stringify(manifest, null, 2) + "\n");
} else {
  assert.equal(process.argv.length, 2, "usage: node tests/test_curve_signed_rows.ts [--print]");
  const expected: unknown = JSON.parse(readFileSync(fixtures + "curve-signed-rows.json", "utf8"));
  assert.deepEqual(manifest, expected);
  console.log("32 signed v1 cases match the retained fixture bytes, 16 in each suite.");
}
