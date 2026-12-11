// Run the offline receipt session with the native Lean verifier. The expected
// receipts come from signed header bodies, independently of the reported rows.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { amendedTallyFixture, amendedTicket } from "./amended-tally-fixture.ts";
import { verifyReceiptLookup, verifyAmendedReceipt } from "../clients/typescript/safevote.ts";
import { createSession, type Status } from "../ui/receipt/session.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { tallyFixture } from "./tally-fixture.ts";

const tally = tallyFixture();
const pins = { pin: tally.pin, code: tally.election };
const fields = definitionLines("tests/fixtures/tally.txt");
const limits = { depth: 16, size: 1 << 20 };
const array = (value: Value): value is readonly Value[] => Array.isArray(value);

function receipt(index: number, style: string, revision: number) {
  const body = decode(limits, item(fields, index));
  assert(body.ok && array(body.value) && body.value.length === 7);
  assert.equal(body.value[3], BigInt(revision));
  assert.equal(body.value[4], style);
  // Section 3.4 binds the unsigned statement to this election. The last
  // field is the signature, which is absent from the tracker's preimage.
  const encoded = encode(limits, [
    Buffer.from(pins.code, "hex"),
    "ballot-header",
    1n,
    body.value.slice(0, -1),
  ]);
  assert(encoded.ok);
  const tracker = createHash("sha256").update("sv2/id\0").update(encoded.bytes).digest("hex");
  return { ...pins, tracker, revision };
}
const first = receipt(28, "west", 1);
const east = receipt(35, "east", 1);
const replacement = receipt(8, "west", 2);
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
let checks = 0;
let replays = 0;

async function check(
  label: string,
  saved: Buffer,
  record: Buffer,
  status: Status,
  {
    expected,
    reason = "",
    replay = true,
    trusted = pins,
    parts,
  }: {
    expected?: typeof first;
    reason?: string;
    replay?: boolean;
    trusted?: typeof pins;
    parts?: string[];
  } = {},
) {
  const ticket = { id: "receipt", name: "receipt.json", size: saved.length };
  const evidence = { id: "record", name: "record.svt", size: record.length };
  const reads: string[] = [];
  const session = createSession({
    async read(file) {
      reads.push(file.id);
      return file === ticket ? saved : record;
    },
    async verify(pin, code, input, _signal, amended) {
      reads.push("verify");
      replays++;
      assert.equal(Buffer.from(pin).toString("hex"), trusted.pin);
      assert.equal(Buffer.from(code).toString("hex"), trusted.code);
      if (amended) {
        assert.deepEqual(Buffer.from(input.subarray(36)), record);
        return verifyAmendedReceipt(".lake/build/bin/safevote", "test", pin, code, input);
      }
      assert.deepEqual(Buffer.from(input.subarray(36)), record);
      return verifyReceiptLookup(".lake/build/bin/safevote", "test", pin, code, input);
    },
  });
  await session.send({ type: "pin", value: trusted.pin });
  await session.send({ type: "code", value: trusted.code });
  await session.send({ type: "record", file: evidence });
  await session.send({ type: "receipt", file: ticket });
  const result = await session.send({ type: "check" });
  assert.equal(result.status, status, label);
  assert.equal(result.reason, reason, label);
  assert.deepEqual(result.parts, parts, label);
  assert.equal(result.tracker, expected?.tracker ?? "", label);
  assert.equal(result.revision, expected?.revision ?? 0, label);
  assert.deepEqual(
    reads,
    replay
      ? ["receipt", "record", "verify"]
      : saved.length > 4096 || !saved.length
        ? []
        : ["receipt"],
    label,
  );
  checks++;
}

// Two different voters have revision one. Only West reissued the credential.
// Both signed canvasses share the same history through the voting close.
for (const [name, ticket, outcome] of [
  ["West before replacement", first, "excluded"],
  ["East", east, "counted"],
  ["West after replacement", replacement, "counted"],
] as const) {
  await check(name, json(ticket), tally.valid, outcome, { expected: ticket });
  await check(name + " in zero-count canvass", json(ticket), tally.empty, "excluded", {
    expected: ticket,
  });
}

const missing = { ...first, tracker: "00".repeat(32) };
await check("unknown tracker", json(missing), tally.valid, "missing", { expected: missing });
await check("old tracker, new revision", json({ ...first, revision: 2 }), tally.valid, "mismatch");
await check(
  "new tracker, old revision",
  json({ ...replacement, revision: 1 }),
  tally.valid,
  "mismatch",
);
await check("wrong signed total", json(replacement), tally.wrongTotal, "invalidRecord", {
  reason: "tally.combine",
});
await check(
  "missing tracker cannot hide a bad proof",
  json(missing),
  tally.wrongRoot,
  "invalidRecord",
  { reason: "proof.share" },
);
await check("truncated evidence", json(first), tally.valid.subarray(0, -1), "invalidRecord", {
  reason: "invalid-wire",
});

// A validly shaped but nonexistent revision needs a replay. Out-of-range
// revisions below must be rejected before the public record is read.
await check("highest allowed revision", json({ ...east, revision: 256 }), tally.valid, "mismatch");

// Invalid or foreign receipts must fail before the public record is read.
for (const [label, bytes] of [
  ["foreign receipt", readFileSync("examples/sv2/rehearsal/receipt-2.json")],
  ["other definition", json({ ...east, pin: pins.code })],
  ["other election", json({ ...east, code: pins.pin })],
] as const)
  await check(label, bytes, tally.valid, "mismatch", { replay: false });

const padded = Buffer.from(json(east).toString().padEnd(4096));
await check("receipt at size limit", padded, tally.valid, "counted", { expected: east });
for (const [label, bytes] of [
  ["empty receipt", Buffer.alloc(0)],
  ["oversize receipt", Buffer.concat([padded, Buffer.of(32)])],
  ["invalid UTF-8", Buffer.concat([json(east), Buffer.of(255)])],
  ["missing revision", json({ ...pins, tracker: east.tracker })],
  ["short tracker", json({ ...east, tracker: east.tracker.slice(2) })],
  ["uppercase tracker", json({ ...east, tracker: east.tracker.toUpperCase() })],
  ["self-asserted outcome", json({ ...first, counted: true })],
  ["array", json([east])],
] as const)
  await check(label, bytes, tally.valid, "invalidReceipt", { replay: false });
for (const revision of [0, -1, 1.5, 257, "1", null])
  await check(
    "bad revision " + JSON.stringify(revision),
    json({ ...east, revision }),
    tally.valid,
    "invalidReceipt",
    { replay: false },
  );

console.log(checks, "Format 2 receipt outcomes checked with", replays, "signed record replays.");

const changed = amendedTallyFixture();
const latest = amendedTicket(changed, 12),
  earlier = amendedTicket(changed, 9);
const originalPins = { pin: changed.pin, code: changed.election };
for (const [request, record, status, parts] of [
  [latest, changed.valid, "selected", ["city"]],
  [earlier, changed.valid, "selected-empty", []],
  [latest, changed.empty, "excluded", []],
  [{ ...latest, revision: 1 }, changed.valid, "mismatch", []],
  [{ ...latest, tracker: "0".repeat(64) }, changed.valid, "missing", []],
] as const) {
  await check(status, Buffer.from(JSON.stringify(request)), record, status, {
    expected: request,
    trusted: originalPins,
    parts: [...parts],
  });
}
await check(
  "tampered signed count",
  Buffer.from(JSON.stringify(latest)),
  changed.wrongTotal,
  "invalidRecord",
  { trusted: originalPins, reason: "tally.combine" },
);
const wrong = { ...latest, pin: "0".repeat(64) };
await check(
  "wrong independent pin",
  Buffer.from(JSON.stringify(wrong)),
  changed.valid,
  "invalidRecord",
  { trusted: wrong, reason: "row.body-digest" },
);
const wrongCode = { ...latest, code: changed.pin };
await check(
  "wrong original election",
  Buffer.from(JSON.stringify(wrongCode)),
  changed.valid,
  "invalidRecord",
  {
    trusted: wrongCode,
    reason: "lock.code",
  },
);
console.log(
  "Verified amended receipt selection, surviving contests, exclusion, mismatched revision and missing tracker.",
);
