// Feed Lean and SHA-256 from the same open descriptor and the same chunks.
// A private receipt is a separate stdin prefix, never an argv value or a part
// of the public archive's fingerprint. No files are written by this module.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import type { ReceiptOutcome, RecountSummary } from "./recount.ts";

/** Lean's summary of a whole record, in the shape shared by the native and Wasm adapters. */
export type Recount = RecountSummary;
const outcomes: readonly ReceiptOutcome[] = [
  "not-requested",
  "counted",
  "superseded",
  "outside-close",
  "slot-conflict",
];
export type AuditedRecord = { sha256: string; result: Recount };
export type ReceiptFile = { ticket: unknown; sha256: string };
const exe = fileURLToPath(new URL("../.lake/build/bin/safevote-reference", import.meta.url));
const hex = (s: unknown, n: number): s is string =>
  typeof s === "string" && s.length === n && /^[0-9a-f]+$/.test(s);
const decimal = (s: unknown): s is string =>
  typeof s === "string" && /^(0|[1-9][0-9]{0,9})$/.test(s) && Number(s) < 2 ** 32;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const natural = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

// The verifier's stdout is the only untrusted JSON here. Anything that is not
// its documented envelope counts as a failed run.
type Answer = { ok: boolean; error: unknown; result: unknown };
function answerOf(text: string): Answer {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value)) return { ok: false, error: undefined, result: undefined };
  const { ok, error, result } = value;
  return { ok: Boolean(ok), error, result };
}
function isRecount(value: unknown): value is Recount {
  if (!isRecord(value)) return false;
  const { check, electionPin, close, admissions, turnout, totals, receipt } = value;
  return (
    check === "verified-recount" &&
    typeof electionPin === "string" &&
    hex(close, 64) &&
    natural(admissions) &&
    natural(turnout) &&
    isList(totals) &&
    totals.every(natural) &&
    outcomes.some((outcome) => outcome === receipt)
  );
}

export function validatePin(pin: string): void {
  if (!hex(pin, 64)) throw Error("invalid-pin");
}

function ticketLine(pin: string, ticket: unknown): Buffer {
  const [election, slot, time, tracker, signature] = isList(ticket) ? ticket : [];
  if (
    !isList(ticket) ||
    ticket.length !== 5 ||
    election !== pin ||
    !decimal(slot) ||
    !decimal(time) ||
    !hex(tracker, 64) ||
    !hex(signature, 512)
  )
    throw Error("invalid-receipt");
  return Buffer.from(JSON.stringify([election, slot, time, tracker, signature]) + "\n");
}

type FileIdentity = { size: bigint; mtimeNs: bigint; ctimeNs: bigint };
async function regularFile(path: string): Promise<{ fd: FileHandle; info: FileIdentity }> {
  const fd = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch(() => undefined);
  if (!fd) throw Error("input-unavailable");
  try {
    const info = await fd.stat({ bigint: true });
    if (!info.isFile() || info.size > Number.MAX_SAFE_INTEGER) throw Error();
    return { fd, info };
  } catch {
    await fd.close();
    throw Error("input-unavailable");
  }
}

async function unchanged(fd: FileHandle, before: FileIdentity): Promise<void> {
  const after = await fd.stat({ bigint: true });
  if (
    before.size !== after.size ||
    before.mtimeNs !== after.mtimeNs ||
    before.ctimeNs !== after.ctimeNs
  )
    throw Error("input-changed");
}

export async function readReceipt(file: string): Promise<ReceiptFile> {
  const { fd, info } = await regularFile(file);
  try {
    if (info.size < 1 || info.size > 4096) throw Error("invalid-receipt");
    const bytes = Buffer.alloc(Number(info.size));
    let position = 0;
    while (position < bytes.length) {
      // Each read starts where the previous one ended.
      const { bytesRead } = await fd.read(bytes, position, bytes.length - position, position);
      if (!bytesRead) throw Error("input-changed");
      position += bytesRead;
    }
    await unchanged(fd, info);
    try {
      const ticket: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      return { ticket, sha256: createHash("sha256").update(bytes).digest("hex") };
    } catch {
      throw Error("invalid-receipt");
    }
  } finally {
    await fd.close();
  }
}

// Both a bad claimant signature and a bad receipt inside a cast row can yield
// invalid-receipt. Test the external receipt in isolation only on that error.
// It uses the already parsed, pinned header from this very same input stream.
function badReceipt(pin: string, firstLine: Buffer, prefix: Buffer): string {
  const first: unknown = JSON.parse(firstLine.toString("utf8"));
  if (!isList(first)) return "verifier-unavailable";
  const config: unknown = first[1],
    ticket: unknown = JSON.parse(prefix.toString("utf8"));
  const request = ["safevote-1", "box-receipt", [pin, config], ticket];
  const check = spawnSync(exe, [], {
    input: JSON.stringify(request),
    timeout: 30000,
    maxBuffer: 65536,
    encoding: "utf8",
  });
  if (check.error || check.signal) return "verifier-unavailable";
  const { ok, error, result } = answerOf(check.stdout);
  if (
    check.status === 0 &&
    ok &&
    isRecord(result) &&
    result["check"] === "box-receipt" &&
    result["electionPin"] === pin
  )
    return "invalid-record-receipt";
  return error === "invalid-receipt" ? "invalid-receipt" : "verifier-unavailable";
}

export async function auditRecord(
  pin: string,
  file: string,
  ticket?: unknown,
): Promise<AuditedRecord> {
  validatePin(pin);
  const prefix = ticket === undefined ? undefined : ticketLine(pin, ticket);
  const { fd, info } = await regularFile(file);
  try {
    const child = spawn(exe, [prefix ? "recount-with-receipt" : "recount", pin], {
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 3600000,
    });
    let output = "",
      readFailed = false;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (output.length + chunk.length > 65536) child.kill();
      else output += chunk;
    });
    const finished = new Promise<number | null>((resolve) => {
      child.once("error", () => resolve(null));
      child.once("close", (status) => resolve(status));
    });
    const hash = createHash("sha256");
    const header = prefix ? Buffer.allocUnsafe(1048576) : undefined;
    let used = 0,
      complete = false,
      position = 0;
    async function* source(): AsyncGenerator<Buffer, void, undefined> {
      if (prefix) yield prefix;
      while (position < Number(info.size)) {
        const bytes = Buffer.allocUnsafe(Math.min(65536, Number(info.size) - position));
        // One ordered stream feeds Lean and the hash.
        const count = await fd.read(bytes, 0, bytes.length, position).then(
          (r) => r.bytesRead,
          () => 0,
        );
        if (!count) {
          readFailed = true;
          throw Error("input-changed");
        }
        const chunk = bytes.subarray(0, count);
        position += count;
        hash.update(chunk);
        if (header && !complete) {
          const end = chunk.indexOf(10);
          used += chunk.copy(header, used, 0, end < 0 ? count : end);
          complete = end >= 0;
        }
        yield chunk;
      }
    }
    // A verifier may reject an early row and close its input. Preserve Lean's
    // reason in that case, but never return a fingerprint of a partial stream.
    const [sent, status] = await Promise.all([
      pipeline(source(), child.stdin).then(
        () => true,
        () => false,
      ),
      finished,
    ]);
    await unchanged(fd, info);
    if (readFailed) throw Error("input-changed");
    if (status === null) throw Error("verifier-unavailable");
    let answer: Answer;
    try {
      answer = answerOf(output);
    } catch {
      throw Error("verifier-unavailable");
    }
    if (status !== 0 || !answer.ok) {
      const code = answer.error;
      if (code === "invalid-receipt" && prefix && header && complete)
        throw Error(badReceipt(pin, header.subarray(0, used), prefix));
      throw Error(
        typeof code === "string" && /^[a-z0-9-]{1,64}$/.test(code) ? code : "verifier-unavailable",
      );
    }
    const { result } = answer;
    if (
      !sent ||
      position !== Number(info.size) ||
      !isRecount(result) ||
      result.electionPin !== pin ||
      (result.receipt === "not-requested") !== (prefix === undefined)
    )
      throw Error("verifier-unavailable");
    return { sha256: hash.digest("hex"), result };
  } finally {
    await fd.close();
  }
}
