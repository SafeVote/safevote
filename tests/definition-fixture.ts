// Shared public SVD1 and single-ballot test frames. Only the Lean verifier
// decides whether a signed record is acceptable.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decode } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";
import { item } from "./helpers.ts";

export const definitionLines = (path: string): Buffer[] =>
  parseDefinitionLines(readFileSync(path, "utf8"));
export const parseDefinitionLines = (text: string): Buffer[] =>
  text
    .trim()
    .split(/\r?\n/)
    .map((line) => Buffer.from(line, "base64"));
const hex = (data: Uint8Array) => Buffer.from(data).toString("hex");
const word = (n: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
};

export interface DefinitionView {
  locked: Buffer;
  head: Buffer;
  lock: Buffer;
  note: Buffer;
  prior: Buffer[];
  entries: Buffer[];
  ceremony: Buffer[];
  changes: [Buffer, Buffer][];
}
export function frameDefinition(v: DefinitionView): Buffer {
  const values = [
    v.locked,
    v.head,
    v.lock,
    v.note,
    ...v.prior,
    ...v.entries,
    ...v.ceremony,
    ...v.changes.flat(),
  ];
  return Buffer.concat([
    Buffer.from("SVD1"),
    ...[v.prior, v.entries, v.ceremony, v.changes].map((part) => word(part.length)),
    ...values.flatMap((value) => [word(value.length), value]),
  ]);
}

export function definitionFixture(
  fields: Buffer[] = definitionLines("tests/fixtures/definition-amend.txt"),
): {
  pin: string;
  election: string;
  valid: Buffer;
  stale: Buffer;
  recorded: Buffer;
  staleBallot: Buffer;
  wrongPart: Buffer;
  tracker: string;
  root: string;
  index: number;
  view: DefinitionView;
  raw: (index: number) => Buffer;
  ballotFrame: (
    history: Buffer,
    header: Buffer,
    part: Buffer,
    index?: number,
    siblings?: Buffer[],
  ) => Buffer;
} {
  // The original checked-in election predates the optional history checks.
  assert(
    fields.length === 56 || fields.length === 67 || fields.length === 70 || fields.length === 77,
  );
  const raw = (index: number) => item(fields, index);
  const prefix = fields.slice(24, 31);
  const view: DefinitionView = {
    locked: raw(0),
    head: raw(22),
    lock: raw(23),
    note: raw(45),
    prior: [],
    entries: [...prefix, raw(5), raw(7), raw(37)],
    ceremony: fields.slice(31, 37),
    changes: [
      [raw(6), raw(3)],
      [raw(8), raw(4)],
    ],
  };
  const valid = frameDefinition(view);
  const stale = frameDefinition({
    ...view,
    note: raw(46),
    entries: [...prefix, raw(5), raw(7), raw(40)],
  });
  // The selected header is the last entry. Use its committed tracker and
  // derive the root directly from the complete list of canonical entries.
  const entry = decode({ depth: 16, size: 65536 }, raw(37));
  assert(entry.ok && Array.isArray(entry.value));
  const tracker: unknown = entry.value[3];
  assert(tracker instanceof Uint8Array && tracker.length === 32);
  function ballotFrame(
    history: Buffer,
    header: Buffer,
    part: Buffer,
    index = 0,
    siblings: Buffer[] = [],
  ) {
    return Buffer.concat([
      word(history.length),
      history,
      word(index),
      word(siblings.length),
      word(1),
      ...[raw(44), raw(43), header, ...siblings, part].flatMap((b) => [word(b.length), b]),
    ]);
  }

  return {
    pin: hex(raw(1)),
    election: hex(raw(2)),
    valid,
    stale,
    recorded: ballotFrame(valid, raw(38), raw(39)),
    staleBallot: ballotFrame(stale, raw(41), raw(42)),
    wrongPart: ballotFrame(valid, raw(38), raw(42)),
    tracker: hex(tracker),
    root: hex(treeHash(view.entries)),
    index: view.entries.length - 1,
    view,
    raw,
    ballotFrame,
  };
}
