// Check the detached approval against an independent statement and drive the reviewer's CLI.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { restartStatement, verifyRestartApproval } from "../remote/format2/restart-approval.ts";

const id = randomBytes(32);
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const { x } = publicKey.export({ format: "jwk" });
assert(x);
const reviewer = Buffer.from(x, "base64url");
const statement = Buffer.concat([Buffer.from("safevote/holder-restart/v1\0", "ascii"), id]);
assert.deepEqual(restartStatement(id), statement);
const signature = sign(null, statement, privateKey);
verifyRestartApproval(id, reviewer, signature);

const refusal = { message: "restart.signature" };
for (const wrongLength of [0, 31, 33]) {
  assert.throws(() => restartStatement(Buffer.alloc(wrongLength)), refusal);
  assert.throws(() => verifyRestartApproval(id, Buffer.alloc(wrongLength), signature), refusal);
}
for (const n of [0, 63, 65])
  assert.throws(() => verifyRestartApproval(id, reviewer, Buffer.alloc(n)), refusal);
const changed = Buffer.from(signature);
changed.writeUInt8(changed.readUInt8(0) ^ 1);
assert.throws(() => verifyRestartApproval(id, reviewer, changed), refusal);
assert.throws(() => verifyRestartApproval(randomBytes(32), reviewer, signature), refusal);
assert.throws(() => verifyRestartApproval(id, Buffer.alloc(32, 255), signature), refusal);
assert.throws(() => verifyRestartApproval(id, reviewer, sign(null, id, privateKey)), refusal);
const otherPurpose = Buffer.concat([Buffer.from("safevote/holder-login/v1\0"), id]);
assert.throws(
  () => verifyRestartApproval(id, reviewer, sign(null, otherPurpose, privateKey)),
  refusal,
);
const otherKey = generateKeyPairSync("ed25519").privateKey;
assert.throws(() => verifyRestartApproval(id, reviewer, sign(null, statement, otherKey)), refusal);

function run(input: string, args: string[] = []) {
  const result = spawnSync(process.execPath, ["scripts/dev/approve-restart.ts", ...args], {
    input,
    encoding: "utf8",
    timeout: 5000,
  });
  assert.ifError(result.error);
  return result;
}
const request = id.toString("hex");
const accepted = run(request + "\napprove\napprove\n");
assert.equal(accepted.status, 0, accepted.stderr);
assert.equal(accepted.stderr, "");
const output = accepted.stdout.trimEnd().split("\n");
assert.equal(output.length, 5);
const pinned = /^Restart reviewer key ([a-f0-9]{64})$/.exec(output[0] ?? "")?.[1];
const detached = /^Restart approval ([a-f0-9]{128})$/.exec(output[4] ?? "")?.[1];
assert(pinned && detached);
assert.deepEqual(output.slice(1, 4), [
  "Restart request",
  "Restart request " + request,
  "Type approve to authorize one restart",
]);
const detachedSig = Buffer.from(detached, "hex");
assert(
  verify(
    null,
    statement,
    {
      key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(pinned, "hex").toString("base64url") },
      format: "jwk",
    },
    detachedSig,
  ),
);
verifyRestartApproval(id, Buffer.from(pinned, "hex"), detachedSig);
assert.throws(() => verifyRestartApproval(id, reviewer, detachedSig), refusal);
for (const input of [
  request + "\n",
  request + "\ndecline\n",
  request + "\n approve\n",
  "bad\napprove\n",
  "a".repeat(63) + "\napprove\n",
]) {
  const rejected = run(input);
  assert.equal(rejected.status, 1);
  assert.doesNotMatch(rejected.stdout, /^Restart approval /m);
  assert.doesNotMatch(rejected.stdout, new RegExp(pinned));
}
const args = run("", ["unexpected"]);
assert.equal(args.status, 2);
assert.equal(args.stdout, "");
console.log("Verified the reviewer's one-session approval, request binding and refusal paths.");
