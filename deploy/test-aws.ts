// Pure contract tests. No AWS SDK, network or accounts are used.
import assert from "node:assert/strict";
import { createPublicKey } from "node:crypto";
import { B, W, privateKey, publicKey, signature } from "../remote/shared.ts";
import { kmsIntakeSigner, s3Archive } from "./aws.ts";
import type { GetObjectOutput, KmsClient, S3Client } from "./aws.ts";
const sigKey = privateKey();
const arn = "arn:aws:kms:us-east-1:123456789012:key/00000000-0000-0000-0000-000000000000";
const modulus = publicKey(sigKey);
const kms: KmsClient = {
  getPublicKey: async ({ KeyId }) => ({
    KeyId,
    KeyUsage: "SIGN_VERIFY",
    KeySpec: "RSA_2048",
    SigningAlgorithms: ["RSASSA_PSS_SHA_256"],
    PublicKey: createPublicKey(sigKey).export({ format: "der", type: "spki" }),
  }),
  sign: async ({ KeyId, Message, MessageType, SigningAlgorithm }) => {
    assert.equal(MessageType, "RAW");
    assert.equal(SigningAlgorithm, "RSASSA_PSS_SHA_256");
    return { KeyId, SigningAlgorithm, Signature: Buffer.from(signature(sigKey, Message), "hex") };
  },
};
const sign = await kmsIntakeSigner(kms, arn, modulus);
const msg = B.random(32);
assert(await W.signed(modulus, msg, await sign(msg)));
await assert.rejects(kmsIntakeSigner(kms, arn, "0".repeat(512)), /wrong-signing-key/);
await assert.rejects(kmsIntakeSigner(kms, "alias/other", modulus), /pin-key-arn/);
const params = {
  bucket: "private-test",
  owner: "123456789012",
  pin: W.hex(B.random(32)),
  retainUntil: new Date(Date.now() + 600000),
};
const key = params.pin + "/slots/0000000000",
  body = Buffer.from("test");
// SDK service errors are Error instances that carry $metadata and a modelled name.
const serviceError = (fields: object): Error => Object.assign(new Error("service"), fields);
let stored: GetObjectOutput | undefined,
  marker = false;
const s3: S3Client = {
  async putObject(input) {
    assert.equal(input.IfNoneMatch, "*");
    assert.equal(input.ExpectedBucketOwner, params.owner);
    if (stored) throw serviceError({ $metadata: { httpStatusCode: 412 } });
    stored = {
      ...input,
      VersionId: "protected-1",
      ContentLength: input.Body.length,
      Body: { transformToByteArray: async () => input.Body },
    };
    return stored;
  },
  async getObject({ Key, ChecksumMode }) {
    assert.equal(Key, key);
    assert.equal(ChecksumMode, "ENABLED");
    if (!stored || marker)
      throw serviceError({ name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
    return stored;
  },
  async listObjectVersions() {
    return { IsTruncated: false, DeleteMarkers: marker ? [{}] : [] };
  },
};
const archive = s3Archive(s3, params);
assert.equal(await archive.read(key), null);
await archive.createOnce(key, body);
await archive.createOnce(key, Buffer.from("conflict"));
assert.deepEqual(await archive.read(key), { version: "protected-1", bytes: body });
await assert.rejects(archive.read("another-key"), /wrong-archive-key/);
marker = true;
await assert.rejects(archive.read(key), /archive-history-present/);
marker = false;
assert(stored);
stored.ObjectLockMode = "GOVERNANCE";
await assert.rejects(archive.read(key), /insufficient-retention/);
stored.ObjectLockMode = "COMPLIANCE";
stored.ChecksumSHA256 = "tampered";
await assert.rejects(archive.read(key), /archive-checksum/);
console.log("Mock KMS and S3 contracts passed. No cloud calls.");
