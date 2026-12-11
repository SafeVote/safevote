// The device needs the original credential and history before binding.
// Verify the whole file without opening a retry slot or exposing its key.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mock } from "node:test";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { readOriginalAssignmentInput } from "../ui/format2-voter/assignment.ts";
import { itemsOf, parse } from "./helpers.ts";

const pins = { definition: "01".repeat(32), election: "ab".repeat(32) };
const handle = Buffer.from("00ff".repeat(16), "hex");
const current = { credential: Buffer.of(1), history: Buffer.of(2) };
const prior = { credential: Buffer.of(3), history: Buffer.of(4) };
const initial = privateAssignment(pins, handle, current);
const replacement = privateAssignment(pins, handle, current, prior);
const code = (raw: Buffer) => hash("sha256", raw);
function read(raw: Buffer, expected = code(raw)) {
  return readOriginalAssignmentInput(new File([Uint8Array.from(raw)], "assignment.json"), expected);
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
const reads = mock.method(File.prototype, "arrayBuffer");
const imported = mock.method(crypto.subtle, "importKey");
const cleared = mock.method(Uint8Array.prototype, "fill");
try {
  // The pins and handle match, and each code authenticates its own file.
  // The original device must still decline the replacement before binding.
  await assert.rejects(read(replacement), { message: "assignment" });
  assert.deepEqual(await read(initial), {
    pins,
    input: {
      pin: Uint8Array.from(Buffer.from(pins.definition, "hex")),
      code: Uint8Array.from(Buffer.from(pins.election, "hex")),
      handle: Uint8Array.from(handle),
      credential: Uint8Array.from(current.credential),
      evidence: Uint8Array.from(current.history),
    },
  });
  await assert.rejects(read(replacement, code(initial)), /assignment-mismatch/);
  await assert.rejects(read(initial, "F".repeat(64)), /assignment-mismatch/);

  // Supply a matching digest for each malformed file to exercise the shared
  // parser, including the previous credential and the discarded retry key.
  const fields = itemsOf(parse(initial.toString()));
  for (const values of [
    fields.with(1, "A".repeat(64)),
    fields.with(2, ""),
    fields.with(3, "ff"),
    fields.with(4, ""),
    fields.with(5, "::::"),
    fields.with(6, "AQ=="),
    fields.with(7, "Ag=="),
    fields.with(8, Buffer.alloc(31, 7).toString("base64")),
    fields.slice(0, 8),
  ])
    await assert.rejects(read(Buffer.from(JSON.stringify(values))), /assignment|invalid-response/);
  await assert.rejects(read(Buffer.concat([initial, Buffer.of(10)])), /assignment/);

  assert.equal(imported.mock.callCount(), 0);
  assert.equal(accesses, 0);
  const erased = cleared.mock.calls.map((call) => call.result);
  const files = reads.mock.calls.map((call) => {
    assert(call.this instanceof File);
    return call.this.size;
  });
  assert(files.length > 0);
  // Each actual file read yields two owned buffers, including on a code
  // mismatch or a malformed assignment. Only decoded keys are 31–32 bytes.
  assert(erased.every((bytes) => bytes?.every((b) => b === 0)));
  assert.deepEqual(
    erased.filter((bytes) => bytes && bytes.length > 32).map((bytes) => bytes?.length),
    files.flatMap((size) => [size, size]),
  );
  assert.deepEqual(
    erased.filter((bytes) => bytes && bytes.length <= 32),
    [new Uint8Array(32), new Uint8Array(32), new Uint8Array(31)],
  );
} finally {
  mock.restoreAll();
  if (original) Object.defineProperty(globalThis, "indexedDB", original);
  else Reflect.deleteProperty(globalThis, "indexedDB");
}
console.log(
  "Original assignment supplied only the checked pins and ballot input without retry storage.",
);
