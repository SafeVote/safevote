// Synthetic loopback measurement only. Never accept a target, record or key.
// Keep HTTP clients, public checks and the RSS sampler outside the timed tree.
import assert from "node:assert/strict";
import { execFile, fork } from "node:child_process";
import { hash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { availableParallelism, release } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { propose, verifyHead, type Head } from "../remote/format2/recording.ts";
import { holderVerify } from "../scripts/dev/holder-verify.ts";
import { confirmedTracker } from "../ui/format2-voter/pending.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import type { LoadFixture } from "./measure-poll-service.ts";

const round = (x: number) => Math.round(x * 100) / 100;
const binaryDigest = () => hash("sha256", readFileSync(".lake/build/bin/safevote"));

// One snapshot per sample. Summing separate per-child high-water marks
// would report processes that may never have been resident together.
async function memory(pid: number, postgres?: number) {
  const { stdout } = await promisify(execFile)("/bin/ps", ["-axo", "pid=,ppid=,rss="]);
  const children = new Map<number, number[]>();
  const rss = new Map<number, number>();
  for (const line of stdout.trim().split("\n")) {
    const [id, parent, kib] = line.trim().split(/\s+/).map(Number);
    if (!id || parent === undefined || kib === undefined) continue;
    children.set(parent, [...(children.get(parent) ?? []), id]);
    rss.set(id, kib * 1024);
  }
  function tree(root: number) {
    const processes = [root];
    let bytes = 0;
    for (const id of processes) {
      bytes += rss.get(id) ?? 0;
      processes.push(...(children.get(id) ?? []));
    }
    assert(bytes > 0, "Process tree unavailable");
    return { bytes, processes: processes.length };
  }
  const poll = tree(pid);
  assert(poll.processes >= 4, "Expected supervisor and three idle devices");
  const database = postgres ? tree(postgres) : undefined;
  return { poll, database, combined: poll.bytes + (database ? database.bytes : 0) };
}

function post(origin: string, cast: boolean, length?: number) {
  const start = performance.now();
  const req = request(origin + (cast ? "/api/cast" : "/api/head"), {
    method: "POST",
    agent: false,
    signal: AbortSignal.timeout(120000),
    headers: {
      origin,
      "content-type": "application/json",
      ...(length && { "content-length": length, expect: "100-continue" }),
    },
  });
  const reply = new Promise<{ status: number; text: string; ms: number }>((resolve, reject) => {
    req.once("error", reject);
    req.once("response", (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (part: string) => (text += part));
      res.once("error", reject);
      res.once("end", () => {
        if (res.statusCode === 503 && res.headers["retry-after"] !== "1")
          return reject(Error("Missing retry interval"));
        resolve({ status: res.statusCode ?? 0, text, ms: performance.now() - start });
      });
    });
  });
  return { req, reply };
}

type Reply = Awaited<ReturnType<typeof post>["reply"]>;
const history = (reply: Reply) => {
  assert.equal(reply.status, 200);
  return Buffer.from(textOf(fieldsOf(parse(reply.text))["history"]), "base64");
};
function busy(r: Reply) {
  assert(r.status === 503 && r.text === '{"error":"busy"}', "Expected capacity refusal");
  return round(r.ms);
}
function rejected(r: Reply) {
  assert(r.status === 422 && r.text === '{"error":"cast-rejected"}', "Expected rejected ballot");
}

function summarize(times: number[]) {
  if (!times.length) return { completed: 0, p50Ms: null, p95Ms: null, maxMs: null };
  const sorted = times.toSorted((a, b) => a - b);
  const rank = (p: number) => round(item(sorted, Math.ceil(p * sorted.length) - 1));
  return { completed: times.length, p50Ms: rank(0.5), p95Ms: rank(0.95), maxMs: rank(1) };
}

async function until(due: number) {
  for (;;) {
    const remaining = due - performance.now();
    if (remaining <= 0) return;
    await delay(Math.ceil(remaining));
  }
}

// Schedule against one monotonic clock. An expired slot never becomes a
// catch-up request, and a full client never shifts later deadlines.
async function fixedRate(
  start: number,
  offered: number,
  rate: number,
  limit: number,
  dispatch: (index: number) => Promise<"completed" | "busy">,
) {
  const step = 1000 / rate;
  const end = start + offered * step;
  let active = 0,
    peak = 0,
    sent = 0,
    completed = 0,
    completedInWindow = 0;
  let skippedLate = 0,
    skippedFull = 0,
    overload = 0,
    maxLag = 0;
  async function arrival(index: number) {
    const due = start + index * step;
    await until(due);
    const lag = performance.now() - due;
    if (lag >= step) {
      skippedLate++;
      return;
    }
    if (active >= limit) {
      skippedFull++;
      return;
    }
    maxLag = Math.max(maxLag, lag);
    sent++;
    peak = Math.max(peak, ++active);
    try {
      if ((await dispatch(index)) === "busy") overload++;
      else {
        completed++;
        if (performance.now() < end) completedInWindow++;
      }
    } finally {
      active--;
    }
  }
  // At most 300 timer slots. Drain every started HTTP request before
  // beginning the separate upload tests, including on an unexpected reply.
  const pending = Array.from({ length: offered }, (_, i) => arrival(i));
  const results = await Promise.allSettled([...pending, until(end)]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  assert(active === 0 && peak <= limit);
  assert(offered === sent + skippedLate + skippedFull && sent === completed + overload);
  return {
    offeredPerSecond: rate,
    offered,
    skippedLate,
    skippedFull,
    sent,
    completed,
    completedInWindow,
    busy503: overload,
    peakInFlight: peak,
    maxDispatchLagMs: round(maxLag),
    windowMs: round(end - start),
    drainMs: round(performance.now() - end),
  };
}

async function exercise(
  { origin, pins, ballots }: LoadFixture,
  concurrency: number,
  rounds: number,
  sampling: { mixed: boolean },
  rate: number | undefined,
) {
  const read = JSON.stringify(pins);
  function send(body = read) {
    const { req, reply } = post(origin, body !== read);
    req.end(body);
    return reply;
  }
  const cast = (head: Head, submission: Buffer) =>
    JSON.stringify({ ...pins, head, submission: submission.toString("base64") });
  const initial = history(await send());
  const head = await verifyHead(pins, initial);
  for (const { submission } of ballots) await propose(pins, initial, submission);
  const race = await Promise.all(ballots.map((b) => send(cast(head, b.submission))));
  const winner = race.findIndex((r) => r.status === 200);
  assert(winner >= 0, "No cast accepted");
  const other = item(race, 1 - winner);
  assert(other.status === 409 && /^\{"error":"(recording-pending|stale-head)"\}$/.test(other.text));
  const won = item(race, winner);
  const saved = { head, ...item(ballots, winner) };
  const evidence = history(won);
  const checked = await holderVerify(readFileSync("build/wasm/format2.wasm")).checkPending(
    { pin: Buffer.from(pins.definition, "hex"), code: Buffer.from(pins.election, "hex"), evidence },
    saved,
  );
  assert(confirmedTracker(saved, 1, checked, "cast"), "Receipt verification failed");
  const latest = { size: checked.size, root: checked.root };
  const retry = cast(head, saved.submission);
  const altered = Buffer.from(item(ballots, 1 - winner).submission);
  altered[altered.length - 1] = altered.readUInt8(altered.length - 1) ^ 1;
  await assert.rejects(propose(pins, evidence, altered), { message: "ballot.part" });
  const invalid = cast(latest, altered);
  const current = await send();
  assert(history(current).equals(evidence));
  function exact(reply: Reply, expected: Reply) {
    assert(reply.status === 200 && reply.text === expected.text, "Unexpected history");
    return round(reply.ms);
  }

  // Every three offered requests include a fresh public read,
  // a real replay of the signed winner and a changed contest part.
  const times: Record<"retry" | "refused" | "head", number[]> = {
    retry: [],
    refused: [],
    head: [],
  };
  async function dispatch(index: number): Promise<"completed" | "busy"> {
    const kind = index % 3;
    const r = await send(kind === 0 ? retry : kind === 1 ? invalid : read);
    if (rate && r.status === 503) {
      busy(r);
      return "busy";
    }
    if (kind === 0) times.retry.push(exact(r, won));
    else if (kind === 1) {
      rejected(r);
      times.refused.push(r.ms);
    } else times.head.push(exact(r, current));
    return "completed";
  }
  let next = 0;
  async function run() {
    while (next < rounds * 3) await dispatch(next++);
  }
  sampling.mixed = true;
  const start = performance.now();
  const arrivals = rate
    ? await fixedRate(start, rounds * 3, rate, concurrency, dispatch)
    : undefined;
  if (!rate) await Promise.all(Array.from({ length: concurrency }, run));
  const elapsed = performance.now() - start;
  sampling.mixed = false;

  // Hold a maximum decoded upload after the server has accepted its headers.
  // A chunked request reserves the route maximum, exceeding the combined cap.
  const large = cast(latest, Buffer.alloc(16 * 1024 * 1024));
  const full = post(origin, true, large.length);
  const upload = async () => {
    const ready = once(full.req, "continue");
    full.req.flushHeaders();
    await ready;
    const competing = post(origin, true);
    competing.req.write(retry);
    competing.req.end();
    const busyMs = busy(await competing.reply);
    const headMs = exact(await send(), current);
    const before = performance.now();
    full.req.end(large);
    rejected(await full.reply);
    return {
      wireBytes: large.length,
      busyMs,
      headMs,
      refusalMs: round(performance.now() - before),
    };
  };
  // Also observe socket failure if the competing probes fail first.
  const [byteLimit] = await Promise.all([upload(), full.reply]).finally(() => full.req.destroy());

  // Fill all eight slots with individually small, incomplete uploads.
  const held = Array.from({ length: 8 }, () => post(origin, true, retry.length));
  let castBusyMs, headBusyMs;
  try {
    await Promise.all(
      held.map(async ({ req, reply }) => {
        void reply.catch(() => {}); // The client deliberately disconnects below.
        const ready = once(req, "continue");
        req.write("{");
        await ready;
      }),
    );
    castBusyMs = busy(await send(retry));
    headBusyMs = busy(await send());
  } finally {
    for (const { req } of held) req.destroy();
  }
  const disconnected = performance.now();
  // A just-closed socket may still be draining. Honor the server's one-second
  // retry interval rather than declaring success on a busy response.
  let refused = 0;
  let recovered = await send(retry);
  while (recovered.status === 503 && refused < 3) {
    busy(recovered);
    refused++;
    await delay(1000);
    recovered = await send(retry);
  }
  const retryMs = exact(recovered, won);
  const headMs = exact(await send(), current);
  return {
    openingBytes: initial.length,
    committedBytes: evidence.length,
    race: {
      acceptedMs: round(won.ms),
      conflictMs: round(other.ms),
      conflict: fieldsOf(parse(other.text))["error"],
    },
    mixed: {
      concurrency,
      elapsedMs: round(elapsed),
      arrivals,
      requestsPerSecond: round((1000 * (arrivals?.completed ?? rounds * 3)) / elapsed),
      retry: summarize(times.retry),
      refused: summarize(times.refused),
      head: summarize(times.head),
    },
    byteLimit,
    activeLimit: { disconnected: held.length, castBusyMs, headBusyMs },
    recovery: { refused, retryMs, headMs, elapsedMs: round(performance.now() - disconnected) },
  };
}

export async function measurePoll(
  args: readonly string[],
  postgres?: {
    pid: number;
    version: string;
    checkStored: () => Promise<void>;
    env: { SV_POLL_SOCKET: string; SV_POLL_USER: string; SV_POLL_DATABASE: string };
  },
): Promise<void> {
  const [width = "4", batches = "8", flag, frequency, ...extra] = args;
  const scheduled = flag === "--rate";
  const upTo100 = /^([1-9]|[1-9][0-9]|100)$/;
  if (
    !(scheduled ? /^([1-9]|1[0-6])$/ : /^[1-8]$/).test(width) ||
    (flag !== undefined && (!scheduled || !upTo100.test(frequency ?? ""))) ||
    !upTo100.test(batches) ||
    (!scheduled && Number(width) > Number(batches) * 3) ||
    extra.length
  )
    throw Error(
      "Use [workers 1..8] [triples 1..100] or <in-flight cap 1..16> <triples 1..100> --rate <requests/s 1..100>",
    );
  const binarySha256 = binaryDigest();
  const child = fork(
    new URL("./measure-poll-service.ts", import.meta.url),
    postgres ? ["--postgres"] : [],
    {
      execPath: "/usr/bin/time",
      execArgv: ["-p", process.execPath],
      silent: true,
      serialization: "advanced",
      env: { TMPDIR: process.env["TMPDIR"], ...postgres?.env, LC_ALL: "C" },
    },
  );
  let usage = "";
  assert(child.stderr);
  child.stderr.setEncoding("utf8").on("data", (part: string) => (usage += part));
  const stopped = Promise.all([once(child, "exit"), once(child.stderr, "end")]);
  const stop = new AbortController();
  try {
    const fixture = await Promise.race([
      new Promise<LoadFixture>((resolve) => child.once("message", resolve)),
      stopped.then(() => {
        throw Error("Poll setup failed");
      }),
    ]);
    const idle = await memory(fixture.pid, postgres?.pid);
    const sampling = { mixed: false };
    let mixedPeakBytes = 0;
    let peak = idle.poll,
      databasePeak = idle.database,
      combinedPeakBytes = idle.combined,
      samples = 1;
    const sampler = async () => {
      while (!stop.signal.aborted) {
        const inBatch = sampling.mixed;
        const sample = await memory(fixture.pid, postgres?.pid);
        if (inBatch && sampling.mixed) mixedPeakBytes = Math.max(mixedPeakBytes, sample.poll.bytes);
        samples++;
        if (sample.poll.bytes > peak.bytes) peak = sample.poll;
        if (sample.database && databasePeak && sample.database.bytes > databasePeak.bytes)
          databasePeak = sample.database;
        combinedPeakBytes = Math.max(combinedPeakBytes, sample.combined);
        await delay(40);
      }
    };
    const [result] = await Promise.all([
      exercise(
        fixture,
        Number(width),
        Number(batches),
        sampling,
        scheduled ? Number(frequency) : undefined,
      ).finally(() => {
        stop.abort();
      }),
      sampler(),
    ]);
    child.disconnect();
    const status: unknown = (await stopped)[0][0];
    assert(status === 0, "Poll or signing count check failed");
    await postgres?.checkStored();
    const cpu = /^user ([\d.]+)\s+sys ([\d.]+)/m.exec(usage);
    assert(cpu, "Expected POSIX time output");
    assert(binarySha256 === binaryDigest(), "Verifier changed during measurement");
    console.log(
      JSON.stringify(
        {
          binarySha256,
          host: {
            os: process.platform,
            arch: process.arch,
            release: release(),
            node: process.version,
            parallelism: availableParallelism(),
          },
          backend: postgres ? "postgres" : "sqlite",
          postgres: postgres && {
            version: postgres.version,
            idle: idle.database,
            peak: databasePeak,
            combinedPeakBytes,
          },
          sampledTreeRss: {
            idle: idle.poll,
            mixedPeakBytes: mixedPeakBytes || null,
            peak,
            samples,
          },
          lifetimeCpuSeconds: round(Number(cpu[1]) + Number(cpu[2])),
          ...result,
        },
        null,
        2,
      ),
    );
  } finally {
    stop.abort();
    if (child.connected) child.disconnect();
    await stopped;
  }
}
if (import.meta.main) await measurePoll(process.argv.slice(2));
