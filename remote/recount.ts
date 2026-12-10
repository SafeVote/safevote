// Native stream adapter and operator-only tally construction. The browser
// imports the shared types only and runs the Lean reader in its own worker.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { lines } from "./record-lines.ts";
import { isFields, isRecount } from "./results.ts";
import { runBox } from "./native-box.ts";
import { answer as boxAnswer } from "../wasm/voter-core.ts";
import { validatePin } from "./evidence.ts";
import type { CipherWire, GroupWire, ProofWire, QuorumSignature } from "../ui/web/verifier.ts";
import type { ConfigWire, Envelope, Receipt } from "./protocol.ts";

/** One guardian's partial decryption of one ciphertext, with its equality proof. */
export type FactorWire = [value: GroupWire, proof: ProofWire];
/** A guardian index in decimal and one factor per aggregate ciphertext. */
export type Share = [guardian: string, factors: FactorWire[]];
/** The rows of a public record, in the only order a verifier accepts. */
export type StartRow = [version: "sv-box-1", config: ConfigWire];
export type KeyRow = [kind: "key", voter: string];
export type CastRow = [kind: "cast", envelope: Envelope, receipt: Receipt];
export type CloseRow = [kind: "close", signatures: QuorumSignature[]];
export type TallyRow = [kind: "tally", shares: Share[], totals: string[]];
export type RecordRow = StartRow | KeyRow | CastRow | CloseRow | TallyRow;
/** What a recount says about the receipt it was asked to trace. */
export type ReceiptOutcome =
  | "not-requested"
  | "outside-close"
  | "slot-conflict"
  | "counted"
  | "superseded";
/** Fields every board summary carries. */
export interface BoardSummary {
  electionPin: string;
  /** The close digest that witnesses sign, in hex. */
  close: string;
  admissions: number;
  turnout: number;
}
export interface ProposedClose extends BoardSummary {
  check: "proposed-close";
}
/** The witnessed homomorphic sum that guardians decrypt. */
export interface Aggregate extends BoardSummary {
  check: "witnessed-aggregate";
  aggregate: CipherWire[];
}
export interface RecountSummary extends BoardSummary {
  check: "verified-recount";
  receipt: ReceiptOutcome;
  totals: number[];
}

/** The `SafeVoteCount` global. */
export interface Recounter {
  /** Replays a whole record, optionally tracing one receipt through it. */
  recount: (
    pin: string,
    lines: AsyncIterable<string> | Iterable<string>,
    ticket?: unknown,
    signal?: AbortSignal,
  ) => Promise<RecountSummary>;
  /** Combines two guardian shares and solves each bounded count. */
  tabulate: (
    pin: string,
    config: unknown,
    aggregate: Pick<Aggregate, "close" | "aggregate" | "turnout">,
    shares: unknown,
  ) => Promise<string[]>;
  /** Splits text chunks into newline-terminated record lines. */
  lines: (chunks: AsyncIterable<string> | Iterable<string>) => AsyncGenerator<string, void, void>;
}

// The operator supplies a proposed aggregate. The final signed record is
// independently replayed before the tally is linked into place.
export const tabulate: Recounter["tabulate"] = async (pin, config, aggregate, shares) => {
  const request = JSON.stringify([
    "safevote-1",
    "box-tabulate",
    [pin, config],
    aggregate.close,
    String(aggregate.turnout),
    aggregate.aggregate,
    shares,
  ]);
  const result = boxAnswer(await runBox("tabulate", new TextEncoder().encode(request)), pin);
  const totals = result["totals"];
  if (
    result["check"] !== "box-tabulate" ||
    !Array.isArray(totals) ||
    totals.length !== aggregate.aggregate.length ||
    !totals.every((n: unknown): n is string => typeof n === "string" && /^(0|[1-9][0-9]*)$/.test(n))
  )
    throw Error("verifier-failure");
  return totals;
};

const exe = fileURLToPath(new URL("../.lake/build/bin/safevote-reference", import.meta.url));
const maxLine = 1048576;

// Snapshot the private receipt before opening a pipe. Never pass it through
// argv, stderr, a file, or the public record source.
function receiptLine(ticket: unknown): Buffer {
  let text: string | undefined;
  try {
    text = JSON.stringify(ticket);
  } catch {
    throw Error("invalid-receipt");
  }
  if (text === undefined || text.includes("\n")) throw Error("invalid-receipt");
  if (Buffer.byteLength(text) > maxLine) throw Error("request-limit");
  return Buffer.from(text + "\n");
}

function answer(
  output: string,
  status: number | null,
  pin: string,
  traced: boolean,
): RecountSummary {
  let reply: unknown;
  try {
    reply = JSON.parse(output);
  } catch {
    throw Error("verifier-failure");
  }
  if (!isFields(reply) || reply["version"] !== 1) throw Error("verifier-failure");
  const code = reply["error"];
  if (
    status === 1 &&
    reply["ok"] === false &&
    typeof code === "string" &&
    /^[a-z0-9-]{1,64}$/.test(code)
  )
    throw Error(code);
  const result = reply["result"];
  if (
    status !== 0 ||
    reply["ok"] !== true ||
    !isRecount(result) ||
    result.electionPin !== pin ||
    (result.receipt === "not-requested") === traced
  )
    throw Error("verifier-failure");
  return result;
}

/** One bounded write at a time. The child can refuse before EOF or while a
 * producer is stalled. Neither that refusal nor abort waits for another row. */
async function recount(
  pin: string,
  rows: AsyncIterable<string> | Iterable<string>,
  ticket?: unknown,
  signal?: AbortSignal,
): Promise<RecountSummary> {
  signal?.throwIfAborted();
  validatePin(pin);
  const receipt = ticket === undefined ? undefined : receiptLine(ticket);
  try {
    const input =
      Symbol.asyncIterator in rows ? rows[Symbol.asyncIterator]() : rows[Symbol.iterator]();
    signal?.throwIfAborted();
    const child = spawn(exe, [receipt ? "recount-with-receipt" : "recount", pin], {
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 3600000,
    });
    let ended = false,
      stopped = false;
    let output = "";
    const write = (chunk: string | Buffer) =>
      new Promise<boolean>((resolve) => {
        child.stdin.write(chunk, (error) => resolve(!error));
      });
    async function send(): Promise<void> {
      if (receipt && !(await write(receipt))) return;
      for (;;) {
        if (stopped) return;
        const item = await input.next();
        if (stopped) return;
        if (item.done) {
          ended = true;
          child.stdin.end();
          return;
        }
        const line = item.value;
        if (line.includes("\n") || Buffer.byteLength(line) > maxLine) throw Error("request-limit");
        if (!(await write(line + "\n"))) return;
      }
    }
    return await new Promise<RecountSummary>((resolve, reject) => {
      const stop = () => {
        if (stopped) return;
        stopped = true;
        signal?.removeEventListener("abort", abort);
        child.stdin.destroy();
        if (child.exitCode === null && child.signalCode === null) child.kill();
        // A source may have a read outstanding indefinitely. Request cleanup
        // immediately and absorb a late rejection without delaying the caller.
        if (!ended)
          void Promise.resolve()
            .then(() => input.return?.())
            .catch(() => undefined);
      };
      const fail = (cause: unknown) => {
        stop();
        reject(cause);
      };
      const abort = () => fail(signal?.reason);
      const unavailable = () => fail(Error("verifier-failure"));
      child.once("error", unavailable);
      child.stdout.once("error", unavailable);
      // An early refusal closes stdin. Still collect its exact code at close.
      child.stdin.on("error", () => undefined);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (output.length + chunk.length > 65536) unavailable();
        else output += chunk;
      });
      child.once("close", (status) => {
        if (stopped) return;
        stop();
        try {
          const result = answer(output, status, pin, receipt !== undefined);
          if (!ended) throw Error("verifier-failure");
          resolve(result);
        } catch (cause) {
          reject(cause);
        }
      });
      signal?.addEventListener("abort", abort, { once: true });
      void send().catch(fail);
    });
  } finally {
    receipt?.fill(0);
  }
}

declare global {
  var SafeVoteCount: Pick<Recounter, "lines" | "recount">;
}
globalThis.SafeVoteCount = { recount, lines };
