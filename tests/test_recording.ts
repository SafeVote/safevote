// A candidate becomes recorded only under a signed next checkpoint for
// this exact history. Compare every byte of the reconstructed SVA1 packet
// with the separately framed election fixture, including all earlier bodies.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { decode } from "./reference/cbor.ts";
import { readNote, treeHash } from "./reference/log.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item, parse } from "./helpers.ts";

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
console.log(
  "Checked two exact recorded histories, alternate checkpoints, altered submissions and framing.",
);
