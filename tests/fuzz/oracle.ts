// Run the native Format 1 reference checker on the exact edited bytes.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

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
export interface Input {
  pin: string;
  /** The private receipt as one JSON line without its newline, or null for none. */
  ticket: string | null;
  record: Uint8Array;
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
    check !== "verified-recount" ||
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
      if (!isFields(reply) || reply["version"] !== 1)
        return settle({ verdict: "fault", fault: "crash", detail: state });
      const summary = recounted(reply["result"]),
        code = reply["error"];
      if (reply["ok"] === true && status === 0 && summary)
        return settle({ verdict: "accept", summary });
      if (reply["ok"] === false && status === 1 && typeof code === "string" && code.length > 0)
        return settle({ verdict: "reject", code });
      return settle({ verdict: "fault", fault: "crash", detail: state });
    });
    const prefix = input.ticket === null ? "" : input.ticket + "\n";
    child.stdin.end(Buffer.concat([Buffer.from(prefix, "utf8"), input.record]));
  });
}

export const outcomeText = (outcome: Outcome): string =>
  outcome.verdict === "accept"
    ? "accept"
    : outcome.verdict === "reject"
      ? "reject " + outcome.code
      : "fault " + outcome.fault;
