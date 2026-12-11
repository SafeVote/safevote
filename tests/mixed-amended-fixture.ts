// Public SVX1 envelopes for option reordering and contest restoration.
// Every alternate includes a checkpoint over those exact two count rows.
import assert from "node:assert/strict";
import type { AdmissionsView } from "./amended-fixture.ts";
import { frameAmendedTally } from "./amended-tally-fixture.ts";
import { frameAmendedCanvass } from "./closed-amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";

export function mixedAmendedFixture(
  restored = false,
  fields: Buffer[] = definitionLines(
    restored
      ? "tests/fixtures/restored-amended-tally.txt"
      : "tests/fixtures/mixed-amended-tally.txt",
  ),
): {
  view: AdmissionsView;
  pin: string;
  election: string;
  canvass: Buffer;
  valid: Buffer;
  reversed: Buffer;
  entries: Buffer[];
  reversedEntries: Buffer[];
  refusals: [string, Buffer, string][];
} {
  assert.equal(fields.length, restored ? 66 : 63);
  const raw = (i: number) => item(fields, i);
  const entries = fields.slice(10, 22);
  const changes: [Buffer, Buffer][] = [[raw(32), raw(33)]];
  if (restored) {
    entries.splice(9, 0, raw(63));
    changes.push([raw(64), raw(65)]);
  }
  const view: AdmissionsView = {
    rules: {
      locked: raw(0),
      head: raw(3),
      lock: raw(28),
      note: raw(39),
      entries,
      prior: [],
      ceremony: fields.slice(22, 28),
      changes,
    },
    leaves: [
      [raw(4), raw(5)],
      [raw(6), raw(7)],
      [raw(8), raw(9)],
    ],
    replacements: [],
    ballots: [
      [raw(29), raw(5), [raw(30), raw(31)]],
      [raw(34), raw(9), [raw(35), raw(36)]],
    ],
  };
  const canvass = frameAmendedCanvass(view, [raw(37), raw(38)]);
  const pair = (i: number): [Buffer, Buffer] => [raw(i), raw(i + 1)];
  const packet = (first: number, note: number, second = note + 1) =>
    frameAmendedTally(canvass, raw(note), [pair(first), pair(second)]);
  return {
    view,
    pin: raw(1).toString("hex"),
    election: raw(2).toString("hex"),
    canvass,
    valid: packet(40, 42),
    reversed: packet(51, 53),
    entries: [...entries, raw(40), raw(43)],
    reversedEntries: [...entries, raw(51), raw(54)],
    refusals: [
      ["include the voided city part", packet(40, 45), "tally.group"],
      ["substitute the voided city part at identical turnout", packet(40, 48), "proof.share"],
      ["drop the surviving library part", packet(51, 56), "tally.group"],
      ["read both library contributions from slot zero", packet(51, 59), "proof.share"],
      ["omit the first count from the second fingerprint", packet(40, 62, 51), "log.fingerprint"],
    ],
  };
}
