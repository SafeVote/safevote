// Private disclosure of a discarded rehearsal draft for an independent replay.
export interface ChallengeFields {
  choice: "yes" | "no" | null;
  seed: Uint8Array;
  handle: Uint8Array;
  credential: Uint8Array;
  evidence: Uint8Array;
  presentation: Uint8Array;
  statement: Uint8Array;
}

const magic = [0x53, 0x56, 0x51, 0x31] as const; // SVQ1
const choices = [null, "yes", "no"] as const;
const mib = 1024 * 1024;
const framed = [
  ["credential", mib],
  ["evidence", 16 * mib],
  ["presentation", 16 * mib],
  ["statement", mib],
] as const;
const seedStart = magic.length + 1;
const handleStart = seedStart + 32;
const frameStart = handleStart + 32;
const overhead = frameStart + 4 * framed.length;
export const challengeLimit: number = overhead + framed.reduce((sum, [, max]) => sum + max, 0);

export function encodeChallenge(fields: ChallengeFields): Uint8Array {
  if (fields.seed.length !== 32 || fields.handle.length !== 32) throw Error("invalid-challenge");
  const choice = choices.indexOf(fields.choice);
  if (choice < 0) throw Error("invalid-challenge");

  let size = overhead;
  for (const [key, max] of framed) {
    const length = fields[key].length;
    if (length === 0 || length > max) throw Error("invalid-challenge");
    size += length;
  }
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  bytes.set(magic);
  bytes[magic.length] = choice;
  bytes.set(fields.seed, seedStart);
  bytes.set(fields.handle, handleStart);
  let offset = frameStart;
  for (const [key] of framed) {
    const value = fields[key];
    view.setUint32(offset, value.length, false);
    bytes.set(value, offset + 4);
    offset += 4 + value.length;
  }
  return bytes;
}

/** Every returned byte field borrows the caller's packet storage. */
export function decodeChallenge(bytes: Uint8Array): ChallengeFields {
  if (
    bytes.length < overhead + framed.length ||
    bytes.length > challengeLimit ||
    !magic.every((byte, index) => bytes[index] === byte)
  )
    throw Error("invalid-challenge");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const choice = choices[view.getUint8(magic.length)];
  if (choice === undefined) throw Error("invalid-challenge");

  let offset = frameStart;
  function readField(max: number): Uint8Array {
    if (offset + 4 > bytes.length) throw Error("invalid-challenge");
    const length = view.getUint32(offset, false);
    offset += 4;
    if (length === 0 || length > max || length > bytes.length - offset)
      throw Error("invalid-challenge");
    const field = bytes.subarray(offset, offset + length);
    offset += length;
    return field;
  }
  const result = {
    choice,
    seed: bytes.subarray(seedStart, handleStart),
    handle: bytes.subarray(handleStart, frameStart),
    credential: readField(framed[0][1]),
    evidence: readField(framed[1][1]),
    presentation: readField(framed[2][1]),
    statement: readField(framed[3][1]),
  };
  if (offset !== bytes.length) throw Error("invalid-challenge");
  return result;
}
