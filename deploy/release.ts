// Publish only to a local static mount. No signing key, network or database.
import { chmod, copyFile, link, mkdtemp, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { finalCommitment, type FinalCommitment } from "./commitment.ts";

const digest = /^[0-9a-f]{64}$/;
async function release([pin, frozenClose, source, directory]: string[]): Promise<FinalCommitment> {
  if (
    pin === undefined ||
    frozenClose === undefined ||
    !digest.test(pin) ||
    !digest.test(frozenClose) ||
    !source ||
    !directory
  )
    throw Error("invalid-input");
  const stage = await mkdtemp(join(directory, ".safevote-final-"));
  const staged = join(stage, "record");
  try {
    await copyFile(source, staged);
    const out = await open(staged, "r");
    try {
      await out.sync();
    } finally {
      await out.close();
    }
    const manifest = await finalCommitment(pin, staged, frozenClose);
    await chmod(staged, 0o444);
    await link(staged, join(directory, "result.ndjson"));
    return manifest;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

process.umask(0o077);
try {
  console.log(JSON.stringify(await release(process.argv.slice(2))));
} catch {
  console.error("Release failed. Check the pin, frozen digest, evidence and destination.");
  process.exitCode = 1;
}
