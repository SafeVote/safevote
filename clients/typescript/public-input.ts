import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync, unlinkSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Large synchronous socket writes can stall on macOS while the verifier
// is still reading. Pass a seekable descriptor for public evidence only.
// Unlink the empty file before writing anything. Positional writes leave
// its read offset at zero. No private preparation or saved tracker goes here.
export function runPublicVerifier(
  executable: string,
  args: string[],
  input: Uint8Array,
): SpawnSyncReturns<Buffer> {
  const maxBuffer = 1024;
  if (process.platform !== "darwin" || input.byteLength <= 1024 * 1024)
    return spawnSync(executable, args, { input, maxBuffer });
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
