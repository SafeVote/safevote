// Test only. The ephemeral poll device does not import this entry point.
// The unlock secret, plaintext key and sealed envelope stay inside the child.
import { startDevice } from "./device-child.ts";
import { sealDevice, unsealDevice } from "./device-envelope.ts";
import { checkCheckpointFolder, createUnlock, readUnlock } from "./device-unlock.ts";
import {
  consumeDevice,
  createSigningCheckpoint,
  readDevice,
  readSigningCheckpoint,
  retainDevice,
  spendSigningCheckpoint,
} from "./device-vault.ts";

async function location(input: Buffer, create: boolean) {
  if (input.length < 35 || input.length > 32 + 3 * 4096 + 2) throw Error("device-refused");
  const paths = input.subarray(32);
  const value = paths.toString();
  const [folder, unlockFolder, third, extra] = value.split("\0");
  if (
    !folder ||
    !unlockFolder ||
    third === "" ||
    extra !== undefined ||
    !Buffer.from(value).equals(paths) ||
    Buffer.byteLength(folder) > 4096 ||
    Buffer.byteLength(unlockFolder) > 4096 ||
    (third && Buffer.byteLength(third) > 4096)
  )
    throw Error("device-refused");
  const assignment = input.toString("hex", 0, 32);
  if (third === undefined) return { folder, unlockFolder, assignment, checkpoint: undefined };
  await checkCheckpointFolder(folder, unlockFolder, third, create);
  const id = create ? createSigningCheckpoint(third) : readSigningCheckpoint(third);
  return { folder, unlockFolder, assignment, checkpoint: { folder: third, id } };
}

function spendOnce(
  folder: string,
  unlockFolder: string,
  envelope: Buffer,
  checkpoint: { folder: string; id: Buffer } | undefined,
) {
  return (): true => {
    consumeDevice(folder, unlockFolder, envelope);
    // This comparison and FULL commit must follow both local spends. Even
    // previously opened signers have to win it before the key can run.
    if (checkpoint) spendSigningCheckpoint(checkpoint.folder, checkpoint.id);
    return true;
  };
}

const flag = process.argv[2];
if (process.argv.length !== 3 || (flag !== "--retainable" && flag !== "--resume")) process.exit(1);
startDevice({
  mode: flag === "--resume" ? "resume" : "retainable",
  async retain(input, pair, scope, handle) {
    const { folder, unlockFolder, assignment, checkpoint } = await location(input, true);
    const unlock = await createUnlock(folder, unlockFolder);
    let envelope: Buffer;
    try {
      envelope = sealDevice(pair, scope, handle, assignment, unlock, checkpoint?.id);
    } finally {
      unlock.fill(0);
    }
    retainDevice(folder, unlockFolder, envelope);
    return spendOnce(folder, unlockFolder, envelope, checkpoint);
  },
  async resume(input) {
    const { folder, unlockFolder, assignment, checkpoint } = await location(input, false);
    const envelope = readDevice(folder, unlockFolder);
    const unlock = await readUnlock(folder, unlockFolder);
    try {
      return {
        ...unsealDevice(envelope, assignment, unlock, checkpoint?.id),
        spend: spendOnce(folder, unlockFolder, envelope, checkpoint),
      };
    } finally {
      unlock.fill(0);
    }
  },
});
