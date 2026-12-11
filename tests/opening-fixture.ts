// Regenerate the 29 public fields with node tests/generate-views.ts --witnessed-opening.
// Each prefix has a separate witnessed note over its own entries.
import assert from "node:assert/strict";
import { frameAdmissions } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { treeHash } from "./reference/log.ts";

function word(n: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}

export function opening(admissions: Buffer, bodies: Buffer[]): Buffer {
  const frame = (bytes: Buffer) => [word(bytes.length), bytes];
  return Buffer.concat([
    Buffer.from("SVO1"),
    word(bodies.length),
    ...frame(admissions),
    ...bodies.flatMap(frame),
  ]);
}

export function openingFixture(
  fields: Buffer[] = definitionLines("tests/fixtures/witnessed-opening.txt"),
): {
  pin: Buffer;
  code: Buffer;
  admissions: Buffer;
  full: Buffer;
  empty: Buffer;
  partial: Buffer;
  fullRoot: string;
  emptyRoot: string;
  partialRoot: string;
  missing: Buffer;
  extra: Buffer;
  swapped: Buffer;
  wrongNote: Buffer;
} {
  assert.equal(fields.length, 29);
  const raw = (i: number) => item(fields, i);
  const entries = fields.slice(8, 18);
  const root = (n: number) => Buffer.from(treeHash(entries.slice(0, n))).toString("hex");
  const history = (n: number, note: Buffer) =>
    frameAdmissions({
      rules: {
        locked: raw(0),
        head: raw(3),
        lock: raw(7),
        note,
        prior: [],
        entries: entries.slice(0, n),
        ceremony: fields.slice(18, 24),
        changes: [],
      },
      leaves: [[raw(4), raw(5)]],
      replacements: [],
      ballots: [],
    });
  const admissions = history(10, raw(6));
  const bodies = fields.slice(24, 27);
  return {
    pin: raw(1),
    code: raw(2),
    admissions,
    full: opening(admissions, bodies),
    empty: opening(history(7, raw(27)), []),
    partial: opening(history(8, raw(28)), [raw(24)]),
    fullRoot: root(10),
    emptyRoot: root(7),
    partialRoot: root(8),
    missing: opening(admissions, bodies.slice(0, 2)),
    extra: opening(admissions, [...bodies, raw(26)]),
    swapped: opening(admissions, bodies.toReversed()),
    wrongNote: opening(history(10, raw(28)), bodies),
  };
}
