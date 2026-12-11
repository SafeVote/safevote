// SQLite: node tests/measure-index-history.ts PROFILE
// PostgreSQL: deploy/test-postgres.sh tests/measure-index-history.ts PROFILE
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { hash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fieldsOf } from "./helpers.ts";
import { sampleProcessMemory } from "./measure-poll-memory.ts";
import { prepareLoadGroup, pollInterval } from "./poll-container.ts";

const args = process.argv.slice(2);
const socket = args.length === 2 ? args.shift() : undefined;
if (socket) assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const [profile] = args;
assert(
  args.length === 1 &&
    (profile === "last-counts" || profile === "reissue" || profile === "extended"),
);
const dbPid = socket
  ? Number(readFileSync(join(socket, "data", "postmaster.pid"), "utf8").split("\n")[0])
  : undefined;
if (socket) assert(dbPid !== undefined && Number.isSafeInteger(dbPid) && dbPid > 0);
const group = process.env["SV_LOAD_QUOTA"] === "1" ? prepareLoadGroup() : undefined;
const child = fork(
  new URL("./measure-index-service.ts", import.meta.url),
  [profile, ...(socket ? [socket] : [])],
  {
    ...(group
      ? { execPath: "/bin/sh", execArgv: [...group.launcher.slice(1), process.execPath] }
      : {}),
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  },
);
const exited: Promise<unknown[]> = once(child, "exit");
const message = () => new Promise<unknown>((resolve) => child.once("message", resolve));
const stopped = exited.then(([code, signal]) => {
  throw Error(`History trial stopped (exit ${String(code)}, signal ${String(signal)})`);
});
void stopped.catch(() => {});
try {
  const ready = await Promise.race([message(), stopped]);
  assert.equal(ready, "ready");
  const pid = child.pid;
  assert(pid);
  const idle = await sampleProcessMemory(pid, dbPid, false);
  let servicePeak = idle.poll.bytes,
    dbPeak = idle.database?.bytes ?? 0,
    combinedPeak = idle.combined,
    samples = 1;
  const usage = group && (() => group.sample(pid));
  const interval = usage && pollInterval(usage);
  const stop = new AbortController();
  const reply = Promise.race([message(), stopped]).finally(() => stop.abort());
  async function observe(servicePid: number) {
    while (!stop.signal.aborted) {
      const current = await sampleProcessMemory(servicePid, dbPid, false);
      servicePeak = Math.max(servicePeak, current.poll.bytes);
      dbPeak = Math.max(dbPeak, current.database?.bytes ?? 0);
      combinedPeak = Math.max(combinedPeak, current.combined);
      samples++;
      if (!stop.signal.aborted) await delay(150);
    }
  }
  child.send("begin");
  const [result] = await Promise.all([reply, observe(pid)]);
  const counters = interval?.();
  assert(samples > 1);
  if (counters)
    for (const name of ["oomEvents", "oomKills", "taskMaxEvents"]) assert.equal(counters[name], 0);
  const report = {
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    binarySha256: hash("sha256", readFileSync(".lake/build/bin/safevote")),
    os: process.platform,
    kernel: release(),
    node: process.version,
    backend: socket ? "postgres" : "sqlite",
    ...fieldsOf(result),
    sampledTreeRss: {
      samples,
      serviceIdleBytes: idle.poll.bytes,
      servicePeakBytes: servicePeak,
      databaseIdleBytes: idle.database?.bytes ?? null,
      databasePeakBytes: socket ? dbPeak : null,
      combinedPeakBytes: combinedPeak,
    },
    ...(usage ? { cgroup: { lifetime: usage(), measuredInterval: counters } } : {}),
  };
  child.send("finished");
  const [code, signal] = await exited;
  assert.equal(code, 0);
  assert.equal(signal, null);
  console.log(JSON.stringify(report, null, 2));
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill();
}
