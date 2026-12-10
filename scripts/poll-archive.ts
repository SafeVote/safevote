// Release no bytes until Lean checks the signed record and voting boundary.
import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { recoverPollArchive, summarizePoll } from "../remote/format2/poll-archive.ts";
import { readFrozenPrefix } from "../remote/format2/prefix.ts";

function read(path: string, limit: number) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size < 1 || info.size > limit) throw Error("invalid-file");
    const data = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < data.length) {
      const n = readSync(fd, data, offset, data.length - offset, null);
      if (!n) throw Error("short-read");
      offset += n;
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, null)) throw Error("long-read");
    return data;
  } finally {
    closeSync(fd);
  }
}

async function main() {
  const [, , action, definition, election, path, archive] = process.argv;
  const pin = /^[a-f0-9]{64}$/;
  if (
    process.argv.length !== 7 ||
    !definition ||
    !pin.test(definition) ||
    !election ||
    !pin.test(election) ||
    !path ||
    !archive ||
    process.stdout.isTTY ||
    (action !== "summarize" && action !== "recover")
  )
    throw Error("invalid-arguments");
  const pins = { definition, election };
  const record = read(archive, 16 * 1024 * 1024);
  if (action === "recover") return recoverPollArchive(pins, read(path, 512), record);
  return summarizePoll(pins, await readFrozenPrefix(path, pins), record);
}

function fail() {
  console.error(
    "Archive check failed. Check the command, pins, retained evidence and signed record.",
  );
  process.exitCode = 1;
}
try {
  const output = await main();
  process.stdout.once("error", fail);
  process.stdout.write(output);
} catch {
  fail();
}
