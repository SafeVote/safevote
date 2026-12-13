// One count statement signed twice by the enrolled canvass key. Keep the
// signed notes for both valid histories and each malformed history in the fixture.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { closeElection } from "../remote/format2/operator.ts";
import { frame } from "../remote/format2/recording.ts";
import { rehearseSum } from "../remote/format2/sum.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { printCheckpoint, treeHash } from "./reference/log.ts";
import { cbor, tallyLog } from "./results-export-fixture.ts";
import { alternateP384 } from "./sig/alternate-p384.ts";
import { contestFixture, fixedContestFixture } from "./two-contest-fixture.ts";
import type { WireCase } from "./wire-case.ts";

const retained = new URL("./fixtures/chapter-two-resigned.bin.gz", import.meta.url);
const sha = (raw: Uint8Array) => hash("sha256", raw, "buffer");

function fields(body: Uint8Array): readonly Value[] {
  const decoded = decode({ depth: 16, size: 1 << 20 }, body);
  assert(decoded.ok && typeof decoded.value === "object" && !(decoded.value instanceof Uint8Array));
  return decoded.value;
}

interface Row {
  entry: Buffer;
  body: Buffer;
}

function variations(code: Buffer, a: Row, b: Row): { id: string; rows: Row[]; refusal?: string }[] {
  const ea = fields(a.entry),
    eb = fields(b.entry),
    ba = fields(a.body),
    bb = fields(b.body);
  const statement = ba.slice(0, -1);
  assert.deepEqual(bb.slice(0, -1), statement);
  assert.notDeepEqual(ba.at(-1), bb.at(-1));
  const id = sha(
    Buffer.concat([Buffer.from("sv2/id\0"), cbor([code, "count-row", 1n, statement])]),
  );
  for (const [row, e] of [
    [a, ea],
    [b, eb],
  ] as const) {
    assert.deepEqual(e, [
      "count-row",
      1n,
      1n,
      Uint8Array.from(id),
      Uint8Array.from(sha(row.body)),
      ["measure-1", "sum"],
    ]);
  }
  assert.notDeepEqual(ea[4], eb[4]);
  const extra = cbor([...ba, 0n]);
  // An ID from a genuinely different count row outside this log. It does
  // not create a duplicate here, so the row's own ID check is reached.
  const foreignId = item(fields(item(definitionLines("tests/fixtures/tally.txt"), 103)), 3);
  assert.notDeepEqual(foreignId, ea[3]);
  return [
    { id: "chapter-two-first-signature", rows: [a] },
    { id: "chapter-two-second-signature", rows: [b] },
    { id: "chapter-two-resigned-duplicate", rows: [a, b], refusal: "row.duplicate" },
    {
      id: "chapter-two-extra-body-field",
      rows: [{ entry: cbor(ea.with(4, sha(extra))), body: extra }],
      refusal: "encoding.shape",
    },
    {
      id: "chapter-two-foreign-row-id",
      rows: [{ entry: cbor(ea.with(3, foreignId)), body: a.body }],
      refusal: "row.id",
    },
  ];
}

function packet(closed: Buffer, note: Buffer, rows: Row[]): Buffer {
  assert.equal(closed.toString("ascii", 0, 4), "SVT1");
  assert.equal(closed.readUInt32BE(28), 0);
  const header = Buffer.from(closed.subarray(0, 32));
  header.writeUInt32BE(rows.length, 28);
  // Preserve the four frames through the roll head, followed by all log
  // entries and attachments. Replace only the final checkpoint and suffix.
  let pos = 32;
  for (let i = 0; i < 4; i++) pos += 4 + closed.readUInt32BE(pos);
  const after = pos + 4 + closed.readUInt32BE(pos);
  return Buffer.concat([
    header,
    closed.subarray(32, pos),
    frame(note),
    closed.subarray(after),
    ...rows.flatMap((row) => [frame(row.entry), frame(row.body)]),
  ]);
}

// In the fixed archive only the P-384 response changes. Retain the same
// authority index and the ML-DSA and SLH-DSA signatures on the count.
function alternateCount(row: Row): Row {
  const body = fields(row.body);
  const signers = body.at(-1);
  assert(Array.isArray(signers) && signers.length === 1);
  const signer: unknown = signers[0];
  assert(Array.isArray(signer) && signer.length === 2 && signer[0] === 0n);
  const signature: unknown = signer[1];
  assert(signature instanceof Uint8Array && signature.length === 19629);
  const next = cbor(body.with(body.length - 1, [[0n, alternateP384(signature)]]));
  return { entry: cbor(fields(row.entry).with(4, sha(next))), body: next };
}

async function capture(fixed: boolean): Promise<Buffer> {
  const { pins, history, operators } = fixed
    ? await fixedContestFixture("chapter-two")
    : await contestFixture(1);
  const closed = await closeElection(pins, history, operators);
  const { statements } = await rehearseSum(pins, closed);
  assert.equal(statements.length, 1);
  const statement = item(statements, 0);
  const sign = async (): Promise<Row> => {
    const { entry, body } = await operators.count(statement);
    return { entry: Buffer.from(entry), body: Buffer.from(body) };
  };
  const left = await sign();
  const right = fixed ? alternateCount(left) : await sign();
  const { entries, checkpoint } = tallyLog(closed);
  const result = [
    Buffer.from(pins.definition, "hex"),
    Buffer.from(pins.election, "hex"),
    closed,
    left.entry,
    left.body,
    right.entry,
    right.body,
  ];
  for (const scenario of variations(item(result, 1), left, right)) {
    const log = [...entries, ...scenario.rows.map((r) => r.entry)];
    const text = printCheckpoint({ ...checkpoint, size: log.length, root: treeHash(log) });
    result.push(Buffer.from(await operators.witness(Buffer.from(text))));
  }
  return gzipSync(Buffer.concat(result.map((field) => frame(field))), { level: 9 });
}

/** The retained gzip archive with both complete witnessed alternatives. */
export function generateSignedPair(): Promise<Buffer> {
  return capture(true);
}

function fromCapture(captureBytes: Buffer): WireCase[] {
  const data = gunzipSync(captureBytes, { maxOutputLength: 4 << 20 });
  let pos = 0;
  function next(): Buffer {
    const len = data.readUInt32BE(pos);
    pos += 4;
    assert(len <= data.length - pos);
    pos += len;
    return data.subarray(pos - len, pos);
  }
  const pin = next(),
    code = next(),
    closed = next();
  assert.equal(pin.length, 32);
  assert.equal(code.length, 32);
  // An unsigned definition has its own bytes as its statement. The
  // definition's independently supplied body digest addresses that blob.
  const definition = closed.subarray(36, 36 + closed.readUInt32BE(32));
  assert.deepEqual(sha(definition), pin);
  assert.deepEqual(cbor(fields(definition)), Buffer.from(definition));
  // §3.2 names the complete unsigned definition by H_D. The first signed
  // guardian commitment binds this context; no signature field is stripped.
  const suite = Buffer.from(
    "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
    "hex",
  );
  const hd = sha(Buffer.concat([Buffer.from("sv2/definition\0"), cbor([suite, pin])]));
  let offset = 32;
  function nextFrame(): Buffer {
    const length = closed.readUInt32BE(offset);
    offset += 4;
    const value = closed.subarray(offset, offset + length);
    assert.equal(value.length, length);
    offset += length;
    return value;
  }
  for (let i = 0; i < 5; i++) nextFrame();
  const entries = Array.from({ length: closed.readUInt32BE(4) }, nextFrame);
  const commit = fields(nextFrame());
  const entry = fields(item(entries, 0));
  assert.equal(entry[0], "ceremony-commit");
  const commitId = sha(
    Buffer.concat([
      Buffer.from("sv2/id\0"),
      cbor([hd, "ceremony-commit", 1n, commit.slice(0, -1)]),
    ]),
  );
  assert.deepEqual(entry[3], Uint8Array.from(commitId));
  // §5.3 defines the ID of an unsigned credential as its complete body digest.
  // Read the first enrolled credential and its leaf from the same SVT1 that
  // the positive cases verify. The leaf names this credential at its second field.
  for (let i = 1; i < closed.readUInt32BE(8); i++) nextFrame();
  assert(closed.readUInt32BE(12) > 0, "expected an enrolled credential");
  const leaf = fields(nextFrame());
  const credential = nextFrame();
  assert.equal(fields(credential)[0], "voter-hybrid");
  assert.deepEqual(item(leaf, 1), Uint8Array.from(sha(credential)));
  const a = { entry: next(), body: next() },
    b = { entry: next(), body: next() };
  const args = ["verify-tally", "test", pin.toString("hex"), code.toString("hex")];
  const cases: WireCase[] = [];
  for (const { id, rows, refusal } of variations(code, a, b)) {
    const input = packet(closed, next(), rows);
    tallyLog(input); // Independently recompute the root including EVERY supplied occurrence.
    cases.push(refusal ? { id, args, input, refusal } : { id, args, input });
  }
  assert.equal(pos, data.length);
  return cases;
}

export function chapterTwoCases(): WireCase[] {
  return fromCapture(readFileSync(retained));
}

if (import.meta.main) {
  const flags = process.argv.slice(2);
  assert(
    flags.length === 0 ||
      (flags.length === 2 && (flags[0] === "--capture" || flags[0] === "--fixed-vectors")),
    "Usage: node tests/test_chapter_two.ts [--capture NEW_FILE | --fixed-vectors NEW_FILE]",
  );
  const data = flags.length
    ? await capture(flags[0] === "--fixed-vectors")
    : readFileSync(retained);
  for (const { id, args, input, refusal } of fromCapture(data)) {
    const r = runPublicVerifier(".lake/build/bin/safevote", args, input);
    assert.ifError(r.error);
    assert.equal(r.stderr.length, 0, id);
    assert.equal(r.status, refusal ? 1 : 0, id + " " + r.stdout.toString());
    if (refusal) assert.equal(r.stdout.toString(), "refuse " + refusal + "\n", id);
    console.log(id, refusal ?? "accepted");
  }
  if (flags.length) writeFileSync(item(flags, 1), data, { flag: "wx" });
}
