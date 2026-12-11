// Small process boundary for device-grants.py. All writes go through the
// same storage API as the retained child. The envelope is opaque test data.
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import {
  consumeDevice,
  createSigningCheckpoint,
  readDevice,
  readSigningCheckpoint,
  retainDevice,
  spendSigningCheckpoint,
} from "../../remote/format2/device-vault.ts";
import { trace } from "./trace.ts";

const [op, folder, unlock, checkpoint] = process.argv.slice(2);
assert(folder && unlock);
if (op === "trace") {
  console.log(JSON.stringify(trace(folder, "device-grants", "deviceGrants", unlock)));
} else if (op === "opener") {
  assert(checkpoint);
  await opener(folder, unlock, checkpoint);
} else {
  // Match the existing test_device_vault.ts crash child.
  const envelope = Buffer.of(0, 17, 0, 254);
  if (op === "retain") {
    if (checkpoint) createSigningCheckpoint(checkpoint);
    retainDevice(folder, unlock, envelope);
  } else if (op === "open") assert.deepEqual(readDevice(folder, unlock), envelope);
  else if (op === "consume") consumeDevice(folder, unlock, envelope);
  else if (op === "refused") {
    // Check a fresh opener and the exact bytes held by a pre-opened one.
    const spent = /^Error: device-vault-spent$/;
    assert.throws(() => readDevice(folder, unlock), spent);
    assert.throws(() => consumeDevice(folder, unlock, envelope), spent);
  } else assert.fail("unknown grant operation");
}

// Keep each opener's original identifier alive across restores. Stop at the
// boundary where the child could call the key, without creating a key.
async function opener(holder: string, key: string, third: string): Promise<void> {
  const id = readSigningCheckpoint(third);
  const envelope = readDevice(holder, key);
  const lines = createInterface({ input: process.stdin });
  console.log("open");
  let phase = "open";
  for await (const command of lines) {
    if (phase === "open" && command === "consume") {
      consumeDevice(holder, key, envelope);
      phase = "granted";
    } else if (phase === "granted" && (command === "claim" || command === "lose")) {
      try {
        spendSigningCheckpoint(third, id);
      } catch (error) {
        assert(error instanceof Error && error.message === "device-vault-spent");
        console.log("refused");
        break;
      }
      if (command === "lose") process.kill(process.pid, "SIGKILL");
      phase = "permitted";
    } else if (phase === "permitted" && command === "dispatch") {
      console.log("dispatch");
      break;
    } else assert.fail("invalid opener action");
    console.log(phase);
  }
}
