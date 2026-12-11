// A signed candidate can follow one witnessed prefix. Checking it must not
// append it or turn the candidate into a receipt for the longer history.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { sha256, treeHash } from "./reference/log.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { fixtureKey } from "./sig/composite.ts";
import { item, parse } from "./helpers.ts";

const { pin, code, evidence, submission, changedEvidence, review, signature } = draftFixture();
const { view, prefixes } = amendedFixture();
const args = ["test", pin.toString("hex"), code.toString("hex")];
const max = 16 * 1024 * 1024;
function packet(prefix: Buffer, ballot: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(prefix.length);
  return Buffer.concat([size, prefix, ballot]);
}
function run(input: Buffer, refusal?: string, parameters = args): void {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["check-submission", ...parameters],
    input,
  );
  assert(!result.error, "submission process failed");
  assert.equal(result.status, refusal ? 1 : 0);
  assert.equal(result.stderr.length, 0);
  // Require the entire response, including exactly one LF. Never echo
  // candidate bytes or unexpected child output into test diagnostics.
  if (refusal) {
    assert(
      result.stdout.equals(Buffer.from("refuse " + refusal + "\n")),
      "unexpected refusal: expected " + refusal,
    );
    return;
  }
  const text = result.stdout.toString();
  assert(/^[^\r\n]+\n$/.test(text));
  const expected = {
    check: "candidate",
    tracker: review.subarray(4, 36).toString("hex"),
    position: 12,
    revision: 2,
    root: Buffer.from(treeHash(view.rules.entries.slice(0, 12))).toString("hex"),
  };
  let reply: unknown;
  try {
    reply = parse(text);
  } catch {
    assert.fail("invalid submission response");
  }
  assert(isDeepStrictEqual(reply, expected), "unexpected candidate report");
  assert.equal(text.length, JSON.stringify(expected).length + 1);
}

const valid = packet(evidence, submission);
run(valid);
run(packet(changedEvidence, submission), "ballot.revision");
// The signed prefix before reissue still names the old credential.
run(packet(item(prefixes, 3), submission), "ballot.credential");
run(valid, "row.body-digest", ["test", code.toString("hex"), code.toString("hex")]);
run(valid, "lock.code", ["test", pin.toString("hex"), pin.toString("hex")]);
run(valid, "invalid-arguments", ["live", ...args.slice(1)]);

// Locate the existing fixture fields without depending on fixed key widths.
const [header, credential, parts] = item(view.ballots, 2);
function altered(field: Uint8Array): Buffer {
  const offset = submission.indexOf(field);
  assert(offset >= 0 && submission.lastIndexOf(field) === offset);
  const changed = Buffer.from(submission);
  const end = offset + field.length - 1;
  changed.writeUInt8(changed.readUInt8(end) ^ 1, end);
  return changed;
}
const changedHeader = altered(header);
run(packet(evidence, changedHeader), "row.body-digest");
run(packet(evidence, altered(credential)), "row.body-digest");
run(packet(evidence, altered(item(parts, 0))), "ballot.part");

// Repair only the public body digest so the changed signature reaches
// hybrid verification. The statement and its tracker are unchanged.
const digestOffset = submission.indexOf(sha256(header));
const start = submission.indexOf(header);
assert(digestOffset >= 0 && digestOffset + 32 <= start);
changedHeader.set(sha256(changedHeader.subarray(start, start + header.length)), digestOffset);
run(packet(evidence, changedHeader), "ballot.signature");

// A different voter's complete hybrid signature over precisely the same
// statement and context. Keep the authorized credential and its ID in place.
const wrong = fixtureKey().sign(review.subarray(36), Buffer.from("sv2/mldsa65-p384/ballot-header"));
const sigOffset = header.indexOf(signature);
assert(sigOffset >= 0 && sigOffset + signature.length === header.length);
assert.equal(wrong.sig.length, signature.length);
const otherHeader = Buffer.from(submission);
otherHeader.set(wrong.sig, start + sigOffset);
otherHeader.set(sha256(otherHeader.subarray(start, start + header.length)), digestOffset);
run(packet(evidence, otherHeader), "ballot.signature");

run(valid.subarray(0, 3), "invalid-wire");
run(packet(Buffer.alloc(0), submission), "invalid-wire");
run(packet(evidence, Buffer.alloc(0)), "invalid-wire");
run(valid.subarray(0, -1), "invalid-wire");
run(Buffer.concat([valid, Buffer.of(0)]), "invalid-wire");
run(packet(Buffer.concat([evidence, Buffer.of(0)]), submission), "invalid-wire");
const over = Buffer.from(submission);
over.writeUInt32BE(65536, 4);
run(packet(evidence, over), "limits.exceeded");
// A single 4 MiB part fits the wire cap but leaves no room for the
// already witnessed prefix under the projected audit payload budget.
const part = item(parts, 0);
const partOffset = submission.indexOf(part);
assert(partOffset >= 4 && partOffset + part.length === submission.length);
const expanded = Buffer.alloc(partOffset + 4 * 1024 * 1024);
submission.copy(expanded);
expanded.writeUInt32BE(expanded.length - partOffset, partOffset - 4);
run(packet(evidence, expanded), "limits.exceeded");
const large = Buffer.alloc(max + 1);
run(packet(large, Buffer.of(0)), "limits.exceeded");
run(packet(Buffer.of(0), large), "limits.exceeded");
run(packet(large, large), "limits.exceeded");
console.log(
  "Checked signed submission, prior and occupied prefixes, tampering and framing limits.",
);
