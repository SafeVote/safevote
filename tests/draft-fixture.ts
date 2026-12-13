// Public, deterministic synthetic choices only. Reuse the signed amended
// election and its two checkpoints without generating or saving a signing key.
import { amendmentExample } from "./rule-review-fixture.ts";
import assert from "node:assert/strict";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { readCheckpoint, readNote, sha256 } from "./reference/log.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";

const isArray = (x: Value): x is readonly Value[] => Array.isArray(x);
const limits = { depth: 16, size: 1 << 20 };
function pack(x: Value) {
  const encoded = encode(limits, x);
  assert(encoded.ok);
  return Buffer.from(encoded.bytes);
}

function word(n: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const frame = (b: Buffer) => Buffer.concat([word(b.length), b]);

export function draftFixture(
  fields: Buffer[] = definitionLines("tests/fixtures/amended-audit.txt"),
): {
  pin: Buffer;
  code: Buffer;
  handle: Buffer;
  credential: Buffer;
  seed: Buffer;
  choices: Buffer;
  evidence: Buffer;
  signature: Buffer;
  review: Buffer;
  submission: Buffer;
  changedEvidence: Buffer;
  presentation: Buffer;
  selection: Buffer;
  staleSelection: Buffer;
} {
  const raw = (i: number) => item(fields, i);
  const field = (i: number): readonly Value[] => {
    const decoded = decode(limits, raw(i));
    assert(decoded.ok && isArray(decoded.value));
    return decoded.value;
  };
  const bytes = (i: number, j: number) => {
    const value = item(field(i), j);
    assert(value instanceof Uint8Array);
    return Buffer.from(value);
  };
  const { prefixes, valid } = amendedFixture(fields);
  const code = raw(2);
  // The title and option-order amendments precede West's credential change.
  let state: Uint8Array = code;
  const states: string[] = [];
  for (const index of [17, 19]) {
    state = sha256(Buffer.concat([Buffer.from("sv2/state\0"), pack([state, bytes(index, 3)])]));
    states.push(hex(state));
  }
  // Keep the statement from the actual signed header. The tracker comes
  // independently from its log entry, not from hashing our expected reply.
  const statement = field(8).slice(0, 6);
  const signingInput = Buffer.concat([
    Buffer.from("sv2/id\0"),
    pack([code, "ballot-header", 1n, statement]),
  ]);
  const tracker = bytes(21, 3);
  assert.deepEqual(Buffer.from(sha256(signingInput)), tracker);
  // Literal expectations for the signed replacement fixture. The amended
  // title and display order are independent of the Lean rendering code.
  const checkpoint = readCheckpoint(readNote(raw(47)).text);
  const presentation = Buffer.from(
    JSON.stringify({
      amendments: [0, 1].map((i) =>
        amendmentExample(
          i,
          8 + 2 * i,
          item(states, i),
          hex(raw(1)),
          hex(sha256(raw(40))),
          hex(sha256(raw(i === 0 ? 40 : 42))),
        ),
      ),
      contests: [
        {
          canonicalIndex: 0,
          id: "city",
          kind: "measure",
          options: ["no", "yes"].map((id, canonicalIndex) => ({
            candidateId: null,
            canonicalIndex,
            id,
            kind: "choice",
            title: id,
          })),
          title: "Corrected measure",
          variation: "plurality",
          votesAllowed: "1",
        },
      ],
      definition: hex(sha256(raw(42))),
      definitionPin: hex(raw(1)),
      electionCode: hex(code),
      lockedVersion: 1,
      mode: "test",
      revision: "2",
      root: hex(checkpoint.root),
      ruleChanges: [],
      rules: [
        ["suite", "sv2-int4096-sha256"],
        ["mode", "test"],
        ["voting", "10", "20"],
        ["guardians", "2", "2"],
        ["witnesses", "1", "1"],
        ["canvass", "1", "1"],
        ["credential-types", ["voter-hybrid"]],
        ["replacement", "reissue"],
        ["precedence", []],
        ["acceptance", "auto"],
        ["cure-deadline", []],
        ["cast-as-intended", ["draft-check"]],
        ["check", ["0", "0"]],
        ["mismatch-threshold", "1"],
        ["write-in-modes", []],
        ["minimum-group-size", "1"],
        ["retention", ["30", "40"]],
        ["limits", ["1", "2", "2", "3", "0"]],
        ["preset", []],
        [
          "contest",
          "city",
          "plurality",
          "1",
          "0",
          "0",
          "1",
          "dl",
          "sum",
          [],
          [],
          [],
          ["plurality", []],
          [],
        ],
      ],
      size: checkpoint.size,
      state: 2,
      stateDigest: hex(state),
      styleId: "west",
      title: "Example",
      version: 3,
    }),
  );
  return {
    pin: raw(1),
    code,
    handle: bytes(4, 0),
    credential: raw(5),
    seed: Buffer.alloc(32, 2),
    choices: pack(["sv2/private-choices/1", state, "west", [["city", ["yes"]]]]),
    evidence: item(prefixes, 4),
    signature: bytes(8, 6),
    review: Buffer.concat([Buffer.from("SVP1"), tracker, signingInput]),
    submission: Buffer.concat([
      Buffer.from("SVB1"),
      frame(raw(21)),
      frame(raw(8)),
      frame(raw(5)),
      word(1),
      frame(raw(28)),
    ]),
    changedEvidence: valid,
    presentation,
    selection: Buffer.from(
      JSON.stringify(["sv2/select/1", hex(sha256(presentation)), [["city", ["yes"]]]]),
    ),
    staleSelection: Buffer.from(
      JSON.stringify(["sv2/select/1", "0".repeat(64), [["city", ["yes"]]]]),
    ),
  };
}

// An unused credential remains authorized on both sides of the signed
// title and column-order amendments. No private key is required.
export function amendmentPractice(): {
  handle: Buffer;
  credential: Buffer;
  evidence: Buffer;
  next: Buffer;
} {
  const fields = definitionLines("tests/fixtures/amended-audit.txt");
  const leaf = decode(limits, item(fields, 33));
  assert(leaf.ok && isArray(leaf.value));
  const handle = item(leaf.value, 0);
  assert(handle instanceof Uint8Array);
  const { prefixes } = amendedFixture(fields);
  return {
    handle: Buffer.from(handle),
    credential: item(fields, 34),
    evidence: item(prefixes, 0),
    next: item(prefixes, 3),
  };
}

// Public credential bodies and two witnessed SVA1 prefixes. The first
// stops at lock. The second replaces this credential before any votes.
export function reissuePractice(): {
  pin: Buffer;
  code: Buffer;
  handle: Buffer;
  oldCredential: Buffer;
  newCredential: Buffer;
  evidence: Buffer;
  nextEvidence: Buffer;
} {
  const fields = definitionLines("tests/fixtures/practice-reissue.txt");
  assert.equal(fields.length, 7);
  return {
    pin: item(fields, 0),
    code: item(fields, 1),
    handle: item(fields, 2),
    oldCredential: item(fields, 3),
    newCredential: item(fields, 4),
    evidence: item(fields, 5),
    nextEvidence: item(fields, 6),
  };
}
