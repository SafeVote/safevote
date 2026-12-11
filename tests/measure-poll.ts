// Synthetic loopback measurement only. Never accept a target, record or key.
// --new N (2..64) supplies N independently signed ballots from the scale
// fixture. Add --race W to compete in waves of up to W packets (2..8).
// --new N --arrivals MS offers distinct ballots independently of completion.
// Or use --new N --profile to time sequential service admission stages.
// Use --new N --uploads for two concurrent cast bodies under the same byte budget.
// --new 8 --mixed-full also completes the two large uploads as invalid ballots.
// --new 8 --mixed synchronizes the last valid ballot with five damaged submissions.
// SV_LOAD_MEMORY=1 adds cumulative supervisor RSS high-water marks.
// Run after make poll-cli wasm with lake and Node on PATH. The
// disposable PostgreSQL launcher accepts the same arguments as SQLite.
// Keep HTTP clients, public checks and the RSS sampler outside the timed tree.
import assert from "node:assert/strict";
import { execFile, execFileSync, fork } from "node:child_process";
import { hash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { availableParallelism, release } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { propose, verifyHead, type Head } from "../remote/format2/recording.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { holderVerify } from "../scripts/dev/holder-verify.ts";
import { confirmedTracker } from "../ui/format2-voter/pending.ts";
import { boundedJson, voterTransport } from "../ui/format2-voter/transport.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { pollInterval, prepareLoadGroup } from "./poll-container.ts";
import { checkedPreparations } from "./measure-poll-mixed.ts";
import { collectSlotMemory, type MemoryRead } from "./measure-poll-memory.ts";
import { admissionDiagnostic } from "./measure-poll-slots.ts";
import { checkedStorage } from "./measure-poll-storage.ts";
import type { LoadFixture } from "./measure-poll-service.ts";

const round = (x: number) => Math.round(x * 100) / 100;
const binaryDigest = () => hash("sha256", readFileSync(".lake/build/bin/safevote"));

// One snapshot per sample. Summing separate per-child high-water marks
// would report processes that may never have been resident together.
async function memory(pid: number, postgres: number | undefined, devices: boolean) {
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
  if (devices) assert(poll.processes >= 4, "Expected supervisor and three idle devices");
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
  const reply = new Promise<{
    status: number;
    text: string;
    ms: number;
    headers: [string, string][];
  }>((resolve, reject) => {
    req.once("error", reject);
    req.once("response", (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (part: string) => (text += part));
      res.once("error", reject);
      res.once("end", () => {
        if (res.statusCode === 503 && res.headers["retry-after"] !== "1")
          return reject(Error("Missing retry interval"));
        const ms = performance.now() - start;
        const headers: [string, string][] = [];
        for (let i = 0; i < res.rawHeaders.length; i += 2)
          headers.push([item(res.rawHeaders, i), item(res.rawHeaders, i + 1)]);
        resolve({ status: res.statusCode ?? 0, text, ms, headers });
      });
    });
  });
  return { req, reply };
}

type Reply = Awaited<ReturnType<typeof post>["reply"]>;
// Replay the captured reply through the actual voter decoder. The request has
// already gone over loopback. No second HTTP call or cryptographic check here.
function received({ text, status, headers }: Reply) {
  return voterTransport(() => Promise.resolve(new Response(text, { status, headers })));
}

async function verifiedOpening(pins: LoadFixture["pins"], reply: Reply) {
  const { head, history } = await received(reply).current(pins);
  const initial = Buffer.from(history);
  assert.deepEqual(head, await verifyHead(pins, initial), "Incorrect opening head");
  return { initial, head };
}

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
interface Schedule {
  offeredPerSecond: number;
  offered: number;
  skippedLate: number;
  skippedFull: number;
  sent: number;
  completed: number;
  completedInWindow: number;
  busy503: number;
  conflicts409: number;
  peakInFlight: number;
  maxDispatchLagMs: number;
  windowMs: number;
  drainMs: number;
}

export async function fixedRate(
  start: number,
  offered: number,
  rate: number,
  limit: number,
  dispatch: (index: number) => Promise<"completed" | "busy" | "conflict">,
  clock: { until: (due: number) => Promise<void>; now: () => number } = {
    until,
    now: () => performance.now(),
  },
): Promise<Schedule> {
  const step = 1000 / rate;
  const end = start + offered * step;
  let active = 0,
    peak = 0,
    sent = 0,
    completed = 0,
    completedInWindow = 0;
  let skippedLate = 0,
    skippedFull = 0,
    conflicts409 = 0,
    overload = 0,
    maxLag = 0;
  async function arrival(index: number) {
    const due = start + index * step;
    await clock.until(due);
    const lag = clock.now() - due;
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
      const outcome = await dispatch(index);
      if (outcome === "busy") overload++;
      else if (outcome === "conflict") conflicts409++;
      else {
        completed++;
        if (clock.now() < end) completedInWindow++;
      }
    } finally {
      active--;
    }
  }
  // At most 300 timer slots. Drain every started HTTP request before
  // beginning the separate upload tests, including on an unexpected reply.
  const pending = Array.from({ length: offered }, (_, i) => arrival(i));
  const results = await Promise.allSettled([...pending, clock.until(end)]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  assert(active === 0 && peak <= limit);
  assert(
    offered === sent + skippedLate + skippedFull && sent === completed + overload + conflicts409,
  );
  return {
    offeredPerSecond: rate,
    offered,
    skippedLate,
    skippedFull,
    sent,
    completed,
    completedInWindow,
    busy503: overload,
    conflicts409,
    peakInFlight: peak,
    maxDispatchLagMs: round(maxLag),
    windowMs: round(end - start),
    drainMs: round(clock.now() - end),
  };
}

function loopback({ origin, pins }: LoadFixture) {
  const read = JSON.stringify(pins);
  const totals = { cast200: 0, refused409: 0, refused422: 0, busy503: 0 };
  function open(ballot: boolean, length?: number) {
    const { req, reply } = post(origin, ballot, length);
    return {
      req,
      reply: reply.then((response) => {
        if (ballot && response.status === 200) totals.cast200++;
        if (response.status === 409) totals.refused409++;
        if (response.status === 422) totals.refused422++;
        if (response.status === 503) totals.busy503++;
        return response;
      }),
    };
  }
  function send(body = read) {
    const { req, reply } = open(body !== read);
    req.end(body);
    return reply;
  }
  const cast = (head: Head, submission: Buffer) =>
    JSON.stringify({ ...pins, head, submission: submission.toString("base64") });
  return { send, cast, open, totals };
}

function exact(reply: Reply, expected: Reply) {
  assert(reply.status === 200 && reply.text === expected.text, "Unexpected history");
  return round(reply.ms);
}

// Node normalizes the OS high-water mark to KiB on macOS and Linux.
// These lifetime readings are not additive, or a peak for the entire tree.
const phases = [
  "ready",
  "beforeBatch",
  "afterBatch",
  "beforeUpload",
  "afterUpload",
  "recovered",
] as const;
type Phase = (typeof phases)[number];
interface Sampling {
  admissionFaults?: () => Promise<unknown>;
  storageFrom?: number;
  mixed: boolean;
  scheduled?: boolean;
  mark?: (phase: Phase) => Promise<void>;
}

export function supervisorMemory(read: () => Promise<unknown>): {
  mark: (phase: Phase) => Promise<void>;
  report: () => Record<string, number>;
} {
  const bytes: Record<string, number> = {};
  let last = 0;
  let index = 0;
  return {
    async mark(phase) {
      assert.equal(phase, phases[index], "Unexpected memory phase");
      const kib = await read();
      assert(
        typeof kib === "number" &&
          Number.isSafeInteger(kib) &&
          kib > 0 &&
          kib >= last &&
          Number.isSafeInteger(kib * 1024),
        "Invalid supervisor maxRSS",
      );
      bytes[phase] = kib * 1024;
      last = kib;
      index++;
    },
    report() {
      assert.equal(index, phases.length, "Incomplete memory report");
      return bytes;
    },
  };
}

async function exercise(
  fixture: LoadFixture,
  concurrency: number,
  rounds: number,
  sampling: Sampling,
  rate: number | undefined,
) {
  const { pins, ballots } = fixture;
  const client = loopback(fixture);
  const { send, cast } = client;
  const { initial, head } = await verifiedOpening(pins, await send());
  for (const { submission } of ballots) await propose(pins, initial, submission);
  const race = await Promise.all(ballots.map((b) => send(cast(head, b.submission))));
  const winner = race.findIndex((r) => r.status === 200);
  assert(winner >= 0, "No cast accepted");
  const other = item(race, 1 - winner);
  assert(other.status === 409 && /^\{"error":"(recording-pending|stale-head)"\}$/.test(other.text));
  const won = item(race, winner);
  const saved = { head, ...item(ballots, winner) };
  const evidence = Buffer.from(await received(won).cast(pins, head, saved.submission));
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
  const fresh = await received(current).current(pins);
  assert.deepEqual(fresh.head, latest);
  assert(evidence.equals(fresh.history));
  // Every three offered requests include a fresh public read,
  // a real replay of the signed winner and a changed contest part.
  const times: Record<"retry" | "refused" | "head", number[]> = {
    retry: [],
    refused: [],
    head: [],
  };
  async function dispatch(index: number): Promise<"completed" | "busy"> {
    const kind = index % 3;
    const r = await send(kind === 0 ? retry : kind === 1 ? invalid : undefined);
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
  if (sampling.mark) await sampling.mark("beforeBatch");
  sampling.mixed = true;
  const start = performance.now();
  const arrivals = rate
    ? await fixedRate(start, rounds * 3, rate, concurrency, dispatch)
    : undefined;
  if (!rate) await Promise.all(Array.from({ length: concurrency }, run));
  const elapsed = performance.now() - start;
  sampling.mixed = false;
  if (sampling.mark) await sampling.mark("afterBatch");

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
    ...(await pressure(client, latest, current, retry, won, sampling)),
  };
}

async function singleUpload(
  { open, send, cast }: ReturnType<typeof loopback>,
  latest: Head,
  current: Reply,
  retry: string,
) {
  // Hold a maximum decoded upload after the server has accepted its headers.
  // A chunked request reserves the route maximum, exceeding the combined cap.
  const large = cast(latest, Buffer.alloc(16 * 1024 * 1024));
  const full = open(true, large.length);
  const upload = async () => {
    const ready = once(full.req, "continue");
    full.req.flushHeaders();
    await ready;
    const competing = open(true);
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
  const [result] = await Promise.all([upload(), full.reply]).finally(() => full.req.destroy());
  return result;
}

async function concurrentUploads(
  { open, send, cast }: ReturnType<typeof loopback>,
  latest: Head,
  current: Reply,
  retry: string,
  sample: (() => Record<string, number>) | undefined,
) {
  // Each base64 group takes four bytes. Budget the canonical JSON envelope
  // too, leaving at most three unreserved bytes per stream.
  const each = 16 * 1024 * 1024;
  const decoded = 3 * Math.floor((each - cast(latest, Buffer.alloc(0)).length) / 4);
  const streams = [0, 1].map((fill) => {
    const body = cast(latest, Buffer.alloc(decoded, fill));
    assert(body.length <= each && body.length >= each - 3);
    const { req, reply } = open(true, body.length);
    return { body, req, reply };
  });
  const wireBytes = streams.reduce((sum, s) => sum + s.body.length, 0);
  const upload = async () => {
    const beforePeakBytes = sample?.()["peakMemoryBytes"];
    const finish = sample && pollInterval(sample);
    // Let both requests drain to their sockets except for the last byte.
    // The small retry would fit with either upload alone. Its refusal and
    // the successful head read distinguish byte pressure from a full queue.
    await Promise.all(
      streams.map(async ({ req, body }) => {
        const ready = once(req, "continue");
        req.flushHeaders();
        await ready;
        await new Promise<void>((resolve, reject) =>
          req.write(body.slice(0, -1), (error) => (error ? reject(error) : resolve())),
        );
      }),
    );
    assert(wireBytes + retry.length > 2 * each && retry.length <= each);
    const competing = open(true, retry.length);
    competing.req.end(retry);
    const busyMs = busy(await competing.reply);
    const headMs = exact(await send(), current);
    const start = performance.now();
    for (const { req, body } of streams) req.end(body.slice(-1));
    for (const { reply } of streams) rejected(await reply);
    const refusalMs = round(performance.now() - start);
    const pollCgroup = sample &&
      finish && {
        ...finish(),
        beforePeakBytes,
        afterPeakBytes: sample()["peakMemoryBytes"],
      };
    return {
      streams: streams.length,
      wireBytes,
      rejected: streams.length,
      busyMs,
      headMs,
      refusalMs,
      pollCgroup,
    };
  };
  try {
    const [result] = await Promise.all([upload(), ...streams.map((s) => s.reply)]);
    return result;
  } finally {
    for (const { req } of streams) req.destroy();
  }
}

async function pressure(
  client: ReturnType<typeof loopback>,
  latest: Head,
  current: Reply,
  retry: string,
  won: Reply,
  sampling: Sampling,
  uploads = false,
  sample?: () => Record<string, number>,
) {
  const { open, send } = client;
  if (sampling.mark) await sampling.mark("beforeUpload");
  const limits = uploads
    ? { concurrentUploads: await concurrentUploads(client, latest, current, retry, sample) }
    : { byteLimit: await singleUpload(client, latest, current, retry) };
  if (sampling.mark) await sampling.mark("afterUpload");
  // Fill all eight slots with individually small, incomplete uploads.
  const held = Array.from({ length: 8 }, () => open(true, retry.length));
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
    ...limits,
    activeLimit: { disconnected: held.length, castBusyMs, headBusyMs },
    recovery: { refused, retryMs, headMs, elapsedMs: round(performance.now() - disconnected) },
  };
}

// Count verified new entries, never successful HTTP responses. A replay
// returns 200 with its old history and must not inflate this count.
export function countNewAdmissions(
  value: unknown,
  opening: Head,
  latest: Head,
  trackers: readonly string[],
): number {
  const report = fieldsOf(value);
  const count = trackers.length;
  assert.equal(new Set(trackers).size, count, "Expected distinct new trackers");
  assert.equal(latest.size, opening.size + count, "Expected one new log entry per ballot");
  const rows = itemsOf(report["ballots"]);
  assert(
    report["registrations"] === count &&
      report["replacements"] === 0 &&
      report["size"] === latest.size &&
      report["root"] === latest.root &&
      rows.length === count,
  );
  for (const [i, row] of rows.entries()) {
    const r = fieldsOf(row);
    assert(
      r["position"] === opening.size + i &&
        r["revision"] === 1 &&
        r["tracker"] === item(trackers, i),
      "Final admission sequence mismatch",
    );
  }
  return rows.length;
}

async function admissionConflict({
  status,
  text,
  headers,
}: {
  status: number;
  text: string;
  headers: HeadersInit;
}) {
  assert.equal(status, 409, "Unexpected admission response");
  const reason = fieldsOf(await boundedJson(new Response(text, { status, headers }), 409));
  assert.equal(Object.keys(reason).length, 1);
  const code = reason["error"];
  assert(code === "recording-pending" || code === "stale-head", "Unexpected admission conflict");
  return code;
}

// This synthetic driver owns every request. A wave must finish with one
// winner and explicit refusal of every other packet. A voter recovering
// from an uncertain delivery cannot assume the same and change saved heads.
export async function raceWinner(
  replies: readonly { status: number; text: string; headers: HeadersInit }[],
): Promise<{ winner: number; pending: number; stale: number }> {
  let winner = -1,
    pending = 0,
    stale = 0;
  for (const [i, { status, text, headers }] of replies.entries()) {
    if (status === 200) {
      assert.equal(winner, -1, "Multiple successes at one head");
      winner = i;
      continue;
    }
    if ((await admissionConflict({ status, text, headers })) === "recording-pending") pending++;
    else stale++;
  }
  assert(winner >= 0, "No admission at this head");
  return { winner, pending, stale };
}

type ReceiptTiming = { setupMs: number; verifyMs: number };

function receiptTimes(rows: readonly ReceiptTiming[]) {
  return {
    count: rows.length,
    setupMs: round(rows.reduce((sum, row) => sum + row.setupMs, 0)),
    verifyMs: round(rows.reduce((sum, row) => sum + row.verifyMs, 0)),
  };
}

interface MixedSample {
  full: boolean;
  diagnostic: (kind: "beginMixed" | "finishMixed") => Promise<unknown>;
  children: () => Promise<number>;
  measuring: boolean;
  samples: number;
  peakBytes: number;
  peakChildren: number;
}

// Seven earlier admissions give both independent checks real history. Fill
// the byte and request budgets before releasing the final bytes together.
// Only cast bodies from this local synthetic election enter the verifier.
async function mixedWave(
  { open, send, cast, totals }: ReturnType<typeof loopback>,
  latest: Head,
  current: Reply,
  submission: Buffer,
  meter: MixedSample,
  sample?: () => Record<string, number>,
) {
  const before = { ...totals };
  const valid = cast(latest, submission);
  const bytes = 32 * 1024 * 1024;
  const heldBytes = bytes / 2 - 3 * valid.length;
  assert(heldBytes > 0);
  const opened: ReturnType<typeof open>[] = [];
  async function stage(length: number, first: string) {
    const stream = open(true, length);
    opened.push(stream);
    void stream.reply.catch(() => {}); // Incomplete uploads are disconnected in finally.
    const ready = once(stream.req, "continue");
    stream.req.flushHeaders();
    await ready;
    await new Promise<void>((resolve, reject) =>
      stream.req.write(first, (error) => (error ? reject(error) : resolve())),
    );
    return stream;
  }
  try {
    // Replace the two held streams with canonical JSON of exactly the
    // same length. Eight equal envelopes leave a multiple of eight bytes
    // for base64, split evenly between the two invalid submissions.
    const large = await Promise.all(
      [0, 1].map(async (fill) => {
        if (!meter.full) return stage(heldBytes, "{");
        const length = (3 * (heldBytes - cast(latest, Buffer.alloc(0)).length)) / 4;
        assert(Number.isInteger(length) && length > 0 && length <= 16 * 1024 * 1024);
        const body = cast(latest, Buffer.alloc(length, fill));
        assert.equal(body.length, heldBytes);
        return stage(heldBytes, body.slice(0, -1));
      }),
    );
    const bad = await Promise.all(
      Array.from({ length: 5 }, async (_, i) => {
        const packet = Buffer.from(submission);
        packet.writeUInt8(packet.readUInt8(packet.length - 1) ^ (i + 1), packet.length - 1);
        const body = cast(latest, packet);
        assert(body.length === valid.length);
        return stage(body.length, body.slice(0, -1));
      }),
    );
    // Seven slots are in use. One byte more than the remaining capacity
    // must fail while a head still succeeds. Then fill the eighth slot.
    const byteBusyMs = busy(await send(valid + " "));
    exact(await send(), current);
    const good = await stage(valid.length, valid.slice(0, -1));
    const headBusyMs = busy(await send());
    assert((await meter.diagnostic("beginMixed")) === true);
    const finish = meter.full && sample ? pollInterval(sample) : undefined;
    const started = performance.now();
    meter.measuring = true;
    const wave = meter.full ? [...large, ...bad, good] : [...bad, good];
    const replies = wave.map(({ reply }) =>
      reply.then((r) => ({ ...r, ms: performance.now() - started })),
    );
    for (const { req } of wave) req.end("}");
    const settled = await Promise.all(replies);
    meter.measuring = false;
    const elapsedMs = round(performance.now() - started);
    const pollCgroup = finish?.();
    const winner = item(settled, wave.length - 1);
    const outcomes = {
      completedBodies: settled.length,
      accepted200: totals.cast200 - before.cast200,
      refused422: totals.refused422 - before.refused422,
      busy503: totals.busy503 - before.busy503,
    };
    const refused = settled.slice(0, -1);
    assert(
      winner.status === 200 && refused.every((r) => r.status === 422),
      "Unexpected mixed wave " + JSON.stringify(outcomes),
    );
    for (const r of refused) rejected(r);
    const cleanup = performance.now();
    const preparations = checkedPreparations(
      await meter.diagnostic("finishMixed"),
      meter.full ? 8 : 6,
    );
    const remainingChildren = await meter.children();
    assert(remainingChildren === 0 && meter.samples > 0, "Incomplete mixed trial");
    return {
      winner,
      report: {
        reservedBytes: bytes,
        heldUploads: meter.full ? 0 : 2,
        ...(meter.full && { pollCgroup, ...outcomes }),
        byteBusyMs,
        headBusyMs,
        elapsedMs,
        validMs: round(winner.ms),
        rejected: summarize(refused.map((r) => r.ms)),
        preparations,
        processSamples: meter.samples,
        peakChildren: meter.peakChildren,
        peakTreeBytes: meter.peakBytes,
        remainingChildren,
        cleanupCheckMs: round(performance.now() - cleanup),
      },
    };
  } finally {
    meter.measuring = false;
    for (const { req } of opened) req.destroy();
  }
}

async function growing(
  fixture: LoadFixture,
  count: number,
  sampling: Sampling,
  width = 1,
  sample?: () => Record<string, number>,
  uploads = false,
  intervalMs?: number,
  mixed?: MixedSample,
) {
  const { pins, ballots } = fixture;
  assert.equal(ballots.length, count);
  const trackers = ballots.map((b) => b.tracker.toString("hex"));
  assert.equal(new Set(trackers).size, count);
  const client = loopback(fixture);
  const { send, cast } = client;
  const { initial, head: opening } = await verifiedOpening(pins, await send());
  const altered = Buffer.from(item(ballots, 0).submission);
  altered[altered.length - 1] = altered.readUInt8(altered.length - 1) ^ 1;
  await assert.rejects(propose(pins, initial, altered), { message: "ballot.part" });
  const invalid = await send(cast(opening, altered));
  rejected(invalid);

  type Receipt = {
    before: Head;
    after: Head;
    evidence: Buffer;
    ballot: LoadFixture["ballots"][number];
  };
  const receipts: Receipt[] = [];
  // Only arrivals time the fresh reactor inside each existing holder check.
  // The first setup is part of the scheduled total, never additional work.
  const wasm: ReceiptTiming[] = [];
  const verifier = holderVerify(
    readFileSync("build/wasm/format2.wasm"),
    intervalMs ? (setupMs, verifyMs) => wasm.push({ setupMs, verifyMs }) : undefined,
  );
  const pin = Buffer.from(pins.definition, "hex"),
    code = Buffer.from(pins.election, "hex");
  async function check({ before, after, evidence, ballot }: Receipt) {
    const saved = { head: before, ...ballot };
    const report = await verifier.checkPending({ pin, code, evidence }, saved);
    assert(
      confirmedTracker(saved, 1, report, "cast") === ballot.tracker.toString("hex") &&
        report.size === after.size &&
        report.root === after.root,
      "New ballot receipt mismatch",
    );
  }

  const casts: number[] = [],
    reads: number[] = [],
    conflicts: number[] = [],
    checks: number[] = [];
  const remaining = [...ballots];
  let pending = 0,
    staleHead = 0;
  let latest = opening;
  let first: Reply | undefined, current: Reply | undefined;
  async function accept(before: Head, ballot: Receipt["ballot"], recorded: Reply) {
    const evidence = Buffer.from(await received(recorded).cast(pins, before, ballot.submission));
    first ??= recorded;
    current = await send();
    const { history, head: after } = await received(current).current(pins);
    assert(evidence.equals(history), "Head does not contain the accepted history");
    assert(before === latest && after.size === before.size + 1, "Unexpected admission order");
    const receipt = { before, after, evidence, ballot };
    // In race mode, verify this exact append before trying any refused
    // packet on its successor. The original serial timer excludes checks.
    if (width > 1) {
      const started = performance.now();
      await check(receipt);
      checks.push(performance.now() - started);
    }
    receipts.push(receipt);
    const index = remaining.indexOf(ballot);
    assert(index >= 0, "Duplicate admission");
    remaining.splice(index, 1);
    latest = after;
    casts.push(recorded.ms);
    reads.push(current.ms);
  }

  // Offer each original packet once, using the last head whose read matched
  // the winning response. A slow request never shifts the next timer.
  async function offer(index: number): Promise<"completed" | "busy" | "conflict"> {
    const before = latest;
    const ballot = item(ballots, index);
    const reply = await send(cast(before, ballot.submission));
    if (reply.status === 503) {
      busy(reply);
      return "busy";
    }
    if (reply.status !== 200) {
      if ((await admissionConflict(reply)) === "recording-pending") pending++;
      else staleHead++;
      conflicts.push(reply.ms);
      return "conflict";
    }
    await accept(before, ballot, reply);
    return "completed";
  }

  if (sampling.mark) await sampling.mark("beforeBatch");
  const finishInterval = sample && pollInterval(sample);
  sampling.mixed = true;
  const start = performance.now();
  sampling.scheduled = Boolean(intervalMs);
  const schedule = intervalMs
    ? await fixedRate(start, count, 1000 / intervalMs, 3, offer).catch(async (error: unknown) => {
        // All offers have settled. Keep the original failure even if the
        // supervisor exited before we could read its aggregate counters.
        try {
          console.error(admissionDiagnostic(await sampling.admissionFaults?.()));
        } catch {
          console.error("Scheduled admission totals unavailable");
        }
        throw error;
      })
    : undefined;
  sampling.scheduled = false;
  const verifyStart = performance.now();
  const scheduled = receipts.length;
  if (schedule) {
    assert(scheduled > 0 && scheduled === schedule.completed);
    assert.equal(schedule.conflicts409, conflicts.length);
    // No retry before all in-flight results have settled and every winning
    // append has verified. Ambiguous outcomes abort the entire measurement.
    for (const receipt of receipts) await check(receipt);
    assert.equal(wasm.length, scheduled);
  }
  const serialStart = performance.now();
  while (remaining.length > (mixed ? 1 : 0)) {
    const batch = remaining.slice(0, width);
    const settled = await Promise.allSettled(batch.map((b) => send(cast(latest, b.submission))));
    const replies = settled.map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    const outcome = await raceWinner(replies);
    pending += outcome.pending;
    staleHead += outcome.stale;
    for (const r of replies) if (r.status === 409) conflicts.push(r.ms);
    const ballot = item(batch, outcome.winner);
    const recorded = item(replies, outcome.winner);
    await accept(latest, ballot, recorded);
  }
  const elapsed = performance.now() - start;
  sampling.mixed = false;
  const pollCgroup = finishInterval?.();
  if (sampling.mark) await sampling.mark("afterBatch");
  assert(first && current);
  let mixedWaveReport;
  if (mixed) {
    const ballot = item(remaining, 0);
    const { winner, report } = await mixedWave(
      client,
      latest,
      current,
      ballot.submission,
      mixed,
      sample,
    );
    await accept(latest, ballot, winner);
    mixedWaveReport = {
      ...report,
      headMs: round(item(reads, 7)),
      ordinary: {
        elapsedMs: round(elapsed),
        cast: summarize(casts.slice(0, 7)),
        head: summarize(reads.slice(0, 7)),
      },
    };
  }
  const serialCheckStart = performance.now();
  if (width === 1) for (const receipt of receipts.slice(scheduled)) await check(receipt);
  const replayStart = scheduled === receipts.length ? serialCheckStart : performance.now();
  if (schedule) assert.equal(wasm.length, count);
  const order = receipts.map(({ ballot }) => ballot.tracker.toString("hex"));
  assert.equal(conflicts.length, pending + staleHead);
  // Each wave fills all lanes until the final drain of width-1 ... 1.
  if (!schedule) assert.equal(conflicts.length, (width - 1) * (count - width / 2));
  // Independently replay the whole final history, not just a collection of
  // successful immediate receipts. Every tracker must appear once, in order.
  const final = item(receipts, count - 1).evidence;
  const reply = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-admissions", "test", pins.definition, pins.election],
    final,
    65536,
  );
  assert(!reply.error && reply.status === 0, "Final admission verification failed");
  const accepted = countNewAdmissions(parse(reply.stdout.toString()), opening, latest, order);
  sampling.storageFrom = opening.size;
  const verified = performance.now();
  // The same never-admitted bytes now meet a stale head. A previously
  // accepted packet would instead return its original signed history.
  const stale = await send(cast(opening, altered));
  assert(stale.status === 409 && stale.text === '{"error":"stale-head"}');
  const retry = cast(opening, item(receipts, 0).ballot.submission);
  const duplicateMs = exact(await send(retry), first);
  const overload = await pressure(client, latest, current, retry, first, sampling, uploads, sample);
  const { cast200, refused409, ...other } = client.totals;
  const refusals = {
    refused409: refused409 - conflicts.length,
    ...other,
    refused422: other.refused422 - (mixedWaveReport?.rejected.completed ?? 0),
    busy503: other.busy503 - (schedule?.busy503 ?? 0) - (mixed ? 2 : 0),
  };
  // A duplicate before and after disconnect, and one 422 per large upload plus the altered cast.
  assert.equal(cast200, accepted + 2);
  assert.deepEqual(refusals, {
    refused409: 1,
    refused422: uploads ? 3 : 2,
    busy503: 3 + overload.recovery.refused,
  });
  return {
    openingBytes: initial.length,
    committedBytes: final.length,
    newBallots: {
      accepted,
      verifiedReceipts: receipts.length,
      pollCgroup,
      ...(schedule && {
        arrivals: {
          ...schedule,
          intervalMs,
          limit: 3,
          pending409: pending,
          stale409: staleHead,
          // Use a shared boundary so the timers account for the complete batch.
          drainMs: round(verifyStart - start - schedule.windowMs),
          receiptCheckMs: round(serialStart - verifyStart),
          receiptWasm: {
            firstSetupMs: round(item(wasm, 0).setupMs),
            scheduled: receiptTimes(wasm.slice(0, scheduled)),
            serial: receiptTimes(wasm.slice(scheduled)),
          },
          serialCasts: count - scheduled,
          serialMs: round(start + elapsed - serialStart),
          // The batch timer and poll counters stop before these driver-side checks.
          postBatchSampleMs: round(serialCheckStart - start - elapsed),
          serialReceiptCheckMs: round(replayStart - serialCheckStart),
          finalReplayMs: round(verified - replayStart),
          endToEndMs: round(verified - start),
        },
      }),
      ...(width > 1 && {
        race: {
          width,
          attempts: casts.length + conflicts.length,
          retries: conflicts.length,
          pending409: pending,
          stale409: staleHead,
          conflict: summarize(conflicts),
          receiptChecksInElapsed: summarize(checks),
          receiptCheckMs: round(checks.reduce((sum, ms) => sum + ms, 0)),
        },
      }),
      ...(mixedWaveReport
        ? { mixedWave: mixedWaveReport }
        : {
            elapsedMs: round(elapsed),
            ballotsPerSecond: round((count * 1000) / elapsed),
            cast: summarize(casts),
            head: summarize(reads),
            firstHalfCast: summarize(casts.slice(0, Math.floor(count / 2))),
            secondHalfCast: summarize(casts.slice(Math.floor(count / 2))),
          }),
    },
    probes: {
      exactDuplicates: cast200 - accepted,
      ...refusals,
      altered422Ms: round(invalid.ms),
      stale409Ms: round(stale.ms),
      historicalDuplicateMs: duplicateMs,
    },
    ...overload,
  };
}

export function pollWorkload(args: readonly string[]):
  | {
      count: number;
      race?: number;
      profile?: true;
      uploads?: true;
      mixed?: true | "full";
      intervalMs?: number;
    }
  | { workers: number; rounds: number; rate: number | undefined } {
  const [width = "4", batches = "8", flag, frequency, ...extra] = args;
  const scheduled = flag === "--rate";
  const upTo100 = /^([1-9]|[1-9][0-9]|100)$/;
  const fresh = width === "--new";
  const count = fresh ? Number(batches) : 0;
  const racing = flag === "--race";
  const profiling = flag === "--profile";
  const uploads = flag === "--uploads";
  const arrivals = flag === "--arrivals";
  const mixed = flag === "--mixed-full" ? "full" : flag === "--mixed";
  if (
    fresh
      ? !upTo100.test(batches) ||
        count < 2 ||
        count > 64 ||
        (mixed && count !== 8) ||
        (arrivals
          ? args.length !== 4 ||
            count > 24 ||
            !/^[1-9][0-9]{2,3}$/.test(frequency ?? "") ||
            Number(frequency) < 250 ||
            Number(frequency) > 5000
          : racing
            ? args.length !== 4 || !/^[2-8]$/.test(frequency ?? "") || Number(frequency) > count
            : args.length !== (profiling || uploads || mixed ? 3 : 2))
      : !(scheduled ? /^([1-9]|1[0-6])$/ : /^[1-8]$/).test(width) ||
        (flag !== undefined && (!scheduled || !upTo100.test(frequency ?? ""))) ||
        !upTo100.test(batches) ||
        (!scheduled && Number(width) > Number(batches) * 3) ||
        extra.length
  )
    throw Error(
      "Use --new <voters 2..64> [--race <width 2..min(8,voters)> | --profile | --uploads | --arrivals <250..5000 ms, up to 24 voters> | --mixed | --mixed-full (8 voters)], [workers 1..8] [triples 1..100] or <in-flight cap 1..16> <triples 1..100> --rate <requests/s 1..100>",
    );
  return fresh
    ? {
        count,
        ...(racing && { race: Number(frequency) }),
        ...(profiling && { profile: true }),
        ...(uploads && { uploads: true }),
        ...(mixed && { mixed }),
        ...(arrivals && { intervalMs: Number(frequency) }),
      }
    : {
        workers: Number(width),
        rounds: Number(batches),
        rate: scheduled ? Number(frequency) : undefined,
      };
}

export async function measurePoll(
  args: readonly string[],
  postgres?: {
    pid: number;
    version: string;
    checkStored: (accepted: number) => Promise<void>;
    env: { SV_POLL_SOCKET: string; SV_POLL_USER: string; SV_POLL_DATABASE: string };
  },
): Promise<void> {
  const workload = pollWorkload(args);
  const fresh = "count" in workload;
  const count = fresh ? workload.count : 0;
  const profiling = fresh && workload.profile;
  const memoryEnabled = (fresh && workload.uploads) || process.env["SV_LOAD_MEMORY"] === "1";
  const binarySha256 = binaryDigest();
  const group = fresh && process.env["SV_LOAD_QUOTA"] === "1" ? prepareLoadGroup() : undefined;
  const measuredArrivals = group && fresh && Boolean(workload.intervalMs);
  const mode = process.env["SV_LOAD_PROPOSAL"];
  assert(!mode || (measuredArrivals && (mode === "parallel" || mode === "serial")));
  const measurementRevision = measuredArrivals
    ? execFileSync("git", ["rev-parse", "--verify", "HEAD"], { encoding: "utf8" }).trim()
    : undefined;
  const child = fork(
    new URL("./measure-poll-service.ts", import.meta.url),
    [
      ...(postgres ? ["--postgres"] : []),
      ...(profiling ? ["--profile"] : []),
      ...(fresh && workload.mixed ? [workload.mixed === "full" ? "--mixed-full" : "--mixed"] : []),
      ...(fresh && workload.intervalMs ? ["--arrivals"] : []),
      ...(measuredArrivals ? ["--proposal-rss"] : []),
      ...(mode === "serial" ? ["--serial-proposal"] : []),
      ...(memoryEnabled ? ["--memory"] : []),
      ...(fresh ? ["--new", String(count)] : []),
    ],
    {
      execPath: "/usr/bin/time",
      execArgv: ["-p", ...(group?.launcher ?? []), process.execPath],
      silent: true,
      serialization: "advanced",
      env: {
        ...(fresh && {
          PATH: process.env["PATH"],
          HOME: process.env["HOME"],
          ELAN_HOME: process.env["ELAN_HOME"],
        }),
        TMPDIR: process.env["TMPDIR"],
        ...postgres?.env,
        LC_ALL: "C",
      },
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
    const samplePoll = group && (() => group.sample(fixture.pid));
    samplePoll?.();
    const idle = await memory(fixture.pid, postgres?.pid, !fresh);
    // Only one request is outstanding at a time, outside every timed interval.
    async function diagnostic(
      kind:
        | "memory"
        | "admissionFaults"
        | "report"
        | "beginMixed"
        | "finishMixed"
        | number
        | { storageFrom: number }
        | { scheduled: number; reads: MemoryRead[] },
    ) {
      if (!child.connected) throw Error("Missing poll diagnostic");
      const reply = once(child, "message", {
        ...(kind === "admissionFaults" && { signal: AbortSignal.timeout(5000) }),
      }).then(([message]) => message as unknown);
      child.send(kind);
      return Promise.race([
        reply,
        stopped.then(() => {
          throw Error("Missing poll diagnostic");
        }),
      ]);
    }
    const highWater = memoryEnabled ? supervisorMemory(() => diagnostic("memory")) : undefined;
    await highWater?.mark("ready");
    const sampling: Sampling = { mixed: false, ...(highWater && { mark: highWater.mark }) };
    if (fresh && workload.intervalMs)
      sampling.admissionFaults = () => diagnostic("admissionFaults");
    const mixed: MixedSample | undefined =
      fresh && workload.mixed
        ? {
            full: workload.mixed === "full",
            diagnostic,
            children: async () => (await memory(fixture.pid, undefined, false)).poll.processes - 1,
            measuring: false,
            samples: 0,
            peakBytes: 0,
            peakChildren: 0,
          }
        : undefined;
    const reads: MemoryRead[] | undefined = group && fresh && workload.intervalMs ? [] : undefined;
    let mixedPeakBytes = 0;
    let peak = idle.poll,
      databasePeak = idle.database,
      combinedPeakBytes = idle.combined,
      samples = 1;
    const sampler = async () => {
      while (!stop.signal.aborted) {
        if (group && reads && sampling.scheduled)
          collectSlotMemory(reads, () => group.currentMemory(fixture.pid));
        const inBatch = sampling.mixed;
        const inWave = mixed?.measuring;
        const sample = await memory(fixture.pid, postgres?.pid, !fresh);
        if (inBatch && sampling.mixed) mixedPeakBytes = Math.max(mixedPeakBytes, sample.poll.bytes);
        if (inWave && mixed?.measuring) {
          mixed.samples++;
          mixed.peakBytes = Math.max(mixed.peakBytes, sample.poll.bytes);
          mixed.peakChildren = Math.max(mixed.peakChildren, sample.poll.processes - 1);
        }
        samples++;
        if (sample.poll.bytes > peak.bytes) peak = sample.poll;
        if (sample.database && databasePeak && sample.database.bytes > databasePeak.bytes)
          databasePeak = sample.database;
        combinedPeakBytes = Math.max(combinedPeakBytes, sample.combined);
        await delay(40);
      }
    };
    const [result] = await Promise.all([
      (fresh
        ? growing(
            fixture,
            count,
            sampling,
            workload.race,
            samplePoll,
            workload.uploads,
            workload.intervalMs,
            mixed,
          )
        : exercise(fixture, workload.workers, workload.rounds, sampling, workload.rate)
      ).finally(() => {
        stop.abort();
      }),
      sampler(),
    ]);
    await highWater?.mark("recovered");
    const admissionProfile = profiling ? await diagnostic("report") : undefined;
    // The serial pass starts only after every scheduled request has settled.
    // Split the supervisor's durations at the verified number of scheduled winners.
    const pendingSlots =
      "newBallots" in result && result.newBallots.arrivals
        ? await diagnostic(
            reads
              ? { scheduled: result.newBallots.arrivals.completed, reads }
              : result.newBallots.arrivals.completed,
          )
        : undefined;
    let admissionSignerStorage;
    if (fresh) {
      assert(sampling.storageFrom !== undefined);
      admissionSignerStorage = checkedStorage(
        await diagnostic({ storageFrom: sampling.storageFrom }),
        count,
      );
    }
    const pollCgroupBeforeShutdown = samplePoll?.();
    child.disconnect();
    const status: unknown = (await stopped)[0][0];
    assert(status === 0, "Poll or signing count check failed");
    await postgres?.checkStored(count || 1);
    const cpu = /^user ([\d.]+)\s+sys ([\d.]+)/m.exec(usage);
    assert(cpu, "Expected POSIX time output");
    assert(binarySha256 === binaryDigest(), "Verifier changed during measurement");
    console.log(
      JSON.stringify(
        {
          binarySha256,
          measurementRevision,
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
          pollCgroupBeforeShutdown,
          admissionProfile,
          admissionSignerStorage,
          pendingSlots,
          supervisorMaxRssBytes: highWater?.report(),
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
