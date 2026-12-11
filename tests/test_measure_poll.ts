// The same parser and final-history accounting as both load drivers. No
// poll, timing threshold or generated voting fixture in this check.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { admissionSignerPath } from "../remote/format2/admission-files.ts";
import { openCountSignerCheckpoint } from "../remote/format2/count-signer-checkpoint.ts";
import { openWitnessStore } from "../remote/format2/witness-store.ts";
import { signerStorage } from "./measure-poll-storage.ts";
import { fileURLToPath } from "node:url";
import { item } from "./helpers.ts";
import type { Witness } from "../remote/format2/coordinator.ts";
import { checkedPreparations, measurePreparations } from "./measure-poll-mixed.ts";
import { liveProposalRss, serialPreparation } from "./measure-proposal-child.ts";
import { admissionDiagnostic, pendingSlots } from "./measure-poll-slots.ts";
import { AdmissionProfile } from "./measure-poll-profile.ts";
import {
  countNewAdmissions,
  fixedRate,
  pollWorkload,
  raceWinner,
  supervisorMemory,
} from "./measure-poll.ts";

for (const count of [2, 3, 64]) assert.deepEqual(pollWorkload(["--new", String(count)]), { count });
assert.deepEqual(pollWorkload(["--new", "2", "--uploads"]), { count: 2, uploads: true });
assert.deepEqual(pollWorkload(["--new", "8", "--mixed"]), { count: 8, mixed: true });
assert.deepEqual(pollWorkload(["--new", "8", "--mixed-full"]), { count: 8, mixed: "full" });
assert.deepEqual(pollWorkload(["--new", "8", "--profile"]), { count: 8, profile: true });
assert.deepEqual(pollWorkload(["--new", "2", "--race", "2"]), { count: 2, race: 2 });
assert.deepEqual(pollWorkload(["--new", "64", "--race", "8"]), { count: 64, race: 8 });
for (const intervalMs of [2000, 4000])
  assert.deepEqual(pollWorkload(["--new", "24", "--arrivals", String(intervalMs)]), {
    count: 24,
    intervalMs,
  });
assert.deepEqual(pollWorkload([]), { workers: 4, rounds: 8, rate: undefined });
assert.deepEqual(pollWorkload(["8", "3"]), { workers: 8, rounds: 3, rate: undefined });
assert.deepEqual(pollWorkload(["16", "1", "--rate", "100"]), { workers: 16, rounds: 1, rate: 100 });
for (const args of [
  ["--new"],
  ["--new", "7", "--mixed-full"],
  ["--new", "9", "--mixed-full"],
  ["--new", "8", "--mixed-full", "--mixed"],
  ["--new", "7", "--mixed"],
  ["--new", "9", "--mixed"],
  ["--new", "8", "--mixed", "--profile"],
  ["--new", "8", "--mixed", "1"],
  ["--new", "25", "--arrivals", "4000"],
  ["--new", "24", "--arrivals"],
  ["--new", "24", "--arrivals", "4000", "--profile"],
  ...["0", "249", "0250", "5001", "4e3", "+4000"].map((n) => ["--new", "24", "--arrivals", n]),
  ...["", "0", "1", "-2", "65", "02", "2.0", "2e1", "+4", " 4", "4 "].map((n) => ["--new", n]),
  ["--new", "4", "--rate", "1"],
  ["--new", "4", "--race"],
  ["--new", "4", "--race", "2", "--profile"],
  ["--new", "4", "--profile", "--race", "2"],
  ["--new", "4", "--profile", "1"],
  ["--new", "4", "--uploads", "--profile"],
  ["--new", "4", "--uploads", "--race", "2"],
  ["4", "4", "--uploads"],
  ["2", "3", "--profile"],
  ...["1", "02", "9", "2.0"].map((w) => ["--new", "12", "--race", w]),
  ["--new", "2", "--race", "3"],
  ["--new", "4", "--race", "2", "--rate", "3"],
  ["2", "3", "--race", "2"],
  ["--new", "2", "3"],
  ["2", "3", "--new", "4"],
  ["--rate", "1", "--new", "2"],
  ["4", "1"], // More workers than requests in the original closed loop.
  ["17", "1", "--rate", "1"],
  ["2", "1", "--rate", "0"],
])
  assert.throws(() => pollWorkload(args), /Use --new/);

// Both waves overlap preparations, dispatch once and await every close.
for (const count of [6, 8] as const) {
  let clock = 0;
  let calls = 0;
  const done = Promise.withResolvers<void>();
  let dispatched = 0;
  const original: Witness = async (text) => {
    dispatched++;
    return text;
  };
  original.prepareBallot = () => ({
    ready: ++calls === 1 ? Promise.reject(Error("interrupted")) : Promise.resolve(),
    active() {},
    witness: original,
    close: () => done.promise,
  });
  const counter = measurePreparations(original, () => clock, count);
  const port = counter.witness;
  assert(typeof port.prepareBallot === "function");
  counter.begin();
  assert.throws(() => counter.begin());
  const attempts = [];
  for (let i = 0; i < count; i++) attempts.push(port.prepareBallot(Buffer.alloc(1)));
  const message = Buffer.of(1);
  assert.equal(await item(attempts, count - 1).witness(message), message);
  assert.equal(dispatched, 1);
  clock = 10;
  const closing = Promise.all(attempts.map((attempt) => attempt.close()));
  assert.throws(() => counter.finish());
  clock = 12;
  done.resolve();
  await closing;
  const report = checkedPreparations(counter.finish(), count);
  assert.throws(() => checkedPreparations(report, count === 8 ? 6 : 8));
  assert.deepEqual(report, {
    started: count,
    ready: count - 1,
    dispatched: 1,
    closed: count,
    peakOpen: count,
    sumLifetimeMs: 12 * count,
    sumCloseMs: 2 * count,
  });
  for (const change of [
    { started: 5 },
    { ready: 0 },
    { ready: count + 1 },
    { dispatched: 2 },
    { closed: 5 },
    { peakOpen: 1 },
    { sumLifetimeMs: Infinity },
    { sumCloseMs: 12 * count + 1 },
    { sumCloseMs: -1 },
    { payload: "omitted" },
  ])
    assert.throws(() => checkedPreparations({ ...report, ...change }, count));
}

// Hold two dispatches without wall-clock sleeps. Later slots stay anchored
// to the original start, even through saturation and a delayed timer.
{
  const timers = new Map<number, () => void>();
  let time = 0;
  const delayed = Promise.withResolvers<"completed">();
  const slow = Promise.withResolvers<"completed">();
  const sent: number[] = [];
  const result = fixedRate(
    0,
    6,
    1,
    2,
    async (i) => {
      sent.push(i);
      if (i === 0) return slow.promise;
      if (i === 1) return "conflict";
      if (i === 2) return delayed.promise;
      return "busy";
    },
    {
      now: () => time,
      until: (due) => new Promise<void>((resolve) => timers.set(due, resolve)),
    },
  );
  async function fire(due: number, at = due) {
    time = at;
    const wake = timers.get(due);
    assert(wake);
    wake();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  await fire(0);
  await fire(1000);
  await fire(2000);
  await fire(3000); // Both lanes occupied.
  await fire(4000, 5000); // A missed slot, no catch-up.
  delayed.resolve("completed");
  await new Promise<void>((resolve) => setImmediate(resolve));
  await fire(5000, 5100);
  await fire(6000);
  time = 6400;
  slow.resolve("completed");
  assert.deepEqual(await result, {
    offeredPerSecond: 1,
    offered: 6,
    sent: 4,
    skippedLate: 1,
    skippedFull: 1,
    peakInFlight: 2,
    completed: 2,
    completedInWindow: 1,
    busy503: 1,
    conflicts409: 1,
    maxDispatchLagMs: 100,
    windowMs: 6000,
    drainMs: 400,
  });
  assert.deepEqual(sent, [0, 1, 2, 5]);
}

// Position in the batch is unrelated to who wins a reservation. Only two
// specific conflicts are eligible to compete again after verification.
const headers: [string, string][] = [
  ["cache-control", "no-store"],
  ["content-type", "application/json"],
];
const won = { status: 200, text: "{}", headers };
const pending = { status: 409, text: '{"error":"recording-pending"}', headers };
const stale = { status: 409, text: '{"error":"stale-head"}', headers };
assert.deepEqual(await raceWinner([pending, won, stale]), { winner: 1, pending: 1, stale: 1 });
assert.deepEqual(await raceWinner([stale, stale, won]), { winner: 2, pending: 0, stale: 2 });
assert.deepEqual(await raceWinner([won]), { winner: 0, pending: 0, stale: 0 });
for (const wave of [
  [pending, stale],
  [won, won],
  [won, { ...stale, status: 503 }],
  [won, { ...stale, status: 500, text: '{"error":"service-failed"}' }],
  [won, { ...pending, text: '{"error":"outside-window"}' }],
  [won, { ...stale, text: '{"error":"stale-head","extra":true}' }],
  [won, { ...pending, text: pending.text + " " }],
  [won, { ...pending, headers: [] }],
])
  await assert.rejects(raceWinner(wave));

const opening = { size: 7, root: "ab".repeat(32) };
const trackers = Array.from({ length: 64 }, (_, i) => i.toString(16).padStart(64, "0"));
const latest = { size: opening.size + trackers.length, root: "cd".repeat(32) };
const ballots = trackers.map((tracker, i) => ({
  position: opening.size + i,
  revision: 1,
  tracker,
}));
const report = { ...latest, registrations: trackers.length, replacements: 0, ballots };
assert.equal(countNewAdmissions(report, opening, latest, trackers), 64);

for (const changed of [
  { registrations: 63 },
  { replacements: 1 },
  { size: latest.size - 1 },
  { root: opening.root },
  { ballots: ballots.slice(1) },
  { ballots: [...ballots, ballots[0]] },
  { ballots: ballots.toReversed() },
  ...[{ position: 7 }, { revision: 2 }, { tracker: trackers[0] }].map((edit) => ({
    ballots: ballots.map((row, i) => (i === 1 ? { ...row, ...edit } : row)),
  })),
])
  assert.throws(() => countNewAdmissions({ ...report, ...changed }, opening, latest, trackers));

// Agreement between the replay and the input cannot excuse a duplicate
// voter packet or a gap in the sequence of observed heads.
assert.throws(() =>
  countNewAdmissions(
    { ...report, ballots: ballots.with(1, { position: 8, revision: 1, tracker: "0".repeat(64) }) },
    opening,
    latest,
    trackers.with(1, "0".repeat(64)),
  ),
);
assert.throws(() =>
  countNewAdmissions(
    { ...report, size: latest.size + 1 },
    opening,
    { ...latest, size: latest.size + 1 },
    trackers,
  ),
);
// Simulate spawn and close with a deterministic clock. Neither streams nor
// any caller-provided argument may appear as a stage in the report.
let now = 0;
{
  const child = Object.assign(new ChildProcess(), { pid: 1234 });
  const status = `Pid: 1234\nPPid: ${process.pid}\nVmRSS: 6 kB\n`;
  assert.equal(
    liveProposalRss(child, (path) => {
      assert.equal(path, "/proc/1234/status");
      return status;
    }),
    6144,
  );
  for (const bad of [
    status.replace("1234", "12345"),
    status.replace("PPid:", "Spid:"),
    status.replace("6 kB", "0 kB"),
    "",
    status.replace("kB", "MB"),
  ])
    assert.throws(() => liveProposalRss(child, () => bad));
  const events: string[] = [];
  const original: Witness = () => {
    events.push("unexpected");
    return Promise.reject(Error("Unexpected one-shot signing"));
  };
  original.prepareBallot = () => {
    events.push("start");
    return {
      ready: Promise.resolve(),
      active() {
        events.push("active");
      },
      witness: (text) => {
        events.push("sign");
        return Promise.resolve(text);
      },
      close() {
        events.push("close");
        return Promise.resolve();
      },
    };
  };
  const control = serialPreparation(original);
  assert(typeof control.prepareBallot === "function");
  await control.prepareBallot(Buffer.alloc(1)).close();
  const prepared = control.prepareBallot(Buffer.alloc(1));
  assert.deepEqual(events, []);
  await prepared.ready;
  await prepared.ready;
  prepared.active();
  await prepared.witness(Buffer.alloc(1));
  await prepared.close();
  assert.deepEqual(events, ["start", "active", "sign", "close"]);
}
const profile = new AdmissionProfile(3, () => now);
const spawnEvent = channel("tracing:child_process.spawn:start");
const exe = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
function command(name: string, duration: number) {
  const child = Object.assign(new ChildProcess(), {
    spawnfile: exe,
    spawnargs: [exe, name, "test", "omitted"],
  });
  spawnEvent.publish({ process: child });
  now += duration;
  child.emit("close", 0);
}
function stream(name: "recording-stream" | "proposal-stream") {
  const child = Object.assign(new ChildProcess(), {
    spawnfile: exe,
    spawnargs: [exe, name, "test", "omitted"],
  });
  spawnEvent.publish({ process: child });
  const stdin = Object.assign(new EventEmitter(), {
    end() {
      return this;
    },
  });
  const stdout = new EventEmitter();
  Object.assign(child, { stdin, stdout });
  child.emit("spawn");
  stdout.emit("data", Buffer.from("omitted"));
  return {
    ready: () => stdout.emit("data", Buffer.from("\n")),
    dispatch: () => stdin.end(),
    close(duration: number, status = 0) {
      stdin.emit("finish");
      now += duration;
      stdout.emit("data", Buffer.from("omitted reply\n"));
      child.emit("close", status);
    },
  };
}
function signFor(ms: number) {
  now += ms;
  return Promise.resolve("omitted");
}
function expectedStages(count: number, other: number) {
  return {
    "proposal-stream-finish": count * 0.25,
    "prepare-checkpoint": count * 0.25,
    intake: count * 0.25,
    "verify-checkpoint-part": count * 0.5,
    witness: count * 0.25,
    "finish-checkpoint": count * 0.25,
    "recording-stream-confirm": count * 0.25,
    other,
  };
}

// Simulate committed journal transitions. Time between reservations and
// after the last ACK belongs to neither slot, nor does an exact retry.
{
  const slots = pendingSlots(3, () => now);
  async function sample(
    meter: ReturnType<typeof pendingSlots>,
    duration: number,
    final = "confirm",
  ) {
    await meter.cast(async () => {
      const earlySigner = final === "serial" ? undefined : stream("proposal-stream");
      const recorder = stream("recording-stream");
      now += 50;
      recorder.ready();
      const signer = earlySigner ?? stream("proposal-stream");
      if (final !== "late-ready") signer.ready();
      if (final === "early") signer.dispatch();
      meter.observe("reserve");
      if (final === "late-ready") signer.ready();
      meter.observe("checkpoint");
      await meter.cast(() => {
        // A rival's preparation and dispatch must not count for this slot.
        const other = stream("proposal-stream");
        const competing = stream("recording-stream");
        competing.ready();
        other.ready();
        other.dispatch();
        other.close(0.5);
        competing.close(0.5);
        return Promise.resolve();
      });
      if (final !== "early") signer.dispatch();
      signer.close(0.25);
      command("prepare-checkpoint", 0.25);
      await meter.sign("intake", () => signFor(0.25));
      command("verify-checkpoint-part", 0.25);
      await meter.sign("witness", () => signFor(0.25));
      command("verify-checkpoint-part", 0.25);
      command("finish-checkpoint", 0.25);
      if (final === "verify-window") command(final, 0.25);
      else recorder.close(0.25);
      now += duration - 5;
      meter.observe("retain");
      now += 2;
      meter.observe("acknowledge");
      now += 100;
    });
    assert(!spawnEvent.hasSubscribers);
  }
  for (const mode of ["serial", "parallel"] as const) {
    for (const proper of [false, true]) {
      const meter = pendingSlots(2, () => now, {
        mode,
        rss(child) {
          assert.equal(child.spawnargs[1], "proposal-stream");
          return 6144;
        },
      });
      for (let n = 0; n < 2; n++)
        await sample(meter, 10, (mode === "serial") === proper ? "serial" : "confirm");
      if (proper)
        assert.deepEqual(meter.report(1).proposalChild, {
          mode,
          observations: 1,
          minRssBytes: 6144,
          maxRssBytes: 6144,
          readyToReserveMs: 0,
        });
      else assert.throws(() => meter.report(1));
    }
  }
  const first = now;
  for (const duration of [12, 6, 30]) await sample(slots, duration);
  // The first journal reserves at +50, the recorder receives the note
  // at +52.75, retains at +60, and acknowledges at +62.
  const read = (from: number, to: number, bytes: number) => ({
    from: first + from,
    to: first + to,
    bytes,
  });
  const reads = [
    read(1, 2, 90),
    read(49, 50, 120),
    read(50, 51, 150),
    read(51, 52, 180),
    read(53, 54, 160),
    read(60, 61, 130),
    read(62, 63, 110),
  ];
  assert.deepEqual(slots.report(1, reads).memory, {
    outsideReservation: { samples: 2, minBytes: 90, maxBytes: 110 },
    waitingForNote: { samples: 2, minBytes: 150, maxBytes: 180 },
    confirmationToWinner: { samples: 1, minBytes: 160, maxBytes: 160 },
    winnerToAck: { samples: 1, minBytes: 130, maxBytes: 130 },
    crossedBoundary: { samples: 1, minBytes: 120, maxBytes: 120 },
  });
  for (const bad of [[], [read(2, 1, 10)], [read(1, 2, 0)], reads.toReversed()])
    assert.throws(() => slots.report(1, bad));
  assert.deepEqual(slots.report(2), {
    scheduled: {
      beforeWinnerMs: expectedStages(2, 10),
      count: 2,
      totalMs: 18,
      reserveToWinnerMs: 14,
      winnerToAckMs: 4,
      p50Ms: 6,
      p95Ms: 12,
      maxMs: 12,
    },
    serial: {
      beforeWinnerMs: expectedStages(1, 26),
      count: 1,
      totalMs: 30,
      reserveToWinnerMs: 28,
      winnerToAckMs: 2,
      p50Ms: 30,
      p95Ms: 30,
      maxMs: 30,
    },
  });
  assert.deepEqual(slots.report(3).serial, {
    beforeWinnerMs: expectedStages(0, 0),
    count: 0,
    totalMs: 0,
    reserveToWinnerMs: 0,
    winnerToAckMs: 0,
    p50Ms: null,
    p95Ms: null,
    maxMs: null,
  });
  for (const bad of [0, 1.5, 4]) assert.throws(() => slots.report(bad));
  slots.observe("reserve");
  assert.throws(() => slots.report(2));
  for (const fault of ["verify-window", "early", "late-ready"]) {
    const incomplete = pendingSlots(2, () => now);
    await sample(incomplete, 10, fault);
    await sample(incomplete, 10);
    assert.throws(() => incomplete.report(1));
  }
  const aborted = pendingSlots(2);
  await assert.rejects(
    aborted.cast(() => {
      aborted.observe("reserve");
      return Promise.reject(Error("aborted"));
    }),
    /aborted/,
  );
  for (const error of [
    Error("recording-pending"),
    Error("stale-head"),
    Error("ballot.signature"),
    Error("custody-mismatch"),
    Error("witness-signer-unresolved"),
    Object.assign(Error("private detail"), { code: "40001" }),
    Object.assign(Error("private path"), { code: "private code" }),
  ]) {
    await assert.rejects(
      aborted.cast(() => Promise.reject(error)),
      (e) => e === error,
    );
  }
  // A nonwinning request may actually read a pending, retained winner.
  // Keep its observation distinct from concurrent faults which never saw it.
  const barrier = Promise.withResolvers<void>();
  const rival = aborted.cast(async () => {
    aborted.readCustody(true);
    await barrier.promise;
    throw Error("custody-mismatch");
  });
  const independent = aborted.cast(async () => {
    await Promise.resolve();
    aborted.readCustody(false);
    throw Object.assign(Error("private SQL detail"), { code: "P0001" });
  });
  await assert.rejects(independent, /private SQL detail/);
  barrier.resolve();
  await assert.rejects(rival, /custody-mismatch/);
  const counts = aborted.diagnostic();
  assert.equal(
    admissionDiagnostic({ ...counts, extra: "private" }),
    'Scheduled admission totals {"reserved":1,"custody-mismatch":2,"witness-signer-unresolved":1,"other":2,"serialization":1,"postgres-exception":1,"custody-mismatch/before-reserve":1,"custody-mismatch/before-reserve-saw-winner":1,"witness-signer-unresolved/before-reserve":1,"other/before-reserve":1,"other/reserved":1,"serialization/before-reserve":1,"postgres-exception/before-reserve":1}',
  );
  assert.throws(() => admissionDiagnostic({ ...counts, other: "private" }), /Invalid counters/);
  assert.throws(
    () => admissionDiagnostic({ ...counts, "custody-mismatch/retained": 1 }),
    /Invalid counters/,
  );
  for (const phase of ["retained", "acknowledged"] as const) {
    const meter = pendingSlots(2);
    await assert.rejects(
      meter.cast(async () => {
        meter.observe("reserve");
        meter.observe("retain");
        if (phase === "acknowledged") meter.observe("acknowledge");
        throw Error("custody-mismatch");
      }),
      /custody-mismatch/,
    );
    assert.equal(meter.diagnostic()["custody-mismatch/" + phase], 1);
  }
  assert(!spawnEvent.hasSubscribers);
  for (const bad of ["reserve", "acknowledge"] as const) {
    const broken = pendingSlots(2);
    broken.observe("reserve");
    broken.observe(bad);
    for (let i = 0; i < 2; i++) {
      if (i) broken.observe("reserve");
      broken.observe("retain");
      broken.observe("acknowledge");
    }
    assert.throws(() => broken.report(1));
  }
}

async function stages(
  signerFirst: boolean,
  fault?: "early" | "late" | "late-ready" | "missing" | "exit" | "no-line" | "recorder-exit",
) {
  const signer = stream("proposal-stream");
  now += 1;
  const recorder = stream("recording-stream");
  now += 2;
  if (signerFirst) signer.ready();
  else if (fault !== "no-line") recorder.ready();
  now += 3;
  if (signerFirst) recorder.ready();
  else if (fault !== "late-ready") signer.ready();
  if (fault === "early") signer.dispatch();
  profile.observe("reserve");
  if (fault === "late-ready") signer.ready();
  if (fault !== "late") {
    if (fault !== "early") signer.dispatch();
    signer.close(3, fault === "exit" ? 1 : 0);
  }
  command("prepare-checkpoint", 1);
  await profile.sign("intake", () => signFor(4));
  if (fault === "late") {
    signer.dispatch();
    signer.close(3);
  }
  if (fault !== "missing") command("verify-checkpoint-part", 1);
  await profile.sign("witness", () => signFor(5));
  command("verify-checkpoint-part", 1);
  command("finish-checkpoint", 1);
  recorder.close(6, fault === "recorder-exit" ? 1 : 0);
  if (signerFirst) command("verify-window", 7);
  now += 8;
}
await assert.rejects(
  profile.cast(() => {
    command("propose-recording", 100);
    return Promise.reject(Error("rejected"));
  }),
  /rejected/,
);
await assert.rejects(
  profile.cast(() => {
    command("omitted", 100);
    return stages(true);
  }),
  /Incomplete/,
);
await assert.rejects(
  profile.cast(() => profile.sign("intake", () => stages(true))),
  /overlapping/,
);
await assert.rejects(
  profile.cast(() => Promise.resolve()),
  /Missing or out-of-order admission stage/,
);
for (const fault of [
  "early",
  "late",
  "missing",
  "late-ready",
  "exit",
  "no-line",
  "recorder-exit",
] as const)
  await assert.rejects(
    profile.cast(() => stages(false, fault)),
    /Missing or out-of-order|Incomplete/,
  );
await profile.cast(() => stages(true));
assert.throws(() => profile.report());
await profile.cast(() => stages(false));
await profile.cast(() => stages(false));
await profile.cast(() => stages(true)); // Historical duplicate, outside the fresh interval.
const totals = profile.report();
assert.deepEqual(totals.firstHalf["cast"], { calls: 1, wallMs: 43 });
assert.deepEqual(totals.firstHalf["proposal-stream-prepare-only"], { calls: 1, wallMs: 1 });
assert.deepEqual(totals.firstHalf["recording-stream-proposal-only"], { calls: 1, wallMs: 3 });
assert.deepEqual(totals.firstHalf["proposal-overlap"], { calls: 1, wallMs: 2 });
assert.deepEqual(totals.firstHalf["verify-window"], { calls: 1, wallMs: 7 });
assert.deepEqual(totals.secondHalf["cast"], { calls: 2, wallMs: 72 });
assert.deepEqual(totals.secondHalf["proposal-stream-prepare-only"], { calls: 2, wallMs: 8 });
assert.deepEqual(totals.secondHalf["recording-stream-proposal-only"], { calls: 2, wallMs: 0 });
assert.deepEqual(totals.secondHalf["proposal-overlap"], { calls: 2, wallMs: 4 });
assert.deepEqual(totals.secondHalf["proposal-stream-finish"], { calls: 2, wallMs: 6 });
assert.deepEqual(totals.secondHalf["recording-stream-confirm"], { calls: 2, wallMs: 12 });
assert.deepEqual(totals.secondHalf["verify-window"], { calls: 0, wallMs: 0 });
assert.deepEqual(totals.secondHalf["other"], { calls: 2, wallMs: 16 });
assert(!JSON.stringify(totals).includes("omitted"));

// The OS counter is a lifetime high-water mark. A phase can match a prior
// peak, and its reading must never be summed with an earlier reading.
let kib: unknown = 12;
const memory = supervisorMemory(() => Promise.resolve(kib));
await assert.rejects(memory.mark("beforeBatch"), /Unexpected memory phase/);
await memory.mark("ready");
assert.throws(() => memory.report(), /Incomplete memory report/);
for (kib of [0, -1, "12", 11, 12.5, NaN, Number.MAX_SAFE_INTEGER])
  await assert.rejects(memory.mark("beforeBatch"), /Invalid supervisor maxRSS/);
kib = 12;
await memory.mark("beforeBatch");
kib = 16;
await memory.mark("afterBatch");
await memory.mark("beforeUpload");
kib = 80;
await memory.mark("afterUpload");
await memory.mark("recovered");
assert.deepEqual(memory.report(), {
  ready: 12288,
  beforeBatch: 12288,
  afterBatch: 16384,
  beforeUpload: 16384,
  afterUpload: 81920,
  recovered: 81920,
});
// Use the same signer store with opaque signature-sized test bytes. Only
// complete, consecutive files belong to the measurement, never checkpoints.
const folder = mkdtempSync(join(tmpdir(), "sv-load-storage-"));
try {
  const inspect = () => signerStorage(folder, 10, 2);
  let logicalBytes = 0;
  for (const position of [10, 11]) {
    const path = admissionSignerPath(folder, position);
    const checkpoint = openCountSignerCheckpoint(join(folder, "checkpoint-" + position), true);
    const store = openWitnessStore(path, checkpoint, "ab".repeat(32), true);
    try {
      store.begin("cd".repeat(32), 100);
      for (const index of [0, 1]) {
        store.grant(index, () => undefined);
        if (position === 11 && index === 1) assert.throws(inspect);
        store.retain(index, Buffer.alloc(3405, index));
      }
    } finally {
      store.close();
      checkpoint.close();
    }
    if (position === 10) assert.throws(inspect);
    logicalBytes += statSync(path).size;
  }
  const totalsOnly = { files: 2, logicalBytes, fileChanges: 14 };
  assert.deepEqual(inspect(), totalsOnly);
  assert.throws(() => signerStorage(folder, 11, 2));
  assert.throws(() => signerStorage(folder, 10, 65));
  const sidecar = admissionSignerPath(folder, 10) + "-journal";
  writeFileSync(sidecar, "");
  assert.throws(inspect);
  rmSync(sidecar);
  assert.deepEqual(inspect(), totalsOnly);
  // Even a valid-looking final revision must not hide extra writes.
  const db = new DatabaseSync(admissionSignerPath(folder, 11));
  try {
    db.exec("UPDATE witness SET signed_at=signed_at+1");
  } finally {
    db.close();
  }
  assert.throws(inspect);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(
  "Poll workload bounds, stage timing, memory, signer storage, head races and ordered history checked.",
);
