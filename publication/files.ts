// Small durable-write helpers shared by the two local targets.
import { randomBytes } from "node:crypto";
import { link, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { fail } from "./commitment.ts";
import { errorCode } from "./target.ts";

export async function syncDirectory(directory: string): Promise<void> {
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** File contents, or undefined when the file does not exist. */
export async function readOptional(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch (err) {
    if (errorCode(err) === "ENOENT") return undefined;
    throw err;
  }
}

/**
 * One writer at a time. An abandoned lock needs operator review: its age says
 * nothing about whether the owner finished its write.
 */
export async function withLock<T>(lockPath: string, action: () => Promise<T>): Promise<T> {
  const lock = await open(lockPath, "wx", 0o600).catch((err: unknown) =>
    errorCode(err) === "EEXIST" ? fail("publication-target-busy") : Promise.reject(err),
  );
  try {
    return await action();
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

async function writeTemporary(path: string, bytes: string | Uint8Array): Promise<string> {
  const temporary = path + "." + randomBytes(12).toString("hex") + ".tmp";
  const out = await open(temporary, "wx", 0o644);
  try {
    await out.writeFile(bytes);
    await out.sync();
  } finally {
    await out.close();
  }
  return temporary;
}

/** Create a synchronized file that must not already exist. Never overwrites. */
export async function createOnce(path: string, bytes: string | Uint8Array): Promise<void> {
  const temporary = await writeTemporary(path, bytes);
  try {
    await link(temporary, path);
  } finally {
    await unlink(temporary);
  }
  await syncDirectory(dirname(path));
}

/** Atomically replace a derived file such as an index. */
export async function replace(path: string, bytes: string | Uint8Array): Promise<void> {
  const temporary = await writeTemporary(path, bytes);
  try {
    await rename(temporary, path);
  } catch (err) {
    await unlink(temporary);
    throw err;
  }
  await syncDirectory(dirname(path));
}
