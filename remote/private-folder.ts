import { lstatSync, realpathSync, type BigIntStats } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";

// Reject indirect paths as well as a link at the last component. macOS
// supplies /var/... as its temporary directory and aliases /tmp similarly.
function direct(path: string, physical: string): string {
  const full = resolve(path);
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

function owned(info: BigIntStats): BigIntStats {
  if (
    !info.isDirectory() ||
    (info.mode & 0o077n) !== 0n ||
    !process.getuid ||
    info.uid !== BigInt(process.getuid())
  )
    throw Error();
  return info;
}

export async function directPath(path: string): Promise<string> {
  return direct(path, await realpath(path));
}

export async function privateFolder(folder: string): Promise<BigIntStats> {
  return owned(await lstat(await directPath(folder), { bigint: true }));
}

// Keep directory checks inside synchronous SQLite transactions.
export function privateFolderSync(folder: string): BigIntStats {
  return owned(lstatSync(direct(folder, realpathSync(folder)), { bigint: true }));
}
