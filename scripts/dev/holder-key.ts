// The voter owns both paths. The signer child alone opens the unlock file
// and handles the signing keys. Recovery of a signed packet bypasses this host.
import { resolve } from "node:path";
import { resumeTestDevice, type RetainableTestDevice } from "../../remote/format2/device.ts";
import { checkNewUnlockFolder } from "../../remote/format2/device-unlock.ts";
import { checkDeviceAssignment } from "../../remote/format2/recording.ts";
import { openHolderAssignment } from "./holder-retry.ts";

interface Location {
  folder: string;
  file: File;
  expected: string;
  signal: AbortSignal;
}

export class SavedBallotError extends Error {}
export class SavedKeyError extends Error {}
export class UnlockFolderError extends Error {}

function unlockPath(path: string) {
  if (!path || /[\p{C}\p{Zl}\p{Zp}]/u.test(path)) throw Error("invalid-unlock-folder");
  return resolve(path);
}

// Before a retained key becomes available, establish its exact retry slot.
// A restart can only open that existing slot, even with both unlock inputs.
async function beforeSigning(
  location: Location,
  storage: { create: true; path: string } | { create: false; ask: () => Promise<string> },
) {
  const { folder, file, expected, signal } = location;
  signal.throwIfAborted();
  const { pins, input, retry } = await openHolderAssignment(file, expected, folder, storage.create);
  async function checkEmpty() {
    const saved = await retry.read();
    saved?.tracker.fill(0);
    saved?.submission.fill(0);
    signal.throwIfAborted();
    if (saved) throw new SavedBallotError();
  }
  try {
    await checkEmpty();
    // On resume route a saved packet to keyless recovery before requesting
    // either key file. Another terminal might save while the prompt is open.
    const path = storage.create ? storage.path : unlockPath(await storage.ask());
    if (!storage.create) await checkEmpty();
    return { pins, input, path };
  } finally {
    retry.close();
  }
}

export async function retainHolderKey(
  device: RetainableTestDevice,
  location: Location & { unlockFolder: string },
): Promise<void> {
  // Only a read-only check may return to the folder prompt. Once storage
  // starts, even an error can mean a grant or key was committed.
  let path: string;
  try {
    path = unlockPath(location.unlockFolder);
    await checkNewUnlockFolder(location.folder, path);
  } catch {
    location.signal.throwIfAborted();
    throw new UnlockFolderError();
  }
  await beforeSigning(location, { create: true, path });
  location.signal.throwIfAborted();
  await device.retain(location.folder, path, location.expected);
}

export async function resumeHolderKey(
  location: Location,
  askUnlock: () => Promise<string>,
): ReturnType<typeof resumeTestDevice> {
  const { pins, input, path } = await beforeSigning(location, { create: false, ask: askUnlock });
  const device = await resumeTestDevice(location.folder, path, location.expected).catch(() => {
    location.signal.throwIfAborted();
    throw new SavedKeyError();
  });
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
