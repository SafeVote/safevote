// Test authority rotation and failure against the same Lean setup used by
// make dev. The deployment owns the callbacks. No private keys enter setup.
import assert from "node:assert/strict";
import { createTestAuthorities } from "../remote/format2/authorities.ts";
import { openTestRoll } from "../remote/format2/enrollment.ts";
import { provisionTestElection } from "../remote/format2/setup.ts";
import { verifyHead } from "../remote/format2/recording.ts";

async function nextRoll() {
  const roll = await openTestRoll();
  try {
    return roll.keys;
  } finally {
    await roll.close();
  }
}
const authorities = createTestAuthorities();
const bad = await nextRoll();
await assert.rejects(
  provisionTestElection(bad, {
    ...authorities,
    intake: { ...authorities.intake, publicKey: Buffer.alloc(2048) },
  }),
  /invalid-authority-key/,
);
await assert.rejects(provisionTestElection(bad, authorities), /unverified-enrollment/);
const calls: string[] = [];
const refusing = {
  ...authorities.east.row,
  async sign(kind: string): Promise<Uint8Array> {
    calls.push(kind);
    throw Error("authority-offline");
  },
};
await assert.rejects(
  provisionTestElection(await nextRoll(), {
    ...authorities,
    east: { ...authorities.east, row: refusing },
    west: { ...authorities.west, row: { ...refusing, publicKey: authorities.west.row.publicKey } },
  }),
  /authority-offline/,
);
assert.deepEqual(calls, ["ceremony-commit"]);

// Replace one callback's public key after the call, and change its function
// on the input object. Neither change may affect an in-flight ceremony.
const original = authorities.issuer.record;
const mutable = { publicKey: Buffer.from(original.publicKey), sign: original.sign.bind(original) };
const roll = await nextRoll();
const result = provisionTestElection(roll, {
  ...authorities,
  issuer: { ...authorities.issuer, record: mutable },
});
mutable.publicKey.fill(0);
mutable.sign = refusing.sign.bind(refusing);
const election = await result;
assert.equal((await verifyHead(election.pins, election.history)).size, 7);
assert.deepEqual(calls, ["ceremony-commit"]);
for (const voter of [election.primary, election.second, election.replacement])
  assert.deepEqual(new Set(Reflect.ownKeys(voter)), new Set(["handle", "credential"]));
console.log(
  "Setup enforced one-use enrollment, stopped on signer refusal and retained the original role bindings.",
);
