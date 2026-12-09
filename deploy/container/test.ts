// Contract tests for the rehearsal stand-ins. No database, network or container is used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { B, W, privateKey, publicKey, save } from "../../remote/shared.ts";
import { directoryArchive, fileSigner } from "./standin.ts";

const root = mkdtempSync(join(tmpdir(), "safevote-standin-"));
const errorCode = (err: unknown): unknown =>
  typeof err === "object" && err !== null && "code" in err ? err.code : undefined;
try {
  // The signer holds the pinned intake key and signs a 32-byte message as every role does.
  const secret = privateKey(),
    modulus = publicKey(secret),
    keyFile = join(root, "key.json");
  save(keyFile, secret);
  const sign = fileSigner(keyFile, modulus);
  const message = B.random(32);
  assert(await W.signed(modulus, message, await sign(message)));
  assert.throws(() => sign(B.random(31)), /invalid-receipt-message/);
  assert.throws(() => fileSigner(keyFile, publicKey(privateKey())), /wrong-signing-key/);
  const notKey = join(root, "other.json");
  save(notKey, "not a key");
  assert.throws(() => fileSigner(notKey, modulus), /wrong-signing-key/);

  // The archive keeps the first bytes written under a key and reports them unchanged.
  const pin = "ab".repeat(32),
    home = join(root, "archive"),
    slots = join(home, pin, "slots"),
    archive = directoryArchive(home, pin);
  const key = (slot: number): string => pin + "/slots/" + String(slot).padStart(10, "0");
  const body = Buffer.from('["cast"]\n');
  assert.equal(await archive.read(key(0)), null);
  await archive.createOnce(key(0), body);
  await archive.createOnce(key(0), Buffer.from("conflict"));
  const stored = await archive.read(key(0));
  assert.deepEqual(stored, {
    bytes: body,
    version: createHash("sha256").update(body).digest("hex"),
  });
  assert.deepEqual(await directoryArchive(home, pin).read(key(0)), stored);

  // Two writers race for one key. One wins and both then read the same bytes.
  const rivals = [Buffer.from("first\n"), Buffer.from("second\n")];
  await Promise.all(rivals.map((bytes) => archive.createOnce(key(1), bytes)));
  const winner = await archive.read(key(1));
  assert(winner && rivals.some((bytes) => bytes.equals(winner.bytes)));
  assert.deepEqual(await archive.read(key(1)), winner);

  // Only this election's slot keys name a file, and nothing but the retained rows is left.
  await assert.rejects(archive.read("another-key"), /wrong-archive-key/);
  await assert.rejects(archive.read(pin + "/slots/1"), /wrong-archive-key/);
  await assert.rejects(archive.read(pin + "/slots/../../../../x"), /wrong-archive-key/);
  await assert.rejects(
    archive.createOnce("cd".repeat(32) + "/slots/0000000000", body),
    /wrong-archive-key/,
  );
  await assert.rejects(archive.createOnce(key(2), Buffer.alloc(0)), /invalid-retention-request/);
  await assert.rejects(
    archive.createOnce(key(2), Buffer.alloc(1048578)),
    /invalid-retention-request/,
  );
  assert.equal(await archive.read(key(2)), null);
  assert.deepEqual(readdirSync(slots).toSorted(), ["0000000000", "0000000001"]);

  // An entry that cannot be read is an error. It must never read as "not retained".
  mkdirSync(join(slots, "0000000003"));
  await assert.rejects(archive.read(key(3)), (err) => errorCode(err) === "EISDIR");
  assert.throws(() => directoryArchive(home, "not a pin"), /invalid-archive-configuration/);
  console.log("Stand-in signer and archive contracts hold");
} finally {
  rmSync(root, { recursive: true, force: true });
}
