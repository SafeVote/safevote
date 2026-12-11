// Rehearsal signer only. The voter keeps this random unlock file separately
// from the sealed device. The caller must clear the returned bytes after use.
import { randomFillSync } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { privateFolder } from "../private-folder.ts";

const name = "safevote-unlock.bin";
const size = 32;

function same(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino;
}

function outside(parent: string, child: string) {
  const path = relative(parent, child);
  return path === ".." || path.startsWith(".." + sep);
}

function separate(a: string, b: string) {
  if (!outside(a, b) || !outside(b, a)) throw Error();
}

function checkFile(info: BigIntStats, owner: bigint, length: number) {
  const mode = info.mode & 0o7777n;
  if (
    !info.isFile() ||
    info.uid !== owner ||
    info.nlink !== 1n ||
    (mode !== 0o400n && mode !== 0o600n) ||
    info.size !== BigInt(length)
  )
    throw Error();
}

async function directories(folder: string, unlockFolder: string, create: boolean) {
  if (!folder || !unlockFolder) throw Error();
  separate(resolve(folder), resolve(unlockFolder));
  const device = await privateFolder(folder);
  const vault = await privateFolder(unlockFolder);
  const source = await realpath(folder);
  const target = await realpath(unlockFolder);
  separate(source, target);
  if (same(device, vault)) throw Error();
  if (create) {
    // Read at most one entry. An old grant or any other file makes this
    // unsuitable for a fresh key. The signer still creates both files exclusively.
    if ((vault.mode & 0o700n) !== 0o700n) throw Error();
    const dir = await opendir(target, { bufferSize: 1 });
    try {
      if (await dir.read()) throw Error();
    } finally {
      await dir.close();
    }
  }
  return { device, vault, source, target };
}

// Require a separate namespace for the checkpoint, including after
// resolving ancestor symlinks. Administrative separation remains external.
export async function checkCheckpointFolder(
  folder: string,
  unlockFolder: string,
  checkpointFolder: string,
  create: boolean,
): Promise<void> {
  await directories(folder, unlockFolder, create);
  await directories(folder, checkpointFolder, create);
  await directories(unlockFolder, checkpointFolder, false);
}

// Advisory only. No key is opened or created in the prompting process.
export async function checkNewUnlockFolder(
  folder: string,
  unlockFolder: string,
  checkpointFolder?: string,
): Promise<void> {
  if (checkpointFolder === undefined) await directories(folder, unlockFolder, true);
  else await checkCheckpointFolder(folder, unlockFolder, checkpointFolder, true);
}

async function unlock(folder: string, unlockFolder: string, create: boolean) {
  const key = Buffer.alloc(size);
  try {
    const { device, vault, source, target } = await directories(folder, unlockFolder, create);
    const path = join(target, name);
    async function checkDirectories() {
      if (
        !same(device, await privateFolder(folder)) ||
        !same(vault, await privateFolder(unlockFolder)) ||
        (await realpath(folder)) !== source ||
        (await realpath(unlockFolder)) !== target
      )
        throw Error();
    }
    const flags = constants.O_NOFOLLOW | constants.O_NONBLOCK;
    const directory = await open(target, constants.O_RDONLY | constants.O_DIRECTORY | flags);
    try {
      if (!same(vault, await directory.stat({ bigint: true }))) throw Error();
      const before = create ? undefined : await lstat(path, { bigint: true });
      if (before) checkFile(before, vault.uid, size);
      const access = create
        ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
        : constants.O_RDONLY;
      const file = await open(path, flags | access, 0o600);
      try {
        const initial = await file.stat({ bigint: true });
        checkFile(initial, vault.uid, create ? 0 : size);
        if (before && !same(before, initial)) throw Error();
        await checkDirectories();
        if (create) {
          // Do not write the secret if the new file moved before validation.
          const named = await lstat(path, { bigint: true });
          checkFile(named, vault.uid, 0);
          if (!same(initial, named)) throw Error();
          randomFillSync(key);
          await file.writeFile(key);
          await file.sync();
          await directory.sync();
        } else {
          let offset = 0;
          while (offset < size) {
            const { bytesRead } = await file.read(key, offset, size - offset, offset);
            if (!bytesRead) throw Error();
            offset += bytesRead;
          }
        }
        await checkDirectories();
        const after = await lstat(path, { bigint: true });
        checkFile(after, vault.uid, size);
        if (!same(initial, after) || (!create && after.ctimeNs !== initial.ctimeNs)) throw Error();
      } finally {
        await file.close();
      }
    } finally {
      await directory.close();
    }
    return key;
  } catch {
    key.fill(0);
    throw Error("device-unlock");
  }
}

export function createUnlock(folder: string, unlockFolder: string): Promise<Buffer> {
  return unlock(folder, unlockFolder, true);
}

export function readUnlock(folder: string, unlockFolder: string): Promise<Buffer> {
  return unlock(folder, unlockFolder, false);
}
