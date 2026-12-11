// Small process boundary for device-grants.py. All writes go through the
// same storage API as the retained child. The envelope is opaque test data.
import assert from "node:assert/strict";
import { consumeDevice, readDevice, retainDevice } from "../../remote/format2/device-vault.ts";
import { trace } from "./trace.ts";

const [op, folder, unlock] = process.argv.slice(2);
assert(folder && unlock);
if (op === "trace") {
  console.log(JSON.stringify(trace(folder, "device-grants", "deviceGrants", unlock)));
} else {
  // Match the existing test_device_vault.ts crash child.
  const envelope = Buffer.of(0, 17, 0, 254);
  if (op === "retain") retainDevice(folder, unlock, envelope);
  else if (op === "open") assert.deepEqual(readDevice(folder, unlock), envelope);
  else if (op === "consume") consumeDevice(folder, unlock, envelope);
  else if (op === "refused") {
    // Check a fresh opener and the exact bytes held by a pre-opened one.
    const spent = /^Error: device-vault-spent$/;
    assert.throws(() => readDevice(folder, unlock), spent);
    assert.throws(() => consumeDevice(folder, unlock, envelope), spent);
  } else assert.fail("unknown grant operation");
}
