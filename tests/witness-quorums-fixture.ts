// A single SVT1 history. Change only checkpoint signatures, never the log.
import assert from "node:assert/strict";
import { printNote, readNote, type NoteLine } from "./reference/log.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { frameTally } from "./tally-fixture.ts";

export function witnessQuorumsFixture(
  fields: Buffer[] = definitionLines("tests/fixtures/witness-quorums.txt"),
): {
  pin: string;
  election: string;
  valid: Buffer;
  renewed: Buffer;
  old: Buffer;
  future: Buffer;
  oldExtra: Buffer;
  insufficient: Buffer;
  unknown: Buffer;
  unknownOnly: Buffer;
  duplicate: Buffer;
  invalidExtra: Buffer;
} {
  assert.equal(fields.length, 36);
  const raw = (i: number) => item(fields, i);
  const packet = (canvass: Uint8Array, checkpoint: Uint8Array) =>
    frameTally({
      definition: raw(2),
      lock: raw(3),
      head: raw(4),
      canvass,
      checkpoint,
      entries: fields.slice(5, 15),
      ceremony: fields.slice(15, 21),
      roll: [[raw(21), raw(22)]],
      changes: [],
      ballots: [[raw(23), raw(22), [raw(24)]]],
      bodies: [raw(25), raw(26)],
      counts: [[raw(27), raw(28)]],
    });
  const withLines = (base: number, lines: readonly NoteLine[]) => {
    const note = readNote(raw(base));
    return printNote({ text: note.text, lines: [item(note.lines, 0), ...lines] });
  };
  const lines = (i: number) => readNote(raw(i)).lines;
  const first = item(lines(30), 1);
  const second = item(lines(30), 2);
  const third = item(lines(32), 1);
  const old = item(lines(33), 0);
  const future = item(lines(34), 0);
  const unknown = item(lines(35), 0);
  const corrupt = Buffer.from(third.signature);
  corrupt[8] = corrupt.readUInt8(8) ^ 1;
  const final = (...witnesses: NoteLine[]) => packet(raw(29), withLines(30, witnesses));
  return {
    pin: raw(0).toString("hex"),
    election: raw(1).toString("hex"),
    valid: packet(raw(29), raw(30)),
    renewed: packet(withLines(29, lines(31)), withLines(30, lines(32))),
    old: final(old, second),
    future: final(future, second),
    oldExtra: final(old, second, third),
    insufficient: final(first),
    unknown: final(first, second, unknown),
    unknownOnly: final(first, unknown),
    duplicate: final(first, second, first),
    invalidExtra: final(first, second, { ...third, signature: corrupt }),
  };
}
