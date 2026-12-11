// A candidate becomes recorded only under a signed next checkpoint for
// this exact history. Compare every byte of the reconstructed SVA1 packet
// with the separately framed election fixture, including all earlier bodies.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { signWithCheckpointPorts } from "../remote/format2/checkpoint.ts";
import { checkRecording, propose, verifyHead } from "../remote/format2/recording.ts";
import { revisionInputs, revisionPackets, visible } from "../specs/mbt/revision-rival-runner.ts";
import { decode } from "./reference/cbor.ts";
import { printNote, readCheckpoint, readNote, treeHash } from "./reference/log.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item, parse } from "./helpers.ts";
import { checkAdmissionCapacity } from "./admission-capacity.ts";
import { signedRollFixture } from "./measure-poll-roll.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { view, prefixes, valid, pin, election } = amendedFixture(fields);
const { evidence, submission, review } = draftFixture();
const args = ["test", pin, election];
const { entries, note } = view.rules;
const word = (n: number) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(n);
  return size;
};
const frame = (bytes: Buffer) => Buffer.concat([word(bytes.length), bytes]);
const packet = (prefix: Buffer, ballot: Buffer, next: Buffer) =>
  Buffer.concat([frame(prefix), frame(ballot), next]);

const root = (size: number) => Buffer.from(treeHash(entries.slice(0, size))).toString("hex");
function checkStep(
  prefix: Buffer,
  ballot: Buffer,
  next: Buffer,
  history: Buffer,
  position: number,
  tracker: Uint8Array,
  revision: number,
): void {
  const common = { position, tracker: Buffer.from(tracker).toString("hex"), revision };
  // Proposal carries the prior root and the exact text the signers saw.
  // Recording requires their signatures and carries the new root instead.
  run(
    Buffer.concat([frame(prefix), ballot]),
    {
      ...common,
      check: "candidate",
      root: root(position),
      checkpoint: Buffer.from(readNote(next).text).toString("base64"),
    },
    args,
    "propose-recording",
  );
  run(packet(prefix, ballot, next), {
    ...common,
    check: "recorded",
    root: root(position + 1),
    windowHead: { size: position + 1, root: root(position + 1), window: null },
    history: history.toString("base64"),
  });
}

function run(
  input: Buffer,
  want: Record<string, unknown> | string,
  parameters = args,
  command = "check-recording",
): void {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    [command, ...parameters],
    input,
    1 << 20,
  );
  assert(!result.error, "recording process failed");
  assert.equal(result.status, typeof want === "string" ? 1 : 0);
  assert.equal(result.stderr.length, 0);
  // Check exact refusals and avoid printing an entire record on failure.
  if (typeof want === "string") {
    assert(result.stdout.equals(Buffer.from("refuse " + want + "\n")), "expected " + want);
    return;
  }
  const text = result.stdout.toString();
  assert(/^[^\r\n]+\n$/.test(text));
  let reply: unknown;
  try {
    reply = parse(text);
  } catch {
    assert.fail("invalid recording response");
  }
  assert(isDeepStrictEqual(reply, want), "unexpected recording report or history bytes");
  assert.equal(text.length, JSON.stringify(want).length + 1);
}

// West's second ballot follows the replacement of its credential.
const request = packet(evidence, submission, note);
checkStep(evidence, submission, note, valid, 12, review.subarray(4, 36), 2);

// East's first ballot follows the title change but precedes the option
// reorder. Its tracker is the independently signed entry's identifier.
const [header, credential, parts] = item(view.ballots, 1);
const east = Buffer.concat([
  Buffer.from("SVB1"),
  frame(item(entries, 9)),
  frame(header),
  frame(credential),
  word(parts.length),
  ...parts.map(frame),
]);
const eastNote = item(fields, 45);
const eastEntry = decode({ depth: 16, size: 65536 }, item(entries, 9));
assert(eastEntry.ok && Array.isArray(eastEntry.value));
const eastTracker: unknown = eastEntry.value[3];
assert(eastTracker instanceof Uint8Array && eastTracker.length === 32);
checkStep(item(prefixes, 1), east, eastNote, item(prefixes, 2), 9, eastTracker, 1);

// Both notes are genuinely signed. One stops at the prior checkpoint,
// the other covers a different last entry at exactly the expected size.
run(packet(evidence, submission, item(fields, 47)), "log.root");
run(packet(evidence, submission, item(fields, 51)), "log.root");
// Keep the correct signed text and log signature. A damaged witness
// signature cannot authenticate this otherwise correct new root.
function damageWitness(original: Buffer): Buffer {
  const damaged = Buffer.from(original);
  const at = damaged.length - 12;
  damaged.writeUInt8(damaged.readUInt8(at) === 65 ? 66 : 65, at);
  return damaged;
}
run(packet(evidence, submission, damageWitness(note)), "log.signature");
run(packet(evidence, submission, Buffer.from(readNote(note).text)), "log.checkpoint");
const prior = item(fields, 47);
const offset = evidence.indexOf(prior);
assert(offset >= 0);
const badPrefix = Buffer.from(evidence);
badPrefix.set(damageWitness(prior), offset);
run(packet(badPrefix, submission, note), "log.signature");
const changed = Buffer.from(submission);
changed.writeUInt8(changed.readUInt8(changed.length - 1) ^ 1, changed.length - 1);
run(packet(evidence, changed, note), "ballot.part");
run(Buffer.concat([frame(evidence), changed]), "ballot.part", args, "propose-recording");
run(packet(item(prefixes, 3), submission, note), "ballot.credential");
run(packet(valid, submission, note), "ballot.revision");
run(request, "invalid-arguments", ["live", pin, election]);
run(request, "row.body-digest", ["test", election, election]);
run(request, "lock.code", ["test", pin, pin]);

run(request.subarray(0, 3), "invalid-wire");
run(word((16 << 20) + 1), "limits.exceeded");
run(Buffer.concat([frame(evidence), word((16 << 20) + 1)]), "limits.exceeded");
run(request.subarray(0, 4 + evidence.length + 3), "invalid-wire");
run(packet(Buffer.alloc(0), submission, note), "invalid-wire");
run(packet(evidence, Buffer.alloc(0), note), "invalid-wire");
run(packet(evidence, submission, Buffer.alloc(0)), "invalid-wire");
run(packet(evidence, Buffer.concat([submission, Buffer.of(0)]), note), "invalid-wire");
run(Buffer.concat([request, Buffer.of(0)]), "log.checkpoint");
run(packet(evidence, submission, Buffer.alloc((1 << 20) + 1)), "limits.exceeded");

// Both fixed steps above have definition amendments. Exercise the plain
// ballot append with a real prior ballot and two independently signed notes.
async function unchangedRoll() {
  const fixture = await signedRollFixture(2);
  await checkAdmissionCapacity(fixture);
  const { pins, history, ballots, checkpointKeys: keys } = fixture;
  const parameters = ["test", pins.definition, pins.election];
  async function witnessed(prefix: Buffer, index: number) {
    const { submission: ballot } = item(ballots, index);
    const { checkpoint } = await propose(pins, prefix, ballot);
    const signedAt = keys.now();
    const signed = await signWithCheckpointPorts({
      mode: "test",
      origin: keys.origin,
      text: checkpoint,
      intake: { signer: keys.intake, signedAt },
      witnesses: [{ signer: keys.witness, name: keys.name, signedAt }],
    });
    return { ballot, signed: Buffer.from(signed) };
  }
  const first = await witnessed(history, 0);
  const before = await checkRecording(pins, history, first.ballot, first.signed);
  const { ballot, signed } = await witnessed(before.history, 1);
  const { text, lines } = readNote(signed);
  const next = readCheckpoint(text);
  assert.equal(next.size, 9);
  const recorded = await checkRecording(pins, before.history, ballot, signed);
  const head = { size: 9, root: Buffer.from(next.root).toString("hex") };
  assert.deepEqual(await verifyHead(pins, recorded.history), head);
  const check = (candidate: Buffer, reason: string) =>
    run(packet(before.history, ballot, candidate), reason, parameters);
  check(first.signed, "log.root");
  check(damageWitness(signed), "log.signature");
  check(Buffer.from(printNote({ text, lines: lines.slice(0, 1) })), "log.cosignature");
  // Both subtree signatures cover the same size and root even with an
  // extra checkpoint line. Recording also requires the exact proposed text.
  const extended = Buffer.from(
    printNote({ text: Buffer.concat([text, Buffer.from("extra\n")]), lines }),
  );
  const full = recorded.history;
  const at = full.indexOf(frame(signed));
  assert(at >= 20);
  const alternate = Buffer.concat([
    full.subarray(0, at),
    frame(extended),
    full.subarray(at + 4 + signed.length),
  ]);
  // The enclosing SVD1 frame follows the four-word SVA1 header.
  alternate.writeUInt32BE(full.readUInt32BE(16) + extended.length - signed.length, 16);
  assert.deepEqual(await verifyHead(pins, alternate), head);
  check(extended, "log.checkpoint");
  // Prior ballot bodies must still be replayed before checking the new note.
  const damaged = Buffer.from(before.history);
  damaged[damaged.length - 1] = damaged.readUInt8(damaged.length - 1) ^ 1;
  run(packet(damaged, ballot, damageWitness(signed)), "ballot.part", parameters);
}
await unchangedRoll();

// The definition is still unchanged, but the credential at position 8
// replaced the one used at 7. Both rival ballots are signed revision 2.
async function afterReplacement() {
  const rows = revisionInputs();
  const opening = item(rows, 35);
  const { pins, initial, oldTracker, a, b } = revisionPackets(rows, opening);
  const parameters = ["test", pins.definition, pins.election];
  const left = item(rows, 6),
    right = item(rows, 31);
  const winner = await checkRecording(pins, initial, a.submission, left);
  const expectedRoot = Buffer.from(treeHash(rows.slice(9, 19))).toString("hex");
  assert.equal(winner.root, expectedRoot);
  assert.deepEqual(visible(pins, { size: 10, root: expectedRoot, history: winner.history }), [
    [7, 1, oldTracker],
    [9, 2, a.tracker],
  ]);
  const rival = await checkRecording(pins, initial, b.submission, right);
  assert.notEqual(rival.root, winner.root);
  run(packet(initial, a.submission, right), "log.root", parameters);
  run(packet(initial, a.submission, damageWitness(left)), "log.signature", parameters);
  // Substitute the original credential for the replacement attachment,
  // preserving every signed row, both checkpoints and the actual candidate.
  const stale = revisionPackets(rows.with(5, item(rows, 28)), opening);
  run(packet(stale.initial, a.submission, left), "amend.credential", parameters);
}
await afterReplacement();

console.log(
  "Checked plain and amended recordings, alternate checkpoints, altered submissions and framing.",
);
