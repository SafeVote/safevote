// Hash the exact private handoff independently of the browser reader. A
// mismatched assignment must never supply pins, a retry key or an IDB scope.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mock } from "node:test";
import {
  bindVotingPasskey,
  privateAssignment,
  privatePlatformAssignment,
} from "../scripts/dev/assignment.ts";
import { readAssignment, readOriginalAssignmentInput } from "../ui/format2-voter/assignment.ts";
import { itemsOf, parse, textOf } from "./helpers.ts";

const pins = { definition: "12".repeat(32), election: "ab".repeat(32) };
const current = { credential: Buffer.of(1, 2), history: Buffer.of(3, 4) };
const prior = { credential: Buffer.of(5, 6), history: Buffer.of(7, 8) };
const original = privateAssignment(pins, Buffer.alloc(32, 9), current, prior);
const alternate = privateAssignment(pins, Buffer.alloc(32, 10), current);
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const expected = digest(original);
const handle = Buffer.alloc(32, 9);
const rawId = Buffer.of(0xfb, 0xff);
const platform = privatePlatformAssignment(pins, handle, current, prior, rawId);
const platformFields = itemsOf(parse(platform.toString()));
assert.equal(platformFields.length, 10);
assert.equal(platformFields[9], "-_8");
const file = (data: Buffer) => new File([Uint8Array.from(data)], "assignment.json");
const mismatch = { message: "assignment-mismatch" };
const invalid = { message: "assignment" };

// Each field mutation keeps a valid base64 string of the original length.
const fields = itemsOf(parse(original.toString("utf8")));
const bound = bindVotingPasskey(original, expected, rawId);
assert.deepEqual(itemsOf(parse(bound.bytes.toString())), [
  "safevote-test-platform-assignment-1",
  ...fields.slice(1),
  "-_8",
]);
assert.equal(bound.code, digest(bound.bytes));
assert.notEqual(bound.code, expected);
assert.deepEqual(bindVotingPasskey(original, expected, rawId), bound);
const otherId = bindVotingPasskey(original, expected, Buffer.of(1));
assert.notEqual(otherId.code, bound.code);
assert.throws(() => bindVotingPasskey(original, bound.code, rawId), mismatch);
assert.throws(() => bindVotingPasskey(alternate, digest(alternate), rawId), invalid);
assert.throws(() => bindVotingPasskey(bound.bytes, bound.code, rawId), invalid);
for (const id of [Buffer.alloc(0), Buffer.alloc(1024)])
  assert.throws(() => bindVotingPasskey(original, expected, id), invalid);
for (const corrupt of [
  fields.with(1, "A".repeat(64)),
  fields.with(2, 1),
  fields.with(3, "abc"),
  fields.with(4, "%"),
  fields.with(5, ""),
  fields.with(6, null),
  fields.with(7, null),
  fields.with(8, Buffer.alloc(31).toString("base64")),
  fields.with(6, "/x=="),
  [...fields, null],
]
  .map((value) => Buffer.from(JSON.stringify(value)))
  .concat([
    Buffer.concat([original, Buffer.of(10)]),
    Buffer.concat([Buffer.of(0xef, 0xbb, 0xbf), original]),
    Buffer.of(0xff),
  ])) {
  assert.throws(() => bindVotingPasskey(corrupt, expected, rawId), mismatch);
  assert.throws(() => bindVotingPasskey(corrupt, digest(corrupt), rawId), invalid);
}
function changed(index: number) {
  const value = textOf(fields[index]);
  const amended = (value.startsWith("A") ? "B" : "A") + value.slice(1);
  return Buffer.from(JSON.stringify(fields.with(index, amended)));
}
const tampered = [
  alternate,
  changed(6), // prior credential
  changed(7), // prior history
  changed(8), // retry key
  Buffer.concat([original, Buffer.of(10)]),
  Buffer.concat([Buffer.of(0xff), original.subarray(1)]),
];

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
let storage = 0;
Object.defineProperty(globalThis, "indexedDB", {
  configurable: true,
  get() {
    storage++;
    throw Error("storage-disabled");
  },
});
const parsed = mock.method(JSON, "parse");
const imported = mock.method(crypto.subtle, "importKey");
const decoded = mock.method(TextDecoder.prototype, "decode");
try {
  const assignment = file(original);
  const read = mock.method(assignment, "arrayBuffer");
  // @ts-expect-error A JavaScript caller can omit the independently supplied code.
  await assert.rejects(readAssignment(assignment), mismatch);
  for (const bad of [
    "",
    "F".repeat(64),
    "g".repeat(64),
    expected.slice(1),
    expected + "0",
    " " + expected,
    expected + "\n",
  ])
    await assert.rejects(readAssignment(assignment, bad), mismatch);
  assert.equal(read.mock.callCount(), 0);

  const block = new Blob([new Uint8Array(1024 * 1024)]);
  const huge = new File([...Array.from({ length: 46 }, () => block), "x"], "oversize");
  const oversized = mock.method(huge, "arrayBuffer");
  await assert.rejects(readAssignment(huge, expected), invalid);
  assert.equal(oversized.mock.callCount(), 0);
  await assert.rejects(readAssignment(new File([], "empty"), expected), invalid);
  const short = file(original);
  mock.method(short, "arrayBuffer", async () => new ArrayBuffer(1));
  await assert.rejects(readAssignment(short, expected), invalid);

  await assert.rejects(readAssignment(assignment, digest(alternate)), mismatch);
  for (const bytes of tampered)
    await assert.rejects(readAssignment(file(bytes), expected), mismatch);
  const anotherId = Buffer.from(JSON.stringify(platformFields.with(9, "AA")));
  await assert.rejects(readAssignment(file(anotherId), digest(platform)), mismatch);
  assert.equal(decoded.mock.callCount(), 0);
  assert.equal(parsed.mock.callCount(), 0);
  assert.equal(imported.mock.callCount(), 0);
  assert.equal(storage, 0);

  // A matching digest reaches the ordinary schema checks. Only a well-formed
  // assignment can reach the deliberately unavailable storage boundary.
  const malformed = Buffer.from("[]");
  await assert.rejects(readAssignment(file(malformed), digest(malformed)), invalid);
  assert.equal(parsed.mock.callCount(), 1);
  assert.equal(storage, 0);
  await assert.rejects(readAssignment(assignment, expected), { message: "retry-unavailable" });
  assert.equal(imported.mock.callCount(), 1);
  const key = imported.mock.calls[0]?.arguments[1];
  assert(key instanceof Uint8Array && key.length === 32 && key.every((b) => b === 0));
  assert.equal(storage, 1);
  for (const invalidFields of [
    platformFields.slice(0, 9),
    platformFields.with(0, "safevote-test-assignment-1"),
    platformFields.with(6, null).with(7, null),
    platformFields.with(6, null),
    platformFields.with(7, null),
    ...[null, [], "", "A", "AA==", "+/8", "-_9", "AA\n", "A".repeat(1365)].map((x) =>
      platformFields.with(9, x),
    ),
  ]) {
    const bad = Buffer.from(JSON.stringify(invalidFields));
    await assert.rejects(readAssignment(file(bad), digest(bad)), /assignment|invalid-response/);
  }
  await assert.rejects(readOriginalAssignmentInput(file(platform), digest(platform)), invalid);
  assert.equal(imported.mock.callCount(), 1);
  assert.equal(storage, 1);
  for (const length of [0, 1024])
    assert.throws(
      () => privatePlatformAssignment(pins, handle, current, prior, Buffer.alloc(length)),
      invalid,
    );

  // Open an empty retry database so the validated private assignment is returned.
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: {
      open() {
        const request = Object.assign(new EventTarget(), {
          result: Object.assign(new EventTarget(), { close() {} }),
        });
        queueMicrotask(() => request.dispatchEvent(new Event("success")));
        return request;
      },
    },
  });
  for (const id of [Buffer.of(0), rawId, Buffer.alloc(1023, 0xff)]) {
    const raw = privatePlatformAssignment(pins, handle, current, prior, id);
    const opened = await readAssignment(file(raw), digest(raw));
    assert.deepEqual(opened.rawId, Uint8Array.from(id));
    assert.deepEqual(opened.prior, {
      credential: Uint8Array.from(prior.credential),
      evidence: Uint8Array.from(prior.history),
    });
    assert.equal("rawId" in opened.input, false);
    opened.retry.close();
  }
  const ordinary = await readAssignment(assignment, expected);
  assert.equal("rawId" in ordinary, false);
  ordinary.retry.close();
  const converted = await readAssignment(file(bound.bytes), bound.code);
  assert.deepEqual(converted.rawId, Uint8Array.from(rawId));
  assert.deepEqual(converted.prior, ordinary.prior);
  assert.deepEqual(converted.input, ordinary.input);
  converted.retry.close();
} finally {
  mock.restoreAll();
  if (originalStorage) Object.defineProperty(globalThis, "indexedDB", originalStorage);
  else Reflect.deleteProperty(globalThis, "indexedDB");
}
console.log("Assignment digest verified before parsing, importing a retry key or opening storage.");
