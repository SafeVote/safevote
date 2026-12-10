// An independent custodian keeps this summary separately from the public SVT1.
// It identifies the exact approved bytes. It is not a signature or a backup.
import { createHash } from "node:crypto";
import { operationReport, type Head, type Pins } from "./recording.ts";

function snapshot(tally: Buffer) {
  if (!Buffer.isBuffer(tally) || !tally.length || tally.length > 16 * 1024 * 1024)
    throw Error("limits.exceeded");
  return Buffer.from(tally);
}

function summary(pins: Pins, head: Head, record: Buffer) {
  const sha256 = createHash("sha256").update(record).digest("hex");
  const fields = ["safevote-poll-1", pins.definition, pins.election, head.size, head.root, sha256];
  return Buffer.from(JSON.stringify(fields) + "\n");
}

export async function summarizePoll(pins: Pins, expected: Head, tally: Buffer): Promise<Buffer> {
  const record = snapshot(tally);
  const result = summary(pins, expected, record);
  await operationReport(pins, expected, record);
  return result;
}

export async function recoverPollArchive(
  pins: Pins,
  retained: Buffer,
  tally: Buffer,
): Promise<Buffer> {
  if (!Buffer.isBuffer(retained) || !retained.length || retained.length > 512)
    throw Error("invalid-summary");
  const fields: unknown = JSON.parse(retained.toString("utf8"));
  if (!Array.isArray(fields)) throw Error("invalid-summary");
  const size: unknown = fields[3];
  const root: unknown = fields[4];
  if (typeof size !== "number" || typeof root !== "string") throw Error("invalid-summary");
  const expected = { size, root };
  const record = snapshot(tally);
  // Exact reconstruction rejects extra fields, altered pins and noncanonical bytes.
  if (!summary(pins, expected, record).equals(retained)) throw Error("archive-mismatch");
  await operationReport(pins, expected, record);
  return record;
}
