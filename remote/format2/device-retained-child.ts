// Test only. The ephemeral poll device does not import this entry point.
// The unlock secret, plaintext key and sealed envelope stay inside the child.
import { startDevice } from "./device-child.ts";
import { sealDevice, unsealDevice } from "./device-envelope.ts";
import { createUnlock, readUnlock } from "./device-unlock.ts";
import { consumeDevice, readDevice, retainDevice } from "./device-vault.ts";

function location(input: Buffer) {
  if (input.length < 35 || input.length > 32 + 4096 + 1 + 4096) throw Error("device-refused");
  const paths = input.subarray(32);
  const end = paths.indexOf(0);
  if (
    end < 1 ||
    end > 4096 ||
    end === paths.length - 1 ||
    paths.length - end - 1 > 4096 ||
    paths.indexOf(0, end + 1) !== -1
  )
    throw Error("device-refused");
  const folder = paths.toString("utf8", 0, end);
  const unlockFolder = paths.toString("utf8", end + 1);
  if (!Buffer.from(folder + "\0" + unlockFolder).equals(paths)) throw Error("device-refused");
  return { folder, unlockFolder, assignment: input.toString("hex", 0, 32) };
}

function spendOnce(folder: string, unlockFolder: string, envelope: Buffer) {
  return (): true => {
    consumeDevice(folder, unlockFolder, envelope);
    return true;
  };
}

const flag = process.argv[2];
if (process.argv.length !== 3 || (flag !== "--retainable" && flag !== "--resume")) process.exit(1);
startDevice({
  mode: flag === "--resume" ? "resume" : "retainable",
  async retain(input, pair, scope, handle) {
    const { folder, unlockFolder, assignment } = location(input);
    const unlock = await createUnlock(folder, unlockFolder);
    let envelope: Buffer;
    try {
      envelope = sealDevice(pair, scope, handle, assignment, unlock);
    } finally {
      unlock.fill(0);
    }
    retainDevice(folder, unlockFolder, envelope);
    return spendOnce(folder, unlockFolder, envelope);
  },
  async resume(input) {
    const { folder, unlockFolder, assignment } = location(input);
    const envelope = readDevice(folder, unlockFolder);
    const unlock = await readUnlock(folder, unlockFolder);
    try {
      return {
        ...unsealDevice(envelope, assignment, unlock),
        spend: spendOnce(folder, unlockFolder, envelope),
      };
    } finally {
      unlock.fill(0);
    }
  },
});
