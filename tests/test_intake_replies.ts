// Fixed, independently signed replies and the SVD1 history that authenticates their intake key.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";

const fields = parseDefinitionLines(readFileSync("tests/fixtures/intake-replies.txt", "utf8"));
assert.equal(fields.length, 17);
const pin = item(fields, 0),
  election = item(fields, 1),
  subject = item(fields, 2);
const history = item(fields, 3);
const executable = ".lake/build/bin/safevote";
type Kind = "received" | "refusal";
const limits = { depth: 16, size: 1 << 20 };
function lengthPrefix(length: number): Buffer {
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(length);
  return prefix;
}
function frame(bytes: Buffer): Buffer {
  return Buffer.concat([lengthPrefix(bytes.length), bytes]);
}
function altered(bytes: Buffer): Buffer {
  const copy = Buffer.from(bytes);
  copy.writeUInt8(copy.readUInt8(0) ^ 1);
  return copy;
}
const isValues = (value: Value): value is readonly Value[] => Array.isArray(value);
function valuesOf(body: Buffer): readonly Value[] {
  const dec = decode(limits, body);
  assert(dec.ok && isValues(dec.value));
  return dec.value;
}
function edit(body: Buffer, index: number, value: Value): Buffer {
  const values = [...valuesOf(body)];
  values[index] = value;
  const enc = encode(limits, values);
  assert(enc.ok);
  return Buffer.from(enc.bytes);
}
function check(
  kind: Kind,
  body: Buffer,
  expected: string | object,
  opts: { pin?: Buffer; election?: Buffer; subject?: Buffer; input?: Buffer } = {},
): void {
  const args = [
    "verify-intake-reply",
    "test",
    (opts.pin ?? pin).toString("hex"),
    (opts.election ?? election).toString("hex"),
    kind,
    (opts.subject ?? subject).toString("hex"),
  ];
  const r = runPublicVerifier(
    executable,
    args,
    opts.input ?? Buffer.concat([frame(history), frame(body)]),
  );
  if (r.error) throw r.error;
  const output = r.stdout.toString().trimEnd();
  if (typeof expected === "string") {
    assert.equal(r.status, 1, output);
    assert.deepEqual(r.stdout, Buffer.from("refuse " + expected + "\n"));
  } else {
    assert.equal(r.status, 0, output);
    assert.deepEqual(JSON.parse(output) as unknown, expected);
  }
}
// CODEC-03. These archived bodies are off-log (§2.5). The submitter gets the
// signed body. No log entry carries a public projection or a row ID for the reply.
// Its subject names the submission. Hash the unsigned signing input separately
// from the whole body, which includes the intake signature.
function retainedReply(
  position: number,
  kind: Kind,
  bodyLength: number,
  bodySha256: string,
  messageLength: number,
  messageSha256: string,
): Buffer {
  const body = item(fields, position);
  assert.equal(body.length, bodyLength);
  assert.equal(createHash("sha256").update(body).digest("hex"), bodySha256);
  const statement = valuesOf(body).slice(0, -1);
  const encoded = encode(limits, [election, kind, 1n, statement]);
  assert(encoded.ok);
  const input = Buffer.concat([Buffer.from("sv2/id\0"), encoded.bytes]);
  assert.equal(input.length, messageLength);
  assert.equal(createHash("sha256").update(input).digest("hex"), messageSha256);
  return body;
}
const received = retainedReply(
  4,
  "received",
  3447,
  "1f18641a13e5f71e98e6162639cc19451486673544b551b4c4ef309145be08d9",
  91,
  "2457a2ea97f5aaf49d1b3c479ceae9d48cfaf183702cca7176209aacaa480fd2",
);
const refusal = retainedReply(
  5,
  "refusal",
  3481,
  "16f6bba9534452a7acdeb61095f3e2d6d19c4e2aa9f54c5a2301be18a1cb3b69",
  124,
  "5849983caae94d3f0c91bbf7ff78043e82543afc4f87e93bf756a0047287bf2a",
);
const id = subject.toString("hex");
check("received", received, { type: "received", subject: id, time: "100", deadline: "125" });
check("refusal", refusal, {
  type: "refusal",
  subject: id,
  code: "intake.closed",
  where: "window",
  detail: "voting closed",
  time: "126",
});
check("refusal", item(fields, 6), {
  type: "refusal",
  subject: id,
  code: "intake.not-open",
  where: "window",
  detail: null,
  time: "99",
});
for (const [ri, fi] of [
  [7, 8],
  [9, 10],
  [11, 12],
  [13, 14],
] as const) {
  check("received", item(fields, ri), "row.signature");
  check("refusal", item(fields, fi), "row.signature");
}
check("received", item(fields, 15), "row.signature");
check("refusal", item(fields, 16), "encoding.shape");
for (const [kind, body] of [
  ["received", received],
  ["refusal", refusal],
] as const) {
  const values = valuesOf(body);
  const sig = values.at(-1);
  assert(sig instanceof Uint8Array);
  for (const pos of [0, sig.length - 1]) {
    const damaged = Buffer.from(sig);
    damaged.writeUInt8(damaged.readUInt8(pos) ^ 1, pos);
    check(kind, edit(body, values.length - 1, damaged), "row.signature");
  }
  const otherSubject = altered(subject);
  check(kind, body, "row.id", { subject: otherSubject });
  check(kind, edit(body, 0, otherSubject), "row.signature", { subject: otherSubject });
  check(kind, body, "row.body-digest", { pin: altered(pin) });
  check(kind, body, "lock.code", { election: altered(election) });
  check(kind, Buffer.concat([body, Buffer.of(0)]), "encoding.trailing");
}
for (const [i, v] of [
  [1, 101n],
  [2, 126n],
] as const)
  check("received", edit(received, i, v), "row.signature");
for (const [i, v] of [
  [1, "intake.not-open"],
  [2, "election"],
  [3, []],
  [4, 125n],
] as const)
  check("refusal", edit(refusal, i, v), "row.signature");
check("received", refusal, "encoding.shape");
check("refusal", received, "encoding.shape");
check("refusal", edit(refusal, 3, ["a", "b"]), "encoding.shape");
check("received", received, "invalid-wire", {
  input: Buffer.concat([frame(history), frame(received), Buffer.of(0)]),
});
// An allowed length needs a body. One byte over the limit must be refused
// from the length prefix alone, before the verifier attempts to read a body.
for (const [length, reason] of [
  [1 << 20, "invalid-wire"],
  [(1 << 20) + 1, "row.oversize"],
] as const) {
  check("refusal", refusal, reason, {
    input: Buffer.concat([frame(history), lengthPrefix(length)]),
  });
}

const chapter = readFileSync("docs/spec/12-verification.md", "utf8");
const table = chapter.slice(
  chapter.indexOf("## 12.1 Refusal-code registry"),
  chapter.indexOf("### Reasons on decisions"),
);
const codes = [...table.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]);
const leanCodes = execFileSync(process.env["LAKE"] ?? "lake", ["env", "lean", "--stdin"], {
  input:
    'import SafeVote.Format2.IntakeReply\n#eval IO.println (String.intercalate "\\n" SafeVote.Format2.IntakeReply.refusalCodes)\n',
  encoding: "utf8",
})
  .trimEnd()
  .split("\n");
assert.deepEqual(leanCodes, codes);
assert.equal(new Set(leanCodes).size, leanCodes.length);
console.log(
  "Authenticated both signed intake replies and checked all fields, contexts, roles and registered refusal codes.",
);
