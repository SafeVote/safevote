// Linux CI only. Run the image from the local build, with the browser and
// disposable PostgreSQL cluster on the same machine as the Docker daemon.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, normalize } from "node:path";
import { checkApplication } from "../deploy/container/image-files.ts";
import { itemsOf, parse } from "./helpers.ts";

const image = "safevote-poll:local";

export function copyPollImage(socket: string): string {
  // Inspect the actual package and run its verifier on the host, outside
  // the mounted working directory. The poll itself runs from the image.
  const root = join(socket, "app");
  copyImage(image, root, "poll");
  return root;
}

function copyImage(tag: string, root: string, target: "poll" | "provision") {
  assert.match(tag, /^[a-z0-9][a-z0-9_.:/-]*$/);
  const id = execFileSync("docker", ["create", "--pull=never", tag], { encoding: "utf8" }).trim();
  try {
    execFileSync("docker", ["cp", id + ":/app", root]);
  } finally {
    execFileSync("docker", ["rm", "-v", id]);
  }
  checkApplication(root, target);
  console.log("Checked the complete /app file inventory for", target);
}

if (import.meta.main) {
  const [flag, tag] = process.argv.slice(2);
  assert(flag === "--provision" && tag && process.argv.length === 4);
  const temp = mkdtempSync(join(tmpdir(), "sv-provision-image-"));
  try {
    copyImage(tag, join(temp, "app"), "provision");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// Read on the Docker host. Running a sampler inside the poll would charge
// its memory, CPU time and tasks to the same group as the poll.
export function pollUsage(
  id: string,
  pid: number,
  read: (path: string) => string,
): Record<string, number> {
  assert(/^[a-f0-9]{64}$/.test(id) && Number.isSafeInteger(pid) && pid > 0);
  const proc = `/proc/${pid}/cgroup`;
  const membership = read(proc);
  const path = /^0::(\/[^\n]+)\n?$/.exec(membership)?.[1];
  // Accept Docker's systemd and cgroupfs names only. Never fall back to
  // the host root or a parent slice when membership is hidden.
  assert(path && normalize(path) === path);
  assert(basename(path) === id || basename(path) === `docker-${id}.scope`);
  const file = (name: string) => read(join("/sys/fs/cgroup", path, name)).trim();
  const cpu = file("cpu.stat");
  const memory = file("memory.events");
  const usage = {
    cpuUsec: counter(cpu, "usage_usec"),
    periods: counter(cpu, "nr_periods"),
    throttledPeriods: counter(cpu, "nr_throttled"),
    throttledUsec: counter(cpu, "throttled_usec"),
    peakMemoryBytes: integer(file("memory.peak")),
    memoryMaxEvents: counter(memory, "max"),
    oomEvents: counter(memory, "oom"),
    oomKills: counter(memory, "oom_kill"),
    taskMaxEvents: counter(file("pids.events"), "max"),
  };
  assert(read(proc) === membership);
  return usage;
}

function integer(raw: string) {
  assert(/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)));
  return Number(raw);
}

function counter(text: string, key: string) {
  const rows = text.split("\n").filter((row) => row.startsWith(key + " "));
  assert(rows.length === 1 && rows[0]);
  return integer(rows[0].slice(key.length + 1));
}

// Inspect only the live identity, state and quotas. Full inspect can include credentials.
export function checkPollLimits(name: string): () => void {
  const format =
    "[{{json .Id}},{{json .State.Pid}},{{json .State.Running}},{{json .HostConfig.NanoCpus}},{{json .HostConfig.Memory}}," +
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
  const [id, pid, ...limits] = itemsOf(parse(result));
  assert(typeof id === "string" && typeof pid === "number");
  assert.deepEqual(limits, [true, 2_000_000_000, memory, memory, 512], "poll container limits");
  return () => {
    try {
      const usage = pollUsage(id, pid, (path) => readFileSync(path, "utf8"));
      console.log("Poll cgroup v2 before quit", JSON.stringify(usage));
    } catch {
      console.log("Poll cgroup v2 before quit unavailable on this host");
    }
  };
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
