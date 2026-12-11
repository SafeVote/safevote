// Export only the witnessed SVA1 tip from the retention journal.
// Verifying the chain cannot establish that this copy is the latest one.
import { randomUUID } from "node:crypto";
import {
  closeSync,
  fchmodSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { collectLiveHistory, readRetainedSnapshot } from "../remote/format2/prefix.ts";
import { historyLimit } from "../remote/format2/prefix-delta.ts";
import { readBoundedFile } from "./read-bounded-file.ts";

function publish(output: string, retained: string, history: Buffer) {
  const parent = dirname(output);
  const info = lstatSync(parent);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077)
    throw Error("private-directory");
  const directory = realpathSync(parent);
  const target = join(directory, basename(output));
  const database = realpathSync(retained);
  // Avoid creating sidecars even through directory aliases or a
  // case-insensitive spelling of the database's name.
  const source = lstatSync(dirname(database));
  const name = basename(output).normalize().toLowerCase();
  const base = basename(database).normalize().toLowerCase();
  if (
    output.endsWith("/") ||
    (info.dev === source.dev &&
      info.ino === source.ino &&
      ["-shm", "-wal", "-journal"].some((suffix) => name === base + suffix))
  )
    throw Error("invalid-output");

  // A hard link publishes all verified bytes at once and refuses any existing
  // entry, including a dangling symlink. Never unlink a caller-supplied name.
  const temporary = join(directory, "." + randomUUID() + ".tmp");
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      fchmodSync(fd, 0o600);
      writeFileSync(fd, history);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    linkSync(temporary, target);
  } finally {
    unlinkSync(temporary);
  }
}

function fail() {
  console.error("Could not export voting history.");
  process.exitCode = 1;
}

const args = process.argv.slice(2);
const live = args[0] === "--live";
if (live) args.shift();
const [definition, election, opening, retained, output] = args;
const pin = /^[0-9a-f]{64}$/;
if (
  args.length !== 5 ||
  !definition ||
  !pin.test(definition) ||
  !election ||
  !pin.test(election) ||
  !opening ||
  !retained ||
  !output
) {
  console.error(
    "Usage: node scripts/export-history.ts [--live] DEFINITION ELECTION OPENING RETAINED OUTPUT",
  );
  process.exitCode = 2;
} else {
  try {
    const initial = readBoundedFile(opening, historyLimit);
    const pins = { definition, election };
    const history = live
      ? await collectLiveHistory(retained, pins, initial)
      : (await readRetainedSnapshot(retained, pins, initial)).history;
    publish(output, retained, history);
    process.stdout.once("error", fail);
    console.log("Wrote verified voting history.");
  } catch {
    fail();
  }
}
