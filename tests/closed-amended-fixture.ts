// SVC1 is a public SVA1 record plus lifecycle bodies in exact log order.
// The signed alternates are separate histories with their own witnessed roots.
import assert from "node:assert/strict";
import { amendedFixture, frameAdmissions, type AdmissionsView } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";

function word(n: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}

export function frameAmendedCanvass(view: AdmissionsView, bodies: Buffer[]): Buffer {
  const packet = frameAdmissions(view);
  return Buffer.concat([
    Buffer.from("SVC1"),
    word(bodies.length),
    ...[packet, ...bodies].flatMap((b) => [word(b.length), b]),
  ]);
}

export function closedAmendedFixture(): {
  pin: string;
  election: string;
  valid: Buffer;
  accepted: Buffer;
  rejected: Buffer;
  wrongVoting: Buffer;
  wrongCanvass: Buffer;
  late: Buffer;
  wrongTarget: Buffer;
  view: AdmissionsView;
  bodies: Buffer[];
  acceptedEntries: Buffer[];
  rejectedEntries: Buffer[];
} {
  const fields = definitionLines("tests/fixtures/amended-close.txt");
  assert(fields.length === 99 || fields.length === 123);
  const raw = (i: number) => item(fields, i);
  const base = amendedFixture(fields.slice(0, 64));
  const { rules } = base.view;
  // W2 is always the last submitted header. Only the late case places it
  // after the voting close, with both fingerprints signed in that order.
  const history = (
    note: number,
    voting: number,
    decision: number,
    canvass: number,
    late = false,
  ) => {
    const entries = late
      ? [...rules.entries.slice(0, -1), raw(voting), raw(21)]
      : [...rules.entries, raw(voting)];
    entries.push(raw(decision), raw(canvass));
    const view = { ...base.view, rules: { ...rules, note: raw(note), entries } };
    const bodies = [raw(voting + 1), raw(decision + 1), raw(canvass + 1)];
    return { packet: frameAmendedCanvass(view, bodies), view, bodies };
  };
  const original = history(64, 65, 67, 69);
  const accepted = history(89, 65, 90, 92);
  const rejected = history(94, 65, 95, 97);
  return {
    pin: base.pin,
    election: base.election,
    valid: original.packet,
    accepted: accepted.packet,
    rejected: rejected.packet,
    wrongCanvass: history(71, 65, 67, 72).packet,
    wrongVoting: history(74, 75, 67, 77).packet,
    late: history(79, 80, 67, 82, true).packet,
    wrongTarget: history(84, 65, 85, 87).packet,
    view: original.view,
    bodies: original.bodies,
    acceptedEntries: accepted.view.rules.entries,
    rejectedEntries: rejected.view.rules.entries,
  };
}
