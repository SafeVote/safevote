// Independent SVT1 framing for the signed public fixture. The host passes
// the mode and both pins separately. No verifier or tally logic lives here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { item } from "./helpers.ts";

function word(n: number): Buffer {
  const result = Buffer.alloc(4);
  result.writeUInt32BE(n);
  return result;
}

// Both generated elections share the same three registrations, amendment
// position and ballot order. The additional West parts follow city.
export function frameElection(
  raw: (index: number) => Buffer,
  {
    canvass,
    checkpoint,
    end,
    bodies,
    counts,
    first = [],
    second = [],
  }: {
    canvass: number;
    checkpoint: number;
    end: number[];
    bodies: number[];
    counts: number[];
    first?: number[];
    second?: number[];
  },
): Buffer {
  const frame = (index: number) => {
    const bytes = raw(index);
    return Buffer.concat([word(bytes.length), bytes]);
  };
  const entries = Array.from({ length: 11 }, (_, i) => i + 9);
  const ceremony = [20, 21, 22, 23, 24, 25];
  const roll = [4, 29, 31, 32, 33, 34]; // three leaf/credential pairs
  const prefix = [...entries, ...end];
  return Buffer.concat([
    Buffer.from("SVT1"),
    ...[
      prefix.length,
      ceremony.length,
      roll.length / 2,
      1,
      3,
      bodies.length,
      counts.length / 2,
    ].map(word),
    ...[0, canvass, 7, 3, checkpoint].map(frame),
    ...prefix.map(frame),
    ...ceremony.map(frame),
    ...roll.map(frame),
    word(8),
    frame(27),
    frame(5), // indexed replacement
    frame(28),
    frame(29),
    word(1 + first.length),
    frame(30),
    ...first.map(frame), // West revision 1
    frame(35),
    frame(34),
    word(1),
    frame(36), // East revision 1
    frame(8),
    frame(5),
    word(1 + second.length),
    frame(26),
    ...second.map(frame), // West revision 2
    ...bodies.map(frame),
    ...counts.map(frame),
  ]);
}

export function tallyFixture(): {
  pin: string;
  election: string;
  valid: Buffer;
  empty: Buffer;
  wrongTotal: Buffer;
  wrongRoot: Buffer;
  repeated: Buffer;
  cases: [number, Buffer][];
  refusals: [string, Buffer, string][];
} {
  const fields = readFileSync("tests/fixtures/tally.txt", "utf8").trim().split(/\r?\n/);
  assert.equal(fields.length, 143);
  const raw = (index: number) => Buffer.from(item(fields, index), "base64");
  const packet = (checkpoint: number) => {
    const empty = checkpoint === 140;
    const end = empty ? [38, 41, 136, 138] : [38, 96];
    const bodies = empty ? [43, 46, 137, 139] : [43, 97];
    const counts = checkpoint === 123 ? [103, 104, 124, 125] : [checkpoint + 1, checkpoint + 2];
    return frameElection(raw, { canvass: empty ? 135 : 95, checkpoint, end, bodies, counts });
  };
  const indices = [102, 105, 108, 111, 114, 117, 120, 123, 126, 129, 132, 140];
  const cases: [number, Buffer][] = indices.map((i) => [i, packet(i)]);
  const lookup = new Map(cases);
  const get = (index: number) => {
    const evidence = lookup.get(index);
    assert(evidence);
    return evidence;
  };
  const valid = get(102);
  // Empty frames isolate the outer parser. No signed payload is needed to
  // reject bad counts or attachment indices before the verifier starts.
  const stub = (entryCount: number, changes: number, ballots: number, ...tail: Buffer[]) =>
    Buffer.concat([
      Buffer.from("SVT1"),
      ...[entryCount, 0, 0, changes, ballots, 0, 0].map(word),
      Buffer.alloc(4 * (5 + entryCount)),
      ...tail,
    ]);
  const fullBallot = Buffer.concat([word(0), word(0), word(256), Buffer.alloc(4 * 256)]);
  const change = (offset: number, value: number) => {
    const bytes = Buffer.from(valid);
    bytes.writeUInt32BE(value, offset);
    return bytes;
  };
  return {
    pin: raw(1).toString("hex"),
    election: raw(2).toString("hex"),
    valid,
    cases,
    empty: get(140),
    wrongTotal: get(105),
    wrongRoot: get(111),
    repeated: get(123),
    refusals: [
      ["unknown framing", change(0, 0x53565432), "invalid-wire"],
      ["short header", valid.subarray(0, 31), "invalid-wire"],
      ["short body", valid.subarray(0, -1), "invalid-wire"],
      ["trailing byte", Buffer.concat([valid, Buffer.alloc(1)]), "invalid-wire"],
      ["roll count", change(12, 65), "limits.exceeded"],
      ["suffix count", change(28, 257), "limits.exceeded"],
      ["definition length", change(32, 0xffffffff), "limits.exceeded"],
      [
        "prefix budget",
        Buffer.concat([stub(0, 0, 0).subarray(0, 44), word(4194305)]),
        "limits.exceeded",
      ],
      ["out-of-range change", stub(1, 1, 0, word(1), word(0), word(0)), "encoding.shape"],
      ["duplicate change", stub(2, 2, 0, Buffer.alloc(24)), "encoding.shape"],
      ["part count", stub(0, 0, 1, word(0), word(0), word(257)), "limits.exceeded"],
      [
        "total parts",
        stub(0, 0, 17, ...Array.from({ length: 16 }, () => fullBallot), word(0), word(0), word(1)),
        "limits.exceeded",
      ],
    ],
  };
}
