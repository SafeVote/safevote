// Test-only SVX1 envelopes. Each count follows a separately witnessed SVC1.
// The numeric indices refer to the layout in generate-views.ts --amended-tally.
import assert from "node:assert/strict";
import { closedAmendedFixture, frameAmendedCanvass } from "./closed-amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { decode } from "./reference/cbor.ts";
import { item } from "./helpers.ts";

function word(n: number): Buffer {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
}

export function frameAmendedTally(
  canvass: Buffer,
  note: Buffer,
  counts: [Buffer, Buffer][],
): Buffer {
  return Buffer.concat([
    Buffer.from("SVX1"),
    word(counts.length),
    ...[canvass, note, ...counts.flat()].flatMap((b) => [word(b.length), b]),
  ]);
}

export function amendedTallyFixture(): {
  pin: string;
  election: string;
  valid: Buffer;
  accepted: Buffer;
  empty: Buffer;
  wrongTotal: Buffer;
  extraPart: Buffer;
  substituted: Buffer;
  wrongFingerprint: Buffer;
  staleShares: Buffer;
  entries: Buffer[];
  acceptedEntries: Buffer[];
  emptyEntries: Buffer[];
  missingClose: Buffer;
  missingCloseWrongTotal: Buffer;
  wrongNote: Buffer;
  wrongBody: Buffer;
} {
  const fields = definitionLines("tests/fixtures/amended-close.txt");
  assert.equal(fields.length, 123);
  const raw = (i: number) => item(fields, i);
  const base = closedAmendedFixture();
  const missingClose = frameAmendedCanvass(base.view, base.bodies.slice(0, -1));
  const packet = (i: number, canvass = base.valid) =>
    frameAmendedTally(canvass, raw(i), [[raw(i + 1), raw(i + 2)]]);
  return {
    pin: base.pin,
    election: base.election,
    valid: packet(99),
    accepted: packet(117, base.accepted),
    empty: packet(111, base.rejected),
    wrongTotal: packet(102),
    missingClose: packet(99, missingClose),
    missingCloseWrongTotal: packet(102, missingClose),
    extraPart: packet(105),
    substituted: packet(108),
    wrongFingerprint: packet(114),
    staleShares: packet(120, base.accepted),
    entries: [...base.view.rules.entries, raw(100)],
    acceptedEntries: [...base.acceptedEntries, raw(118)],
    emptyEntries: [...base.rejectedEntries, raw(112)],
    wrongNote: frameAmendedTally(base.valid, raw(102), [[raw(100), raw(101)]]),
    wrongBody: frameAmendedTally(base.valid, raw(99), [[raw(100), raw(104)]]),
  };
}

/** Public tracker in the fixture's signed log entry, independent of the verifier's report. */
export function amendedTicket(
  f: ReturnType<typeof amendedTallyFixture>,
  position: 9 | 12,
): { pin: string; code: string; tracker: string; revision: number } {
  const decoded = decode({ depth: 16, size: 65536 }, item(f.entries, position));
  assert(decoded.ok && Array.isArray(decoded.value));
  const tracker: unknown = decoded.value[3];
  assert(tracker instanceof Uint8Array && tracker.length === 32);
  return {
    pin: f.pin,
    code: f.election,
    tracker: Buffer.from(tracker).toString("hex"),
    revision: position === 12 ? 2 : 1,
  };
}
