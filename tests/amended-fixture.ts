// Independent SVA1 framing of synthetic signed public records. Lean decides
// admission and whether an earlier ballot part survives later rule changes.
import assert from "node:assert/strict";
import { definitionLines, frameDefinition, type DefinitionView } from "./definition-fixture.ts";
import { item } from "./helpers.ts";

export interface AdmissionsView {
  rules: DefinitionView;
  leaves: [Buffer, Buffer][];
  replacements: [number, Buffer, Buffer][];
  ballots: [Buffer, Buffer, Buffer[]][];
}

function word(n: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}
const frame = (bytes: Buffer) => Buffer.concat([word(bytes.length), bytes]);

export function frameAdmissions(v: AdmissionsView): Buffer {
  return Buffer.concat([
    Buffer.from("SVA1"),
    word(v.leaves.length),
    word(v.replacements.length),
    word(v.ballots.length),
    frame(frameDefinition(v.rules)),
    ...v.leaves.flatMap((pair) => pair.map(frame)),
    ...v.replacements.flatMap(([position, body, key]) => [word(position), frame(body), frame(key)]),
    ...v.ballots.flatMap(([header, key, parts]) => [
      frame(header),
      frame(key),
      word(parts.length),
      ...parts.map(frame),
    ]),
  ]);
}

export function amendedFixture(
  fields: Buffer[] = definitionLines("tests/fixtures/amended-audit.txt"),
): {
  pin: string;
  election: string;
  valid: Buffer;
  prefixes: Buffer[];
  stale: Buffer;
  retired: Buffer;
  skipped: Buffer;
  wrongRoll: Buffer;
  early: Buffer;
  view: AdmissionsView;
} {
  assert.equal(fields.length, 64);
  const raw = (i: number) => item(fields, i);
  const rules: DefinitionView = {
    locked: raw(0),
    head: raw(3),
    lock: raw(7),
    note: raw(6),
    prior: [],
    entries: fields.slice(9, 22),
    ceremony: fields.slice(22, 28),
    changes: [
      [raw(39), raw(40)],
      [raw(41), raw(42)],
    ],
  };
  const view: AdmissionsView = {
    rules,
    leaves: [
      [raw(4), raw(31)],
      [raw(33), raw(34)],
      [raw(35), raw(36)],
    ],
    replacements: [[11, raw(29), raw(5)]],
    ballots: [
      [raw(30), raw(31), [raw(32)]],
      [raw(37), raw(36), [raw(38)]],
      [raw(8), raw(5), [raw(28)]],
    ],
  };
  // Each cut has its own real checkpoint and only the evidence it covers.
  const prefix = (
    size: number,
    note: number,
    changes: number,
    replacements: number,
    ballots: number,
  ) =>
    frameAdmissions({
      ...view,
      rules: {
        ...rules,
        entries: rules.entries.slice(0, size),
        note: raw(note),
        changes: rules.changes.slice(0, changes),
      },
      replacements: view.replacements.slice(0, replacements),
      ballots: view.ballots.slice(0, ballots),
    });
  const alternate = (base: number, key: number) =>
    frameAdmissions({
      ...view,
      rules: { ...rules, entries: rules.entries.with(12, raw(base)), note: raw(base + 3) },
      ballots: view.ballots.with(2, [raw(base + 1), raw(key), [raw(base + 2)]]),
    });
  return {
    pin: raw(1).toString("hex"),
    election: raw(2).toString("hex"),
    valid: frameAdmissions(view),
    prefixes: [
      prefix(8, 43, 0, 0, 1),
      prefix(9, 44, 1, 0, 1),
      prefix(10, 45, 1, 0, 2),
      prefix(11, 46, 2, 0, 2),
      prefix(12, 47, 2, 1, 2),
    ],
    stale: alternate(48, 5),
    retired: alternate(52, 31),
    skipped: alternate(56, 5),
    wrongRoll: frameAdmissions({
      ...view,
      rules: { ...rules, entries: rules.entries.with(11, raw(60)), note: raw(62) },
      replacements: [[11, raw(61), raw(5)]],
    }),
    early: frameAdmissions({
      ...view,
      rules: {
        ...rules,
        entries: [...rules.entries.slice(0, 11), raw(21), raw(20)],
        note: raw(63),
      },
      replacements: [[12, raw(29), raw(5)]],
    }),
    view,
  };
}
