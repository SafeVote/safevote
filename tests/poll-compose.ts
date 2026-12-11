// The Compose project already owns the provisioned PostgreSQL service.
// Mount only the test's working directory for ballot requests and responses.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { copyPollImage, type pollContainer } from "./poll-container.ts";

export function pollCompose(socket: string, cwd: string): ReturnType<typeof pollContainer> {
  assert.equal(process.platform, "linux");
  assert(process.env["COMPOSE_PROJECT_NAME"] && process.env["SV_STACK_DIR"]);
  const file = fileURLToPath(new URL("../deploy/container/compose.yaml", import.meta.url));
  const name = "safevote-" + basename(cwd);
  const run = (container: string, script: string) => [
    "compose",
    "-f",
    file,
    "run",
    "--rm",
    "-T",
    "--no-deps",
    "--name",
    container,
    "-v",
    cwd + ":" + cwd,
    "-w",
    cwd,
    "poll",
    "node",
    script,
  ];
  return {
    name,
    root: copyPollImage(
      socket,
      execFileSync("docker", ["compose", "-f", file, "config", "--images", "poll"], {
        encoding: "utf8",
      }).trim(),
    ),
    host: run(name, "/app/scripts/dev/organizer-review.ts"),
    replay: run(name + "-replay", "/app/deploy/postgres/replay-poll.ts"),
    cleanup() {
      // An interrupted Compose client can leave its attached container running.
      spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
    },
  };
}
