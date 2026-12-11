// Linux CI only. Run the image from the local build, with the browser and
// disposable PostgreSQL cluster on the same machine as the Docker daemon.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { basename, join } from "node:path";
import { parse } from "./helpers.ts";

const image = "safevote-poll:local";

export function copyPollImage(socket: string): string {
  // Inspect the actual package and run its verifier on the host, outside
  // the mounted working directory. The poll itself runs from the image.
  const root = join(socket, "app");
  const id = execFileSync("docker", ["create", "--pull=never", image], { encoding: "utf8" }).trim();
  try {
    execFileSync("docker", ["cp", id + ":/app", root]);
  } finally {
    execFileSync("docker", ["rm", "-v", id]);
  }
  return root;
}

// Inspect only the live state and quotas. A full inspect can include credentials.
export function checkPollLimits(name: string): void {
  const format =
    "[{{json .State.Running}},{{json .HostConfig.NanoCpus}},{{json .HostConfig.Memory}}," +
    "{{json .HostConfig.MemorySwap}},{{json .HostConfig.PidsLimit}}]";
  const result = execFileSync(
    "docker",
    ["inspect", "--type", "container", "--format", format, name],
    {
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  const memory = 2 * 1024 ** 3;
  assert.deepEqual(
    parse(result),
    [true, 2_000_000_000, memory, memory, 512],
    "poll container limits",
  );
}

export function pollContainer(
  socket: string,
  cwd: string,
): {
  name: string;
  root: string;
  host: string[];
  replay: string[];
  cleanup: () => void;
} {
  assert.equal(process.platform, "linux");
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  assert(uid && gid !== undefined);
  const file = join(socket, ".s.PGSQL.5432");
  assert(lstatSync(file).isSocket());

  const root = copyPollImage(socket);
  const name = "safevote-" + basename(cwd);
  const run = [
    "run",
    "--rm",
    "--pull=never",
    "--network",
    "host",
    "--read-only",
    "--cpus=2",
    "--memory=2g",
    "--memory-swap=2g",
    "--pids-limit=512",
    "--user",
    uid + ":" + gid,
    "--tmpfs",
    "/tmp",
    "--mount",
    "type=bind,src=" + cwd + ",dst=" + cwd,
    "-w",
    cwd,
    // Never bind the cluster directory, its data or its logs.
    "--mount",
    "type=bind,src=" + file + ",dst=" + file + ",readonly",
    "-e",
    "SV_POLL_SOCKET",
    "-e",
    "SV_POLL_DATABASE",
    "-e",
    "SV_POLL_USER",
  ];
  return {
    name,
    root,
    host: [...run, "--name", name, "-i", image, "node", "/app/scripts/dev/organizer-review.ts"],
    replay: [...run, image, "node", "/app/deploy/postgres/replay-poll.ts"],
    cleanup() {
      // Killing the attached Docker client alone can leave the poll running.
      spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
    },
  };
}
