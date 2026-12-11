// Synthetic Linux host files. No Docker daemon, privileges or poll required.
import assert from "node:assert/strict";
import { pollUsage } from "./poll-container.ts";

const id = "a9".repeat(32);
const pid = 431;
const proc = `/proc/${pid}/cgroup`;
const group = `/system.slice/docker-${id}.scope`;
const cpu =
  "usage_usec 2300123\nuser_usec 2100000\nnr_periods 17\nnr_throttled 4\nthrottled_usec 10800\n";
const memory = "low 0\nhigh 1\nmax 32\noom 2\noom_kill 1\noom_group_kill 0\n";

function sample(path: string, overrides: Record<string, string> = {}, finalPath = path) {
  let first = true;
  const root = "/sys/fs/cgroup" + path + "/";
  const files: Record<string, string> = {
    "cpu.stat": cpu,
    "memory.peak": "1392640\n",
    "memory.events": memory,
    "pids.events": "max 3\n",
    ...overrides,
  };
  return pollUsage(id, pid, (name) => {
    if (name === proc) {
      const member = first ? path : finalPath;
      first = false;
      return `0::${member}\n`;
    }
    assert(name.startsWith(root));
    const value = files[name.slice(root.length)];
    assert(value !== undefined);
    return value;
  });
}

for (const path of [group, "/docker/" + id]) {
  assert.deepEqual(sample(path), {
    cpuUsec: 2300123,
    periods: 17,
    throttledPeriods: 4,
    throttledUsec: 10800,
    peakMemoryBytes: 1392640,
    memoryMaxEvents: 32,
    oomEvents: 2,
    oomKills: 1,
    taskMaxEvents: 3,
  });
}

for (const path of ["/", "/system.slice", "/docker/" + "b".repeat(64), "/../docker/" + id]) {
  const reads: string[] = [];
  assert.throws(() =>
    pollUsage(id, pid, (name) => {
      reads.push(name);
      return `0::${path}\n`;
    }),
  );
  assert.deepEqual(reads, [proc]);
}

assert.throws(() => sample(group, {}, "/other.slice/docker-" + id + ".scope"));

for (const bad of [
  { "cpu.stat": cpu + "usage_usec 1\n" },
  { "memory.events": memory.replace("oom_kill 1\n", "") },
  { "memory.peak": "9007199254740992" },
  { "memory.peak": "-1" },
  { "pids.events": "max invalid" },
])
  assert.throws(() => sample(group, bad));

console.log("Poll cgroup membership, peak, CPU throttling and resource events checked.");
