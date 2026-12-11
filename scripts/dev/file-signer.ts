// Offline synthetic handoff. The device owns the key and enforces election
// scope. The digest identifies exactly the bytes approved at this terminal.
import { createHash, randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, open, realpath, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";

// Reject indirect paths as well as a link at the last component. macOS
// supplies /var/... as its temporary directory and aliases /tmp similarly.
async function direct(path: string): Promise<string> {
  const full = resolve(path);
  const physical = await realpath(path);
  if (
    physical !== full &&
    !(
      process.platform === "darwin" &&
      /^\/(var|tmp)\//.test(full) &&
      physical === "/private" + full
    )
  )
    throw Error();
  return physical;
}

export async function readRequestFile(path: string, limit = 1048576): Promise<Buffer> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 46 * 1024 * 1024) throw Error();
  const source = await direct(path);
  const before = await lstat(source, { bigint: true });
  if (!before.isFile() || before.size < 1n || before.size > BigInt(limit)) throw Error();
  const fd = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await fd.stat({ bigint: true });
    if (
      !info.isFile() ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      info.size !== before.size
    )
      throw Error();
    // Never read an unbounded stream, even if a writer grows the file.
    const bytes = Buffer.alloc(Number(info.size) + 1);
    let n = 0;
    while (n < bytes.length) {
      const { bytesRead } = await fd.read(bytes, n, bytes.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    const end = await fd.stat({ bigint: true });
    if (
      n !== Number(info.size) ||
      end.size !== info.size ||
      end.mtimeNs !== info.mtimeNs ||
      end.ctimeNs !== info.ctimeNs
    )
      throw Error();
    return bytes.subarray(0, n);
  } finally {
    await fd.close();
  }
}

export async function privateFolder(folder: string): Promise<BigIntStats> {
  const info = await lstat(await direct(folder), { bigint: true });
  if (
    !info.isDirectory() ||
    (info.mode & 0o077n) !== 0n ||
    !process.getuid ||
    info.uid !== BigInt(process.getuid())
  )
    throw Error();
  return info;
}

/** Use an existing, operator-controlled private folder. No path, raw input
 * or exception text from the signer is included in the confirmation or errors. */
export async function signFile(
  path: string,
  folder: string,
  sign: (message: Uint8Array) => Promise<Uint8Array>,
  prompt: (text: string) => Promise<string>,
): Promise<string> {
  const message = await readRequestFile(path).catch(() => {
    throw Error("invalid-request-file");
  });
  const directory = resolve(folder);
  const initial = await privateFolder(directory).catch(() => {
    throw Error("signing-failed");
  });
  const digest = createHash("sha256").update(message).digest("hex");
  const question = `Synthetic ballot request (${message.length} bytes)\nSHA-256 ${digest}\nCompare this digest with the one shown by the voter. Type sign to approve.`;
  // Preserve the terminal host's quit signal.
  const answer = await prompt(question);
  if (answer !== "sign") throw Error("declined");
  try {
    const signature = await sign(message);
    if (!(signature instanceof Uint8Array) || signature.byteLength !== 3405) throw Error();
    const bytes = Buffer.from(signature);
    const current = await privateFolder(directory);
    if (initial.dev !== current.dev || initial.ino !== current.ino) throw Error();
    const target = join(directory, `signature-${randomUUID()}.bin`);
    const fd = await open(target, "wx", 0o600);
    try {
      try {
        await fd.writeFile(bytes);
        await fd.sync();
      } finally {
        await fd.close();
      }
    } catch {
      await unlink(target).catch(() => undefined);
      throw Error("signing-failed");
    }
    return target;
  } catch {
    throw Error("signing-failed");
  }
}
