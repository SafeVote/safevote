import assert from "node:assert/strict";
import {
  createCipheriv,
  createPublicKey,
  generateKeyPairSync,
  hash,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { generateTestKey, testPublicKey } from "../remote/format2/checkpoint.ts";
import { sealDevice, unsealDevice } from "../remote/format2/device-envelope.ts";

const refused = /^Error: device-envelope$/;
const pair = generateTestKey();
const scope = {
  definition: hash("sha256", "definition"),
  roll: hash("sha256", "roll"),
  code: hash("sha256", "code"),
};
const handle = randomBytes(32);
const assignment = hash("sha256", "assignment");
const unlock = randomBytes(32);
const publicKey = testPublicKey(pair);
const ml = pair.mlDsa.export({ type: "pkcs8", format: "der" });
const ec = pair.p384.export({ type: "pkcs8", format: "der" });

// Independently construct well-authenticated SVE1 bodies, so rejection of
// malformed plaintext cannot be explained by a bad authentication tag.
function packet(edit?: (plain: Buffer) => void): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", unlock, nonce);
  cipher.setAAD(
    Buffer.concat([Buffer.from("safevote-test-device-v1\0SVE1"), Buffer.from(assignment, "hex")]),
  );
  const plain = Buffer.concat([
    Buffer.from(scope.definition + scope.roll + scope.code, "hex"),
    handle,
    publicKey,
    ml,
    ec,
  ]);
  try {
    edit?.(plain);
    return Buffer.concat([
      Buffer.from("SVE1"),
      nonce,
      cipher.update(plain),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  } finally {
    plain.fill(0);
  }
}

try {
  const sealed = sealDevice(pair, scope, handle, assignment, unlock);
  const another = sealDevice(pair, scope, handle, assignment, unlock);
  assert.equal(sealed.length, 2448);
  assert.equal(sealed.toString("ascii", 0, 4), "SVE1");
  assert(!sealed.subarray(4, 16).equals(another.subarray(4, 16)));
  for (const field of [
    ml,
    ec,
    Buffer.from(publicKey),
    handle,
    unlock,
    ...Object.values(scope).map((d) => Buffer.from(d, "hex")),
    Buffer.from(assignment, "hex"),
  ]) {
    assert(!sealed.includes(field));
  }

  const view = new Uint8Array(sealed.length + 8);
  view.set(sealed, 4);
  for (const data of [view.subarray(4, -4), another, packet()]) {
    const restored = unsealDevice(data, assignment, unlock);
    assert.deepEqual(restored.scope, scope);
    assert(restored.handle.equals(handle));
    assert.deepEqual(testPublicKey(restored.pair), publicKey);
    const challenge = randomBytes(32);
    for (const [key, algorithm] of [
      ["mlDsa", null],
      ["p384", "sha384"],
    ] as const) {
      const signature = sign(algorithm, challenge, restored.pair[key]);
      assert(verify(algorithm, challenge, createPublicKey(pair[key]), signature));
    }
    restored.handle.fill(0);
    assert(unsealDevice(data, assignment, unlock).handle.equals(handle));
  }
  assert(sealed.equals(view.subarray(4, -4)));

  for (const offset of [0, 3, 4, 15, 16, 48, 80, 112, 144, 2193, 2247, 2431, 2432, 2447]) {
    const changed = Buffer.from(sealed);
    changed[offset] = changed.readUInt8(offset) ^ 1;
    assert.throws(() => unsealDevice(changed, assignment, unlock), refused);
  }
  for (const invalid of [
    Buffer.alloc(0),
    sealed.subarray(1),
    sealed.subarray(0, -1),
    Buffer.concat([sealed, Buffer.alloc(1)]),
    Buffer.alloc(1 << 20),
  ]) {
    assert.throws(() => unsealDevice(invalid, assignment, unlock), refused);
  }
  assert.throws(() => unsealDevice(sealed, scope.code, unlock), refused);
  assert.throws(() => unsealDevice(sealed, assignment, randomBytes(32)), refused);
  for (const invalid of [
    assignment.toUpperCase(),
    assignment.slice(1),
    assignment + "0",
    "g".repeat(64),
  ]) {
    assert.throws(() => sealDevice(pair, scope, handle, invalid, unlock), refused);
    assert.throws(() => unsealDevice(sealed, invalid, unlock), refused);
    for (const key of Object.keys(scope))
      assert.throws(
        () => sealDevice(pair, { ...scope, [key]: invalid }, handle, assignment, unlock),
        refused,
      );
  }
  for (const invalid of [
    Buffer.alloc(31),
    Buffer.alloc(33),
    new Uint8Array(new SharedArrayBuffer(32)),
  ]) {
    assert.throws(() => sealDevice(pair, scope, invalid, assignment, unlock), refused);
    assert.throws(() => sealDevice(pair, scope, handle, assignment, invalid), refused);
    assert.throws(() => unsealDevice(sealed, assignment, invalid), refused);
  }
  for (const invalid of [
    { ...pair, mlDsa: createPublicKey(pair.mlDsa) },
    { ...pair, mlDsa: generateKeyPairSync("ml-dsa-44").privateKey },
    { ...pair, p384: generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey },
  ])
    assert.throws(() => sealDevice(invalid, scope, handle, assignment, unlock), refused);

  // Public key halves, both DER algorithm headers, ML seed and EC scalar.
  // In particular the last edit preserves the embedded P-384 public point.
  for (const offset of [128, 128 + 1952, 2177, 2231, 2177 + 22, 2231 + 82]) {
    const malformed = packet((plain) => {
      plain[offset] = plain.readUInt8(offset) ^ 1;
    });
    assert.throws(() => unsealDevice(malformed, assignment, unlock), refused);
  }
} finally {
  ml.fill(0);
  ec.fill(0);
  unlock.fill(0);
}
console.log(
  "Device envelope verified both restored keys and refused altered or mismatched inputs.",
);
