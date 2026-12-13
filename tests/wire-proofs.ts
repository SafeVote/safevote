// Regenerate independently with Node 24 and an existing native verifier and draft.wasm:
// node tests/wire-proofs.ts --generate NEW_FILE
// This mode creates a fresh test roll. The retained file contains only the two
// public pins, one witnessed opening and seven signed SVB1 submissions.
// --generate-fixed NEW_FILE reproduces the retained vote-for-one archive.
// --generate-approval NEW_FILE reproduces the fixed pair for the signed approval rule.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { openTestRoll, freshTestProposal } from "../remote/format2/enrollment.ts";
import { frame } from "../remote/format2/recording.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { readOriginalAssignmentInput } from "../ui/format2-voter/assignment.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { G, P, pow } from "./reference/group.ts";
import { word } from "./review-fixture.ts";
import type { WireCase } from "./wire-case.ts";

const source = "tests/fixtures/wire-proofs.bin";
const cases = [
  ["yes"],
  ["no"],
  ["other-style", "ballot.style"],
  ["missing-column", "ballot.column-count"],
  ["missing-required-limit", "ballot.shape"],
  ["encrypted-two", "proof.selection"],
  ["two-selections", "proof.limit"],
] as const;

function framedValues(raw: Buffer, offset: number) {
  let position = offset;
  function next() {
    const length = raw.readUInt32BE(position);
    assert(length > 0 && position + 4 + length <= raw.length);
    position += 4;
    const value = raw.subarray(position, position + length);
    position += length;
    return value;
  }
  function count() {
    const value = raw.readUInt32BE(position);
    position += 4;
    return value;
  }
  function end() {
    assert.equal(position, raw.length);
  }
  return { next, count, end };
}

const approvalCases = [["approval-no-limit"], ["approval-extra-limit", "ballot.shape"]] as const;

function readCases(bytes: Buffer, approval = false): WireCase[] {
  const variants: readonly (readonly [string, string?])[] = approval ? approvalCases : cases;
  const pins = [bytes.toString("hex", 0, 32), bytes.toString("hex", 32, 64)];
  const fields = framedValues(bytes, 64);
  const opening = frame(fields.next());
  const packets = variants.map(() => fields.next());
  fields.end();
  if (approval) {
    const control = split(item(packets, 0));
    const changed = split(item(packets, 1));
    assert.deepEqual(control.credential, changed.credential);
    assert.deepEqual(control.header.slice(0, 5), changed.header.slice(0, 5));
    assert.deepEqual(item(control.part, 3), []);
    const proof = array(item(changed.part, 3));
    assert.equal(proof.length, 1);
    assert.equal(array(item(proof, 0)).length, 2);
    assert.deepEqual(changed.part.with(3, []), control.part);
    for (const { header, part } of [control, changed]) {
      assert.deepEqual(pack(item(header, 5)), pack([[item(part, 0), digest(pack(part))]]));
    }
  }
  return variants.map(([id, refusal], index) => {
    const entry: WireCase = {
      id: "contest-proof-" + id,
      args: ["check-submission", "test", ...pins],
      input: Buffer.concat([opening, item(packets, index)]),
    };
    if (refusal) entry.refusal = refusal;
    return entry;
  });
}

export function proofCases(): WireCase[] {
  const approval = readFileSync("tests/fixtures/wire-approval-proofs.bin");
  return [...readCases(readFileSync(source)), ...readCases(approval, true)];
}

const limits = { depth: 16, size: 1 << 20 };
function pack(value: Value) {
  const result = encode(limits, value);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
const isArray = (value: Value): value is readonly Value[] => Array.isArray(value);
function array(value: Value): readonly Value[] {
  assert(isArray(value));
  return value;
}
function unpack(bytes: Buffer) {
  const result = decode(limits, bytes);
  assert(result.ok);
  return array(result.value);
}
function split(raw: Buffer) {
  assert.equal(raw.subarray(0, 4).toString(), "SVB1");
  const fields = framedValues(raw, 4);
  const entry = unpack(fields.next()),
    header = unpack(fields.next()),
    credential = fields.next();
  assert.equal(fields.count(), 1);
  const part = unpack(fields.next());
  fields.end();
  return { entry, header, credential, part };
}
function asNumber(element: Value) {
  assert(element instanceof Uint8Array && element.length === 512);
  return BigInt("0x" + Buffer.from(element).toString("hex"));
}
const digest = (bytes: Uint8Array) => hash("sha256", bytes, "buffer");

// Reuse a genuine limit proof for the same ciphertexts from the stricter L=1
// contest. Both submissions bind their own part digest to a newly signed header.
export function approvalSubmissions(
  good: Buffer,
  limited: Buffer,
  credential: Uint8Array,
  sign: (part: Buffer) => { entry: Uint8Array; body: Uint8Array },
): Buffer[] {
  return [good, limited].map((body) => {
    const signed = sign(body);
    return Buffer.concat([
      Buffer.from("SVB1"),
      frame(signed.entry),
      frame(signed.body),
      frame(credential),
      word(1, 4),
      frame(body),
    ]);
  });
}

export function generateApproval(): Buffer {
  const [pin, election, history, good, extra] = parseDefinitionLines(
    execFileSync(
      process.execPath,
      [
        "tests/generate-views.ts",
        "--fixed-vectors",
        "--rule-combination",
        "8",
        "--approval-proof-pair",
      ],
      { encoding: "utf8", maxBuffer: 4 << 20 },
    ),
  );
  assert(pin?.length === 32 && election?.length === 32 && history && good && extra);
  return Buffer.concat([pin, election, frame(history), frame(good), frame(extra)]);
}

/** Re-sign each single-fault variant against the same witnessed vote-for-one opening. */
export async function proofSubmissions(
  pins: { definition: string; election: string },
  history: Buffer,
  yes: Buffer,
  no: Buffer,
  sign: (msg: Uint8Array) => Promise<Uint8Array>,
): Promise<Buffer> {
  const { part, header, entry, credential } = split(yes);
  const alternate = split(no).part;
  const cols = array(item(part, 1)),
    proofs = array(item(part, 2));
  const [alpha, beta] = array(item(cols, 0)).map(asNumber);
  assert(
    alpha !== undefined && beta !== undefined && beta === (pow(alpha, 7n) * G) % P,
    "first canonical column must encrypt one under the public test secret",
  );
  const [otherAlpha, otherBeta] = array(item(array(item(alternate, 1)), 1)).map(asNumber);
  assert(
    otherAlpha !== undefined &&
      otherBeta !== undefined &&
      otherBeta === (pow(otherAlpha, 7n) * G) % P,
  );

  async function resign(changed: readonly Value[], style: Value = item(header, 4)) {
    const partBody = pack(changed);
    const statement = header
      .slice(0, 6)
      .with(4, style)
      .with(5, [[item(changed, 0), digest(partBody)]]);
    const message = Buffer.concat([
      Buffer.from("sv2/id\0"),
      pack([Buffer.from(pins.election, "hex"), "ballot-header", 1n, statement]),
    ]);
    const body = pack([...statement, await sign(message)]);
    const logEntry = pack(entry.with(3, digest(message)).with(4, digest(body)));
    return Buffer.concat([
      Buffer.from("SVB1"),
      frame(logEntry),
      frame(body),
      frame(credential),
      word(1, 4),
      frame(partBody),
    ]);
  }

  const two = [
    item(array(item(cols, 0)), 0),
    Buffer.from(((beta * G) % P).toString(16).padStart(1024, "0"), "hex"),
  ];
  const ballotStyle = item(header, 4);
  assert.equal(ballotStyle, "west");
  const variants = [
    yes,
    no,
    await resign(part, "east"),
    await resign(part.with(1, cols.slice(0, 1))),
    await resign(part.with(3, [])),
    await resign(part.with(1, cols.with(0, two))),
    await resign(
      part
        .with(1, cols.with(1, item(array(item(alternate, 1)), 1)))
        .with(2, proofs.with(1, item(array(item(alternate, 2)), 1))),
    ),
  ];
  return Buffer.concat([
    Buffer.from(pins.definition, "hex"),
    Buffer.from(pins.election, "hex"),
    frame(history),
    ...variants.map((v) => frame(v)),
  ]);
}

async function generate() {
  const authorities = createTestAuthorities();
  const proposal = freshTestProposal();
  const roll = await openTestRoll(proposal, authorities);
  try {
    const election = await provisionTestElection(roll.keys, authorities, proposal);
    const { pins, history, primary } = election;
    await roll.bind(pins.election);
    const assign = privateAssignment(pins, primary.handle, {
      credential: primary.credential,
      history,
    });
    const file = new File([Uint8Array.from(assign)], "primary.json");
    const { input } = await readOriginalAssignmentInput(file, hash("sha256", assign));
    const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
    const sign = (msg: Uint8Array) => roll.primary.sign(msg);
    const yes = Buffer.from((await draft.prepare(input, "yes", sign)).submission);
    const no = Buffer.from((await draft.prepare(input, "no", sign)).submission);
    return await proofSubmissions(pins, history, yes, no, sign);
  } finally {
    await roll.close();
  }
}
if (import.meta.main) {
  const [, , mode, path, ...rest] = process.argv;
  assert(
    path &&
      !rest.length &&
      (mode === "--generate" || mode === "--generate-fixed" || mode === "--generate-approval"),
    "Use --generate, --generate-fixed or --generate-approval with a new output file",
  );
  const approval = mode === "--generate-approval";
  let bytes: Buffer;
  if (approval) bytes = generateApproval();
  else if (mode === "--generate-fixed") {
    bytes = execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--fixed-vectors", "--wire-history", "--vote-for-one"],
      { maxBuffer: 4 << 20 },
    );
  } else bytes = await generate();
  for (const { id, input, args, refusal } of readCases(bytes, approval)) {
    const result = runPublicVerifier(".lake/build/bin/safevote", args, input);
    if (result.error) throw result.error;
    assert.equal(result.status, refusal ? 1 : 0, id);
    assert.equal(result.stderr.length, 0, id);
    if (refusal) assert.equal(result.stdout.toString(), "refuse " + refusal + "\n", id);
  }
  writeFileSync(path, bytes, { flag: "wx" });
}
