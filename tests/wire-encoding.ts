// Keep the complete signed tally and all attachments. Change one compact roll
// amendment at position 8 as in WireVectors/Encoding. The prefix scan decodes
// these bytes before it compares the witnessed root to the submitted entries.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { frame } from "../remote/format2/recording.ts";
import { definitionLines, parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { tallyFixture } from "./tally-fixture.ts";
import type { WireCase } from "./wire-case.ts";

function encoded(value: Value): Buffer {
  const result = encode({ depth: 32, size: 2 << 20 }, value);
  assert(result.ok);
  return Buffer.from(result.bytes);
}

function fields(bytes: Buffer): readonly Value[] {
  const decoded = decode({ depth: 16, size: 1 << 20 }, bytes);
  assert(decoded.ok && typeof decoded.value === "object" && !(decoded.value instanceof Uint8Array));
  return decoded.value;
}

export function encodingCases(
  tallySource: string = readFileSync("tests/fixtures/tally.txt", "utf8"),
): WireCase[] {
  const tally = tallyFixture(tallySource);
  const original = item(parseDefinitionLines(tallySource), 17);
  const values = fields(original);
  assert.equal(values[0], "roll-amend");
  assert.equal(values[1], 1n);
  const parts = values.map(encoded);
  const array = Buffer.of(0x86);
  assert(Buffer.concat([array, ...parts]).equals(original));
  const offset = tally.valid.indexOf(original);
  assert(offset >= 4 && tally.valid.indexOf(original, offset + 1) === -1);
  assert.equal(tally.valid.readUInt32BE(offset - 4), original.length);
  const prefix = tally.valid.subarray(0, offset - 4);
  const suffix = tally.valid.subarray(offset + original.length);
  function field(index: number, replacement: Buffer): Buffer {
    return Buffer.concat([array, ...parts.with(index, replacement)]);
  }
  // The 17th array exceeds the depth-16 entry reader. The byte sequence
  // is also exercised in log-entry-vectors.ts at the same entry field.
  const tooDeep = Buffer.concat([Buffer.alloc(16, 0x81), Buffer.of(0)]);
  // Only the public fields change. At the row limit the canonical entry
  // parses, then fails the original signed root. One more byte fails framing.
  function sizedEntry(size: number): Buffer {
    // The sample and both payloads use the same two-byte CBOR length.
    const sample = Buffer.alloc(32768);
    const fixed = field(5, encoded([sample])).length - sample.length;
    const entry = field(5, encoded([Buffer.alloc(size - fixed)]));
    assert.equal(entry.length, size);
    return entry;
  }
  const variants: [string, Buffer, string][] = [
    ["maximum-entry", sizedEntry(65535), "log.root"],
    ["oversized-entry", sizedEntry(65536), "limits.exceeded"],
    ["non-shortest", field(1, Buffer.of(0x18, 1)), "encoding.not-shortest"],
    ["reserved", field(1, Buffer.of(0x1c)), "encoding.reserved"],
    ["trailing", Buffer.concat([original, Buffer.of(0)]), "encoding.trailing"],
    ["truncated", original.subarray(0, -1), "encoding.truncated"],
    ["map", field(5, Buffer.of(0xa0)), "encoding.major-type"],
    ["indefinite", field(5, Buffer.of(0x9f, 0xff)), "encoding.indefinite"],
    ["deep", field(5, tooDeep), "encoding.depth"],
    ["invalid-utf8", field(0, Buffer.of(0x61, 0xff)), "encoding.bad-utf8"],
    ["overlong-token", field(0, encoded("x".repeat(65))), "encoding.token"],
    ["extra-field", encoded([...values, 0n]), "encoding.shape"],
    ["critical-version", field(1, encoded(2n)), "row.unknown-critical"],
  ];
  const args = ["verify-tally", "test", tally.pin, tally.election];
  const cases: WireCase[] = [{ id: "encoding-tally-control", args, input: tally.valid }];
  for (const [id, entry, refusal] of variants) {
    cases.push({
      id: "encoding-tally-" + id,
      args,
      input: Buffer.concat([prefix, frame(entry), suffix]),
      refusal,
    });
  }

  // A separate command authenticates the signed intake refusal against its SVD1.
  // These are complete off-log reply checks, including the original public subject.
  const capture = definitionLines("tests/fixtures/intake-replies.txt");
  const reply = item(capture, 5);
  const refusalFields = fields(reply);
  assert.deepEqual(refusalFields[3], ["voting closed"]);
  const signature = item(refusalFields, 5);
  assert(signature instanceof Uint8Array);
  const trust = frame(item(capture, 3));
  const replyArgs = [
    "verify-intake-reply",
    "test",
    item(capture, 0).toString("hex"),
    item(capture, 1).toString("hex"),
    "refusal",
    item(capture, 2).toString("hex"),
  ];
  const packet = (body: Buffer) => Buffer.concat([trust, frame(body)]);
  cases.push({ id: "encoding-intake-control", args: replyArgs, input: packet(reply) });
  cases.push({
    id: "encoding-intake-control-character",
    args: replyArgs,
    input: packet(encoded(refusalFields.with(3, ["\0"]))),
    refusal: "encoding.control-char",
  });
  // Reproduce the one-byte-over body boundary with the entire body present.
  // A long CBOR bytestring has a five-byte head. Measure the other fields once.
  const limit = 1 << 20;
  const overhead = encoded(refusalFields.with(5, Buffer.alloc(limit))).length - limit;
  const oversized = encoded(refusalFields.with(5, Buffer.alloc(limit + 1 - overhead)));
  assert.equal(oversized.length, limit + 1);
  cases.push({
    id: "encoding-intake-oversize",
    args: replyArgs,
    input: packet(oversized),
    refusal: "row.oversize",
  });
  return cases;
}
