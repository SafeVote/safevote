// Reframe the fixed three-ballot SVT1 as its pre-close SVA1, retaining all
// original admission evidence. Only the witness note is newly issued.
import assert from "node:assert/strict";
import { frameAdmissions, type AdmissionsView } from "./amended-fixture.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { printCheckpoint, readCheckpoint, readNote, treeHash } from "./reference/log.ts";

export function openRowFields(raw: Buffer): readonly Value[] {
  const decoded = decode({ depth: 16, size: raw.length }, raw);
  assert(decoded.ok && typeof decoded.value === "object" && !(decoded.value instanceof Uint8Array));
  return decoded.value;
}

export function precloseNote(entries: Buffer[], witness: (checkpoint: Buffer) => Buffer): Buffer {
  return witness(
    Buffer.from(
      printCheckpoint({
        origin: "log.example/lock",
        size: entries.length,
        root: treeHash(entries),
        extensions: [],
      }),
    ),
  );
}

export function openCloseSource(
  closed: Buffer,
  witness: (checkpoint: Buffer) => Buffer,
): {
  view: AdmissionsView;
  history: Buffer;
  before: Buffer[];
  closes: { entry: Buffer; body: Buffer }[];
  note: Buffer;
} {
  assert.equal(closed.toString("ascii", 0, 4), "SVT1");
  let pos = 4;
  const word = () => {
    const value = closed.readUInt32BE(pos);
    pos += 4;
    return value;
  };
  const frame = () => {
    const n = word();
    assert(n <= closed.length - pos);
    const bytes = closed.subarray(pos, pos + n);
    pos += n;
    return bytes;
  };
  const frames = (n: number) => Array.from({ length: n }, frame);
  // Entries, ceremony records, roll leaves, replacements, ballots, closes, sums.
  assert.deepEqual(Array.from({ length: 7 }, word), [13, 6, 3, 1, 3, 2, 0]);
  const locked = frame(),
    note = frame(),
    lock = frame(),
    head = frame();
  assert.deepEqual(frame(), note);
  const entries = frames(13);
  assert.deepEqual(readCheckpoint(readNote(note).text).root, treeHash(entries));
  const ceremony = frames(6);
  const leaves: AdmissionsView["leaves"] = Array.from({ length: 3 }, () => [frame(), frame()]);
  const replacements: AdmissionsView["replacements"] = [[word(), frame(), frame()]];
  assert.equal(item(replacements, 0)[0], 8);
  const ballots: AdmissionsView["ballots"] = Array.from({ length: 3 }, () => {
    const header = frame(),
      credential = frame();
    assert.equal(word(), 1);
    return [header, credential, [frame()]];
  });
  const before = entries.slice(0, -2);
  const closes = entries.slice(-2).map((entry) => ({ entry, body: frame() }));
  assert.deepEqual(
    closes.map((row) => openRowFields(row.body)[0]),
    ["voting", "canvass"],
  );
  assert.equal(pos, closed.length);
  const view: AdmissionsView = {
    rules: {
      locked,
      note: precloseNote(before, witness),
      lock,
      head,
      entries: before,
      ceremony,
      changes: [],
      prior: [],
    },
    leaves,
    replacements,
    ballots,
  };
  return { view, history: frameAdmissions(view), before, closes, note };
}
