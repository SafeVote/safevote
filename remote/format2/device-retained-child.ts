// Test only. The ephemeral poll device does not import this entry point.
// The unlock secret, plaintext key and sealed envelope stay inside the child.
import { readDeviceLocation } from "./device-location.ts";
import { startDevice } from "./device-child.ts";
import { sealDevice, unsealDevice } from "./device-envelope.ts";
import { verifyRestartApproval } from "./restart-approval.ts";
import { checkCheckpointFolder, createUnlock, readUnlock } from "./device-unlock.ts";
import {
  consumeDevice,
  createRestartGrant,
  createSigningCheckpoint,
  readDevice,
  readSigningCheckpoint,
  retainDevice,
  spendRestartGrant,
  spendSigningCheckpoint,
} from "./device-vault.ts";

async function location(input: Buffer, operation: "retain" | "resume") {
  const parsed = readDeviceLocation(input, operation);
  const { folder, unlockFolder, checkpointFolder } = parsed;
  if (checkpointFolder === undefined) return { ...parsed, checkpoint: undefined };
  const create = operation === "retain";
  await checkCheckpointFolder(folder, unlockFolder, checkpointFolder, create);
  const id = create
    ? createSigningCheckpoint(checkpointFolder)
    : readSigningCheckpoint(checkpointFolder);
  return { ...parsed, checkpoint: { folder: checkpointFolder, id } };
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
    const { folder, unlockFolder, assignment, checkpoint, reviewer } = await location(
      input,
      "retain",
    );
    const unlock = await createUnlock(folder, unlockFolder);
    let envelope: Buffer;
    try {
      envelope = sealDevice(pair, scope, handle, assignment, unlock, checkpoint?.id, reviewer);
    } finally {
      unlock.fill(0);
    }
    retainDevice(folder, unlockFolder, envelope);
    if (checkpoint && reviewer) createRestartGrant(checkpoint.folder, checkpoint.id);
    return spendOnce(folder, unlockFolder, envelope, checkpoint);
  },
  async resume(input) {
    const { folder, unlockFolder, assignment, checkpoint, reviewer, signature } = await location(
      input,
      "resume",
    );
    if (reviewer) {
      if (!checkpoint || !signature) throw Error("device-refused");
      verifyRestartApproval(checkpoint.id, reviewer, signature);
    }
    const envelope = readDevice(folder, unlockFolder);
    const unlock = await readUnlock(folder, unlockFolder);
    try {
      const device = unsealDevice(envelope, assignment, unlock, checkpoint?.id, reviewer);
      // Authenticate both the checkpoint and reviewer binding before consuming the grant.
      if (checkpoint && reviewer) spendRestartGrant(checkpoint.folder, checkpoint.id);
      return { ...device, spend: spendOnce(folder, unlockFolder, envelope, checkpoint) };
    } finally {
      unlock.fill(0);
    }
  },
});
