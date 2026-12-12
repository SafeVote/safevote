// Independently encode a county proposal and its published preset (§4.11).
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { parse } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";

const name = "county-primary";
const jurisdiction = "Example County";
const openFields = ["retention", "minimumGroupSize"];
const template: Value[] = [
  "last-counts",
  [],
  "auto",
  [],
  ["draft-check"],
  [0n, 0n],
  0n,
  [],
  ["voter-hybrid", "voter-hybrid-prf"],
  2n,
  [10n, 20n],
  [1n, 2n, 2n, 1n, 0n],
  [],
];
const adopted = template.with(9, 3n).with(10, [100n, 120n]);

function pack(value: Value) {
  const result = encode({ depth: 16, size: 1 << 20 }, value);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
const digest = (bytes: Buffer) => hash("sha256", bytes, "buffer");
const pair = (preset: Buffer, policy: Buffer) => Buffer.concat([frame(preset), frame(policy)]);
const preset = (fields: Value[] = openFields, basis: Value = template) =>
  pack([name, jurisdiction, basis, fields]);
const policy = (body: Buffer, fields = adopted) => pack(fields.with(12, [digest(body)]));
const body = preset(),
  proposed = policy(body),
  valid = pair(body, proposed);
const pin = digest(body).toString("hex");
type Report = { name: string; jurisdiction: string; openFields: string[] };
const report: Report = { name, jurisdiction, openFields };
let count = 0;

function run(packet: Buffer, expected: Report | string, args = ["test", pin, "100"]) {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["check-policy-preset", ...args],
    packet,
  );
  assert.ifError(result.error);
  assert.equal(result.stderr.toString(), "");
  const text = result.stdout.toString();
  if (typeof expected === "string") {
    assert.equal(result.status, 1, text);
    assert.equal(text, "refuse " + expected + "\n");
  } else {
    assert.equal(result.status, 0, text);
    assert.match(text, /^[^\r\n]+\n$/);
    assert.deepEqual(parse(text), expected);
  }
  count++;
}

run(valid, report);
run(valid, "definition.invalid", ["test", pin, "101"]); // The adopted retention stops before closing.
run(pair(body, policy(body, adopted.with(0, "reissue"))), "definition.preset");
run(
  pair(body, policy(body, adopted.with(8, ["voter-hybrid-prf", "voter-hybrid"]))),
  "definition.preset",
);
run(pair(body, pack(adopted)), "definition.preset");
run(pair(body, pack(adopted.with(12, [Buffer.alloc(32)]))), "definition.preset");
run(valid, "row.body-digest", ["test", "0".repeat(64), "100"]);

// Recompute the independent body pin and proposal reference for each altered preset.
function repin(other: Buffer, expected: Report | string, fields = adopted, closes = "100") {
  run(pair(other, policy(other, fields)), expected, [
    "test",
    digest(other).toString("hex"),
    closes,
  ]);
}
repin(
  preset([...openFields, "credentialTypes"]),
  { ...report, openFields: [...openFields, "credentialTypes"] },
  adopted.with(8, ["voter-hybrid-prf", "voter-hybrid"]),
);
repin(preset([]), { ...report, openFields: [] }, template, "10");
repin(preset(["other"]), "definition.preset");
repin(preset(["minimum-group-size"]), "definition.preset");
repin(preset(openFields, template.with(12, [digest(body)])), "definition.preset");
repin(pack([name, "Example\nCounty", template, openFields]), "encoding.control-char");
repin(pack(["x".repeat(65), jurisdiction, template, openFields]), "definition.preset");
repin(pack([name, jurisdiction, template]), "definition.preset");
repin(Buffer.concat([Buffer.from([0x98, 0x04]), body.subarray(1)]), "encoding.not-shortest");
run(pair(body, Buffer.concat([proposed, Buffer.from([0])])), "encoding.trailing");

// The two frames consume the entire input. Declared sizes above 16 MiB fail
// before their payloads are read, including a large declaration in the second slot.
const length = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
for (const partial of [
  Buffer.alloc(0),
  frame(body),
  valid.subarray(0, -1),
  Buffer.concat([valid, Buffer.from([0])]),
])
  run(partial, "invalid-wire");
for (const start of [Buffer.alloc(0), frame(body)]) {
  run(Buffer.concat([start, length(16 << 20)]), "invalid-wire");
  run(Buffer.concat([start, length((16 << 20) + 1)]), "limits.exceeded");
}
for (const args of [
  ["live", pin, "100"],
  ["test", pin.toUpperCase(), "100"],
  ["test", pin.slice(2), "100"],
  ["test", pin, "-1"],
  ["test", pin, "01"],
  ["test", pin, "18446744073709551616"],
  ["test", pin],
  ["test", pin, "100", "extra"],
])
  run(valid, "invalid-arguments", args);
// With open retention, the entire unsigned 64-bit time range is representable.
const maximum = (1n << 64n) - 1n;
repin(body, report, adopted.with(10, [maximum, maximum]), maximum.toString());
console.log(`Policy preset CLI passed ${count} field, pin, framing and argument checks.`);
