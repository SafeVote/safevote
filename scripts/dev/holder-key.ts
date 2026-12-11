// The voter owns both paths. The signer child alone opens the unlock file
// and handles the signing keys. Recovery of a signed packet bypasses this host.
import { resolve } from "node:path";
import { resumeTestDevice, type RetainableTestDevice } from "../../remote/format2/device.ts";
import { checkDeviceAssignment } from "../../remote/format2/recording.ts";
import { openHolderAssignment } from "./holder-retry.ts";

interface Location {
  folder: string;
  unlockFolder: string;
  file: File;
  expected: string;
  signal: AbortSignal;
}

function unlockPath(location: Location) {
  const path = location.unlockFolder;
  if (!path || /[\p{C}\p{Zl}\p{Zp}]/u.test(path)) throw Error("invalid-unlock-folder");
  return resolve(path);
}

// Before a retained key becomes available, establish its exact retry slot.
// A restart can only open that existing slot, even with both unlock inputs.
async function beforeSigning(location: Location, create: boolean) {
  const { folder, file, expected, signal } = location;
  signal.throwIfAborted();
  const { pins, input, retry } = await openHolderAssignment(file, expected, folder, create);
  try {
    if (await retry.read()) throw Error("pending-ballot");
    signal.throwIfAborted();
    return { pins, input };
  } finally {
    retry.close();
  }
}

export async function retainHolderKey(
  device: RetainableTestDevice,
  location: Location,
): Promise<void> {
  const path = unlockPath(location);
  await beforeSigning(location, true);
  location.signal.throwIfAborted();
  await device.retain(location.folder, path, location.expected);
}

export async function resumeHolderKey(location: Location): ReturnType<typeof resumeTestDevice> {
  const path = unlockPath(location);
  const { pins, input } = await beforeSigning(location, false);
  const device = await resumeTestDevice(location.folder, path, location.expected);
  try {
    location.signal.throwIfAborted();
    await checkDeviceAssignment(
      pins,
      input.evidence,
      input.handle,
      input.credential,
      device.publicKey,
    );
    location.signal.throwIfAborted();
    return device;
  } catch (error) {
    await device.close();
    throw error;
  }
}
