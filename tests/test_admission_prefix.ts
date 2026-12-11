// Compare complete signed SVA1 histories. A checkpoint alone cannot establish
// that the earlier entries survived or that either set of ballot bodies verifies.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { verifyAdmissionPrefix, verifyHead } from "../remote/format2/recording.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item, parse } from "./helpers.ts";
import { printNote, readNote, treeHash } from "./reference/log.ts";

const { pin, election, prefixes, valid, view, stale } = amendedFixture();
const pins = { definition: pin, election };
const prior = item(prefixes, 0);
const head = (size: number) => ({
  size,
  root: Buffer.from(treeHash(view.rules.entries.slice(0, size))).toString("hex"),
});
const expected = { ...head(13), prior: head(8), priorReplacements: 0, replacements: 1 };
// Neither input may remain aliased while the child reads its request.
const earlierCopy = Buffer.from(prior);
const laterCopy = Buffer.from(valid);
const pending = verifyAdmissionPrefix(pins, earlierCopy, laterCopy);
earlierCopy.fill(0);
laterCopy.fill(0);
assert.deepEqual(await pending, expected);
assert.deepEqual(await verifyAdmissionPrefix(pins, prior, prior), {
  ...head(8),
  prior: head(8),
  priorReplacements: 0,
  replacements: 0,
});

// Reordering valid signatures changes the envelope but preserves every entry.
const signed = readNote(view.rules.note);
const note = Buffer.from(printNote({ text: signed.text, lines: signed.lines.toReversed() }));
assert(!note.equals(view.rules.note));
const renewed = frameAdmissions({ ...view, rules: { ...view.rules, note } });
assert.deepEqual(await verifyAdmissionPrefix(pins, valid, renewed), {
  ...head(13),
  prior: head(13),
  priorReplacements: 1,
  replacements: 1,
});
await assert.rejects(verifyAdmissionPrefix(pins, valid, prior), /log\.consistency/);
await assert.rejects(
  verifyAdmissionPrefix({ ...pins, definition: election }, prior, valid),
  /row\.body-digest/,
);
await assert.rejects(verifyAdmissionPrefix({ ...pins, election: pin }, prior, valid), /lock\.code/);
// A signed checkpoint with a stale ballot is invalid on either side.
await assert.rejects(verifyAdmissionPrefix(pins, stale, valid), /ballot\.state/);
await assert.rejects(verifyAdmissionPrefix(pins, prior, stale), /ballot\.state/);

// Reframe the two views from the signed recording fixture as admissions.
// The same replacement credential signed two different revision-two ballots.
const fields = definitionLines("tests/fixtures/views.txt");
const raw = (i: number) => item(fields, i);
const common = { definition: raw(1).toString("hex"), election: raw(2).toString("hex") };
function branch(fork: boolean) {
  return frameAdmissions({
    rules: {
      locked: raw(0),
      head: raw(3),
      lock: raw(7),
      note: raw(fork ? 31 : 6),
      prior: [],
      entries: [...fields.slice(9, 18), raw(fork ? 32 : 18)],
      ceremony: fields.slice(19, 25),
      changes: [],
    },
    leaves: [[raw(4), raw(28)]],
    replacements: [[8, raw(26), raw(5)]],
    ballots: [
      [raw(27), raw(28), [raw(29)]],
      [raw(fork ? 33 : 8), raw(5), [raw(fork ? 34 : 25)]],
    ],
  });
}
const left = branch(false);
const right = branch(true);
const a = await verifyHead(common, left);
const b = await verifyHead(common, right);
assert.equal(a.size, b.size);
assert.notEqual(a.root, b.root);
await assert.rejects(verifyAdmissionPrefix(common, left, right), /log\.consistency/);
await assert.rejects(verifyAdmissionPrefix(common, right, left), /log\.consistency/);

// Exercise the CLI independently of the host's frame and size checks.
function word(length: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(length);
  return bytes;
}
const pair = (first: Buffer, second: Buffer) => Buffer.concat([word(first.length), first, second]);
function check(input: Buffer, want: string | object) {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-admission-prefix", "test", pin, election],
    input,
  );
  if (child.error) throw child.error;
  assert.equal(child.stderr.length, 0);
  assert.equal(child.status, typeof want === "string" ? 1 : 0);
  const text = child.stdout.toString();
  if (typeof want === "string") assert.equal(text, "refuse " + want + "\n");
  else assert.deepEqual(parse(text), want);
}
check(pair(prior, valid), {
  ...head(13),
  priorSize: 8,
  priorRoot: head(8).root,
  priorReplacements: 0,
  replacements: 1,
});
check(Buffer.alloc(3), "invalid-wire");
check(pair(Buffer.alloc(0), valid), "invalid-wire");
check(pair(prior, Buffer.alloc(0)), "invalid-wire");
check(pair(prior.subarray(0, -1), valid), "invalid-wire");
check(pair(prior, Buffer.concat([valid, Buffer.of(0)])), "invalid-wire");
const limit = 16 * 1024 * 1024;
const over = Buffer.alloc(limit + 1);
check(word(limit + 1), "limits.exceeded");
check(pair(prior, over), "limits.exceeded");
// At the individual limits the framing succeeds, then the SVA1 parser rejects the bytes.
check(pair(over.subarray(1), over.subarray(1)), "invalid-wire");
check(pair(over.subarray(1), over), "limits.exceeded");
await assert.rejects(verifyAdmissionPrefix(pins, over, valid), /limits\.exceeded/);
await assert.rejects(verifyAdmissionPrefix(pins, prior, over), /limits\.exceeded/);
console.log(
  "Checked signed admission extensions, rollback, competing histories and framing limits.",
);
