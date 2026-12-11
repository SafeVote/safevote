// Both repair tools require an operator to stop the original poll and
// independently confirm the current stores. File checks alone cannot fence it.
import { lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { stoppedSQLite } from "../remote/format2/stopped-sqlite.ts";
import { privateFolderSync } from "../remote/private-folder.ts";

export function stoppedPollFiles(
  backend: "sqlite" | "postgres",
  path: string,
): { primary: string; journal: string } {
  const folder = dirname(path);
  const owner = privateFolderSync(folder);
  const primary = join(folder, "test.sqlite");
  const journal = join(folder, "reservation.sqlite");
  // A restore can lose the closing ledger while leaving a role's files.
  // Treat SQLite sidecars as evidence too, even without their database.
  const closing =
    /^(?:close|(?:voting|canvass|close-witness|count-witness)-(?:signer|checkpoint))\.sqlite(?:-.*)?$/i;
  if (basename(path) !== "prefix.sqlite" || readdirSync(folder).some((name) => closing.test(name)))
    throw Error();
  // Check the entire set before opening any writable SQLite handle.
  for (const file of backend === "sqlite" ? [primary, journal, path] : [journal, path]) {
    stoppedSQLite(file);
    const info = lstatSync(file, { bigint: true });
    if (info.uid !== owner.uid || info.nlink !== 1n || info.mode & 0o077n) throw Error();
  }
  return { primary, journal };
}
