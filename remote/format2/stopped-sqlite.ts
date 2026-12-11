// Ordinary read-only SQLite can create WAL sidecars. Immutable mode avoids
// those writes but ignores pending recovery, so only inspect stopped copies.
// File checks detect common changes. The caller still has to stop all writers.
import { lstatSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export function stoppedSQLite(
  path: string,
  reason = "invalid-primary",
): { file: string; uri: string; check(): void } {
  const url = pathToFileURL(path);
  const file = fileURLToPath(url);
  function inspect() {
    const info = lstatSync(file, { bigint: true });
    if (!info.isFile() || !info.size) throw Error(reason);
    for (const suffix of ["-wal", "-shm", "-journal"])
      if (lstatSync(file + suffix, { throwIfNoEntry: false })) throw Error(reason);
    return info;
  }
  const before = inspect();
  return {
    file,
    uri: url.href + "?mode=ro&immutable=1",
    check() {
      const after = inspect();
      if (
        before.dev !== after.dev ||
        before.ino !== after.ino ||
        before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs
      )
        throw Error(reason);
    },
  };
}
