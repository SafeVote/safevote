// Hash the exact private handoff independently of the browser reader. A
// mismatched assignment must never supply pins, a retry key or an IDB scope.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mock } from "node:test";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { readAssignment } from "../ui/format2-voter/assignment.ts";
import { itemsOf, parse, textOf } from "./helpers.ts";

const pins = { definition: "12".repeat(32), election: "ab".repeat(32) };
const current = { credential: Buffer.of(1, 2), history: Buffer.of(3, 4) };
const prior = { credential: Buffer.of(5, 6), history: Buffer.of(7, 8) };
const original = privateAssignment(pins, Buffer.alloc(32, 9), current, prior);
const alternate = privateAssignment(pins, Buffer.alloc(32, 10), current);
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const expected = digest(original);
const file = (data: Buffer) => new File([Uint8Array.from(data)], "assignment.json");
const mismatch = { message: "assignment-mismatch" };
const invalid = { message: "assignment" };

// Each field mutation keeps a valid base64 string of the original length.
const fields = itemsOf(parse(original.toString("utf8")));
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
} finally {
  mock.restoreAll();
  if (originalStorage) Object.defineProperty(globalThis, "indexedDB", originalStorage);
  else Reflect.deleteProperty(globalThis, "indexedDB");
}
console.log("Assignment digest verified before parsing, importing a retry key or opening storage.");
