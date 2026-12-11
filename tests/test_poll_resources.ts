// Synthetic Linux host files. No Docker daemon, privileges or poll required.
import { collectSlotMemory, maxSlotSamples, type MemoryRead } from "./measure-poll-memory.ts";
import { checkArrivalPair, checkPollLoad } from "./check-poll-load.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { pollInterval, pollUsage, prepareLoadGroup } from "./poll-container.ts";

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

// A delegated runner starts the driver and poll in distinct subgroups.
// Reject a wrong parent before writing any controller or creating a cgroup.
for (const backend of ["sqlite", "postgres"]) {
  const parent = `/system.slice/safevote-load-123-2-${backend}.service`;
  const root = "/sys/fs/cgroup" + parent;
  const files = new Map<string, string>([
    [proc, "0::" + parent + "/poll\n"],
    [root + "/poll/cpu.stat", cpu],
    [root + "/poll/memory.peak", "1392640"],
    [root + "/poll/memory.current", "1282048"],
    [root + "/poll/memory.events", memory],
    [root + "/poll/pids.events", "max 3"],
  ]);
  const created: string[] = [];
  const host = {
    uid: 1001,
    read(path: string) {
      const value = files.get(path);
      assert(value !== undefined);
      return value;
    },
    create: (path: string) => created.push(path),
    write: (path: string, value: string) => files.set(path, value),
  };
  for (const path of ["/", parent, parent + "/other", "/other.slice/load.service/driver"]) {
    files.set("/proc/self/cgroup", "0::" + path + "\n");
    assert.throws(() => prepareLoadGroup(host), /delegated/);
  }
  files.set("/proc/self/cgroup", "0::" + parent + "/driver\n");
  assert.throws(() => prepareLoadGroup({ ...host, uid: 0 }), /ordinary user/);
  assert.deepEqual(created, []);
  assert(!files.has(root + "/cgroup.subtree_control"));
  const limited = prepareLoadGroup(host);
  assert.deepEqual(created, [root + "/poll"]);
  assert.equal(limited.launcher.at(-1), root + "/poll");
  assert.equal(host.read(root + "/cgroup.subtree_control"), "+cpu +memory +pids");
  assert.deepEqual(limited.sample(pid), sample(group));
  const current = root + "/poll/memory.current";
  assert.equal(limited.currentMemory(pid), 1282048);
  for (const bad of ["0", "-1", "missing", String(2 ** 53)]) {
    files.set(current, bad);
    assert.throws(() => limited.currentMemory(pid));
  }
  files.delete(current);
  assert.throws(() => limited.currentMemory(pid));
  files.set(current, "1282048");
  const bounded = Array<MemoryRead>(maxSlotSamples);
  assert.throws(
    () => collectSlotMemory(bounded, () => assert.fail("read beyond limit")),
    /Too many/,
  );
  const finish = pollInterval(() => limited.sample(pid));
  files.set(
    root + "/poll/cpu.stat",
    "usage_usec 2301323\nnr_periods 22\nnr_throttled 7\nthrottled_usec 11000\n",
  );
  files.set(root + "/poll/memory.events", "max 34\noom 2\noom_kill 1\n");
  files.set(root + "/poll/memory.peak", "8388608");
  files.set(root + "/poll/pids.events", "max 4\n");
  assert.deepEqual(finish(), {
    cpuUsec: 1200,
    periods: 5,
    throttledPeriods: 3,
    throttledUsec: 200,
    memoryMaxEvents: 2,
    oomEvents: 0,
    oomKills: 0,
    taskMaxEvents: 1,
  });
  // The later overload probes must not enter the timed result. A reset
  // counter cannot be interpreted as a negative number of events.
  const reset = pollInterval(() => limited.sample(pid));
  files.set(root + "/poll/pids.events", "max 3\n");
  assert.throws(reset, /taskMaxEvents/);
  assert.equal(limited.sample(pid)["peakMemoryBytes"], 8388608);
  files.set(proc, "0::" + parent + "/driver\n");
  assert.throws(() => limited.currentMemory(pid));
  assert.throws(() => limited.sample(pid));
  files.set(proc, "0::" + parent + "/poll\n");
  for (const [file, value] of Object.entries({
    "cpu.max": "200000 100000",
    "memory.max": "2147483648",
    "memory.swap.max": "0",
    "pids.max": "512",
  })) {
    const path = root + "/poll/" + file;
    assert.equal(host.read(path), value);
    files.set(path, "max");
    if (file === "memory.max") assert.throws(() => limited.currentMemory(pid));
    assert.throws(() => limited.sample(pid), { message: new RegExp(file) });
    files.set(path, value);
  }
}

function stage(calls: number) {
  return { calls, wallMs: calls * 10 };
}

function half(casts: number, replayCalls: number) {
  const parts = {
    "verify-window": stage(replayCalls),
    "verify-admissions": stage(0),
    "verify-admission-prefix": stage(replayCalls),
    "propose-recording": stage(casts),
    "recording-stream-proposal": stage(casts),
    "recording-stream-confirm": stage(casts),
    "prepare-checkpoint": stage(casts),
    "verify-checkpoint-part": stage(2 * casts),
    "finish-checkpoint": stage(casts),
    intake: stage(casts),
    witness: stage(casts),
    other: stage(casts),
  };
  const wallMs = Object.values(parts).reduce((sum, part) => sum + part.wallMs, 0);
  return { ...parts, cast: { calls: casts, wallMs } };
}

for (const backend of ["sqlite", "postgres"]) {
  for (const workload of [
    "8",
    "16",
    "8-race",
    "16-race",
    "8-profile",
    "16-profile",
    "8-uploads",
    "16-uploads",
  ]) {
    const count = Number(workload.split("-")[0]);
    const usage = sample(group);
    const result = {
      accepted: count,
      verifiedReceipts: count,
      pollCgroup: pollInterval(() => usage)(),
      ...(workload.endsWith("-race") && { race: { width: 3 } }),
    };
    const base = { backend, newBallots: result, pollCgroupBeforeShutdown: usage };
    const firstHalf = half(count / 2, count / 2);
    const secondHalf = half(count / 2, 0);
    const supervisorMaxRssBytes = {
      ready: 1024,
      beforeBatch: 2048,
      afterBatch: 2048,
      beforeUpload: 3072,
      afterUpload: 4096,
      recovered: 4096,
    };
    const profiled = {
      ...base,
      admissionProfile: { firstHalf, secondHalf },
      supervisorMaxRssBytes,
    };
    const profileMode = workload.endsWith("-profile");
    const uploadMode = workload.endsWith("-uploads");
    const pollCgroup = {
      ...result.pollCgroup,
      beforePeakBytes: 4096,
      afterPeakBytes: usage["peakMemoryBytes"],
    };
    const concurrentUploads = {
      streams: 2,
      wireBytes: 32 * 1024 * 1024 - 2,
      rejected: 2,
      busyMs: 1,
      headMs: 2,
      refusalMs: 3,
      pollCgroup,
    };
    const uploaded = {
      ...base,
      supervisorMaxRssBytes,
      concurrentUploads,
      probes: { exactDuplicates: 2, refused409: 1, refused422: 3, busy503: 3 },
      activeLimit: { disconnected: 8 },
      recovery: { refused: 0, retryMs: 4, headMs: 1, elapsedMs: 5 },
    };
    if (workload === "8") {
      const times = { completed: 7, p50Ms: 2, p95Ms: 3, maxMs: 3 };
      const preparations = {
        started: 8,
        ready: 5,
        dispatched: 1,
        closed: 8,
        peakOpen: 6,
        sumLifetimeMs: 9,
        sumCloseMs: 1,
      };
      const wave = {
        heldUploads: 0,
        reservedBytes: 32 * 1024 * 1024,
        completedBodies: 8,
        accepted200: 1,
        refused422: 7,
        busy503: 2,
        rejected: times,
        byteBusyMs: 1,
        headBusyMs: 1,
        validMs: 4,
        elapsedMs: 5,
        headMs: 1,
        processSamples: 3,
        peakChildren: 10,
        peakTreeBytes: 2048,
        remainingChildren: 0,
        cleanupCheckMs: 1,
        preparations,
        ordinary: { cast: times, head: times, elapsedMs: 30 },
        pollCgroup: { ...result.pollCgroup, cpuUsec: 100 },
      };
      const mixed = {
        ...base,
        supervisorMaxRssBytes,
        newBallots: { ...result, mixedWave: wave },
        admissionSignerStorage: { files: 8, logicalBytes: 8 * 12288, fileChanges: 56 },
        pollCgroupBeforeShutdown: {
          ...usage,
          memoryMaxEvents: 0,
          oomEvents: 0,
          oomKills: 0,
          taskMaxEvents: 0,
        },
        probes: { ...uploaded.probes, refused422: 2 },
        activeLimit: uploaded.activeLimit,
        recovery: uploaded.recovery,
      };
      checkPollLoad(mixed, backend, "8-mixed");
      for (const other of ["8", "16-mixed", "8-uploads"])
        assert.throws(() => checkPollLoad(mixed, backend, other));
      for (const change of [
        { heldUploads: 2 },
        { reservedBytes: wave.reservedBytes - 1 },
        { completedBodies: 6 },
        { accepted200: 0 },
        { refused422: 6 },
        { busy503: 1 },
        { remainingChildren: 1 },
        { processSamples: 0 },
        { peakChildren: 0 },
        { private: true },
        { preparations: { ...preparations, dispatched: 2 } },
        { rejected: { ...times, completed: 5 } },
        { ordinary: { ...wave.ordinary, cast: { ...times, completed: 8 } } },
        { pollCgroup: { ...wave.pollCgroup, cpuUsec: 0 } },
        { pollCgroup: { ...wave.pollCgroup, cpuUsec: Number.MAX_SAFE_INTEGER } },
      ])
        assert.throws(() =>
          checkPollLoad(
            { ...mixed, newBallots: { ...result, mixedWave: { ...wave, ...change } } },
            backend,
            "8-mixed",
          ),
        );
      for (const change of [
        { admissionSignerStorage: undefined },
        { recovery: undefined },
        { activeLimit: {} },
        { probes: uploaded.probes },
        { newBallots: result },
        { pollCgroupBeforeShutdown: usage },
      ])
        assert.throws(() => checkPollLoad({ ...mixed, ...change }, backend, "8-mixed"));
    }
    const report = uploadMode ? uploaded : profileMode ? profiled : base;
    checkPollLoad(report, backend, workload); // Older report without signer storage.
    const storage = { files: count, logicalBytes: count * 12288, fileChanges: count * 7 };
    const withStorage = (admissionSignerStorage: unknown) =>
      checkPollLoad({ ...report, admissionSignerStorage }, backend, workload);
    withStorage(storage);
    for (const change of [
      { files: count + 1 },
      { fileChanges: count * 7 - 1 },
      { logicalBytes: 0 },
      { logicalBytes: 12345 },
      { logicalBytes: Number.MAX_SAFE_INTEGER },
      { name: "private" },
    ])
      assert.throws(() => withStorage({ ...storage, ...change }));
    assert.throws(() => withStorage(null));
    assert.throws(() => checkPollLoad({ ...report, pendingSlots: {} }, backend, workload));
    assert.throws(() => checkPollLoad(profileMode ? base : profiled, backend, workload));
    if (uploadMode) {
      const check = (patch: Partial<Record<string, unknown>>) =>
        checkPollLoad({ ...uploaded, ...patch }, backend, workload);
      const probe = (patch: Partial<Record<string, unknown>>) =>
        check({ concurrentUploads: { ...concurrentUploads, ...patch } });
      probe({ wireBytes: 32 * 1024 * 1024, pollCgroup: { ...pollCgroup, afterPeakBytes: 4096 } });
      check({
        recovery: { ...uploaded.recovery, refused: 1 },
        probes: { ...uploaded.probes, busy503: 4 },
      });
      for (const bad of [
        { streams: 1 },
        { rejected: 1 },
        { wireBytes: 32 * 1024 * 1024 + 2 },
        { wireBytes: 1024 },
        { busyMs: -1 },
        { headMs: null },
        { refusalMs: Infinity },
        { unexpected: "omitted" },
        { pollCgroup: undefined },
        ...[
          { beforePeakBytes: 0 },
          { afterPeakBytes: 1 },
          { afterPeakBytes: Number.MAX_SAFE_INTEGER },
          { periods: -1 },
          { cpuUsec: Number.MAX_SAFE_INTEGER },
          { taskMaxEvents: null },
        ].map((change) => ({ pollCgroup: { ...pollCgroup, ...change } })),
      ])
        assert.throws(() => probe(bad));
      for (const bad of [
        { supervisorMaxRssBytes: undefined },
        { byteLimit: {} },
        { activeLimit: { disconnected: 7 } },
        { recovery: { ...uploaded.recovery, refused: 4 } },
        { recovery: { ...uploaded.recovery, retryMs: NaN } },
        { probes: { ...uploaded.probes, exactDuplicates: 1 } },
        { probes: { ...uploaded.probes, refused422: 2 } },
        { probes: { ...uploaded.probes, busy503: 4 } },
        {
          newBallots: {
            ...result,
            pollCgroup: { ...result.pollCgroup, periods: usage["periods"] },
          },
          concurrentUploads: { ...concurrentUploads, pollCgroup: { ...pollCgroup, periods: 1 } },
        },
      ])
        assert.throws(() => check(bad));
      assert.throws(() =>
        checkPollLoad({ ...profiled, concurrentUploads }, backend, count + "-profile"),
      );
    }
    // RSS readings are required for both profiles and concurrent uploads.
    assert.throws(() => checkPollLoad({ ...base, supervisorMaxRssBytes }, backend, workload));
    assert.throws(() =>
      checkPollLoad({ ...base, admissionProfile: profiled.admissionProfile }, backend, workload),
    );
    if (profileMode) {
      const checkMemory = (value: unknown) =>
        checkPollLoad({ ...profiled, supervisorMaxRssBytes: value }, backend, workload);
      checkMemory({ ...supervisorMaxRssBytes, afterUpload: 3072, recovered: 3072 });
      for (const bad of [null, [], { ...supervisorMaxRssBytes, extra: "omitted" }])
        assert.throws(() => checkMemory(bad));
      for (const phase of Object.keys(supervisorMaxRssBytes)) {
        const missing = { ...supervisorMaxRssBytes };
        Reflect.deleteProperty(missing, phase);
        assert.throws(() => checkMemory(missing));
      }
      for (const bad of [0, -1024, 1024, 2049, 2048.5, 2 ** 53, Infinity, "2048"])
        assert.throws(() => checkMemory({ ...supervisorMaxRssBytes, afterBatch: bad }));
      assert.throws(() => checkMemory({ ...supervisorMaxRssBytes, ready: 0 }));
      const check = (admissionProfile: unknown) =>
        checkPollLoad({ ...profiled, admissionProfile }, backend, workload);
      check({ firstHalf: secondHalf, secondHalf });
      // A prepared run partitions the first two exchanges. Both overlap
      // and either exclusive duration are accounted for exactly once.
      const {
        "propose-recording": finish,
        "recording-stream-proposal": overlap,
        ...rest
      } = secondHalf;
      const prepared = {
        ...rest,
        "proposal-stream-prepare-only": { calls: count / 2, wallMs: 0 },
        "recording-stream-proposal-only": { calls: count / 2, wallMs: 0 },
        "proposal-overlap": overlap,
        "proposal-stream-finish": finish,
      };
      check({ firstHalf: prepared, secondHalf: prepared });
      assert.throws(() => check({ firstHalf: prepared, secondHalf }));
      for (const change of [
        { "proposal-overlap": stage(count) },
        { "proposal-stream-prepare-only": stage(0) },
        { "proposal-stream-finish": { ...finish, calls: 0 } },
        { "proposal-stream-finish": { ...finish, payload: 0 } },
        { "recording-stream-proposal-only": overlap }, // Double charge.
        {
          "proposal-overlap": { ...overlap, wallMs: 0 },
          "proposal-stream-finish": { ...finish, wallMs: finish.wallMs + overlap.wallMs },
        },
      ])
        assert.throws(() => check({ firstHalf: prepared, secondHalf: { ...prepared, ...change } }));
      check({
        firstHalf: {
          ...firstHalf,
          cast: { ...firstHalf.cast, wallMs: firstHalf.cast.wallMs + 0.01 },
        },
        secondHalf,
      });
      for (const bad of [
        { firstHalf },
        { firstHalf, secondHalf, extra: 1 },
        { firstHalf: half(count, 0), secondHalf },
        { firstHalf, secondHalf: { ...secondHalf, extra: 1 } },
      ])
        assert.throws(() => check(bad));
      for (const bad of [
        { cast: { ...secondHalf.cast, wallMs: 1 } },
        { intake: { ...secondHalf.intake, calls: count } },
        { witness: { ...secondHalf.witness, calls: -1 } },
        { other: { ...secondHalf.other, wallMs: Infinity } },
        { "verify-window": { calls: 0, wallMs: 0.01 } },
        { "verify-admissions": { calls: 0.5, wallMs: 0 } },
        { "verify-admission-prefix": undefined },
        // A missing signer check can otherwise disappear into the residual.
        {
          "verify-checkpoint-part": stage(0),
          other: {
            ...secondHalf.other,
            wallMs: secondHalf.other.wallMs + secondHalf["verify-checkpoint-part"].wallMs,
          },
        },
        // Keep durations and total time unchanged to isolate the call-count check.
        { "prepare-checkpoint": { ...secondHalf["prepare-checkpoint"], calls: count } },
        { "verify-checkpoint-part": { ...secondHalf["verify-checkpoint-part"], calls: count / 2 } },
        { "finish-checkpoint": { ...secondHalf["finish-checkpoint"], calls: count } },
        { "propose-recording": { ...secondHalf["propose-recording"], calls: count } },
        { "recording-stream-proposal": { ...secondHalf["recording-stream-proposal"], calls: 0 } },
        {
          "recording-stream-proposal": { ...secondHalf["recording-stream-proposal"], calls: count },
        },
        { "propose-recording": { ...secondHalf["propose-recording"], calls: count + 1 } },
        {
          "recording-stream-confirm": {
            ...secondHalf["recording-stream-confirm"],
            calls: count / 2 + 1,
          },
        },
        {
          "recording-stream-confirm": {
            ...secondHalf["recording-stream-confirm"],
            payload: "omitted",
          },
        },
      ])
        assert.throws(() => check({ firstHalf, secondHalf: { ...secondHalf, ...bad } }));
    }
    assert.throws(() =>
      checkPollLoad(report, backend, workload.includes("-") ? String(count) : workload + "-race"),
    );
    for (const change of [
      { mixedWave: {} },
      { verifiedReceipts: count - 1 },
      { accepted: count - 1 },
      { pollCgroup: {} },
      { pollCgroup: { ...result.pollCgroup, cpuUsec: Number.MAX_SAFE_INTEGER } },
    ])
      assert.throws(() =>
        checkPollLoad({ ...report, newBallots: { ...result, ...change } }, backend, workload),
      );
    assert.throws(() =>
      checkPollLoad({ ...report, pollCgroupBeforeShutdown: undefined }, backend, workload),
    );
  }
}

function slots(count: number, ms = 500) {
  return {
    count,
    totalMs: count * ms,
    reserveToWinnerMs: count * (ms - 1),
    beforeWinnerMs: {
      "propose-recording": count,
      "prepare-checkpoint": count,
      intake: count,
      "verify-checkpoint-part": 2 * count,
      witness: count,
      "finish-checkpoint": count,
      "recording-stream-confirm": count,
      other: (ms - 9) * count,
    },
    winnerToAckMs: count,
    p50Ms: count ? ms : null,
    p95Ms: count ? ms : null,
    maxMs: count ? ms : null,
  };
}

// Only the scheduled portion measures offered load. Serial completion
// cannot disguise a missed slot, an unresolved admission or leaked detail.
for (const backend of ["sqlite", "postgres"]) {
  const usage = sample(group);
  const arrivals = {
    offered: 24,
    intervalMs: 4000,
    offeredPerSecond: 0.25,
    windowMs: 96000,
    limit: 3,
    sent: 22,
    skippedFull: 1,
    skippedLate: 1,
    peakInFlight: 3,
    maxDispatchLagMs: 52,
    completed: 17,
    completedInWindow: 16,
    busy503: 1,
    conflicts409: 4,
    pending409: 3,
    stale409: 1,
    serialCasts: 7,
    serialMs: 12000,
    receiptCheckMs: 8500,
    receiptWasm: {
      firstSetupMs: 50,
      scheduled: { count: 17, setupMs: 100, verifyMs: 8399 },
      serial: { count: 7, setupMs: 45, verifyMs: 6900 },
    },
    postBatchSampleMs: 1,
    serialReceiptCheckMs: 7000,
    finalReplayMs: 1300,
    endToEndMs: 125201,
    drainMs: 400,
  };
  const standard = { scheduled: slots(17), serial: slots(7) };
  function report(
    change: Record<string, unknown>,
    pendingSlots: unknown = standard,
    elapsedMs = 116900,
  ) {
    return {
      backend,
      pendingSlots,
      pollCgroupBeforeShutdown: usage,
      newBallots: {
        accepted: 24,
        verifiedReceipts: 24,
        elapsedMs,
        pollCgroup: pollInterval(() => usage)(),
        arrivals: { ...arrivals, ...change },
      },
    };
  }
  function checkArrival(change: Record<string, unknown>, pendingSlots: unknown = standard) {
    checkPollLoad(report(change, pendingSlots), backend, "24-arrivals");
  }
  checkArrival({});
  function preparedSlot(row: ReturnType<typeof slots>) {
    const { "propose-recording": finish, ...before } = row.beforeWinnerMs;
    return { ...row, beforeWinnerMs: { ...before, "proposal-stream-finish": finish } };
  }
  const prepared = {
    scheduled: preparedSlot(standard.scheduled),
    serial: preparedSlot(standard.serial),
  };
  checkArrival({}, prepared);
  const one = { samples: 1, minBytes: 4096, maxBytes: 4096 };
  const none = { samples: 0, minBytes: null, maxBytes: null };
  const measured = {
    outsideReservation: one,
    waitingForNote: one,
    confirmationToWinner: none,
    winnerToAck: none,
    crossedBoundary: none,
  };
  const childReport = {
    mode: "parallel",
    observations: 17,
    minRssBytes: 4096,
    maxRssBytes: 8192,
    readyToReserveMs: 8,
  };
  const revision = "1".repeat(64);
  const checkedMemory = (raw: unknown) =>
    checkPollLoad(
      {
        ...report({}, { ...prepared, memory: raw, proposalChild: childReport }),
        measurementRevision: revision,
      },
      backend,
      "24-arrivals",
      true,
    );
  checkedMemory(measured);
  assert.throws(() => checkPollLoad(report({}, prepared), backend, "24-arrivals", true));
  for (const bad of [
    { ...measured, outsideReservation: none },
    { ...measured, waitingForNote: none },
    { ...measured, waitingForNote: { ...one, samples: maxSlotSamples } },
    { ...measured, waitingForNote: { ...one, minBytes: 0 } },
    { ...measured, waitingForNote: { ...one, maxBytes: 8192 } },
    { ...measured, waitingForNote: { samples: 1, minBytes: 2 ** 31, maxBytes: 2 ** 31 } },
    { ...measured, winnerToAck: { ...none, maxBytes: 0 } },
    { ...measured, records: [] },
  ])
    assert.throws(() => checkedMemory(bad));
  assert.throws(() => checkArrival({}, { ...standard, serial: prepared.serial }));
  assert.throws(() => checkArrival({}, { ...prepared, serial: standard.serial }));
  // Both schedules reconcile internally. A report from one cannot satisfy the other.
  const fast = { intervalMs: 2000, offeredPerSecond: 0.5, windowMs: 48000, endToEndMs: 77201 };
  const fastReport = report(fast, standard, 68900);
  function arm(mode: string) {
    return {
      ...report(
        fast,
        { ...prepared, memory: measured, proposalChild: { ...childReport, mode } },
        68900,
      ),
      measurementRevision: revision,
      binarySha256: "2".repeat(64),
      host: { os: "linux", arch: "x64", release: "test", node: "v24", parallelism: 4 },
      openingBytes: 190374,
      committedBytes: 388735,
      postgres: { version: "17.1" },
      admissionSignerStorage: { files: 24, logicalBytes: 24 * 12288, fileChanges: 24 * 7 },
    };
  }
  const firstArm = arm("serial"),
    secondArm = arm("parallel");
  checkArrivalPair(firstArm, secondArm, backend);
  assert.throws(() => checkArrivalPair(secondArm, firstArm, backend));
  for (const diff of [
    { measurementRevision: "3".repeat(40) },
    { binarySha256: "3".repeat(64) },
    { openingBytes: 190373 },
    { committedBytes: 388736 },
    { host: { ...secondArm.host, node: "v25" } },
    { pendingSlots: { ...prepared, memory: measured } },
    ...[
      { observations: 16 },
      { minRssBytes: 0 },
      { maxRssBytes: 4097 },
      { mode: "serial" },
      { pid: 1234 },
    ].map((override) => ({
      pendingSlots: {
        ...prepared,
        memory: measured,
        proposalChild: Object.assign({}, childReport, override),
      },
    })),
  ])
    assert.throws(() => checkArrivalPair(firstArm, { ...secondArm, ...diff }, backend));
  checkPollLoad(fastReport, backend, "24-arrivals-2s");
  assert.throws(() => checkPollLoad(report({}), backend, "24-arrivals-2s"));
  assert.throws(() => checkPollLoad(fastReport, backend, "24-arrivals"));
  assert.throws(() => checkPollLoad(report({}), backend, "24-arrivals-4s"));
  for (const change of [
    { intervalMs: 4000 },
    { offeredPerSecond: 0.25 },
    { windowMs: 96000 },
    { maxDispatchLagMs: 2000.01 },
  ])
    assert.throws(() =>
      checkPollLoad(report({ ...fast, ...change }, standard, 68900), backend, "24-arrivals-2s"),
    );
  // These reservations fit the baseline window but exceed the faster one, even with drain.
  const longSlots = { ...standard, scheduled: slots(17, 3000) };
  checkArrival({}, longSlots);
  assert.throws(() => checkPollLoad(report(fast, longSlots, 68900), backend, "24-arrivals-2s"));
  checkArrival({ serialMs: 11999.99 }); // Independent hundredth-millisecond rounding.
  const allScheduled = {
    sent: 24,
    skippedFull: 0,
    skippedLate: 0,
    completed: 24,
    completedInWindow: 24,
    busy503: 0,
    conflicts409: 0,
    pending409: 0,
    stale409: 0,
    serialCasts: 0,
    serialMs: 0,
    receiptCheckMs: 20500,
    receiptWasm: {
      firstSetupMs: 50,
      scheduled: { count: 24, setupMs: 185, verifyMs: 20120 },
      serial: { count: 0, setupMs: 0, verifyMs: 0 },
    },
    serialReceiptCheckMs: 0,
    endToEndMs: 118201,
  };
  const onlyScheduled = { scheduled: slots(24), serial: slots(0) };
  checkArrival(allScheduled, onlyScheduled);
  checkArrival(allScheduled, {
    scheduled: preparedSlot(onlyScheduled.scheduled),
    serial: preparedSlot(onlyScheduled.serial),
  });
  const { receiptWasm } = arrivals;
  const { scheduled, serial } = receiptWasm;
  checkArrival({ receiptWasm: { ...receiptWasm, scheduled: { ...scheduled, verifyMs: 8400.01 } } });
  for (const wrong of [
    null,
    { ...receiptWasm, detail: [] },
    { ...receiptWasm, firstSetupMs: 101 },
    { ...receiptWasm, firstSetupMs: NaN },
    { ...receiptWasm, scheduled: { ...scheduled, count: 16 } },
    { ...receiptWasm, scheduled: { ...scheduled, verifyMs: 8400.02 } },
    { ...receiptWasm, scheduled: { ...scheduled, setupMs: 0 } },
    { ...receiptWasm, serial: { ...serial, verifyMs: 0 } },
    { ...receiptWasm, serial: { ...serial, setupMs: 101 } },
    { ...receiptWasm, serial: { ...serial, payload: 0 } },
  ])
    assert.throws(() => checkArrival({ receiptWasm: wrong }));
  assert.throws(() =>
    checkArrival(
      {
        ...allScheduled,
        receiptWasm: {
          ...allScheduled.receiptWasm,
          serial: { count: 0, setupMs: 0.01, verifyMs: 0 },
        },
      },
      onlyScheduled,
    ),
  );
  assert.throws(() =>
    checkArrival(allScheduled, { ...onlyScheduled, serial: { ...slots(0), p50Ms: 0 } }),
  );
  assert.throws(() =>
    checkArrival(allScheduled, {
      ...onlyScheduled,
      serial: { ...slots(0), beforeWinnerMs: { ...slots(0).beforeWinnerMs, intake: 0.01 } },
    }),
  );
  for (const wrong of [
    null,
    { ...standard, payload: "omitted" },
    { ...standard, scheduled: slots(16) },
    { ...standard, scheduled: slots(17, 6000) },
    { ...standard, serial: slots(7, 2000) },
  ])
    assert.throws(() => checkArrival({}, wrong));
  for (const change of [
    { totalMs: 3510 },
    { beforeWinnerMs: {} },
    { beforeWinnerMs: { ...standard.serial.beforeWinnerMs, payload: 0 } },
    { beforeWinnerMs: { ...standard.serial.beforeWinnerMs, witness: 8 } },
    { beforeWinnerMs: { ...standard.serial.beforeWinnerMs, witness: NaN } },
    { beforeWinnerMs: { ...standard.serial.beforeWinnerMs, intake: -1, witness: 15 } },
    { beforeWinnerMs: { ...standard.serial.beforeWinnerMs, intake: 0, witness: 14 } },
    { winnerToAckMs: -1 },
    { reserveToWinnerMs: Infinity },
    { p50Ms: 501 },
    { p95Ms: 501 },
    { maxMs: 4500 },
    { position: 7 },
  ])
    assert.throws(() =>
      checkArrival({}, { ...standard, serial: { ...standard.serial, ...change } }),
    );
  assert.throws(() =>
    checkArrival({ ...allScheduled, serialReceiptCheckMs: 1, endToEndMs: 118202 }, onlyScheduled),
  );
  for (const change of [
    { sent: 23 },
    { peakInFlight: 4 },
    { peakInFlight: 2 }, // Could never have skipped a slot because all three were full.
    { pending409: 4 },
    { intervalMs: 3999 },
    { limit: 4 },
    { completedInWindow: 18 },
    { completedInWindow: 13 }, // Four late winners would exceed the three lanes.
    { serialCasts: 6 },
    { skippedLate: 0.5 },
    { busy503: -1 },
    { receiptCheckMs: NaN },
    { receiptCheckMs: 0, serialMs: 20500 },
    { serialReceiptCheckMs: 0, endToEndMs: 118201 },
    { finalReplayMs: 0, endToEndMs: 123901 },
    { postBatchSampleMs: -1 },
    { endToEndMs: 116900 },
    { endToEndMs: 125202 },
    { serialMs: 12001 },
    { serialMs: 11999 },
    { drainMs: Infinity },
    { windowMs: 95999 },
    { packet: "omitted" },
  ])
    assert.throws(() => checkArrival(change));
}

// Fail without letting a parse error or assertion echo untrusted output.
for (const input of ['"omitted" broken', '{"backend":"omitted"}']) {
  const child = spawnSync(process.execPath, ["tests/check-poll-load.ts", "sqlite", "8-profile"], {
    input,
    encoding: "utf8",
  });
  assert.equal(child.status, 1);
  assert.equal(child.stdout, "");
  assert.equal(child.stderr, "Invalid poll measurement\n");
}
console.log("Poll cgroup membership, limits and aggregate load reports checked.");
