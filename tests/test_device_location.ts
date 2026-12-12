import assert from "node:assert/strict";
import { readDeviceLocation } from "../remote/format2/device-location.ts";

const assignment = Buffer.alloc(32, 1);
const reviewer = Buffer.alloc(32, 2);
const signature = Buffer.alloc(64, 3);
const paths = Buffer.from("holder\0unlock\0checkpoint");
const header = (tag: number) => Buffer.concat([Buffer.from("SVL1"), Buffer.of(tag), assignment]);
const retention = Buffer.concat([header(1), reviewer, paths]);
const restart = Buffer.concat([header(2), reviewer, signature, paths]);

const base = {
  assignment: assignment.toString("hex"),
  folder: "holder",
  unlockFolder: "unlock",
  checkpointFolder: "checkpoint",
};
assert.deepEqual(readDeviceLocation(retention, "retain"), {
  ...base,
  reviewer,
  signature: undefined,
});
assert.deepEqual(readDeviceLocation(restart, "resume"), { ...base, reviewer, signature });

for (const operation of ["retain", "resume"] as const) {
  const valid = operation === "retain" ? retention : restart;
  const credentials = operation === "retain" ? reviewer : Buffer.concat([reviewer, signature]);
  const start = Buffer.concat([header(operation === "retain" ? 1 : 2), credentials]);
  for (const malformed of [
    Buffer.concat([assignment, paths]), // old unversioned IPC
    Buffer.concat([Buffer.from("SVL2"), valid.subarray(4)]),
    Buffer.concat([header(3), credentials, paths]),
    operation === "retain" ? restart : retention,
    start.subarray(0, -1),
    Buffer.concat([start, Buffer.from("holder\0unlock")]),
    Buffer.concat([start, Buffer.from("holder\0\0checkpoint")]),
    Buffer.concat([start, paths, Buffer.of(0)]),
    Buffer.concat([start, paths, Buffer.of(255)]),
    Buffer.concat([start, Buffer.alloc(4097, 65), Buffer.from("\0u\0c")]),
  ]) {
    assert.throws(() => readDeviceLocation(malformed, operation), /device-refused/);
  }
  assert.deepEqual(readDeviceLocation(Buffer.concat([header(0), paths]), operation), {
    ...base,
    reviewer: undefined,
    signature: undefined,
  });
}
console.log("Versioned device storage packets validated for both operations.");
