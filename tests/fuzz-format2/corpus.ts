// The signed controls have known outcomes independent of either verifier.
// Traverse only trusted fixtures. Mutated packets go straight to both verifiers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { districtsFixture } from "../districts-fixture.ts";
import { rngFor } from "../fuzz/prng.ts";
import { fieldsOf, item, parse, textOf } from "../helpers.ts";
import { decode } from "../reference/cbor.ts";
import { printNote, readNote } from "../reference/log.ts";
import { tallyFixture } from "../tally-fixture.ts";

interface Pins {
  pin: string;
  election: string;
}
interface Ballot {
  position: number;
  revision: number;
  tracker: string;
  counted: boolean;
}
export interface Trial extends Pins {
  bytes: Buffer;
  label: string;
  scenario?: string;
  // A refusal without a preselected reason must still match byte for byte.
  expected: Ballot[] | string;
}

const sample = "examples/sv2/rehearsal/";
const text = (file: string) => readFileSync(sample + file, "utf8").trim();
const tally = tallyFixture();
const districts = districtsFixture();
const controls: Trial[] = [];

function add({ pin, election }: Pins, label: string, bytes: Buffer, expected: Trial["expected"]) {
  controls.push({
    pin,
    election,
    label,
    bytes,
    expected,
    ...(Array.isArray(expected) && { scenario: label }),
  });
}

const receipts = [1, 2].map((revision) => {
  const receipt = fieldsOf(parse(text("receipt-" + revision + ".json")));
  assert.equal(receipt["revision"], revision);
  return {
    position: revision === 1 ? 7 : 9,
    revision,
    tracker: textOf(receipt["tracker"]),
    counted: revision === 2,
  };
});
add(
  { pin: text("definition.txt"), election: text("election.txt") },
  "library",
  readFileSync(sample + "record.svt"),
  receipts,
);

// Read trackers straight from signed entry fixtures, before the verifier
// selects ballots. The West credential changes between revisions 1 and 2.
function expectedBallots(name: string, selected: boolean) {
  const fields = readFileSync("tests/fixtures/" + name + ".txt", "utf8")
    .trim()
    .split(/\r?\n/);
  return [7, 9, 10].map((position) => {
    const entry = decode(
      { depth: 16, size: 65536 },
      Buffer.from(item(fields, 9 + position), "base64"),
    );
    assert(entry.ok && Array.isArray(entry.value));
    const tracker: unknown = entry.value[3];
    assert(tracker instanceof Uint8Array && tracker.length === 32);
    return {
      position,
      revision: position === 10 ? 2 : 1,
      tracker: Buffer.from(tracker).toString("hex"),
      counted: selected && position !== 7,
    };
  });
}

add(tally, "tally", tally.valid, expectedBallots("tally", true));
add(tally, "zero counted", tally.empty, expectedBallots("tally", false));
const selected = expectedBallots("districts", true);
for (const name of ["valid", "reordered", "alternateVoting", "freshWitness"] as const)
  add(districts, "districts " + name, districts[name], selected);
const valid = controls.slice();

// Offsets point to length words. Follow the seven section counts and each
// ballot's part count, preserving the distinction between entries and bodies.
function layout(bytes: Buffer) {
  let cursor = 32;
  function word() {
    const n = bytes.readUInt32BE(cursor);
    cursor += 4;
    return n;
  }
  function frame() {
    const start = cursor;
    const n = word();
    cursor += n;
    assert(cursor <= bytes.length);
    return start;
  }
  function section<T>(i: number, read: () => T) {
    return Array.from({ length: bytes.readUInt32BE(i) }, read);
  }
  const opening = Array.from({ length: 5 }, frame);
  const prefix = section(4, frame);
  const ceremony = section(8, frame);
  const roll = section(12, () => ({ leaf: frame(), key: frame() }));
  const changes = section(16, () => ({ position: word(), body: frame(), key: frame() }));
  const ballots = section(20, () => ({
    header: frame(),
    key: frame(),
    parts: Array.from({ length: word() }, frame),
  }));
  const lifecycle = section(24, frame);
  const counts = section(28, () => ({ entry: frame(), body: frame() }));
  assert.equal(cursor, bytes.length);
  return { opening, prefix, ceremony, roll, changes, ballots, lifecycle, counts };
}

function payload(bytes: Buffer, offset: number) {
  return bytes.subarray(offset + 4, offset + 4 + bytes.readUInt32BE(offset));
}

function substitute(bytes: Buffer, offset: number, body: Uint8Array) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([
    bytes.subarray(0, offset),
    length,
    body,
    bytes.subarray(offset + 4 + bytes.readUInt32BE(offset)),
  ]);
}

// Root expectations must use the original entries, never edited inputs.
export function signedEntries(scenario: string): Buffer[] {
  const control = valid.find((candidate) => candidate.label === scenario);
  assert(control);
  const { prefix, counts } = layout(control.bytes);
  return [...prefix, ...counts.map(({ entry }) => entry)].map((offset) =>
    Buffer.from(payload(control.bytes, offset)),
  );
}

const reasons = new Map([
  [105, "tally.combine"],
  [108, "proof.share"],
  [111, "proof.share"],
  [114, "tally.quorum"],
  [117, "row.signature"],
  [120, "log.fingerprint"],
  [123, "tally.rows"],
  [126, "tally.quorum"],
  [129, "tally.range"],
  [132, "tally.range"],
]);
for (const [id, bytes] of tally.cases) {
  if (id === 102 || id === 140) continue;
  const reason = reasons.get(id);
  assert(reason);
  add(tally, "signed count " + id, bytes, reason);
}
for (const [label, bytes, reason] of districts.refusals) add(districts, label, bytes, reason);
for (const [label, bytes, reason] of tally.refusals) add(tally, label, bytes, reason);
add(tally, "empty input", Buffer.alloc(0), "invalid-wire");

// These are genuine, well-framed objects in the wrong place. No random
// corruption or re-signing is required to test each signed binding.
{
  const { roll, changes, ballots, lifecycle } = layout(tally.valid);
  const first = item(ballots, 0),
    last = item(ballots, 2);
  const reissue = item(changes, 0);
  const reuse = (label: string, to: number, from: number, reason = "row.body-digest") => {
    const bytes = substitute(tally.valid, to, payload(tally.valid, from));
    assert(!bytes.equals(tally.valid));
    add(tally, label, bytes, reason);
  };
  reuse("nonvoter credential replaced by voter's", item(roll, 1).key, item(roll, 0).key);
  reuse("retired credential in reissue", reissue.key, first.key, "amend.credential");
  reuse("retired credential on final ballot", last.key, first.key);
  reuse("new header on superseded ballot", first.header, last.header);
  reuse("new part on superseded ballot", item(first.parts, 0), item(last.parts, 0), "ballot.part");
  reuse("old part on replacement ballot", item(last.parts, 0), item(first.parts, 0), "ballot.part");
  reuse("voting close for canvass", item(lifecycle, 1), item(lifecycle, 0));
  const { counts, opening } = layout(districts.valid);
  add(
    districts,
    "count body for another contest",
    substitute(
      districts.valid,
      item(counts, 0).body,
      payload(districts.valid, item(counts, 1).body),
    ),
    "row.body-digest",
  );
  add(
    districts,
    "authentic final note for another signed row order",
    substitute(
      districts.valid,
      item(opening, 4),
      payload(districts.reordered, item(layout(districts.reordered).opening, 4)),
    ),
    "log.root",
  );
  add(districts, "packet under foreign election pins", tally.valid, "row.body-digest");
  add(
    { pin: tally.pin, election: districts.election },
    "authentic code for another lock",
    tally.valid,
    "lock.code",
  );
}

export function trial(seed: number, index: number): Trial {
  const control = controls[index];
  if (control) return control;
  const rng = rngFor(seed, "SVT1", index);
  const base = rng.pick(valid);
  const bytes = Buffer.from(base.bytes);
  const flip = (data: Buffer, offset: number) => {
    data[offset] = data.readUInt8(offset) ^ (1 << rng.below(8));
  };
  function edit(label: string, packet = bytes, expected = ""): Trial {
    assert(!packet.equals(base.bytes));
    return { ...base, label: base.label + " / " + label, bytes: packet, expected };
  }
  // One of each edit per cycle. A case never depends on earlier RNG draws.
  const family = (index - controls.length) % 17;
  switch (family) {
    case 0:
      flip(bytes, rng.below(4));
      return edit("magic", bytes, "invalid-wire");
    case 1:
      return edit("short header", bytes.subarray(0, rng.between(1, 31)), "invalid-wire");
    case 2:
      return edit(
        "truncated",
        bytes.subarray(0, rng.between(32, bytes.length - 1)),
        "invalid-wire",
      );
    case 3:
      return edit("suffix", Buffer.concat([bytes, rng.bytes(rng.between(1, 64))]), "invalid-wire");
    case 4:
      bytes.writeUInt32BE(rng.between(257, 0xffffffff), 4 * rng.between(1, 7));
      return edit("oversized count", bytes, "limits.exceeded");
    case 5: {
      const offset = rng.between(32, bytes.length - 1);
      flip(bytes, offset);
      return edit("payload bit at " + offset);
    }
    case 6: {
      const field = rng.pick(["pin", "election"] as const);
      const digest = Buffer.from(base[field], "hex");
      flip(digest, rng.below(32));
      return {
        ...base,
        label: base.label + " / wrong " + field,
        [field]: digest.toString("hex"),
        expected: field === "pin" ? "row.body-digest" : "lock.code",
      };
    }
    case 7:
      return edit(
        "malformed",
        Buffer.concat([Buffer.of(0), rng.bytes(rng.between(3, 1023))]),
        "invalid-wire",
      );
  }
  const { opening, prefix, roll, changes, ballots, lifecycle, counts } = layout(bytes);
  const offsets = [...opening, ...prefix];
  const frame = rng.below(offsets.length);
  const start = item(offsets, frame);
  switch (family) {
    case 8:
      bytes.writeUInt32BE(rng.between(0x1000001, 0xffffffff), start);
      return edit("oversized frame " + frame, bytes, "limits.exceeded");
    case 9:
      return edit(
        "partial frame " + frame,
        bytes.subarray(0, start + rng.between(1, 3)),
        "invalid-wire",
      );
    case 10: {
      const from = rng.below(prefix.length);
      const to = (from + rng.between(1, prefix.length - 1)) % prefix.length;
      return edit(
        "replace entry " + to + " with " + from,
        substitute(bytes, item(prefix, to), payload(bytes, item(prefix, from))),
      );
    }
    case 11: {
      // Truncation exactly at the cap reaches the end-of-input check.
      // One extra declared byte must fail the budget check first.
      const remaining =
        4 * 1024 * 1024 -
        bytes.readUInt32BE(item(opening, 1)) -
        bytes.readUInt32BE(item(opening, 2));
      const [offset, cap] = rng.pick([
        [item(opening, 3), remaining],
        [rng.pick(prefix), 65535],
        [rng.pick(ballots).header, 1048576],
        [rng.pick(counts).body, 16777216],
      ] as const);
      const over = rng.chance(1, 2);
      bytes.writeUInt32BE(cap + Number(over), offset);
      return edit(
        "declared length " + (cap + Number(over)) + " at " + offset,
        bytes.subarray(0, offset + 4),
        over ? "limits.exceeded" : "invalid-wire",
      );
    }
    case 12: {
      const ballot = rng.pick(ballots);
      const [label, offset] = rng.pick([
        ["roll credential", rng.pick(roll).key],
        ["amendment", rng.pick(changes).body],
        ["ballot header", ballot.header],
        ["ballot credential", ballot.key],
        ["close or decision", rng.pick(lifecycle)],
        ["count body", rng.pick(counts).body],
      ] as const);
      const body = payload(bytes, offset);
      flip(body, rng.below(body.length));
      return edit(label + " digest at " + offset, bytes, "row.body-digest");
    }
    case 13: {
      const part = rng.pick(rng.pick(ballots).parts);
      const body = payload(bytes, part);
      flip(body, rng.below(body.length));
      return edit("ballot part digest at " + part, bytes, "ballot.part");
    }
    default: {
      // The two signed notes cover different log sizes. Changing line order
      // or adding an unknown key cannot change either root or any ballot.
      const i = rng.pick([1, 4]);
      const offset = item(opening, i);
      const note = readNote(payload(bytes, offset));
      assert.equal(note.lines.length, 2);
      const intake = item(note.lines, 0),
        witness = item(note.lines, 1);
      const label = i === 1 ? "canvass" : "final";
      const packet = (lines: typeof note.lines) =>
        substitute(bytes, offset, printNote({ text: note.text, lines }));
      if (family === 14) {
        const extra = { name: "outside.example/log", id: intake.id, signature: rng.bytes(64) };
        const reordered = rng.chance(1, 2);
        return {
          ...base,
          label:
            base.label + " / " + label + (reordered ? " reordered signatures" : " unknown signer"),
          bytes: packet(reordered ? [witness, intake] : [extra, ...note.lines]),
        };
      }
      if (family === 15) {
        const signer = rng.below(note.lines.length);
        const line = item(note.lines, signer);
        const signature = Buffer.from(line.signature);
        flip(signature, rng.below(signature.length));
        return edit(
          label + " changed " + line.name,
          packet(note.lines.with(signer, { ...line, signature })),
          "log.signature",
        );
      }
      return rng.chance(1, 2)
        ? edit(label + " duplicated witness", packet([intake, witness, witness]), "log.signature")
        : edit(label + " missing witness", packet([intake]), "log.cosignature");
    }
  }
}
