// Feed Lean and SHA-256 from the same open descriptor and the same chunks.
// A private receipt is a separate stdin prefix, never an argv value or a part
// of the public archive's fingerprint. No files are written by this module.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

export type Recount = {
  check: "verified-recount";
  electionPin: string;
  close: string;
  admissions: number;
  turnout: number;
  totals: number[];
  receipt: "counted" | "superseded" | "outside-close" | "slot-conflict" | "not-requested";
};
const exe = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
const hex = (s: unknown, n: number) =>
  typeof s === "string" && s.length === n && /^[0-9a-f]+$/.test(s);
const decimal = (s: unknown) =>
  typeof s === "string" && /^(0|[1-9][0-9]{0,9})$/.test(s) && Number(s) < 2 ** 32;

export function validatePin(pin: string) {
  if (!hex(pin, 64)) throw Error("invalid-pin");
}

function ticketLine(pin: string, ticket: unknown) {
  if (
    !Array.isArray(ticket) ||
    ticket.length !== 5 ||
    ticket[0] !== pin ||
    !decimal(ticket[1]) ||
    !decimal(ticket[2]) ||
    !hex(ticket[3], 64) ||
    !hex(ticket[4], 512)
  )
    throw Error("invalid-receipt");
  return Buffer.from(JSON.stringify([...ticket]) + "\n");
}

async function regularFile(path: string) {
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

async function unchanged(
  fd: FileHandle,
  before: { size: bigint; mtimeNs: bigint; ctimeNs: bigint },
) {
  const after = await fd.stat({ bigint: true });
  if (
    before.size !== after.size ||
    before.mtimeNs !== after.mtimeNs ||
    before.ctimeNs !== after.ctimeNs
  )
    throw Error("input-changed");
}

export async function readReceipt(file: string) {
  const { fd, info } = await regularFile(file);
  try {
    if (info.size < 1 || info.size > 4096) throw Error("invalid-receipt");
    const bytes = Buffer.alloc(Number(info.size));
    let position = 0;
    while (position < bytes.length) {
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
function badReceipt(pin: string, firstLine: Buffer, prefix: Buffer) {
  const [, config] = JSON.parse(firstLine.toString("utf8"));
  const request = ["safevote-1", "box-receipt", [pin, config], JSON.parse(prefix.toString("utf8"))];
  const check = spawnSync(exe, [], {
    input: JSON.stringify(request),
    timeout: 30000,
    maxBuffer: 65536,
    encoding: "utf8",
  });
  if (check.error || check.signal) return "verifier-unavailable";
  const response = JSON.parse(check.stdout);
  if (
    check.status === 0 &&
    response.ok &&
    response.result?.check === "box-receipt" &&
    response.result.electionPin === pin
  )
    return "invalid-record-receipt";
  return response.error === "invalid-receipt" ? "invalid-receipt" : "verifier-unavailable";
}

export async function auditRecord(
  pin: string,
  file: string,
  ticket?: unknown,
): Promise<{ sha256: string; result: Recount }> {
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
    async function* source() {
      if (prefix) yield prefix;
      while (position < Number(info.size)) {
        const bytes = Buffer.allocUnsafe(Math.min(65536, Number(info.size) - position));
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
    let answer;
    try {
      answer = JSON.parse(output);
    } catch {
      throw Error("verifier-unavailable");
    }
    if (status !== 0 || !answer.ok) {
      const code = answer.error;
      if (code === "invalid-receipt" && prefix && complete)
        throw Error(badReceipt(pin, header!.subarray(0, used), prefix));
      throw Error(
        typeof code === "string" && /^[a-z0-9-]{1,64}$/.test(code) ? code : "verifier-unavailable",
      );
    }
    const result: Recount = answer.result;
    if (
      !sent ||
      position !== Number(info.size) ||
      result?.check !== "verified-recount" ||
      result.electionPin !== pin ||
      !hex(result.close, 64) ||
      !(prefix
        ? ["counted", "superseded", "outside-close", "slot-conflict"].includes(result.receipt)
        : result.receipt === "not-requested")
    )
      throw Error("verifier-unavailable");
    return { sha256: hash.digest("hex"), result };
  } finally {
    await fd.close();
  }
}
