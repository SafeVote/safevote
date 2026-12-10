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

// A ten-entry checkpoint. The old ballot at 7 is voided by the signed
// reissue at 8. The new credential signs revision two at 9.
export function revisionFixture(): {
  pin: string;
  election: string;
  tracker: string;
  earlierTracker: string;
  root: string;
  current: Buffer;
  earlier: Buffer;
  refusals: [string, Buffer, string][];
} {
  const lines = readFileSync("tests/fixtures/revision.txt", "utf8").trim().split(/\r?\n/);
  assert.equal(lines.length, 30);
  const raw = (i: number) => Buffer.from(item(lines, i), "base64");
  const frame = (i: number) => Buffer.concat([u32(raw(i).length), raw(i)]);
  const base = (old: boolean) =>
    Buffer.concat([
      ...[old ? 7 : 9, 10, 6, 0, 0, 1].map(u32),
      ...[0, 3, 4, old ? 28 : 5, 6, 7, old ? 27 : 8].map(frame),
      ...Array.from({ length: 16 }, (_, i) => frame(i + 9)),
      frame(old ? 29 : 25),
    ]);
  const suffix = (changes: number, prior: number) =>
    Buffer.concat([Buffer.from("SVH1"), u32(changes), u32(prior)]);
  const amendment = (index = 8, key = 5) => Buffer.concat([u32(index), frame(26), frame(key)]);
  const previous = (key = 28, part = 29) =>
    Buffer.concat([frame(27), frame(key), u32(1), frame(part)]);
  const body = base(false);
  const wire = (...extra: Buffer[]) => Buffer.concat([body, ...extra]);
  const history = suffix(1, 1);
  const current = wire(history, amendment(), previous());
  return {
    pin: raw(1).toString("hex"),
    election: raw(2).toString("hex"),
    tracker: "d062a2b8a0976c8ae3dcebcf4a947d9105327f06d6a507798bb2263e3d462a87",
    earlierTracker: "2ad7dcb228f14cafb7538b0ee4e48693d322b6cc45afb58071f47c2c969e0a4e",
    root: "ac9da87692aac0986e3e079d55b26aaae290534928f2a61771cce1f84c9fa3d1",
    current,
    earlier: Buffer.concat([base(true), suffix(1, 0), amendment()]),
    refusals: [
      ["omitted history", body, "row.missing"],
      ["omitted amendment", wire(suffix(0, 1), previous()), "row.missing"],
      ["omitted earlier ballot", wire(suffix(1, 0), amendment()), "row.missing"],
      ["wrong position", wire(history, amendment(7), previous()), "encoding.shape"],
      [
        "duplicate position",
        wire(suffix(2, 1), amendment(), amendment(), previous()),
        "encoding.shape",
      ],
      ["out of range", wire(history, amendment(10), previous()), "encoding.shape"],
      ["stale replacement key", wire(history, amendment(8, 28), previous()), "amend.credential"],
      ["future key on earlier ballot", wire(history, amendment(), previous(5)), "row.body-digest"],
      ["substituted earlier part", wire(history, amendment(), previous(28, 25)), "ballot.part"],
      [
        "extra earlier ballot",
        wire(suffix(1, 2), amendment(), previous(), previous()),
        "encoding.shape",
      ],
      ["empty extension", wire(suffix(0, 0)), "invalid-wire"],
      ["huge count", wire(suffix(0xffffffff, 1)), "limits.exceeded"],
      ["part count", wire(history, amendment(), frame(27), frame(28), u32(257)), "limits.exceeded"],
      ["short field", current.subarray(0, -1), "invalid-wire"],
      ["trailing data", Buffer.concat([current, u32(0)]), "invalid-wire"],
    ],
  };
}

// Independent framing for the signed prefix, replacement and competing view.
export function viewFixture(): {
  pin: string;
  election: string;
  old: Buffer;
  later: Buffer;
  fork: Buffer;
  oldRoot: string;
  laterRoot: string;
  forkRoot: string;
} {
  const lines = readFileSync("tests/fixtures/views.txt", "utf8").trim().split(/\r?\n/);
  assert.equal(lines.length, 35);
  const raw = (i: number) => Buffer.from(item(lines, i), "base64");
  const frame = (i: number) => Buffer.concat([u32(raw(i).length), raw(i)]);
  const initial = [9, 10, 11, 12, 13, 14, 15, 16];
  const packet = (
    entries: number[],
    credential: number,
    note: number,
    header: number,
    part: number,
  ) =>
    Buffer.concat([
      ...[entries.length - 1, entries.length, 6, 0, 0, 1].map(u32),
      ...[0, 3, 4, credential, note, 7, header, ...entries, 19, 20, 21, 22, 23, 24, part].map(
        frame,
      ),
    ]);
  const history = Buffer.concat([
    Buffer.from("SVH1"),
    u32(1),
    u32(1),
    u32(8),
    ...[26, 5, 27, 28].map(frame),
    u32(1),
    frame(29),
  ]);
  const root = (note: number) =>
    Buffer.from(item(raw(note).toString("utf8").split("\n"), 2), "base64").toString("hex");
  return {
    pin: raw(1).toString("hex"),
    election: raw(2).toString("hex"),
    old: packet(initial, 28, 30, 27, 29),
    later: Buffer.concat([packet([...initial, 17, 18], 5, 6, 8, 25), history]),
    fork: Buffer.concat([packet([...initial, 17, 32], 5, 31, 33, 34), history]),
    oldRoot: root(30),
    laterRoot: root(6),
    forkRoot: root(31),
  };
}
