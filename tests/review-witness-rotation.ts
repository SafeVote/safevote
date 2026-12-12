// Witness keys belong to the locked definition. Rehearse replacing a witness key
// between separately pinned elections, keeping the delivery sources fixed.
import assert from "node:assert/strict";
import { fieldsOf, item, itemsOf } from "./helpers.ts";
import type { Acquisition } from "./review-acquisition.ts";
import { digest } from "./review-fixture.ts";
import { decode } from "./reference/cbor.ts";
import { printNote, readNote, type NoteLine } from "./reference/log.ts";
import { tallyFixture } from "./tally-fixture.ts";

type Election = Pick<Acquisition["f"], "pin" | "election" | "valid">;

// Authenticate the full witness public key via the reviewer's definition pin.
// A checkpoint's four-byte key ID is only a lookup hint.
function witnessFingerprint(election: Election, name: string): string {
  const packet = election.valid;
  const definition = packet.subarray(36, 36 + packet.readUInt32BE(32));
  assert.equal(digest(definition).toString("hex"), election.pin);
  const parsed = decode({ depth: 16, size: definition.length }, definition);
  assert(parsed.ok);
  const authorities = itemsOf(itemsOf(parsed.value)[10]);
  const [roster] = itemsOf(authorities[3]);
  const member = itemsOf(roster)
    .map(itemsOf)
    .find((row) => row[0] === name);
  assert(member);
  const [algorithm, key] = itemsOf(member[1]);
  assert.equal(algorithm, "mldsa65-p384");
  assert(key instanceof Uint8Array);
  return digest(key).toString("hex");
}

// SVT1 starts with seven counts and five length-framed blobs. Change only the
// final checkpoint frame. The tested packet retains its original definition and lock.
function checkpoint(packet: Buffer) {
  let pos = 32;
  for (let i = 0; i < 4; i++) pos += 4 + packet.readUInt32BE(pos);
  const end = pos + 4 + packet.readUInt32BE(pos);
  const note = readNote(packet.subarray(pos + 4, end));
  function withLines(lines: NoteLine[]) {
    const changed = printNote({ text: note.text, lines });
    const length = Buffer.alloc(4);
    length.writeUInt32BE(changed.length);
    return Buffer.concat([packet.subarray(0, pos), length, changed, packet.subarray(end)]);
  }
  return { note, withLines };
}

function review(h: Acquisition, election: Election, left: Buffer, right: Buffer) {
  const request = h.request(undefined, election);
  const replies = [h.deliver(0, request, left), h.deliver(1, request, right)] as const;
  return h.assess(request, ...replies);
}

function accepted(
  h: Acquisition,
  election: Election,
  left: Buffer,
  right: Buffer,
  threshold: number,
  leftIndices: number[],
  rightIndices: number[],
) {
  const result = review(h, election, left, right);
  assert.equal(result.status, "assessed");
  assert.equal(result.report["satisfied"], true);
  const sides = fieldsOf(result.report["assessment"]);
  for (const [side, indices] of [
    ["left", leftIndices],
    ["right", rightIndices],
  ] as const) {
    const assessed = fieldsOf(sides[side]);
    assert.equal(assessed["threshold"], threshold);
    assert.deepEqual(assessed["inWindow"], indices);
    assert.equal(assessed["quorum"], true);
  }
}

export function witnessRotation(h: Acquisition): void {
  // These two pins were fixed before either source received a challenge. Both
  // definition hashes cover the witness roster as well as the rest of the rules.
  const previous = tallyFixture();
  assert.equal(previous.pin, "01f4b6ca07c76ce93f074aa15e42d68927f486e846af4ed5aa9c3322c8a4b7a4");
  assert.equal(h.f.pin, "71ce753588a1136d3d048358706e0f8eb179bd2ec52f3f5a64c0ac3965074ec2");
  assert.equal(
    digest(previous.valid).toString("hex"),
    "10c047b7b47a85436fb3af9dceec35a815172cb0618f4bdab8b0acee8cc492c5",
  );
  assert.notEqual(previous.election, h.f.election);
  accepted(h, previous, previous.valid, previous.valid, 1, [0], [0]);
  accepted(h, h.f, h.f.valid, h.f.renewed, 2, [0, 1], [1, 2]);

  const retired = item(checkpoint(previous.valid).note.lines, 1);
  const active = checkpoint(h.f.valid);
  const [intake, successor, south] = active.note.lines;
  assert(intake && successor && south);
  assert.equal(retired.name, "witness.example/review");
  assert.equal(retired.name, successor.name);
  assert.equal(
    witnessFingerprint(previous, retired.name),
    "f8adcd47ce3e1912219fef9a733427e895bae707677eb4b314206145c24df03c",
  );
  assert.equal(
    witnessFingerprint(h.f, successor.name),
    "ef2672446d00ddd84dda93aae99d41c43a68e4cd19f17c2a1170e69cf0877e2c",
  );
  assert.equal(Buffer.from(retired.id).toString("hex"), "fa89dae6");
  assert.equal(Buffer.from(successor.id).toString("hex"), "83211995");
  // A line from the old checkpoint is unknown in this election. It can be
  // carried as an extra but never supplies the missing member of this quorum.
  const extra = active.withLines([intake, successor, south, retired]);
  accepted(h, h.f, extra, extra, 2, [0, 1], [0, 1]);
  const short = active.withLines([intake, retired, south]);
  const relabeled = active.withLines([intake, { ...retired, id: successor.id }, south]);
  for (const side of [0, 1] as const) {
    for (const [bad, reason] of [
      [short, "log.cosignature"],
      [relabeled, "log.signature"],
      [previous.valid, "row.body-digest"],
    ] as const) {
      const packets: [Buffer, Buffer] = [h.f.valid, h.f.valid];
      packets[side] = bad;
      assert.deepEqual(review(h, h.f, ...packets), { status: "refused", reason });
    }
  }
  console.log(
    "Both witness rosters passed under their own election pins; neither source could replace the active quorum or election.",
  );
}
