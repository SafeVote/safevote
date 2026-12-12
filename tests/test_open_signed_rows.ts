// Compare ten independently archived v1 row vectors with the exact signed SVU1.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { tallyLog } from "./results-export-fixture.ts";

const packet = readFileSync("examples/sv2/exchange/open.svu");
const manifest = fieldsOf(parse(readFileSync("tests/fixtures/open-signed-rows.json", "utf8")));
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
assert.equal(manifest["record"], "examples/sv2/exchange/open.svu");
assert.equal(sha(packet), manifest["sha256"]);

// The existing SVT1 reader recovers nested entries. Only the framing is needed
// for the outer rows. Authentication of all rows is the native verifier's job.
function logEntries(): Buffer[] {
  assert.equal(packet.toString("ascii", 0, 4), "SVU1");
  let at = 4;
  function word() {
    const value = packet.readUInt32BE(at);
    at += 4;
    return value;
  }
  function frame() {
    const length = word();
    const start = at;
    at += length;
    assert(at <= packet.length);
    return packet.subarray(start, at);
  }
  const sums = word(),
    units = word(),
    counts = word();
  const { entries } = tallyLog(frame());
  frame(); // Final witnessed checkpoint.
  function rows(count: number, chunks: boolean) {
    for (let i = 0; i < count; i++) {
      entries.push(frame());
      frame(); // Signed body.
      if (chunks) {
        const n = word();
        for (let j = 0; j < n; j++) frame();
      }
    }
  }
  rows(sums, false);
  for (let i = 0; i < units; i++) {
    const stages = word(),
      openings = word(),
      ballots = word();
    rows(stages, true);
    rows(openings, true);
    rows(ballots, false);
  }
  rows(counts, false);
  assert.equal(at, packet.length);
  return entries;
}

function span(value: unknown) {
  const pair = itemsOf(value);
  assert.equal(pair.length, 2);
  const [start, end] = pair;
  assert(typeof start === "number" && Number.isSafeInteger(start) && start >= 4);
  assert(
    typeof end === "number" && Number.isSafeInteger(end) && start < end && end <= packet.length,
  );
  assert.equal(packet.readUInt32BE(start - 4), end - start);
  return packet.subarray(start, end);
}

const limits = { depth: 16, size: packet.length };
const isArray = (value: Value): value is readonly Value[] => Array.isArray(value);
function array(bytes: Buffer): readonly Value[] {
  const decoded = decode(limits, bytes);
  assert(decoded.ok && isArray(decoded.value));
  return decoded.value;
}

const required = [
  "ceremony-commit",
  "ceremony-share",
  "ceremony-final",
  "lock",
  "ballot-header",
  "roll-amend",
  "close-row",
  "mix-row",
  "open-row",
  "ballots-row",
];
const entries = logEntries();
const types = entries.map((entry) => item(array(entry), 0));
assert.deepEqual(
  [...new Set(types)].filter((kind) => kind !== "count-row"),
  required,
);
const examples = itemsOf(manifest["rows"]).map(fieldsOf);
assert.deepEqual(
  examples.map((row) => row["kind"]),
  required,
);

for (const row of examples) {
  const kind = textOf(row["kind"]);
  const position = types.indexOf(kind);
  assert.equal(row["position"], position, kind);
  const entry = span(row["entry"]);
  assert.equal(entry.byteOffset, item(entries, position).byteOffset, kind);
  assert.deepEqual(entry, item(entries, position), kind);
  assert.equal(sha(entry), row["entrySha256"], kind);
  const body = span(row["body"]);
  assert.equal(sha(body), row["bodySha256"], kind);
  const fields = array(entry);
  assert.equal(fields.length, 6);
  const [tag, version, critical, id, digest, projection] = fields;
  assert.deepEqual([tag, version, critical], [kind, 1n, 1n], kind);
  assert(id instanceof Uint8Array && digest instanceof Uint8Array);
  assert.equal(Buffer.from(id).toString("hex"), row["id"], kind);
  assert.equal(Buffer.from(digest).toString("hex"), sha(body), kind);
  assert(projection !== undefined && Array.isArray(projection));
  const encoded = encode(limits, projection);
  assert(encoded.ok);
  const publicBytes = Buffer.from(encoded.bytes);
  assert.equal(publicBytes.toString("hex"), row["publicFieldsCbor"], kind);
  assert.deepEqual(entry.subarray(-publicBytes.length), publicBytes, kind);
}

// test_open_tally.ts checks freshly generated write-in elections. This check
// authenticates the retained packet containing the byte spans above.
const pins = readFileSync("examples/sv2/exchange/open-pins.txt", "utf8").trimEnd().split(/\r?\n/);
assert.equal(pins.length, 2);
assert(pins.every((pin) => /^[0-9a-f]{64}$/.test(pin)));
const checked = runPublicVerifier(
  ".lake/build/bin/safevote",
  ["verify-open-tally", "test", ...pins],
  packet,
  1 << 20,
);
if (checked.error) throw checked.error;
assert.equal(checked.status, 0, checked.stderr.toString() + checked.stdout.toString());
assert.deepEqual(parse(checked.stdout.toString()), {
  counted: 2,
  contests: [{ id: "city", totals: [1, 1], writeIns: [] }],
});
console.log(
  "Verified 10 signed integer row vectors in their retained open tally. City counted one Yes and one No.",
);
