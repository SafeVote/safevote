// Rebuild the public messages from signed fixtures with the independent
// codecs. Neither the platform signer nor a Lean producer supplies the oracle.
import assert from "node:assert/strict";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { checkSigningInput } from "./signing-input.ts";
import { readNote, sha256, signedMessage } from "./reference/log.ts";

const fields = definitionLines("tests/fixtures/tally.txt");
const raw = (i: number) => item(fields, i);
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const limits = { depth: 16, size: 1 << 20 };
const isArray = (value: Value): value is readonly Value[] => Array.isArray(value);
function array(i: number): readonly Value[] {
  const value = decode(limits, raw(i));
  assert(value.ok && isArray(value.value));
  return value.value;
}
function pack(value: Value) {
  const result = encode(limits, value);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
const code = raw(2);
const scope = hex(code);
const domain = Buffer.from("sv2/id\0");
// Only the statement is signed. Check the reconstruction against the ID
// archived in the corresponding log entry, independently of the CLI.
function message(role: string, body: number, entry: number, binding: Uint8Array = code) {
  const statement = array(body).slice(0, -1);
  const input = Buffer.concat([domain, pack([binding, role, 1n, statement])]);
  assert.deepEqual(sha256(input), item(array(entry), 3));
  return input;
}
const ballot = message("ballot-header", 8, 19);
const close = message("close-row", 43, 38);
checkSigningInput("row", "ballot-header", scope, ballot, {
  context: "sv2/mldsa65-p384/ballot-header",
});
checkSigningInput("record", "close-row", scope, close, {
  context: "sv2/mldsa65-p384-slh192s/close-row",
});

// A pre-election lock takes the definition pin, while the signed envelope
// carries the derived definition digest for the pinned integer suite.
const suite = Buffer.from(
  "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
  "hex",
);
const definition = sha256(Buffer.concat([Buffer.from("sv2/definition\0"), pack([suite, raw(1)])]));
const lock = message("lock", 7, 15, definition);
checkSigningInput("record", "lock", hex(raw(1)), lock, {
  context: "sv2/mldsa65-p384-slh192s/lock",
});

const note = readNote(raw(95));
const line = item(note.lines, 1);
const time = Number(Buffer.from(line.signature).readBigUInt64BE());
const checkpoint = signedMessage("subtree/v1", line.name, time, note.text);
checkSigningInput("checkpoint", "checkpoint", "-", checkpoint, {
  context: "sv2/mldsa65-p384/checkpoint",
});

const keys = [29, 32, 34, 5].map((i) => item(array(i), 1));
const enrollment = pack([
  "sv2/test-enrollment/v2",
  raw(1),
  sha256(raw(3)),
  code,
  Buffer.alloc(32, 7),
  1n,
  keys,
]);
checkSigningInput("row", "enrollment", "-", enrollment, {
  context: "sv2/mldsa65-p384/test-enrollment",
});

const invalid = "refuse signing.input";
checkSigningInput("row", "close-row", scope, close, "refuse signing.role");
checkSigningInput("record", "ballot-header", scope, ballot, "refuse signing.role");
checkSigningInput("row", "decision", scope, ballot, invalid);
checkSigningInput("row", "ballot-header", scope, ballot, "refuse invalid-arguments", "live");
for (const wrong of ["-", hex(raw(1)), scope.slice(2), scope.toUpperCase()]) {
  checkSigningInput("row", "ballot-header", wrong, ballot, invalid);
  checkSigningInput("record", "close-row", wrong, close, invalid);
}
checkSigningInput("record", "lock", hex(definition), lock, invalid);
checkSigningInput("row", "enrollment", scope, enrollment, invalid);
checkSigningInput("checkpoint", "checkpoint", scope, checkpoint, invalid);
// The same four-element envelope with a nonminimal CBOR array length.
const nonminimal = Buffer.concat([domain, Buffer.of(0x98, 4), ballot.subarray(domain.length + 1)]);
checkSigningInput("row", "ballot-header", scope, nonminimal, invalid);
checkSigningInput("record", "close-row", scope, Buffer.concat([close, Buffer.of(0)]), invalid);
console.log(
  "Signing inputs match the independent composite oracle for ballots, closes, locks, checkpoints and enrollment.",
);
