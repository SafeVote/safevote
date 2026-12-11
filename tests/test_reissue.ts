// The signed West key replacement follows two ballots and two definition
// changes. The expected complete packet was framed independently of Lean.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { checkReissue, proposeReissue, verifyHead } from "../remote/format2/recording.ts";
import { decode } from "./reference/cbor.ts";
import { printNote, readNote, treeHash } from "./reference/log.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import { definitionLines, parseDefinitionLines } from "./definition-fixture.ts";
import { item, parse } from "./helpers.ts";
import { badWitness } from "./pending-fixture.ts";

const fields = definitionLines("tests/fixtures/amended-audit.txt");
const { view, prefixes, pin, election } = amendedFixture(fields);
const [position, body, credential] = item(view.replacements, 0);
const [leaf, original] = item(view.leaves, 0);
const prior = item(prefixes, 3);
const next = item(prefixes, 4);
const note = item(fields, 47);
const size = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const frame = (b: Buffer) => Buffer.concat([size(b.length), b]);
const packet = (before: Buffer, amendment: Buffer, replacement: Buffer) =>
  Buffer.concat([frame(before), frame(amendment), frame(replacement)]);
const proposal = packet(prior, body, credential);
const request = Buffer.concat([proposal, note]);
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const root = (count: number) =>
  Buffer.from(treeHash(view.rules.entries.slice(0, count))).toString("hex");
const row = decode({ depth: 16, size: 1 << 20 }, leaf);
assert(row.ok && Array.isArray(row.value) && row.value[0] instanceof Uint8Array);
const common = {
  position,
  handle: Buffer.from(row.value[0]).toString("hex"),
  oldCredential: digest(original),
  newCredential: digest(credential),
  effect: "void-earlier",
};

function run(
  command: "propose-reissue" | "check-reissue",
  bytes: Buffer,
  expected: string | Record<string, unknown>,
  args = ["test", pin, election],
): void {
  const result = runPublicVerifier(".lake/build/bin/safevote", [command, ...args], bytes, 1 << 20);
  assert(!result.error && !result.stderr.length);
  assert.equal(result.status, typeof expected === "string" ? 1 : 0);
  if (typeof expected === "string") {
    assert(result.stdout.equals(Buffer.from("refuse " + expected + "\n")), "expected " + expected);
    return;
  }
  const text = result.stdout.toString();
  assert(/^[^\r\n]+\n$/.test(text));
  assert(isDeepStrictEqual(parse(text), expected), "unexpected reissue report or history bytes");
}

run("propose-reissue", proposal, {
  ...common,
  check: "reissue-candidate",
  root: root(position),
  checkpoint: Buffer.from(readNote(note).text).toString("base64"),
});
run("check-reissue", request, {
  ...common,
  check: "reissued",
  root: root(position + 1),
  windowHead: { size: position + 1, root: root(position + 1), window: null },
  history: next.toString("base64"),
});

// The adapter frames all fields in a single snapshot, including the final
// unframed note. Callers may reuse their buffers as soon as the call returns.
const pins = { definition: pin, election };
const inputs = [Buffer.from(prior), Buffer.from(body), Buffer.from(credential)] as const;
const noteCopy = Buffer.from(note);
const prepared = proposeReissue(pins, ...inputs);
const confirmed = checkReissue(pins, ...inputs, noteCopy);
for (const bytes of [...inputs, noteCopy]) bytes.fill(0);
const [candidate, recorded] = await Promise.all([prepared, confirmed]);
assert.deepEqual(candidate, {
  ...common,
  root: root(position),
  checkpoint: Buffer.from(readNote(note).text),
});
assert.deepEqual(recorded, { ...common, root: root(position + 1), history: next });

// The proposal needs both official signatures, the new credential body,
// and the old credential still active at the exact pre-append position.
const amendment = decode({ depth: 16, size: 1 << 20 }, body);
assert(amendment.ok && Array.isArray(amendment.value));
const signatures: unknown = amendment.value[5];
assert(Array.isArray(signatures) && signatures.length === 2);
for (const signature of signatures) {
  assert(signature instanceof Uint8Array && signature.length === 3405);
  const at = body.indexOf(signature);
  assert(at >= 0);
  const changed = Buffer.from(body);
  changed.writeUInt8(changed.readUInt8(at) ^ 1, at);
  const invalid = packet(prior, changed, credential);
  run("propose-reissue", invalid, "amend.signature");
  run("check-reissue", Buffer.concat([invalid, badWitness(note)]), "amend.signature");
}
run("propose-reissue", packet(prior, body, original), "amend.credential");
run("propose-reissue", packet(next, body, credential), "amend.credential");
run("check-reissue", Buffer.concat([proposal, item(fields, 46)]), "log.root");
run("check-reissue", Buffer.concat([proposal, readNote(note).text]), "log.checkpoint");
// A witness is required, even when the log has signed the right root.
// Subtree signatures do not cover extension lines. Recording checks the
// whole proposed text independently after the signatures pass.
const { text, lines } = readNote(note);
const intakeOnly = printNote({ text, lines: lines.slice(0, 1) });
run("check-reissue", Buffer.concat([proposal, intakeOnly]), "log.cosignature");
run("check-reissue", Buffer.concat([proposal, badWitness(note)]), "log.signature");
const extra = printNote({ text: Buffer.concat([text, Buffer.from("extra\n")]), lines });
const extended = frameAdmissions({
  ...view,
  rules: {
    ...view.rules,
    entries: view.rules.entries.slice(0, position + 1),
    note: Buffer.from(extra),
  },
  ballots: view.ballots.slice(0, 2),
});
assert.deepEqual(await verifyHead(pins, extended), {
  size: position + 1,
  root: root(position + 1),
});
run("check-reissue", Buffer.concat([proposal, extra]), "log.checkpoint");
run(
  "check-reissue",
  Buffer.concat([packet(badWitness(prior), body, credential), note]),
  "log.signature",
);

// Verify the original evidence before considering a stale candidate or
// a bad next signature. Even a vote voided by the reorder still needs its proof.
function corrupted(input: Buffer, field: Buffer) {
  const start = input.indexOf(field);
  assert(start >= 0 && input.lastIndexOf(field) === start);
  const result = Buffer.from(input);
  const end = start + field.length - 1;
  result[end] = result.readUInt8(end) ^ 1;
  return result;
}
const earlierPart = item(item(view.ballots, 0)[2], 0);
const earlierRule = item(view.rules.changes, 0)[0];
for (const [field, reason] of [
  [earlierPart, "ballot.part"],
  [earlierRule, "row.body-digest"],
] as const) {
  const stale = packet(corrupted(prior, field), body, original);
  run("check-reissue", Buffer.concat([stale, badWitness(note)]), reason);
}
run("check-reissue", request, "lock.code", ["test", pin, pin]);
run("propose-reissue", proposal, "row.body-digest", ["test", election, election]);
run("propose-reissue", proposal, "invalid-arguments", ["live", pin, election]);
run("check-reissue", request, "invalid-arguments", ["live", pin, election]);

run("propose-reissue", request, "invalid-wire");
run("check-reissue", proposal, "invalid-wire");
run("propose-reissue", proposal.subarray(0, -1), "invalid-wire");
run("propose-reissue", packet(prior, Buffer.alloc(0), credential), "invalid-wire");
run("propose-reissue", packet(prior, body, Buffer.alloc(0)), "invalid-wire");
run("propose-reissue", size((16 << 20) + 1), "limits.exceeded");
run("propose-reissue", Buffer.concat([frame(prior), size((1 << 20) + 1)]), "limits.exceeded");
run(
  "propose-reissue",
  Buffer.concat([frame(prior), frame(body), size((1 << 20) + 1)]),
  "limits.exceeded",
);
run("check-reissue", Buffer.concat([proposal, Buffer.alloc((1 << 20) + 1)]), "limits.exceeded");

// Skip the SVA1 and SVD1 headers, then the definition, roll head and lock.
function checkpoint(history: Buffer) {
  let at = 40;
  for (let i = 0; i < 3; i++) at += 4 + history.readUInt32BE(at);
  return history.subarray(at + 4, at + 4 + history.readUInt32BE(at));
}

// The pending fixtures sign both A→B→A and A→B→ballot independently.
// Inspect only their public test framing. Neither packet is produced by
// check-reissue, so the entire expected history is an independent input.
function returningCredential() {
  const records = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--pending-branches"], {
      stdio: "pipe",
      encoding: "utf8",
      maxBuffer: 8 << 20,
    }),
  );
  assert.equal(records.length, 24);
  const args = ["test", item(records, 0).toString("hex"), item(records, 1).toString("hex")];
  const changed = item(records, 14),
    restored = item(records, 16),
    sibling = item(records, 18);
  const finalNote = checkpoint(restored);
  let at = restored.indexOf(finalNote) + finalNote.length;
  function take() {
    const length = restored.readUInt32BE(at);
    at += 4 + length;
    assert(at <= restored.length);
    return restored.subarray(at - length, at);
  }
  const entries = Array.from({ length: 9 }, take);
  at = 20 + restored.readUInt32BE(16);
  const primary = decode({ depth: 16, size: 65536 }, take());
  assert(primary.ok && Array.isArray(primary.value) && primary.value[0] instanceof Uint8Array);
  const initial = take();
  for (let i = 0; i < 4; i++) take(); // two remaining roll leaves and credentials
  assert.equal(restored.readUInt32BE(at), 7);
  at += 4;
  take(); // first replacement body
  const replacement = take();
  assert.equal(restored.readUInt32BE(at), 8);
  at += 4;
  const reverse = take();
  assert(take().equals(initial) && !initial.equals(replacement) && at === restored.length);
  const restore = packet(changed, reverse, initial);
  const finalRoot = Buffer.from(treeHash(entries)).toString("hex");
  const change = {
    position: 8,
    handle: Buffer.from(primary.value[0]).toString("hex"),
    effect: "void-earlier",
    oldCredential: digest(replacement),
    newCredential: digest(initial),
  };
  run(
    "propose-reissue",
    restore,
    {
      ...change,
      check: "reissue-candidate",
      root: Buffer.from(treeHash(entries.slice(0, 8))).toString("hex"),
      checkpoint: Buffer.from(readNote(finalNote).text).toString("base64"),
    },
    args,
  );
  run(
    "check-reissue",
    Buffer.concat([restore, finalNote]),
    {
      ...change,
      check: "reissued",
      root: finalRoot,
      windowHead: { size: 9, root: finalRoot, window: null },
      history: restored.toString("base64"),
    },
    args,
  );
  run("check-reissue", Buffer.concat([restore, checkpoint(sibling)]), "log.root", args);
  run(
    "check-reissue",
    Buffer.concat([packet(corrupted(changed, replacement), reverse, initial), finalNote]),
    "amend.credential",
    args,
  );
}
returningCredential();
console.log(
  "Checked signed credential reissue, exact retained history, authority and framing refusals.",
);
