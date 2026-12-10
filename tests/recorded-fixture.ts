// Independent framing for the public native test vector in tests/Ceremony.lean.
// The page receives only public synthetic evidence and two independent pins.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { item } from "./helpers.ts";

function u32(n: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}

export function recordedFixture(): {
  definition: string;
  election: string;
  evidence: Buffer;
  first: number;
  width: number;
  expectedRecording: { tracker: number[]; root: number[]; index: number };
} {
  const fixture = readFileSync("tests/fixtures/ceremony.txt", "utf8").trim().split(/\r?\n/);
  assert.equal(fixture.length, 26);
  const bytes = (i: number) => Buffer.from(item(fixture, i), "base64");
  const frame = (i: number) => {
    const raw = bytes(i);
    return Buffer.concat([u32(raw.length), raw]);
  };
  // Definition, head, leaf, credential, signed note, lock and header. Then
  // eight log entries, six ceremony bodies, an empty path and one part.
  const prefix = Buffer.concat([
    ...[7, 8, 6, 0, 0, 1].map(u32),
    ...[0, 5, 6, 7, 9, 24, 25, 10, 11, 12, 13, 14, 15, 16, 17].map(frame),
  ]);
  const evidence = Buffer.concat([prefix, ...[18, 19, 20, 21, 22, 23, 8].map(frame)]);
  assert.equal(frame(18).length, frame(19).length);
  // Freeze the tracker from the last entry and the independent RFC 6962
  // root of all eight encoded entries, not values reported by either client.
  const expectedRecording = {
    tracker: [
      ...Buffer.from("41fa532a91e17469967703dfea3ad3f3210488cf0ca1b5a47f35d57f131a3979", "hex"),
    ],
    root: [
      ...Buffer.from("456fb6790c0416722537835c51da24a93acb75e38b21135c3a1f8ba60e27e3b8", "hex"),
    ],
    index: 7,
  };
  return {
    definition: item(fixture, 1),
    election: item(fixture, 2),
    evidence,
    first: prefix.length,
    width: frame(18).length,
    expectedRecording,
  };
}
