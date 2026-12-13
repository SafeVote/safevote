import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import {
  approvalBytes,
  checkKeys,
  verifyApprovals,
  type RepairKeys,
} from "../remote/format2/repair-approval.ts";

const authority = generateKeyPairSync("ed25519");
const reviewer = generateKeyPairSync("ed25519");
const replacement = generateKeyPairSync("ed25519");
const keys: RepairKeys = { authority: authority.publicKey, reviewer: reviewer.publicKey };
const install = JSON.stringify({ purpose: "install", revision: 14, location: "Évora" });
const resume = install.replace("install", "resume");

function approvals(statement: string) {
  // Independently spell the public wire format a detached signer uses.
  const wire = (role: string) => Buffer.from("safevote/poll-repair/v1\0" + role + "\0" + statement);
  return {
    authority: sign(null, wire("authority"), authority.privateKey).toString("hex"),
    reviewer: sign(null, wire("reviewer"), reviewer.privateKey).toString("hex"),
  };
}

const pair = approvals(install);
verifyApprovals(keys, install, pair);
verifyApprovals(keys, resume, approvals(resume));
for (const changed of [
  resume,
  install.replace("14", "15"),
  install.normalize("NFD"),
  install + "\n",
])
  assert.throws(() => verifyApprovals(keys, changed, pair), /repair.signature/);

assert.throws(
  () => verifyApprovals(keys, install, { authority: pair.reviewer, reviewer: pair.authority }),
  /repair.signature/,
);
assert.throws(
  () =>
    verifyApprovals(keys, install, {
      ...pair,
      reviewer: sign(null, approvalBytes("authority", install), reviewer.privateKey).toString(
        "hex",
      ),
    }),
  /repair.signature/,
);
for (const role of ["authority", "reviewer"] as const) {
  assert.throws(() => verifyApprovals({ ...keys, [role]: replacement.publicKey }, install, pair));
  for (const corrupt of [
    "A" + pair[role].slice(1),
    pair[role].slice(2),
    pair[role] + "\n",
    pair[role].slice(0, -1) + "!",
    "00".repeat(64),
  ])
    assert.throws(() => verifyApprovals(keys, install, { ...pair, [role]: corrupt }));
}

const sameKey = createPublicKey({
  format: "jwk",
  key: authority.publicKey.export({ format: "jwk" }),
});
for (const wrong of [
  authority.publicKey,
  sameKey,
  reviewer.privateKey,
  generateKeyPairSync("x25519").publicKey,
])
  assert.throws(
    () => checkKeys({ authority: authority.publicKey, reviewer: wrong }),
    /repair.keys/,
  );
assert.throws(() => Reflect.apply(checkKeys, undefined, [{ authority: authority.publicKey }]));
assert.throws(() =>
  Reflect.apply(verifyApprovals, undefined, [keys, install, { authority: pair.authority }]),
);
assert.throws(() =>
  Reflect.apply(verifyApprovals, undefined, [keys, install, { ...pair, extra: 1 }]),
);
assert.throws(() => Reflect.apply(approvalBytes, undefined, ["other", install]), /repair.role/);
for (const invalid of ["", "\ud800", "x".repeat(65_537), "é".repeat(32_769), 42, Buffer.from("x")])
  assert.throws(
    () => Reflect.apply(approvalBytes, undefined, ["authority", invalid]),
    /repair.statement/,
  );
const boundary = "é".repeat(32_768);
verifyApprovals(keys, boundary, approvals(boundary));

console.log("Two detached repair approvals bound the exact statement, purpose and signer roles.");
