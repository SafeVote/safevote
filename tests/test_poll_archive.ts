import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { recoverPollArchive, summarizePoll } from "../remote/format2/poll-archive.ts";
import { treeHash } from "./reference/log.ts";
import { tallyFixture } from "./tally-fixture.ts";

const t = tallyFixture();
const pins = { definition: t.pin, election: t.election };
// Derive the pre-close head from the signed entries, independently of the archive.
const entries = readFileSync("tests/fixtures/tally.txt", "utf8")
  .trim()
  .split(/\r?\n/)
  .slice(9, 20)
  .map((line) => Buffer.from(line, "base64"));
function head(size: number) {
  return { size, root: Buffer.from(treeHash(entries.slice(0, size))).toString("hex") };
}
const approved = head(11);
function summary(tally: Buffer, expected = approved, trusted = pins) {
  const digest = createHash("sha256").update(tally).digest("hex");
  const row = [
    "safevote-poll-1",
    trusted.definition,
    trusted.election,
    expected.size,
    expected.root,
    digest,
  ];
  return Buffer.from(JSON.stringify(row) + "\n", "utf8");
}
const original = summary(t.valid);

// Both calls must capture all supplied bytes and pins before verification yields.
const trusted = { ...pins };
const expected = { ...approved };
const input = Buffer.from(t.valid);
const pending = summarizePoll(trusted, expected, input);
trusted.definition = t.election;
trusted.election = t.pin;
expected.size--;
expected.root = "00".repeat(32);
input.fill(0);
assert.deepEqual(await pending, original);

const saved = Buffer.from(original);
const packet = Buffer.from(t.valid);
const current = { ...pins };
const recovery = recoverPollArchive(current, saved, packet);
current.definition = t.election;
current.election = t.pin;
saved.fill(0);
packet.fill(0);
assert.deepEqual(await recovery, t.valid);

// The alternate count is valid for the very same voting head. It still
// cannot replace the exact result whose digest the operator retained.
const alternate = await summarizePoll(pins, approved, t.empty);
assert.deepEqual(alternate, summary(t.empty));
assert.notDeepEqual(alternate, original);
await assert.rejects(recoverPollArchive(pins, original, t.empty), /archive-mismatch/);
await assert.rejects(recoverPollArchive(pins, alternate, t.valid), /archive-mismatch/);

for (const [other, reason] of [
  [{ ...pins, definition: t.election }, /row\.body-digest/],
  [{ ...pins, election: t.pin }, /lock\.code/],
] as const) {
  const swapped = summary(t.valid, approved, other);
  await assert.rejects(summarizePoll(other, approved, t.valid), reason);
  await assert.rejects(recoverPollArchive(other, original, t.valid), /archive-mismatch/);
  await assert.rejects(recoverPollArchive(pins, swapped, t.valid), /archive-mismatch/);
  await assert.rejects(recoverPollArchive(other, swapped, t.valid), reason);
}

// A matching digest alone cannot establish the voting boundary or a valid tally.
for (const prior of [head(10), { ...approved, root: "00".repeat(32) }]) {
  await assert.rejects(summarizePoll(pins, prior, t.valid), /stale-head/);
  await assert.rejects(recoverPollArchive(pins, summary(t.valid, prior), t.valid), /stale-head/);
}
await assert.rejects(summarizePoll(pins, approved, t.wrongTotal), /tally\.combine/);
await assert.rejects(
  recoverPollArchive(pins, summary(t.wrongTotal), t.wrongTotal),
  /tally\.combine/,
);

const text = original.toString("utf8");
await assert.rejects(recoverPollArchive(pins, Buffer.alloc(513), t.valid), /invalid-summary/);
for (const malformed of [
  Buffer.alloc(0),
  original.subarray(0, -1),
  Buffer.from(text.replace("safevote-poll-1", "safevote-poll-2")),
  Buffer.from(text.replace(",11,", ",11.0,")),
  Buffer.from(text.replace("]", ",null]")),
  Buffer.from(" " + text),
  Buffer.from(text + "\n"),
  Buffer.concat([original, original]),
  Buffer.concat([original, Buffer.of(0xff)]),
]) {
  await assert.rejects(recoverPollArchive(pins, malformed, t.valid));
}
for (const bytes of [Buffer.alloc(0), Buffer.alloc(16 * 1024 * 1024 + 1)]) {
  await assert.rejects(summarizePoll(pins, approved, bytes), /limits\.exceeded/);
  await assert.rejects(recoverPollArchive(pins, summary(bytes), bytes), /limits\.exceeded/);
}
console.log(
  "Poll archive recovery requires the exact verified tally, public pins and voting head.",
);
