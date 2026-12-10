// The Lean side of the comparison: `safevote-diagnostics log`, one process for a batch of requests.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isFields, type Reply } from "./answer.ts";

/** Where the built Lean executable is expected. */
export const leanExecutable: string = fileURLToPath(
  new URL("../../.lake/build/bin/safevote-diagnostics", import.meta.url),
);

function replyOf(line: string): Reply {
  const reply: unknown = JSON.parse(line);
  if (isFields(reply)) {
    const { ok, result, error } = reply;
    if (ok === true && result !== undefined && error === undefined) return { ok, result };
    if (ok === false && typeof error === "string" && result === undefined) return { ok, error };
  }
  throw new Error("lean log: not a reply: " + line.slice(0, 240));
}

/**
 * The replies of the Lean executable to a batch of requests, in order. It must
 * answer every request with one line, exit with status 0 and write nothing else.
 */
export function leanReplies(requests: readonly unknown[], timeoutMs = 600000): Promise<Reply[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(leanExecutable, ["log"], { stdio: ["pipe", "pipe", "pipe"] });
    const output: Buffer[] = [],
      errors: Buffer[] = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (data: Buffer) => output.push(data));
    child.stderr.on("data", (data: Buffer) => errors.push(data));
    child.stdin.on("error", () => undefined);
    child.on("error", (cause) => {
      clearTimeout(timer);
      reject(cause);
    });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      const stray = Buffer.concat(errors).toString("utf8");
      const lines = Buffer.concat(output).toString("utf8").split("\n");
      const ended = lines.pop() === "";
      if (timedOut || status !== 0 || stray !== "" || !ended || lines.length !== requests.length) {
        const state = timedOut ? "killed after timeout" : `status ${status}, signal ${signal}`;
        reject(
          new Error(
            `lean log: ${state}, ${lines.length} replies to ${requests.length} requests, ` +
              `stderr ${JSON.stringify(stray.slice(0, 240))}`,
          ),
        );
        return;
      }
      try {
        resolve(lines.map(replyOf));
      } catch (cause) {
        reject(cause instanceof Error ? cause : new Error(String(cause)));
      }
    });
    child.stdin.end(requests.map((request) => JSON.stringify(request) + "\n").join(""));
  });
}
