// Compare the public bytes retained at each observation. The verifier authenticates
// the signatures and applies the election rules separately on these same packets.
import assert from "node:assert/strict";
import { decode, type Value } from "./reference/cbor.ts";
import { readCheckpoint, readNote, sha256, treeHash } from "./reference/log.ts";
import { item } from "./helpers.ts";

function reader(raw: Buffer, magic: string) {
  assert.equal(raw.toString("ascii", 0, 4), magic);
  let offset = 4;
  const word = () => {
    const n = raw.readUInt32BE(offset);
    offset += 4;
    return n;
  };
  const frame = () => {
    const n = word();
    assert(n <= raw.length - offset);
    offset += n;
    return raw.subarray(offset - n, offset);
  };
  const frames = (n: number) => {
    assert(n <= 256);
    return Array.from({ length: n }, frame);
  };
  return { word, frame, frames, end: () => assert.equal(offset, raw.length) };
}

function fields(raw: Buffer): readonly Value[] {
  const parsed = decode({ size: 65535, depth: 16 }, raw);
  assert(parsed.ok && typeof parsed.value === "object" && !(parsed.value instanceof Uint8Array));
  return parsed.value;
}

function definition(raw: Buffer) {
  const r = reader(raw, "SVD1");
  const [prior, entries, ceremony, changes] = [r.word(), r.word(), r.word(), r.word()];
  assert.equal(prior, 0);
  assert.equal(changes, 0);
  const versions = r.frames(3); // Definition, roll head, lock body.
  const note = r.frame(),
    rows = r.frames(entries),
    bodies = r.frames(ceremony);
  r.end();
  const head = readCheckpoint(readNote(note).text);
  assert.equal(head.size, rows.length);
  assert.deepEqual(head.root, treeHash(rows));
  return { versions, rows, bodies, note };
}

function ballot(r: Pick<ReturnType<typeof reader>, "frame" | "word" | "frames">) {
  const header = r.frame(),
    credential = r.frame(),
    parts = r.frames(r.word());
  assert(parts.length > 0);
  return { header, credential, parts };
}

export function checkpointOf(definitionBytes: Buffer): Buffer {
  return definition(definitionBytes).note;
}

function submission(packet: Buffer) {
  const r = reader(packet, "SVB1");
  const entry = r.frame(),
    cast = ballot(r);
  r.end();
  const [kind, , , id, bodyDigest, projection] = fields(entry);
  assert(kind === "ballot-header" && id instanceof Uint8Array && id.length === 32);
  assert.deepEqual(bodyDigest, sha256(cast.header));
  assert(Array.isArray(projection));
  const handle: unknown = projection[0];
  assert(handle instanceof Uint8Array && handle.length === 32);
  return { entry, cast, id: Buffer.from(id).toString("hex"), handle: Buffer.from(handle) };
}

export function subjectOf(packet: Buffer): string {
  return submission(packet).id;
}

function admissions(raw: Buffer) {
  const r = reader(raw, "SVA1");
  const leaves = r.word(),
    changes = r.word(),
    ballots = r.word();
  assert.equal(leaves, 3);
  assert.equal(changes, 0);
  assert(ballots <= 1);
  const svd = r.frame(),
    roll = Array.from({ length: leaves }, () => r.frames(2));
  const casts = Array.from({ length: ballots }, () => ballot(r));
  r.end();
  return { svd, history: definition(svd), roll, casts };
}

export function checkProgression(files: Readonly<Record<string, Buffer>>): void {
  function file(name: string) {
    const bytes = files[name];
    assert(bytes, name);
    return bytes;
  }
  const locked = admissions(file("locked.sva")),
    admitted = admissions(file("admitted.sva"));
  assert.deepEqual(locked.svd, file("lock.svd"));
  assert.deepEqual(locked.casts, []);
  const svc = reader(file("closed.svc"), "SVC1");
  assert.equal(svc.word(), 2);
  const closed = admissions(svc.frame()),
    closes = svc.frames(2);
  svc.end();
  for (const later of [admitted, closed]) {
    assert.deepEqual(later.history.versions, locked.history.versions);
    assert.deepEqual(later.history.bodies, locked.history.bodies);
    assert.deepEqual(later.roll, locked.roll);
  }
  // The native replay checks the signatures. Pin both signed timestamps
  // independently so that an unrelated valid note cannot move this trial.
  for (const [raw, second] of [
    [file("prelock.note"), 98n],
    [locked.history.note, 99n],
    [admitted.history.note, 150n],
    [closed.history.note, 201n],
  ] as const) {
    const { lines } = readNote(raw);
    assert.equal(lines.length, 2);
    for (const line of lines) assert.equal(Buffer.from(line.signature).readBigUInt64BE(), second);
  }
  const lockedRows = locked.history.rows;
  const prelock = readCheckpoint(readNote(file("prelock.note")).text);
  assert.equal(prelock.size, lockedRows.length - 1);
  const ceremony = lockedRows.slice(0, -1);
  assert.deepEqual(prelock.root, treeHash(ceremony));
  assert(ceremony.every((entry) => String(fields(entry)[0]).startsWith("ceremony-")));
  assert.equal(fields(item(lockedRows, -1))[0], "lock");

  const attempts = ["early", "accepted", "late"].map((name) => {
    const attempt = submission(file(name + ".svb"));
    const registered = locked.roll.find(
      ([leaf]) => leaf && attempt.handle.equals(digestField(fields(leaf), 0)),
    );
    assert(registered);
    assert.deepEqual(item(registered, 1), attempt.cast.credential);
    return attempt;
  });
  assert.equal(new Set(attempts.map((a) => a.handle.toString("hex"))).size, 3);
  const accepted = item(attempts, 1);
  assert.deepEqual(admitted.history.rows, [...lockedRows, accepted.entry]);
  assert.deepEqual(admitted.casts, [accepted.cast]);
  assert.deepEqual(closed.casts, admitted.casts);
  const previous = admitted.history.rows;
  assert.equal(closed.history.rows.length, previous.length + 2);
  assert.deepEqual(closed.history.rows.slice(0, previous.length), previous);
  for (const [i, phase] of ["voting", "canvass"].entries()) {
    const [type, , , , bodyDigest, projection] = fields(
      item(closed.history.rows, previous.length + i),
    );
    assert.equal(type, "close-row");
    assert(Array.isArray(projection) && projection[0] === phase);
    assert.deepEqual(bodyDigest, sha256(item(closes, i)));
  }
  const recorded = new Set(
    closed.history.rows.map((row) => Buffer.from(digestField(fields(row), 3)).toString("hex")),
  );
  for (const index of [0, 2]) assert(!recorded.has(item(attempts, index).id));
}

function digestField(row: readonly Value[], index: number): Uint8Array {
  const value = item(row, index);
  assert(value instanceof Uint8Array && value.length === 32);
  return value;
}
