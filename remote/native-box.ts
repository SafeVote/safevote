import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
const exe = fileURLToPath(new URL("../.lake/build/bin/safevote-reference", import.meta.url));
const maxBytes = 1048576;

// Only stdin carries the private request. Discard raw process errors, which
// can include diagnostic output. A logical refusal is a Lean reply (exit 1).
export async function runBox(
  mode: "private-box" | "tabulate",
  input: Uint8Array<ArrayBuffer>,
): Promise<string> {
  if (input.length > maxBytes) throw Error("request-limit");
  return new Promise((resolve, reject) => {
    const failed = () => reject(Error("verifier-failure"));
    const child = execFile(
      exe,
      [mode],
      { encoding: "utf8", timeout: mode === "tabulate" ? 120000 : 30000, maxBuffer: maxBytes },
      (error, stdout) => {
        if (error && error.code !== 1) failed();
        else resolve(stdout);
      },
    );
    if (!child.stdin) return failed();
    child.stdin.on("error", failed);
    child.stdin.end(input);
  });
}
