// Private to the synthetic device child. The caller supplies an independent
// random unlock key, clears it afterwards and controls one-time use separately.
import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createPrivateKey,
  randomBytes,
} from "node:crypto";
import { testPublicKey, type TestKey } from "./checkpoint.ts";
import type { EnrollmentScope } from "./enrollment-proof.ts";

const magic = Buffer.from("SVE1");
const domain = Buffer.from("safevote-test-device-v1\0");
const reviewedDomain = Buffer.from("safevote-test-device-reviewed-v1\0");
const nonceBytes = 12;
const tagBytes = 16;
const payload = magic.length + nonceBytes;
// Three scope digests, handle, composite public key, then the two PKCS#8 DERs.
const publicStart = 4 * 32;
const mlStart = publicStart + 2049;
const ecStart = mlStart + 54;
const plainBytes = ecStart + 185;

function exact(value: Uint8Array, size: number): void {
  if (
    !(value instanceof Uint8Array) ||
    !(value.buffer instanceof ArrayBuffer) ||
    value.byteLength !== size
  )
    throw Error("device-envelope");
}

function digest(value: string): Buffer {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) throw Error("device-envelope");
  return Buffer.from(value, "hex");
}

// SVE1 accepts only the pinned Node profile: a 32-byte ML-DSA-65 seed
// and a 48-byte P-384 scalar with its uncompressed public point.
function checkDer(ml: Buffer, ec: Buffer): void {
  if (
    ml.length !== 54 ||
    ec.length !== 185 ||
    ml.toString("hex", 0, 22) !== "3034020100300b060960864801650304031204228020" ||
    ec.toString("hex", 0, 35) !==
      "3081b6020100301006072a8648ce3d020106052b8104002204819e30819b0201010430" ||
    ec.toString("hex", 83, 88) !== "a164036200"
  )
    throw Error("device-envelope");
  // Import alone can accept an embedded point unrelated to the scalar.
  // Derive it independently without asking either key to sign anything.
  const curve = createECDH("secp384r1");
  curve.setPrivateKey(ec.subarray(35, 83));
  if (!curve.getPublicKey().equals(ec.subarray(88))) throw Error("device-envelope");
}

// A checkpointed envelope requires the independently held grant identifier.
// Omitting the identifier, changing it or moving to an unguarded signer
// changes the authenticated data, even under the same assignment and key.
function associatedData(assignment: string, checkpoint?: Buffer, reviewer?: Buffer) {
  const fields = [reviewer === undefined ? domain : reviewedDomain, magic, digest(assignment)];
  if (checkpoint !== undefined) {
    exact(checkpoint, 32);
    fields.push(checkpoint);
  }
  if (reviewer !== undefined) {
    if (checkpoint === undefined) throw Error("device-envelope");
    exact(reviewer, 32);
    fields.push(reviewer);
  }
  return Buffer.concat(fields);
}

export function sealDevice(
  pair: TestKey,
  scope: EnrollmentScope,
  handle: Uint8Array,
  assignment: string,
  unlock: Uint8Array,
  checkpoint?: Buffer,
  reviewer?: Buffer,
): Buffer {
  let ml: Buffer | undefined;
  let ec: Buffer | undefined;
  let plain: Buffer | undefined;
  try {
    exact(unlock, 32);
    exact(handle, 32);
    const aad = associatedData(assignment, checkpoint, reviewer);
    const { mlDsa, p384 } = pair;
    const publicKey = testPublicKey({ mlDsa, p384 });
    ml = mlDsa.export({ type: "pkcs8", format: "der" });
    ec = p384.export({ type: "pkcs8", format: "der" });
    checkDer(ml, ec);
    plain = Buffer.concat([
      digest(scope.definition),
      digest(scope.roll),
      digest(scope.code),
      handle,
      publicKey,
      ml,
      ec,
    ]);
    const nonce = randomBytes(nonceBytes);
    const cipher = createCipheriv("aes-256-gcm", unlock, nonce, { authTagLength: tagBytes });
    cipher.setAAD(aad);
    return Buffer.concat([magic, nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  } catch {
    throw Error("device-envelope");
  } finally {
    ml?.fill(0);
    ec?.fill(0);
    plain?.fill(0);
  }
}

export function unsealDevice(
  data: Uint8Array,
  assignment: string,
  unlock: Uint8Array,
  checkpoint?: Buffer,
  reviewer?: Buffer,
): { pair: TestKey; scope: EnrollmentScope; handle: Buffer } {
  let plain: Buffer | undefined;
  try {
    exact(unlock, 32);
    exact(data, payload + plainBytes + tagBytes);
    const packet = Buffer.from(data);
    if (!packet.subarray(0, magic.length).equals(magic)) throw Error("device-envelope");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      unlock,
      packet.subarray(magic.length, payload),
      { authTagLength: tagBytes },
    );
    decipher.setAAD(associatedData(assignment, checkpoint, reviewer));
    decipher.setAuthTag(packet.subarray(-tagBytes));
    plain = decipher.update(packet.subarray(payload, -tagBytes));
    // No interpretation of provisional plaintext before the tag has verified.
    if (decipher.final().length !== 0 || plain.length !== plainBytes)
      throw Error("device-envelope");
    const ml = plain.subarray(mlStart, ecStart);
    const ec = plain.subarray(ecStart);
    checkDer(ml, ec);
    const pair = {
      mlDsa: createPrivateKey({ type: "pkcs8", format: "der", key: ml }),
      p384: createPrivateKey({ type: "pkcs8", format: "der", key: ec }),
    };
    if (!plain.subarray(publicStart, mlStart).equals(testPublicKey(pair)))
      throw Error("device-envelope");
    return {
      pair,
      scope: {
        definition: plain.toString("hex", 0, 32),
        roll: plain.toString("hex", 32, 64),
        code: plain.toString("hex", 64, 96),
      },
      handle: Buffer.from(plain.subarray(96, publicStart)),
    };
  } catch {
    throw Error("device-envelope");
  } finally {
    plain?.fill(0);
  }
}
