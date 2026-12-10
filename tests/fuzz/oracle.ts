// Compare the native CLI with Lean compiled for wasm32, including the
// browser decoder, worker protocol and portable arithmetic. The generated
// election supplies independent expected summaries and receipt outcomes.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker as NodeWorker } from "node:worker_threads";
import { lines } from "../../remote/record-lines.ts";
import { recount } from "../../wasm/client.ts";
import type { Reply } from "../../wasm/worker.ts";

// The fuzzer runs in a dedicated Node process. Adapt just Worker transport,
// keeping the browser client's pull, transfer, cancellation and cleanup path.
class BrowserWorker extends EventTarget {
  readonly thread = new NodeWorker(new URL("./worker.ts", import.meta.url));
  constructor() {
    super();
    this.thread.on("message", (data: Reply) =>
      this.dispatchEvent(new MessageEvent("message", { data })),
    );
    this.thread.on("error", () => this.dispatchEvent(new Event("error")));
    this.thread.on("messageerror", () => this.dispatchEvent(new Event("messageerror")));
  }
  postMessage(message: unknown, transfer: ArrayBuffer[]): void {
    this.thread.postMessage(message, transfer);
  }
  terminate(): void {
    void this.thread.terminate();
  }
}
Object.defineProperty(globalThis, "Worker", { value: BrowserWorker });
export const wasmPath: string = fileURLToPath(
  new URL("../../build/wasm/safevote.wasm", import.meta.url),
);
let binary: Buffer | undefined;

/** Everything a successful recount reports. */
export interface Recounted {
  check: string;
  electionPin: string;
  close: string;
  admissions: number;
  turnout: number;
  totals: number[];
  receipt: string;
}
/** What one verifier made of one input. */
export type Outcome =
  | { verdict: "accept"; summary: Recounted }
  | { verdict: "reject"; code: string }
  /** Neither an answer nor a protocol error: a crash, a hang, stray output or a foreign exception. */
  | { verdict: "fault"; fault: string; detail: string };
/** How the two outcomes relate. Only `failure` means the verifiers disagree or one broke. */
export type Judgement =
  | { kind: "accept"; summary: Recounted }
  | { kind: "reject"; code: string }
  | { kind: "codes"; lean: string; wasm: string }
  | { kind: "failure"; signature: string; detail: string };
/** One input for both verifiers. */
export interface Input {
  pin: string;
  /** The private receipt as one JSON line without its newline, or null for none. */
  ticket: string | null;
  record: Uint8Array;
  /** Bytes per chunk handed to the browser decoder. */
  chunk: number;
}

const executable = fileURLToPath(
  new URL("../../.lake/build/bin/safevote-reference", import.meta.url),
);
const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function recounted(value: unknown): Recounted | undefined {
  if (!isFields(value)) return undefined;
  const { check, electionPin, close, admissions, turnout, totals, receipt } = value;
  if (
    typeof check !== "string" ||
    typeof electionPin !== "string" ||
    typeof close !== "string" ||
    !isCount(admissions) ||
    !isCount(turnout) ||
    !Array.isArray(totals) ||
    !totals.every(isCount) ||
    typeof receipt !== "string"
  )
    return undefined;
  return { check, electionPin, close, admissions, turnout, totals, receipt };
}

const clip = (text: string, limit = 240): string =>
  text.length > limit ? text.slice(0, limit) + "…" : text;

/** Where the built Lean verifier is expected. */
export const leanExecutable: string = executable;

const pause = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

/**
 * The Lean verifier's outcome for an input, as a separate process. A build may
 * replace the executable while a campaign runs, so a fault other than a hang is
 * tried again after a pause and only a fault that recurs is reported. `repeated`
 * hears of every further attempt.
 */
export async function runLean(
  input: Input,
  timeoutMs: number,
  repeated?: (fault: string) => void,
): Promise<Outcome> {
  for (let attempt = 1; ; attempt++) {
    const outcome = await leanOnce(input, timeoutMs);
    if (outcome.verdict !== "fault" || outcome.fault === "hang") return outcome;
    // A missing executable gets longer than a crash, which is expected to recur.
    if (attempt >= (outcome.fault === "spawn" ? 8 : 2)) return outcome;
    repeated?.(outcome.fault);
    await pause(1000);
  }
}

function leanOnce(input: Input, timeoutMs: number): Promise<Outcome> {
  return new Promise((resolve) => {
    const mode = input.ticket === null ? "recount" : "recount-with-receipt";
    const child = spawn(executable, [mode, input.pin], { stdio: ["pipe", "pipe", "pipe"] });
    const output: Buffer[] = [],
      errors: Buffer[] = [];
    let size = 0,
      timedOut = false,
      settled = false;
    const settle = (outcome: Outcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    const keep =
      (into: Buffer[]) =>
      (data: Buffer): void => {
        size += data.length;
        if (size <= 1 << 20) into.push(data);
      };
    child.stdout.on("data", keep(output));
    child.stderr.on("data", keep(errors));
    // Lean stops reading as soon as a row is refused, which closes the pipe.
    child.stdin.on("error", () => undefined);
    child.on("error", (cause) =>
      settle({ verdict: "fault", fault: "spawn", detail: cause.message }),
    );
    child.on("close", (status, signal) => {
      const text = Buffer.concat(output).toString("utf8"),
        stray = Buffer.concat(errors).toString("utf8");
      if (timedOut)
        return settle({ verdict: "fault", fault: "hang", detail: "killed after timeout" });
      const state = `status ${String(status)}, signal ${String(signal)}, stdout ${clip(text)}`;
      if (stray) return settle({ verdict: "fault", fault: "stderr", detail: clip(stray) });
      let reply: unknown;
      try {
        reply = JSON.parse(text);
      } catch {
        return settle({ verdict: "fault", fault: "crash", detail: state });
      }
      if (!isFields(reply)) return settle({ verdict: "fault", fault: "crash", detail: state });
      const summary = recounted(reply["result"]),
        code = reply["error"];
      if (reply["ok"] === true && status === 0 && summary)
        return settle({ verdict: "accept", summary });
      if (reply["ok"] === false && status === 1 && typeof code === "string")
        return settle({ verdict: "reject", code });
      return settle({ verdict: "fault", fault: "crash", detail: state });
    });
    const prefix = input.ticket === null ? "" : input.ticket + "\n";
    child.stdin.end(Buffer.concat([Buffer.from(prefix, "utf8"), input.record]));
  });
}

// The browser decodes the record with a fatal, BOM-preserving UTF-8 stream
// (textChunks in remote/client.tsx). This is that decoder without the stream.
class NotUtf8 extends Error {}
async function* decoded(bytes: Uint8Array, chunk: number): AsyncGenerator<string, void, void> {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const decode = (part?: Uint8Array): string => {
    try {
      return part ? decoder.decode(part, { stream: true }) : decoder.decode();
    } catch {
      throw new NotUtf8("not-utf-8");
    }
  };
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    const text = decode(bytes.subarray(offset, offset + chunk));
    if (text) yield text;
  }
  const rest = decode();
  if (rest) yield rest;
}

async function* encoded(input: Input): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  for await (const line of lines(decoded(input.record, input.chunk))) {
    if (line.length > 1048576) throw Error("request-limit");
    yield encoder.encode(line + "\n");
  }
}

/** The real browser worker under Node, on the same synthetic bytes. */
export async function runWasm(input: Input, timeoutMs: number): Promise<Outcome> {
  let receipt: Uint8Array | undefined;
  if (input.ticket !== null) {
    let ticket: unknown;
    try {
      ticket = JSON.parse(input.ticket);
    } catch {
      return { verdict: "reject", code: "client:unreadable-receipt" };
    }
    if (!Array.isArray(ticket) || ticket.length !== 5)
      return { verdict: "reject", code: "client:receipt-file" };
    receipt = new TextEncoder().encode(JSON.stringify(ticket));
  }
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    binary ??= readFileSync(wasmPath);
    const text = await recount(binary, input.pin, encoded(input), receipt, signal);
    const reply: unknown = JSON.parse(text);
    if (isFields(reply) && reply["version"] === 1) {
      const summary = recounted(reply["result"]);
      const code = reply["error"];
      if (reply["ok"] === true && summary) return { verdict: "accept", summary };
      if (reply["ok"] === false && typeof code === "string" && /^[a-z0-9-]{1,64}$/.test(code))
        return { verdict: "reject", code };
    }
    return { verdict: "fault", fault: "shape", detail: "invalid verifier reply" };
  } catch (cause) {
    if (signal.aborted) return { verdict: "fault", fault: "hang", detail: "worker timed out" };
    if (cause instanceof NotUtf8) return { verdict: "reject", code: "decoder:not-utf-8" };
    if (
      cause instanceof Error &&
      ["invalid-pin", "invalid-receipt", "request-limit", "truncated-record"].includes(
        cause.message,
      )
    )
      return { verdict: "reject", code: cause.message };
    const detail =
      cause instanceof Error && /^wasm-[a-z-]+$/.test(cause.message)
        ? cause.message
        : "unexpected worker failure";
    return { verdict: "fault", fault: "exception", detail };
  } finally {
    receipt?.fill(0);
  }
}

const show = (outcome: Outcome): string =>
  outcome.verdict === "accept"
    ? "accept"
    : outcome.verdict === "reject"
      ? "reject " + outcome.code
      : "fault " + outcome.fault;

/** A short form of an outcome for logs: `accept`, `reject code` or `fault kind`. */
export const outcomeText: (outcome: Outcome) => string = show;

/** Compare the two outcomes for one input. */
export function judge(lean: Outcome, wasm: Outcome): Judgement {
  for (const [side, outcome] of [
    ["lean", lean],
    ["wasm", wasm],
  ] as const) {
    if (outcome.verdict === "fault")
      return {
        kind: "failure",
        signature: `${side} ${outcome.fault}`,
        detail: `${side}: ${outcome.detail}; other side: ${show(side === "lean" ? wasm : lean)}`,
      };
  }
  if (lean.verdict === "accept" && wasm.verdict === "accept") {
    const a = lean.summary,
      b = wasm.summary;
    const differing = (
      ["check", "electionPin", "close", "admissions", "turnout", "totals", "receipt"] as const
    ).filter((field) => JSON.stringify(a[field]) !== JSON.stringify(b[field]));
    if (differing.length)
      return {
        kind: "failure",
        signature: "summaries differ in " + differing.join("+"),
        detail: `lean ${JSON.stringify(a)}; wasm ${JSON.stringify(b)}`,
      };
    return { kind: "accept", summary: a };
  }
  if (lean.verdict === "reject" && wasm.verdict === "reject")
    return lean.code === wasm.code
      ? { kind: "reject", code: lean.code }
      : { kind: "codes", lean: lean.code, wasm: wasm.code };
  return {
    kind: "failure",
    signature:
      lean.verdict === "accept"
        ? "lean accepts, wasm " + show(wasm)
        : "wasm accepts, lean " + show(lean),
    detail: `lean: ${show(lean)}; wasm: ${show(wasm)}`,
  };
}
