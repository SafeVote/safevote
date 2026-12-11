// The two-contest fixture retains the exact pre-close witness note and all
// three admitted ballot headers alongside its independently signed final.
import assert from "node:assert/strict";
import { frameAdmissions } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { districtsFixture } from "./districts-fixture.ts";
import { item } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";

export function entryTracker(entry: Buffer): Buffer {
  const decoded = decode({ depth: 16, size: 65536 }, entry);
  assert(decoded.ok && Array.isArray(decoded.value));
  const id: unknown = decoded.value[3];
  assert(id instanceof Uint8Array && id.length === 32);
  return Buffer.from(id);
}

export function disputeDistricts(): {
  pin: string;
  code: string;
  position: number;
  tracker: Buffer;
  revision: number;
  admission: Buffer;
  final: Buffer;
  districts: ReturnType<typeof districtsFixture>;
  note: Buffer;
  oldTracker: Buffer;
  newTracker: Buffer;
} {
  const districts = districtsFixture();
  const fields = definitionLines("tests/fixtures/districts.txt");
  const raw = (index: number) => item(fields, index);
  const admission = frameAdmissions({
    rules: {
      locked: raw(0),
      head: raw(3),
      lock: raw(7),
      note: raw(6),
      prior: [],
      entries: fields.slice(9, 20),
      ceremony: fields.slice(20, 26),
      changes: [],
    },
    leaves: [
      [raw(4), raw(29)],
      [raw(31), raw(32)],
      [raw(33), raw(34)],
    ],
    replacements: [[8, raw(27), raw(5)]],
    ballots: [
      [raw(28), raw(29), [raw(30), raw(42)]],
      [raw(35), raw(34), [raw(36)]],
      [raw(8), raw(5), [raw(26), raw(43)]],
    ],
  });

  const position = 9;
  const tracker = entryTracker(raw(9 + position));
  return {
    pin: districts.pin,
    code: districts.election,
    position,
    tracker,
    revision: 1,
    admission,
    final: districts.valid,
    districts,
    note: raw(6),
    oldTracker: entryTracker(raw(16)),
    newTracker: entryTracker(raw(19)),
  };
}
