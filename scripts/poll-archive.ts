// Release no bytes until Lean checks the signed record and voting boundary.
import { readBoundedFile } from "./read-bounded-file.ts";
import {
  recoverPollArchive,
  reviewPollRetention,
  summarizePoll,
} from "../remote/format2/poll-archive.ts";
import { readFrozenPrefix } from "../remote/format2/prefix.ts";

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
    (action !== "summarize" && action !== "recover" && action !== "retention" && action !== "serve")
  )
    throw Error("invalid-arguments");
  const pins = { definition, election };
  const record = readBoundedFile(archive, 16 * 1024 * 1024);
  if (action === "summarize")
    return summarizePoll(pins, await readFrozenPrefix(path, pins), record);
  const summary = readBoundedFile(path, 512);
  if (action === "recover") return recoverPollArchive(pins, summary, record);
  const { status, publicCopy } = await reviewPollRetention(pins, summary, record);
  if (action === "retention") return Buffer.from(JSON.stringify(status) + "\n");
  if (!publicCopy) throw Error("outside-public-period");
  return publicCopy;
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
