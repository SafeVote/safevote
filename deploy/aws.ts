// Narrow adapters for injected AWS SDK v3 aggregate KMS and S3 clients.
// No credentials are loaded and no infrastructure is created on import.
import { createHash, createPublicKey } from "node:crypto";
import { need, type Archive, type Stored } from "./postgres/wire.ts";

// Only the calls and fields used here. The SDK's aggregate clients satisfy
// these shapes, and so does a test double with no network access.
export type KmsClient = {
  getPublicKey(input: { KeyId: string }): Promise<{
    KeyId?: string | undefined;
    KeyUsage?: string | undefined;
    KeySpec?: string | undefined;
    SigningAlgorithms?: string[] | undefined;
    PublicKey?: Uint8Array | undefined;
  }>;
  sign(input: {
    KeyId: string;
    Message: Uint8Array;
    MessageType: "RAW";
    SigningAlgorithm: typeof algorithm;
  }): Promise<{
    KeyId?: string | undefined;
    SigningAlgorithm?: string | undefined;
    Signature?: Uint8Array | undefined;
  }>;
};
type Scope = { Bucket: string; ExpectedBucketOwner: string };
type ObjectKey = Scope & { Key: string };
export type PutObjectInput = ObjectKey & {
  IfNoneMatch: "*";
  Body: Buffer;
  ChecksumAlgorithm: "SHA256";
  ChecksumSHA256: string;
  ObjectLockMode: "COMPLIANCE";
  ObjectLockRetainUntilDate: Date;
};
export type GetObjectInput = ObjectKey & { ChecksumMode: "ENABLED" };
export type GetObjectOutput = {
  VersionId?: string | undefined;
  ObjectLockMode?: string | undefined;
  ObjectLockRetainUntilDate?: Date | undefined;
  ContentLength?: number | undefined;
  ChecksumSHA256?: string | undefined;
  Body?: { transformToByteArray(): Promise<Uint8Array>; destroy?(): unknown } | undefined;
};
export type S3Client = {
  putObject(input: PutObjectInput): Promise<{ VersionId?: string | undefined }>;
  getObject(input: GetObjectInput): Promise<GetObjectOutput>;
  listObjectVersions(input: Scope & { Prefix: string; MaxKeys: number }): Promise<{
    IsTruncated?: boolean | undefined;
    Versions?: unknown[] | undefined;
    DeleteMarkers?: unknown[] | undefined;
  }>;
};
export type ArchiveSettings = {
  bucket: string | undefined;
  owner: string | undefined;
  pin: string | undefined;
  retainUntil: string | Date | undefined;
};

const algorithm = "RSASSA_PSS_SHA_256";
const sha256 = (data: Uint8Array): string => createHash("sha256").update(data).digest("base64");
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
// SDK service errors carry the HTTP status and a modelled name.
function httpStatus(err: unknown): unknown {
  const metadata = isRecord(err) ? err["$metadata"] : undefined;
  return isRecord(metadata) ? metadata["httpStatusCode"] : undefined;
}
const validVersion = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v !== "null";
const errorName = (err: unknown): unknown => (isRecord(err) ? err["name"] : undefined);

export async function kmsIntakeSigner(
  kms: KmsClient,
  keyArn: string | undefined,
  pinnedModulus: unknown,
): Promise<(message: Uint8Array) => Promise<string>> {
  need(
    keyArn !== undefined &&
      /^arn:[a-z0-9-]+:kms:[a-z0-9-]+:\d{12}:key\/[a-zA-Z0-9-]+$/.test(keyArn),
    "pin-key-arn",
  );
  const info = await kms.getPublicKey({ KeyId: keyArn });
  need(
    info.KeyId === keyArn &&
      info.KeyUsage === "SIGN_VERIFY" &&
      info.KeySpec === "RSA_2048" &&
      info.SigningAlgorithms?.includes(algorithm) &&
      info.PublicKey,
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
    jwk.e === "AQAB" &&
      jwk.n !== undefined &&
      Buffer.from(jwk.n, "base64url").toString("hex") === pinnedModulus,
    "wrong-signing-key",
  );
  return async (message: Uint8Array): Promise<string> => {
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

export function s3Archive(
  s3: S3Client,
  { bucket, owner, pin, retainUntil }: ArchiveSettings,
): Archive {
  need(retainUntil !== undefined, "invalid-archive-configuration");
  const deadline = new Date(retainUntil);
  need(
    bucket &&
      owner !== undefined &&
      /^\d{12}$/.test(owner) &&
      pin !== undefined &&
      /^[a-f0-9]{64}$/.test(pin) &&
      deadline.getTime() > Date.now(),
    "invalid-archive-configuration",
  );
  const scope: Scope = { Bucket: bucket, ExpectedBucketOwner: owner };
  const prefix = pin + "/slots/";
  function key(k: string): ObjectKey {
    need(k.startsWith(prefix) && /^\d{10}$/.test(k.slice(prefix.length)), "wrong-archive-key");
    return { ...scope, Key: k };
  }
  return {
    async createOnce(k: string, body: Buffer): Promise<void> {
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
        if (httpStatus(err) !== 412) throw err;
      }
    },
    async read(k: string): Promise<Stored | null> {
      let object: GetObjectOutput;
      try {
        object = await s3.getObject({ ...key(k), ChecksumMode: "ENABLED" });
      } catch (err) {
        if (errorName(err) !== "NoSuchKey" || httpStatus(err) !== 404) throw err;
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
        const version = object.VersionId,
          until = object.ObjectLockRetainUntilDate,
          size = object.ContentLength;
        need(
          validVersion(version) &&
            object.ObjectLockMode === "COMPLIANCE" &&
            until !== undefined &&
            until >= deadline &&
            deadline.getTime() > Date.now(),
          "insufficient-retention",
        );
        need(
          size !== undefined && size > 0 && size <= 1048577 && object.Body,
          "invalid-object-size",
        );
        const data = Buffer.from(await object.Body.transformToByteArray());
        need(data.length === size && object.ChecksumSHA256 === sha256(data), "archive-checksum");
        return { bytes: data, version };
      } finally {
        object.Body?.destroy?.();
      }
    },
  };
}
