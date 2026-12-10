// The signed controls have known outcomes independent of either verifier.
// Only the outer SVT1 framing is inspected when making new edits.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { districtsFixture } from "../districts-fixture.ts";
import { rngFor } from "../fuzz/prng.ts";
import { fieldsOf, item, parse, textOf } from "../helpers.ts";
import { decode } from "../reference/cbor.ts";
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
  // A refusal without a preselected reason must still match byte for byte.
  expected: Ballot[] | string;
}

const sample = "examples/sv2/rehearsal/";
const text = (file: string) => readFileSync(sample + file, "utf8").trim();
const tally = tallyFixture();
const districts = districtsFixture();
const controls: Trial[] = [];

function add({ pin, election }: Pins, label: string, bytes: Buffer, expected: Trial["expected"]) {
  controls.push({ pin, election, label, bytes, expected });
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
function ballots(name: string, selected: boolean) {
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

add(tally, "tally", tally.valid, ballots("tally", true));
add(tally, "zero counted", tally.empty, ballots("tally", false));
const selected = ballots("districts", true);
for (const name of ["valid", "reordered", "alternateVoting", "freshWitness"] as const)
  add(districts, "districts " + name, districts[name], selected);
const valid = controls.slice();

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
  const family = (index - controls.length) % 11;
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
  // The five opening frames and all log entries precede nested sections.
  const count = bytes.readUInt32BE(4);
  const offsets = [32];
  for (let i = 0; i < 5 + count; i++) {
    const start = item(offsets, i);
    offsets.push(start + 4 + bytes.readUInt32BE(start));
  }
  const frame = rng.below(5 + count);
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
    default: {
      const from = rng.between(5, 4 + count);
      const to = 5 + ((from - 5 + rng.between(1, count - 1)) % count);
      const original = bytes.subarray(item(offsets, from), item(offsets, from + 1));
      return edit(
        "replace entry " + (to - 5) + " with " + (from - 5),
        Buffer.concat([
          bytes.subarray(0, item(offsets, to)),
          original,
          bytes.subarray(item(offsets, to + 1)),
        ]),
      );
    }
  }
}
