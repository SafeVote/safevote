// An independent custodian keeps this summary separately from the signed tally.
// It identifies the exact approved bytes. It is not a signature or a backup.
import { createHash } from "node:crypto";
import { operationReport, retentionReport, type Head, type Pins } from "./recording.ts";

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

function approved(pins: Pins, retained: Buffer, tally: Buffer) {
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
  return { expected, record };
}

export async function recoverPollArchive(
  pins: Pins,
  retained: Buffer,
  tally: Buffer,
): Promise<Buffer> {
  const { expected, record } = approved(pins, retained, tally);
  await operationReport(pins, expected, record);
  return record;
}

/** A local publication host may stop serving after the signed public period.
 * Archive recovery remains independent. This decision never removes a file.
 * Only a test harness substitutes the clock. */
export async function reviewPollRetention(
  pins: Pins,
  retained: Buffer,
  tally: Buffer,
  nowSeconds: () => number = () => Math.floor(Date.now() / 1000),
): Promise<{
  status: {
    observed: number;
    phase: "public" | "archive" | "review";
    publicUntil: number;
    archiveUntil: number;
  };
  publicCopy: Buffer | undefined;
}> {
  const trusted = { definition: pins.definition, election: pins.election };
  const { expected, record } = approved(trusted, retained, tally);
  const observed = nowSeconds();
  const result = await retentionReport(trusted, expected, record, observed);
  return {
    status: { observed, ...result },
    publicCopy: result.phase === "public" ? record : undefined,
  };
}
