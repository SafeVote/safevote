// SYNTHETIC DATA ONLY. Stand-ins for the receipt signer and the ballot archive of the hosted
// design, so that the container rehearsal can release receipts and close without AWS. The
// signer reads the intake key from a file. The archive is a directory that this machine can
// rewrite. A real election needs what deploy/aws.ts wraps: a signing key that never leaves
// its hardware and an archive under Object Lock.
import { createHash, randomBytes } from "node:crypto";
import { link, mkdir, open, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { publicKey, read, signature } from "../../remote/shared.ts";
import { need, type Archive, type Sign, type Stored } from "../postgres/wire.ts";

/** The largest retained row, as in the S3 adapter. */
const limit = 1048577;
const errorCode = (err: unknown): unknown =>
  typeof err === "object" && err !== null && "code" in err ? err.code : undefined;
function modulusOf(secret: string): string | null {
  try {
    return publicKey(secret);
  } catch {
    return null;
  }
}

/** Signs receipts with the intake key in a rehearsal file. Refuses any key but the pinned one. */
export function fileSigner(keyFile: string, pinnedModulus: unknown): Sign {
  const secret = read(keyFile);
  need(typeof secret === "string" && modulusOf(secret) === pinnedModulus, "wrong-signing-key");
  return (message: Uint8Array): string => {
    need(message instanceof Uint8Array && message.length === 32, "invalid-receipt-message");
    return signature(secret, message);
  };
}

/**
 * Retains each ballot as one file that is never replaced. Its version is the SHA-256 of its
 * bytes. Only a missing file reads as absent. Every other failure throws.
 */
export function directoryArchive(directory: string, pin: string): Archive {
  need(directory && /^[a-f0-9]{64}$/.test(pin), "invalid-archive-configuration");
  const prefix = pin + "/slots/",
    folder = join(directory, pin, "slots");
  function fileOf(key: string): string {
    const name = key.slice(prefix.length);
    need(key.startsWith(prefix) && /^\d{10}$/.test(name), "wrong-archive-key");
    return join(folder, name);
  }
  return {
    async createOnce(key: string, body: Buffer): Promise<void> {
      need(
        Buffer.isBuffer(body) && body.length > 0 && body.length <= limit,
        "invalid-retention-request",
      );
      const target = fileOf(key),
        staged = target + "." + randomBytes(12).toString("hex") + ".tmp";
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await writeFile(staged, body, { mode: 0o400, flag: "wx", flush: true });
      try {
        // A link never replaces a file. When another writer won, the caller reads its bytes back.
        await link(staged, target);
      } catch (err) {
        if (errorCode(err) !== "EEXIST") throw err;
      } finally {
        await unlink(staged);
      }
      const entry = await open(folder, "r");
      try {
        await entry.sync();
      } finally {
        await entry.close();
      }
    },
    async read(key: string): Promise<Stored | null> {
      const file = fileOf(key);
      let bytes: Buffer;
      try {
        bytes = await readFile(file);
      } catch (err) {
        if (errorCode(err) !== "ENOENT") throw err;
        return null;
      }
      need(bytes.length > 0 && bytes.length <= limit, "invalid-object-size");
      return { bytes, version: createHash("sha256").update(bytes).digest("hex") };
    },
  };
}
