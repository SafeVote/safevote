// Transport checks for the JSON emitted by OpenTallyReport.render. Counting
// and verification of the signed contest and its opened names belong to Lean.
import { tallyLimit } from "./tally-response.ts";
import { isPlain, isToken } from "./text.ts";

export const openTallyLimit: number = 82 * 1024 * 1024;

const utf8 = new TextEncoder();

function object(value: unknown, fields: number): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields
  );
}

function bounded(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function writeIn(value: unknown, maximum: number): boolean {
  if (!object(value, 2)) return false;
  const name = value["name"];
  // Empty decoded slots have no write-in row (OpenPlaintext.reportedSlot).
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= 32768 &&
    !/\p{Surrogate}/u.test(name) &&
    isPlain(name) &&
    utf8.encode(name).byteLength <= 32768 &&
    bounded(value["votes"], maximum)
  );
}

function contest(value: unknown, counted: number): boolean {
  if (!object(value, 3)) return false;
  const id = value["id"],
    totals = value["totals"],
    names = value["writeIns"];
  if (
    typeof id !== "string" ||
    !isToken(id) ||
    !Array.isArray(totals) ||
    !totals.length ||
    totals.length > 2048 ||
    !totals.every((v) => bounded(v, counted))
  )
    return false;
  // A name can occupy several slots on one ballot. Its votes and the number
  // of distinct names are bounded by all mark positions across those ballots.
  const positions = counted * totals.length;
  return (
    Array.isArray(names) && names.length <= positions && names.every((v) => writeIn(v, positions))
  );
}

export interface OpenTallyReport {
  counted: number;
  contests: { id: string; totals: number[]; writeIns: { name: string; votes: number }[] }[];
}

/** Shared transport checks for both worker replies and an assigned results page. */
export function isOpenTallyReport(value: unknown): value is OpenTallyReport {
  if (!object(value, 2)) return false;
  const counted = value["counted"], list = value["contests"];
  return bounded(counted, 256) && Array.isArray(list) && list.length > 0 &&
    list.length <= 256 && list.every((c) => contest(c, counted));
}

interface OpenTallyShape {
  readonly contests: number;
  readonly ballots: number;
}

/** Read the reply bounds before a worker transfers the signed packet. Lean
 * handles malformed inputs and owns all protocol verdicts. */
export function openTallyShape(input: Uint8Array): OpenTallyShape | undefined {
  if (input.length < 52) return undefined;
  const frame = new DataView(input.buffer, input.byteOffset, 52);
  const closedSize = frame.getUint32(16);
  if (
    frame.getUint32(0) !== 0x53565531 ||
    closedSize < 32 ||
    closedSize > tallyLimit ||
    closedSize > input.length - 20 ||
    frame.getUint32(20) !== 0x53565431
  )
    return undefined;
  const contests = frame.getUint32(12),
    ballots = frame.getUint32(40);
  return contests > 0 && contests <= 256 && ballots <= 256 ? { contests, ballots } : undefined;
}

export function openTallyResponse(
  bytes: unknown,
  shape: OpenTallyShape | undefined,
  mode: "test" | "live",
  status?: number | null,
): Uint8Array {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > tallyLimit)
    throw Error("invalid-open-tally-response");
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (/[\r\n]/.test(text)) throw Error("invalid-open-tally-response");
  if ((status === undefined || status === 1) && /^refuse [a-z][a-z0-9.-]{0,127}$/.test(text))
    return bytes;
  if (mode === "test" && (status === undefined || status === 0) && shape) {
    const report: unknown = JSON.parse(text);
    if (isOpenTallyReport(report) && report.counted <= shape.ballots &&
      report.contests.length === shape.contests) return bytes;
  }
  throw Error("invalid-open-tally-response");
}
