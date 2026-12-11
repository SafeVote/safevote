// Identity lookup checks even the private fields it discards. It must work
// without the browser retry store and return no credential or retry material.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mock } from "node:test";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { readAssignmentIdentity } from "../ui/format2-voter/assignment.ts";
import { itemsOf, parse } from "./helpers.ts";

const pins = { definition: "01".repeat(32), election: "ab".repeat(32) };
const handle = Buffer.from("00ff".repeat(16), "hex");
const current = { credential: Buffer.of(1), history: Buffer.of(2) };
const prior = { credential: Buffer.of(3), history: Buffer.of(4) };
const initial = privateAssignment(pins, handle, current);
const replacement = privateAssignment(pins, handle, current, prior);
const code = (raw: Buffer) => hash("sha256", raw);
function file(raw: Buffer) {
  return new File([Uint8Array.from(raw)], "assignment.json");
}
function read(raw: Buffer, expected = code(raw)) {
  return readAssignmentIdentity(file(raw), expected);
}

const original = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
let accesses = 0;
Object.defineProperty(globalThis, "indexedDB", {
  configurable: true,
  get() {
    accesses++;
    throw Error("storage-disabled");
  },
});
const imported = mock.method(crypto.subtle, "importKey");
const cleared = mock.method(Uint8Array.prototype, "fill");
try {
  const expected = { pins, handle: Uint8Array.from(handle) };
  for (const raw of [initial, replacement]) assert.deepEqual(await read(raw), expected);
  // The pins and handle match, and each code authenticates its own file.
  // The original device must still decline the replacement before binding.
  await assert.rejects(readAssignmentIdentity(file(replacement), code(replacement), "original"), {
    message: "assignment",
  });
  assert.deepEqual(
    await readAssignmentIdentity(file(initial), code(initial), "original"),
    expected,
  );
  await assert.rejects(read(replacement, code(initial)), /assignment-mismatch/);
  await assert.rejects(read(initial, "F".repeat(64)), /assignment-mismatch/);

  // Supply a matching digest for each malformed file to exercise the shared
  // parser, including the previous credential and the discarded retry key.
  const fields = itemsOf(parse(replacement.toString()));
  for (const values of [
    fields.with(1, "A".repeat(64)),
    fields.with(2, ""),
    fields.with(3, "ff"),
    fields.with(4, ""),
    fields.with(5, "::::"),
    fields.with(6, null),
    fields.with(7, null),
    fields.with(8, Buffer.alloc(31, 7).toString("base64")),
    fields.slice(0, 8),
  ])
    await assert.rejects(read(Buffer.from(JSON.stringify(values))), /assignment|invalid-response/);
  await assert.rejects(read(Buffer.concat([initial, Buffer.of(10)])), /assignment/);

  assert.equal(imported.mock.callCount(), 0);
  assert.equal(accesses, 0);
  const erased = cleared.mock.calls.map((call) => call.result);
  assert.deepEqual(
    erased,
    [32, 32, 32, 32, 31].map((length) => new Uint8Array(length)),
  );
} finally {
  mock.restoreAll();
  if (original) Object.defineProperty(globalThis, "indexedDB", original);
  else Reflect.deleteProperty(globalThis, "indexedDB");
}
console.log("Assignment identity checked the complete file without a retry key import or storage.");
