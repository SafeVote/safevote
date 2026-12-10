import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync, unlinkSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Synchronous socket writes can stall on macOS even below 256 KiB. Use
// a seekable descriptor for every public verification request there.
// Unlink the empty file before writing anything. Positional writes leave
// its read offset at zero. No private preparation or saved tracker goes here.
export function runPublicVerifier(
  executable: string,
  args: string[],
  input: Uint8Array,
  maxBuffer = 1024,
): SpawnSyncReturns<Buffer> {
  if (process.platform !== "darwin") return spawnSync(executable, args, { input, maxBuffer });
  const path = join(tmpdir(), "safevote-public-" + randomUUID());
  const fd = openSync(path, "wx+", 0o600);
  try {
    unlinkSync(path);
    for (let offset = 0; offset < input.byteLength; ) {
      const written = writeSync(fd, input, offset, input.byteLength - offset, offset);
      if (!written) throw Error("Unable to stage public verification input");
      offset += written;
    }
    return spawnSync(executable, args, { stdio: [fd, "pipe", "pipe"], maxBuffer });
  } finally {
    closeSync(fd);
  }
}
