// Narrow adapters for injected AWS SDK v3 aggregate KMS and S3 clients.
// No credentials are loaded and no infrastructure is created on import.
import { createHash, createPublicKey } from "node:crypto";
import { B } from "../remote/shared.ts";

const { need } = B;
const algorithm = "RSASSA_PSS_SHA_256";
const sha256 = (data) => createHash("sha256").update(data).digest("base64");
export async function kmsIntakeSigner(kms, keyArn, pinnedModulus) {
  need(/^arn:[a-z0-9-]+:kms:[a-z0-9-]+:\d{12}:key\/[a-zA-Z0-9-]+$/.test(keyArn), "pin-key-arn");
  const info = await kms.getPublicKey({ KeyId: keyArn });
  need(
    info.KeyId === keyArn &&
      info.KeyUsage === "SIGN_VERIFY" &&
      info.KeySpec === "RSA_2048" &&
      info.SigningAlgorithms.includes(algorithm),
    "wrong-signing-key",
  );
  const jwk = createPublicKey({
    key: Buffer.from(info.PublicKey),
    format: "der",
    type: "spki",
  }).export({
    format: "jwk",
  });
  need(
    jwk.e === "AQAB" && Buffer.from(jwk.n, "base64url").toString("hex") === pinnedModulus,
    "wrong-signing-key",
  );
  return async (message) => {
    need(message instanceof Uint8Array && message.length === 32, "invalid-receipt-message");
    // The box profile signs its 32-byte domain hash *as the message*.
    const result = await kms.sign({
      KeyId: keyArn,
      Message: message,
      MessageType: "RAW",
      SigningAlgorithm: algorithm,
    });
    need(
      result.KeyId === keyArn &&
        result.SigningAlgorithm === algorithm &&
        result.Signature?.length === 256,
      "invalid-kms-response",
    );
    return Buffer.from(result.Signature).toString("hex");
  };
}

export function s3Archive(s3, { bucket, owner, pin, retainUntil }) {
  const deadline = new Date(retainUntil);
  need(
    bucket &&
      /^\d{12}$/.test(owner) &&
      /^[a-f0-9]{64}$/.test(pin) &&
      deadline.getTime() > Date.now(),
    "invalid-archive-configuration",
  );
  const scope = { Bucket: bucket, ExpectedBucketOwner: owner };
  function key(k) {
    need(
      k.startsWith(pin + "/slots/") && /^\d{10}$/.test(k.slice(pin.length + 7)),
      "wrong-archive-key",
    );
    return { ...scope, Key: k };
  }
  const validVersion = (v) => typeof v === "string" && v.length > 0 && v !== "null";
  return {
    async createOnce(k, body) {
      need(
        Buffer.isBuffer(body) && body.length <= 1048577 && deadline.getTime() > Date.now(),
        "invalid-retention-request",
      );
      try {
        const r = await s3.putObject({
          ...key(k),
          IfNoneMatch: "*",
          Body: body,
          ChecksumAlgorithm: "SHA256",
          ChecksumSHA256: sha256(body),
          ObjectLockMode: "COMPLIANCE",
          ObjectLockRetainUntilDate: deadline,
        });
        need(validVersion(r.VersionId), "missing-object-version");
      } catch (err) {
        // Another writer won. The caller always re-reads the protected version.
        if (err.$metadata?.httpStatusCode !== 412) throw err;
      }
    },
    async read(k) {
      let object;
      try {
        object = await s3.getObject({ ...key(k), ChecksumMode: "ENABLED" });
      } catch (err) {
        if (err.name !== "NoSuchKey" || err.$metadata?.httpStatusCode !== 404) throw err;
        // A delete marker can hide a protected version. Fail closed on an
        // ambiguous response or concurrent writer and retry the entire operation.
        const prior = await s3.listObjectVersions({ ...scope, Prefix: k, MaxKeys: 1 });
        need(
          prior.IsTruncated === false && !prior.Versions?.length && !prior.DeleteMarkers?.length,
          "archive-history-present",
        );
        return null;
      }
      try {
        need(
          validVersion(object.VersionId) &&
            object.ObjectLockMode === "COMPLIANCE" &&
            object.ObjectLockRetainUntilDate >= deadline &&
            deadline.getTime() > Date.now(),
          "insufficient-retention",
        );
        need(object.ContentLength > 0 && object.ContentLength <= 1048577, "invalid-object-size");
        const data = Buffer.from(await object.Body.transformToByteArray());
        need(
          data.length === object.ContentLength && object.ChecksumSHA256 === sha256(data),
          "archive-checksum",
        );
        return { bytes: data, version: object.VersionId };
      } finally {
        object.Body?.destroy?.();
      }
    },
  };
}
