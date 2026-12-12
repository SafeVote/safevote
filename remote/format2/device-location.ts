// SVL1 | tag | assignment | [reviewer | signature?] | NUL-separated UTF-8 paths.
// Tag 0 is ordinary storage, 1 binds a reviewer on retain, 2 authorizes resume.
const locationMagic = Buffer.from("SVL1");
export const locationLimit: number = 5 + 32 + 96 + 3 * 4096 + 2;

function hex(value: string, length: number) {
  if (typeof value !== "string" || value.length !== length * 2 || /[^0-9a-f]/.test(value))
    throw Error("device-refused");
  return Buffer.from(value, "hex");
}

export function writeDeviceLocation(
  folder: string,
  unlockFolder: string,
  assignment: string,
  checkpointFolder: string | undefined,
  tag: 0 | 1 | 2,
  reviewer?: string,
  signature?: string,
): Buffer {
  const fields = [locationMagic, Buffer.from([tag]), hex(assignment, 32)];
  if (tag !== 0) {
    if (checkpointFolder === undefined || reviewer === undefined) throw Error("device-refused");
    fields.push(hex(reviewer, 32));
    if (tag === 2) {
      if (signature === undefined) throw Error("device-refused");
      fields.push(hex(signature, 64));
    }
  }
  const paths = [folder, unlockFolder];
  if (checkpointFolder !== undefined) paths.push(checkpointFolder);
  for (const path of paths) {
    if (
      typeof path !== "string" ||
      !path.length ||
      path.length > 4096 ||
      path.includes("\0") ||
      Buffer.byteLength(path) > 4096 ||
      Buffer.from(path).toString() !== path
    )
      throw Error("device-refused");
  }
  return Buffer.concat([...fields, Buffer.from(paths.join("\0"))]);
}

/** @internal Decode the entire retained-child request before opening any storage. */
export function readDeviceLocation(
  input: Buffer,
  operation: "retain" | "resume",
): {
  assignment: string;
  folder: string;
  unlockFolder: string;
  checkpointFolder: string | undefined;
  reviewer: Buffer | undefined;
  signature: Buffer | undefined;
} {
  if (input.length > locationLimit || !input.subarray(0, 4).equals(locationMagic))
    throw Error("device-refused");
  const tag = input[4];
  if (tag !== 0 && tag !== (operation === "retain" ? 1 : 2)) throw Error("device-refused");
  const pathStart = tag === 0 ? 37 : tag === 1 ? 69 : 133;
  const paths = input.subarray(pathStart);
  const value = paths.toString();
  const [folder, unlockFolder, checkpointFolder, extra] = value.split("\0");
  if (
    !folder ||
    !unlockFolder ||
    checkpointFolder === "" ||
    (tag !== 0 && !checkpointFolder) ||
    extra !== undefined ||
    !Buffer.from(value).equals(paths) ||
    Buffer.byteLength(folder) > 4096 ||
    Buffer.byteLength(unlockFolder) > 4096 ||
    (checkpointFolder && Buffer.byteLength(checkpointFolder) > 4096)
  )
    throw Error("device-refused");
  return {
    assignment: input.toString("hex", 5, 37),
    folder,
    unlockFolder,
    checkpointFolder,
    reviewer: tag === 0 ? undefined : input.subarray(37, 69),
    signature: tag === 2 ? input.subarray(69, 133) : undefined,
  };
}
