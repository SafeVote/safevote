// The signed controls have known outcomes independent of either verifier.
// Only trusted fixtures supply frame offsets and signed expectations.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { districtsFixture } from "../districts-fixture.ts";
import { rngFor } from "../fuzz/prng.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "../helpers.ts";
import { decode } from "../reference/cbor.ts";
import {
  LogError,
  printNote,
  readCheckpoint,
  readNote,
  sha256,
  treeHash,
} from "../reference/log.ts";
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
// More than one demonstrated fault can apply at the same verification step.
// Keep these separate from predictions of a single first diagnostic.
interface Alternatives {
  oneOf: readonly string[];
  profileFirst: string;
}
export interface Trial extends Pins {
  bytes: Buffer;
  label: string;
  scenario?: string;
  // A refusal without a preselected reason must still match byte for byte.
  expected: Ballot[] | string | Alternatives;
  // A local ordering rule tested separately from draft conformance.
  profilePriority?: true;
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
  const lengths: number[] = [];
  function word() {
    const n = bytes.readUInt32BE(cursor);
    cursor += 4;
    return n;
  }
  function frame() {
    const start = cursor;
    lengths.push(start);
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
  return { opening, prefix, ceremony, roll, changes, ballots, lifecycle, counts, lengths };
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

// SVT1 attachments are outside the witnessed entry tree. Omit one whole
// item and correct the section count, leaving the original signed entries,
// closings and both checkpoints intact. These are not truncated packets.
{
  const bytes = tally.valid;
  const { ceremony, roll, changes, ballots, lifecycle, counts } = layout(bytes);
  const omit = (label: string, field: number, start: number, end: number, reason: string) => {
    const packet = Buffer.concat([bytes.subarray(0, start), bytes.subarray(end)]);
    packet.writeUInt32BE(bytes.readUInt32BE(field) - 1, field);
    add(tally, "missing " + label, packet, reason);
  };
  const amendment = item(changes, 0).body - 4; // Include the position word.
  omit("guardian final", 8, item(ceremony, -1), item(roll, 0).leaf, "ceremony.incomplete");
  omit("registration", 12, item(roll, -1).leaf, amendment, "roll.root");
  omit("credential change", 16, amendment, item(ballots, 0).header, "row.missing");
  omit("last ballot", 20, item(ballots, -1).header, item(lifecycle, 0), "row.missing");
  omit("canvass body", 24, item(lifecycle, -1), item(counts, 0).entry, "row.missing");
}

// Chapter 12 checks one canonical CBOR item before the row schema. Keep
// SVT1 framing valid, so its own invalid-wire errors cannot mask these.
{
  const { prefix, opening } = layout(tally.valid);
  const at = item(prefix, 7);
  const raw = payload(tally.valid, at);
  assert.equal(raw[0], 0x86); // Six fields, starting with a 13-byte text string.
  assert.equal(raw[1], 0x6d);
  assert.equal(raw.toString("utf8", 2, 15), "ballot-header");
  const replace = (label: string, entry: Uint8Array, reason: string) =>
    add(tally, "ballot entry / " + label, substitute(tally.valid, at, entry), reason);
  const fields = raw.subarray(1);
  for (const [label, entry, reason] of [
    ["map", Buffer.concat([Buffer.of(0xa3), fields]), "encoding.major-type"],
    [
      "nonminimal array length",
      Buffer.concat([Buffer.of(0x98, 6), fields]),
      "encoding.not-shortest",
    ],
    ["reserved length", Buffer.concat([Buffer.of(0x9c), fields]), "encoding.reserved"],
    [
      "indefinite array",
      Buffer.concat([Buffer.of(0x9f), fields, Buffer.of(0xff)]),
      "encoding.indefinite",
    ],
    [
      "invalid UTF-8",
      Buffer.concat([raw.subarray(0, 2), Buffer.of(0xff), raw.subarray(3)]),
      "encoding.bad-utf8",
    ],
    ["short item", raw.subarray(0, -1), "encoding.truncated"],
    ["trailing item", Buffer.concat([raw, Buffer.of(0)]), "encoding.trailing"],
  ] as const) {
    const oracle = decode({ depth: 16, size: 65535 }, entry);
    assert(!oracle.ok && oracle.code === reason);
    replace(label, entry, reason);
  }
  replace("duplicate ID", payload(tally.valid, item(prefix, 9)), "row.duplicate");
  replace("second lock", payload(tally.valid, item(prefix, 6)), "lock.order");

  // A genuine signature over the other checkpoint is from a declared
  // signer, but binds a different size and root (§7.4). Keep the other
  // line valid to distinguish a failed signature from a missing quorum.
  for (const [which, index, other] of [
    ["canvass", 1, 4],
    ["final", 4, 1],
  ] as const) {
    const offset = item(opening, index);
    const note = readNote(payload(tally.valid, offset));
    const foreign = readNote(payload(tally.valid, item(opening, other)));
    const local = readCheckpoint(note.text);
    const remote = readCheckpoint(foreign.text);
    assert.equal(local.origin, remote.origin);
    assert.notEqual(local.size, remote.size);
    assert.notDeepEqual(local.root, remote.root);
    for (const i of [0, 1]) {
      const line = item(foreign.lines, i);
      assert.equal(line.name, item(note.lines, i).name);
      assert.deepEqual(line.id, item(note.lines, i).id);
      const edited = printNote({ text: note.text, lines: note.lines.with(i, line) });
      add(
        tally,
        which + " / replayed " + line.name,
        substitute(tally.valid, offset, edited),
        "log.signature",
      );
    }
  }
}

// The independent C2SP reader distinguishes a broken note from a changed
// signature. A changed key name or ID can change which lines count, so
// don't predict a signature failure unless the signer is unchanged.
function noteRefusal(original: Buffer, edited: Buffer): string {
  const signed = readNote(original);
  try {
    const note = readNote(edited);
    readCheckpoint(note.text);
    if (!Buffer.from(note.text).equals(signed.text) || note.lines.length !== signed.lines.length)
      return "";
    for (const [i, line] of note.lines.entries()) {
      const prior = item(signed.lines, i);
      if (line.name !== prior.name || !Buffer.from(line.id).equals(prior.id)) return "";
      if (!Buffer.from(line.signature).equals(prior.signature)) return "log.signature";
    }
    return "";
  } catch (error) {
    if (error instanceof LogError && error.code === "log.checkpoint") return error.code;
    throw error;
  }
}

// For a random bit flip, classify the original byte by its containing
// frame. A signed digest binds opaque bodies before their contents are
// interpreted. Leave ambiguous edits without a preselected refusal.
function bitRefusal(original: Buffer, edited: Buffer, offset: number): string {
  const { opening, prefix, ceremony, roll, changes, ballots, lifecycle, counts, lengths } =
    layout(original);
  // Framing precedes all signatures. Use the *original* word boundary:
  // a damaged length may move every subsequent field.
  const wordAt = (start: number) => start <= offset && offset < start + 4;
  const start = lengths.find(wordAt);
  if (start !== undefined) {
    const n = edited.readUInt32BE(start);
    const entry = prefix.includes(start) || counts.some((c) => c.entry === start);
    const large =
      start === opening[0] ||
      start === opening[3] ||
      counts.some((c) => c.body === start) ||
      ballots.some((b) => b.parts.includes(start));
    const limit = entry ? 65535 : large ? 16 * 1024 * 1024 : 1024 * 1024;
    if (n > limit) return "limits.exceeded";
    // Even charging every preceding byte, this cannot exhaust the shared
    // payload budget. Otherwise a budget refusal may precede truncation.
    if (start + 4 + n <= 4 * 1024 * 1024 && start + 4 + n > edited.length) return "invalid-wire";
    return "";
  }
  for (const change of changes)
    if (wordAt(change.body - 4) && edited.readUInt32BE(change.body - 4) >= prefix.length)
      return "encoding.shape";
  const inside = (at: number) => at + 4 <= offset && offset < at + 4 + original.readUInt32BE(at);
  const entry = prefix.find(inside);
  if (entry !== undefined) {
    const decoded = decode({ depth: 16, size: 65535 }, payload(edited, entry));
    if (!decoded.ok) return decoded.code;
  }
  const registration = roll.find((r) => inside(r.leaf));
  if (registration) {
    // §5.1. A change confined to the credential ID or registration
    // commitment preserves every handle, unit, range and token. Check the
    // resulting tree against the original authenticated roll head.
    const limits = { depth: 16, size: 1024 * 1024 };
    const before = decode(limits, payload(original, registration.leaf));
    const after = decode(limits, payload(edited, registration.leaf));
    assert(before.ok);
    if (!after.ok || !Array.isArray(after.value)) return "";
    const fields = itemsOf(after.value);
    const prior = itemsOf(before.value);
    const changedDigest = [1, 5].some((i) => {
      const digest = fields[i];
      return (
        digest instanceof Uint8Array &&
        digest.length === 32 &&
        isDeepStrictEqual(prior.with(i, digest), fields)
      );
    });
    if (!changedDigest) return "";
    const head = decode(limits, payload(original, item(opening, 3)));
    assert(head.ok);
    const root = itemsOf(head.value)[1];
    assert(root instanceof Uint8Array);
    const hashRoll = (packet: Buffer) => treeHash(roll.map((r) => payload(packet, r.leaf)));
    assert(Buffer.from(root).equals(hashRoll(original)));
    assert(!Buffer.from(root).equals(hashRoll(edited)));
    return "roll.root";
  }
  const note = [item(opening, 1), item(opening, 4)].find(inside);
  if (note !== undefined) return noteRefusal(payload(original, note), payload(edited, note));
  if (ballots.some((b) => b.parts.some(inside))) return "ballot.part";
  if (changes.some((c) => inside(c.key))) return "amend.credential";
  const bound = [
    item(opening, 0),
    item(opening, 2),
    ...ceremony,
    ...roll.map((r) => r.key),
    ...changes.map((c) => c.body),
    ...ballots.flatMap((b) => [b.header, b.key]),
    ...lifecycle,
    ...counts.map((c) => c.body),
  ];
  return bound.some(inside) ? "row.body-digest" : "";
}

// Inspect the edited prefix independently of the generator's source index.
// These fixtures have a complete ceremony, a lock and one credential change.
// A replacement attachment points to an absolute position, unlike ballot
// and close bodies. Losing that binding can compete with a duplicate ID.
function copiedEntry(packet: Buffer, to: number): Pick<Trial, "expected" | "profilePriority"> {
  const { opening, prefix, ceremony, changes } = layout(packet);
  const rows = prefix.map((offset) => {
    const decoded = decode({ depth: 16, size: 65535 }, payload(packet, offset));
    assert(decoded.ok);
    const fields = itemsOf(decoded.value);
    const [kind, version, critical, id, digest] = fields;
    assert(fields.length === 6 && version === 1n && critical === 1n);
    assert(id instanceof Uint8Array && id.length === 32);
    assert(digest instanceof Uint8Array && digest.length === 32);
    return { kind: textOf(kind), id: Buffer.from(id).toString("hex"), digest };
  });
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length - 1);
  const row = item(rows, to);
  const lock = ceremony.length;
  if (to === lock || (to > lock && row.kind === "lock")) return { expected: "lock.order" };

  // Compare the *edited* entry types with the independently framed sparse
  // attachment section. An in-range position is not enough: it must still
  // name the amendment, and every amendment needs its own position.
  assert.equal(changes.length, 1);
  const change = item(changes, 0);
  const mismatches = rows.flatMap(({ kind }, i) =>
    (kind === "roll-amend") !== (i === change.position) ? [i] : [],
  );
  if (mismatches.length) {
    assert.deepEqual(mismatches, [to]);
    assert.equal(rows.filter((r) => r.id === row.id).length, 2);
    const oneOf = ["row.duplicate"];
    const digest = sha256(payload(packet, change.body));
    if (row.kind === "roll-amend") {
      // A second entry shares the original digest and ID. The only body
      // still belongs to the other occurrence, leaving this one missing.
      const original = item(rows, change.position);
      assert.equal(original.id, row.id);
      assert(Buffer.from(original.digest).equals(digest) && Buffer.from(row.digest).equals(digest));
      oneOf.push("row.missing");
      // An amendment before the lock also displaces a critical ceremony
      // slot (§7.1, §9.2 and the local wrong-kind checks below).
      if (to < lock) oneOf.push("lock.order", "row.unknown-critical");
    } else {
      // The attachment is now on a non-amendment. The isolated projection
      // control in RollAmendment.lean classifies that shape, without a
      // competing duplicate. A late ceremony also breaks the lock order.
      assert.equal(to, change.position);
      assert(!rows.some((r) => Buffer.from(r.digest).equals(digest)));
      oneOf.push("encoding.shape");
      if (row.kind.startsWith("ceremony-")) oneOf.push("lock.order");
    }
    // Separately pin the local profile, independent of which seed made
    // this edit. Ceremony slots and late ceremonies are checked before
    // the prefix scan. At a given position the repeated ID is checked
    // before the attachment. A mismatch at an earlier position wins.
    const duplicate = rows.findLastIndex((r) => r.id === row.id);
    let profileFirst = row.kind === "roll-amend" ? "row.missing" : "encoding.shape";
    if (to < lock) profileFirst = "row.unknown-critical";
    else if (row.kind.startsWith("ceremony-")) profileFirst = "lock.order";
    else if (duplicate === to) profileFirst = "row.duplicate";
    assert(oneOf.includes(profileFirst));
    return { expected: { oneOf, profileFirst } };
  }

  if (to < lock) {
    // §9.2 fixes the slot type from the signed guardian roster, independent
    // of which entries remain after the edit. Wrong-kind precedence is a
    // profile regression from the commit, share and final binding tests.
    const definition = decode(
      { depth: 16, size: 16 * 1024 * 1024 },
      payload(packet, item(opening, 0)),
    );
    assert(definition.ok);
    const authorities = itemsOf(itemsOf(definition.value)[10]);
    const guardians = itemsOf(itemsOf(authorities[5])[1]).length;
    assert.equal(lock, guardians * (guardians + 1));
    const stage = to < guardians ? "commit" : to < guardians * guardians ? "share" : "final";
    if (row.kind !== "ceremony-" + stage)
      return { expected: "row.unknown-critical", profilePriority: true };
    const body = payload(packet, item(ceremony, to));
    assert(!Buffer.from(row.digest).equals(sha256(body)));
    return { expected: "row.body-digest" };
  }
  // The local lock check rejects a late ceremony before indexing IDs.
  if (row.kind.startsWith("ceremony-")) return { expected: "lock.order", profilePriority: true };
  // §2.4 forbids a repeated ID even across the ballot/decision/close sections.
  assert(["ballot-header", "decision", "close-row"].includes(row.kind));
  return { expected: "row.duplicate" };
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
      return edit("payload bit at " + offset, bytes, bitRefusal(base.bytes, bytes, offset));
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
      const packet = substitute(bytes, item(prefix, to), payload(bytes, item(prefix, from)));
      return {
        ...edit("replace entry " + to + " with " + from, packet),
        ...copiedEntry(packet, to),
      };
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
