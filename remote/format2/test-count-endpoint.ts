// The trusted supervisor keeps the child handle and transfers only client
// operations to the recorder. Each pipe is provisioned for one writer generation.
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import type { CountSignerClient } from "./count-signer-client.ts";
import { countSignerPipeClient } from "./count-signer-pipe.ts";

export function startTestCountSignerEndpoint(
  configPath: string,
  keyDigest: string,
): {
  client: CountSignerClient;
  close(): Promise<void>;
} {
  if (!isAbsolute(configPath) || !/^[0-9a-f]{64}$/.test(keyDigest))
    throw Error("invalid-count-endpoint");
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("./test-count-key-host.ts", import.meta.url)), configPath],
    {
      env: {},
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const ended = new Promise<number | NodeJS.Signals | "spawn-error">((resolve) => {
    child.once("error", () => resolve("spawn-error"));
    child.once("close", (code, signal) => resolve(code ?? signal ?? "spawn-error"));
  });
  const pipe = countSignerPipeClient(keyDigest, child.stdout, child.stdin);
  let closing = false;
  return {
    client: {
      keyDigest,
      async sign(request) {
        if (closing) throw Error("count-endpoint-closed");
        return pipe.sign(request);
      },
      async observe(observation) {
        if (closing) throw Error("count-endpoint-closed");
        return pipe.observe(observation);
      },
    },
    async close() {
      if (!closing) {
        closing = true;
        child.stdin.end();
      }
      const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
      try {
        const exit = await ended;
        if (exit !== 0) throw Error("count-endpoint-closed (" + exit + ")");
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
