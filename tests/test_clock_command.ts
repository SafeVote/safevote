// Exercise the native, test-only clock boundary independently of either store.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import {
  clockDecision,
  verifiedWindow,
  verifiedWindowHead,
  verifyHead,
} from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { item } from "./helpers.ts";

const { pin, election, prefixes, valid, wrongRoll } = amendedFixture();
const pins = { definition: pin, election };
// The locked definition, one amendment and both amendments are manual.
// The last history also contains a credential replacement.
for (const history of [item(prefixes, 0), item(prefixes, 1), valid])
  assert.deepEqual(await verifiedWindowHead(pins, history), {
    ...(await verifyHead(pins, history)),
    window: null,
  });
assert.equal(await verifiedWindow(pins, valid), null);
await assert.rejects(verifiedWindow(pins, wrongRoll));
await assert.rejects(verifiedWindow(pins, valid.subarray(0, -1)));
await assert.rejects(verifiedWindow({ ...pins, election: "0".repeat(64) }, valid));
await assert.rejects(verifiedWindow({ ...pins, definition: "0".repeat(64) }, valid));

const w = { opens: 100, closes: 200 };
for (const [action, high, now, pending, expected, allowed] of [
  ["reserve", 0, 99, false, 99, false],
  ["reserve", 99, 100, false, 100, true],
  ["reserve", 100, 199, true, 199, true],
  ["reserve", 199, 200, false, 200, false],
  ["reserve", 200, 199, false, 200, false],
  ["freeze", 200, 199, false, 200, false],
  ["freeze", 199, 200, true, 200, false],
  ["freeze", 201, 200, false, 201, true],
  ["freeze", 0, Number.MAX_SAFE_INTEGER, false, Number.MAX_SAFE_INTEGER, true],
] as const)
  assert.deepEqual(await clockDecision(w, high, now, action, pending), { high: expected, allowed });
for (const invalid of [-1, 1.5, NaN, Infinity, 2 ** 53])
  await assert.rejects(clockDecision(w, 0, invalid, "reserve", false), /invalid-arguments/);

function refuse(args: string[], data: Buffer, reason: string): void {
  const result = runPublicVerifier(".lake/build/bin/safevote", args, data);
  assert(!result.error);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.length, 0);
  assert.equal(result.stdout.toString(), "refuse " + reason + "\n");
}
const args = ["clock-decision", "test"];
const input = Buffer.alloc(33);
input.writeBigUInt64BE(100n, 1);
input.writeBigUInt64BE(200n, 9);
// The mode is refused before the CLI reads stdin. Avoid racing its exit with a history write.
refuse(["verify-window", "live", pin, election], Buffer.alloc(0), "invalid-arguments");
refuse(["clock-decision", "live"], input, "invalid-arguments");
refuse([...args, "extra"], input, "invalid-arguments");
refuse(args, input.subarray(1), "invalid-wire");
refuse(args, Buffer.concat([input, Buffer.alloc(1)]), "limits.exceeded");
for (const offset of [1, 9, 17, 25]) {
  const unsafe = Buffer.from(input);
  unsafe.writeBigUInt64BE(1n << 53n, offset);
  refuse(args, unsafe, "invalid-wire");
}
input[0] = 3;
refuse(args, input, "invalid-wire");
input[0] = 0;
input.writeBigUInt64BE(100n, 9);
refuse(args, input, "invalid-wire");
console.log("Signed rehearsal windows and bounded admission clock decisions passed.");
