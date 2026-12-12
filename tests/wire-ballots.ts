// The third West ballot is genuinely signed for revision 3. Its signature is
// reusable against different witnessed prefixes, while its admission outcome changes.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { frame } from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { build, inclusionFrom } from "./reference/log.ts";
import { word } from "./review-fixture.ts";
import { tallyFixture } from "./tally-fixture.ts";
import type { WireCase } from "./wire-case.ts";

const limits = { depth: 16, size: 1 << 20 };
const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);

function canonical(value: Value) {
  const result = encode(limits, value);
  assert(result.ok);
  return Buffer.from(result.bytes);
}

function array(bytes: Buffer): readonly Value[] {
  const result = decode(limits, bytes);
  assert(result.ok && isArray(result.value));
  return result.value;
}

export function ballotCases(): WireCase[] {
  const d = draftFixture();
  const fields = definitionLines("tests/fixtures/amended-audit.txt");
  const raw = (i: number) => item(fields, i);
  const args = ["check-submission", "test", d.pin.toString("hex"), d.code.toString("hex")];
  function submission(entry: Buffer, body: Buffer, part: Buffer) {
    return Buffer.concat([
      Buffer.from("SVB1"),
      frame(entry),
      frame(body),
      frame(d.credential),
      Buffer.of(0, 0, 0, 1),
      frame(part),
    ]);
  }
  function test(id: string, bytes: Buffer, refusal?: string, prefix = d.evidence): WireCase {
    return {
      id: "ballot-" + id,
      args,
      input: Buffer.concat([frame(prefix), bytes]),
      ...(refusal && { refusal }),
    };
  }

  const entry = array(raw(21));
  const body = raw(8);
  const part = raw(28);
  const projection = item(entry, 5);
  assert(Array.isArray(projection));
  assert.deepEqual(submission(raw(21), body, part), d.submission);

  const corrupted = Buffer.from(body);
  corrupted.writeUInt8(corrupted.readUInt8(body.length - 1) ^ 1, body.length - 1);
  const wrongId = Buffer.alloc(32, 8);
  const expectedDigest = hash("sha256", corrupted, "buffer");
  const stranger = Buffer.alloc(32);
  const third = submission(raw(56), raw(57), raw(58));
  const cases: WireCase[] = [
    test("candidate", d.submission),
    test(
      "altered-signature",
      submission(canonical(entry.with(4, expectedDigest)), corrupted, part),
      "ballot.signature",
    ),
    test(
      "foreign-statement-id",
      submission(canonical(entry.with(3, wrongId)), body, part),
      "row.id",
    ),
    test(
      "foreign-projected-handle",
      submission(canonical(entry.with(5, projection.with(0, stranger))), body, part),
      "row.public",
    ),
    test("skipped-revision", third, "ballot.revision"),
    test("occupied-revision", third, "ballot.replacement", d.changedEvidence),
  ];
  // The first signed header and both membership paths are genuine. Pair the
  // same ballot with a different enrolled voter to isolate the handle check.
  const { prefixes, view } = amendedFixture(fields);
  const firstPrefix = item(prefixes, 0);
  const definition = firstPrefix.subarray(20, 20 + firstPrefix.readUInt32BE(16));
  const tree = build(view.leaves.map(([leaf]) => leaf));
  const [signedHeader, credential, parts] = item(view.ballots, 0);
  for (const index of [0, 2]) {
    const [leaf] = item(view.leaves, index);
    const path = inclusionFrom(tree.hashes, index, tree.size);
    const input = Buffer.concat([
      frame(definition),
      word(index, 4),
      word(path.length, 4),
      word(parts.length, 4),
      ...[leaf, credential, signedHeader, ...path, ...parts].map((b) => frame(b)),
    ]);
    cases.push({
      id: index === 0 ? "ballot-member" : "ballot-other-member",
      args: ["verify-amended-ballot", ...args.slice(1)],
      input,
      ...(index === 2 && { refusal: "ballot.handle" }),
    });
  }
  // Reuse the duplicate-ID control from fuzz-format2/corpus, with the exact
  // existing SVT1 framing. The parser checks for duplicate IDs before the root.
  const tally = tallyFixture();
  const saved = definitionLines("tests/fixtures/tally.txt");
  const first = rawEntryOffset(tally.valid, item(saved, 16));
  const duplicate = item(saved, 18);
  const changed = Buffer.concat([
    tally.valid.subarray(0, first - 4),
    frame(duplicate),
    tally.valid.subarray(first + item(saved, 16).length),
  ]);
  cases.push({
    id: "ballot-duplicate-id",
    args: ["verify-tally", "test", tally.pin, tally.election],
    input: changed,
    refusal: "row.duplicate",
  });
  return cases;
}

function rawEntryOffset(tally: Buffer, entry: Buffer) {
  const i = tally.indexOf(entry);
  assert(i >= 4 && i === tally.lastIndexOf(entry) && tally.readUInt32BE(i - 4) === entry.length);
  return i;
}
