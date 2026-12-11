// Exercise real OS pipes and shutdown with a controlled child, then the signed
// 12→13 replacement-ballot fixture against the ordinary and streaming verifier.
import assert from "node:assert/strict";
import { ChildProcess, type SpawnOptions } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { setTimeout as timer } from "node:timers";
import { fileURLToPath } from "node:url";
import {
  withRecordingAttempt,
  checkRecording,
  propose,
  recordingRetainer,
  takeRecordingLink,
  type Recording,
} from "../remote/format2/recording.ts";
import { recordingStore } from "../remote/format2/coordinator.ts";
import { initialCustody } from "../remote/format2/reservation-custody.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";

const pins = { definition: "ab".repeat(32), election: "cd".repeat(32) };
const candidate = {
  check: "candidate",
  position: 12,
  revision: 2,
  tracker: "ef".repeat(32),
  root: pins.definition,
  checkpoint: "Cgs=",
};
const result = {
  check: "recorded",
  position: 12,
  revision: 2,
  tracker: candidate.tracker,
  root: pins.election,
  windowHead: { size: 13, root: pins.election, window: null },
  history: "Bwg=",
};
const failure = { message: "verifier-failure" };
const note = Buffer.of(5, 6);
const send = (text: string) => process.stdout.write(text);
const hang = () => timer(() => {}, 30000);
async function child(mode: string) {
  const opening = Buffer.from("000000020102000000020304", "hex");
  const line = JSON.stringify(candidate) + "\n";
  let input = Buffer.alloc(0),
    ready = false;
  for await (const chunk of process.stdin) {
    assert(Buffer.isBuffer(chunk));
    input = Buffer.concat([input, chunk]);
    if (ready || input.length < opening.length) continue;
    assert.deepEqual(input, opening);
    input = Buffer.alloc(0);
    ready = true;
    switch (mode) {
      case "hang-proposal":
        hang();
        return;
      case "refuse-proposal":
        send("refuse ballot.part\n");
        process.exitCode = 1;
        return;
      case "early-end":
        send("{");
        return;
      case "malformed":
        send("{\n");
        return;
      case "bad-checkpoint":
        send(line.replace("Cgs=", "Cgs!"));
        return;
      case "extra-proposal":
        send(line + "extra\n");
        return;
      case "huge-proposal":
        send("a".repeat(2 * 1024 * 1024 + 1));
        return;
      default:
        send(line.slice(0, 8));
        await new Promise<void>((r) => setImmediate(r));
        send(line.slice(8));
    }
  }
  assert(ready);
  assert.deepEqual(input, Buffer.from("000000020506", "hex"));
  const recorded = JSON.stringify(result) + "\n";
  switch (mode) {
    case "hang-reply":
      hang();
      return;
    case "hang-exit":
      send(recorded);
      hang();
      return;
    case "false-refusal":
      send("refuse log.signature\n");
      return;
    case "refuse-confirm":
      send("refuse log.signature\n");
      process.exitCode = 1;
      return;
    case "bad-exit":
      send(recorded);
      process.exitCode = 1;
      return;
    case "extra":
      send(recorded);
      await new Promise<void>((r) => setImmediate(r));
      send("extra\n");
      return;
    case "truncated":
      send(recorded.trimEnd());
      return;
    case "huge":
      send("a".repeat(24 * 1024 * 1024 + 1));
      return;
    case "bad-position":
      send(recorded.replace('"position":12', '"position":11'));
      return;
    case "bad-head":
      send(recorded.replace('"size":13', '"size":12'));
      return;
    case "bad-history":
      send(recorded.replace("Bwg=", "Bwg!"));
      return;
    case "bad-tracker":
      send(recorded.replace(candidate.tracker, pins.election));
      return;
    case "bad-revision":
      send(recorded.replace('"revision":2', '"revision":1'));
      return;
    case "unsupported":
      send(JSON.stringify({ ...result, windowHead: null }) + "\n");
      return;
    default:
      send(recorded.slice(0, 4));
      await new Promise<void>((r) => setImmediate(r));
      send(recorded.slice(4));
  }
}

type Work = Parameters<typeof withRecordingAttempt>[3];
const finish: Work = async (_, confirm) => confirm(note);
async function host() {
  const builtin = process.getBuiltinModule("node:child_process");
  const original = builtin.spawn;
  const timeout = globalThis.setTimeout;
  let mode = "",
    launched = 0,
    reaped = 0,
    watchdog = false;
  let live: ChildProcess | undefined;
  let closed: Promise<void> | undefined;
  const executable = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
  function spawn(command: string, args: readonly string[], options: SpawnOptions) {
    assert.equal(command, executable);
    assert.deepEqual(args, ["recording-stream", "test", pins.definition, pins.election]);
    assert.deepEqual(options.env, {});
    assert.deepEqual(options.stdio, ["pipe", "pipe", "ignore"]);
    assert(mode);
    launched++;
    // Node 24 returns a ChildProcess without pipes on EMFILE, then emits
    // error and close. A child that started with just one pipe must also stop.
    const proc =
      mode === "emfile"
        ? new ChildProcess()
        : original(
            process.execPath,
            [import.meta.filename, mode],
            mode === "missing-output"
              ? { ...options, stdio: ["pipe", "ignore", "ignore"] }
              : options,
          );
    if (mode === "emfile") {
      process.nextTick(() => {
        proc.emit("error", Object.assign(Error("spawn EMFILE"), { code: "EMFILE" }));
        setImmediate(() => proc.emit("close", -24, null));
      });
    }
    live = proc;
    closed = new Promise<void>((resolve) => {
      const limit = timer(() => {
        watchdog = true;
        proc.kill("SIGKILL");
      }, 8000);
      proc.once("close", () => {
        reaped++;
        clearTimeout(limit);
        resolve();
      });
    });
    return proc;
  }
  Object.defineProperty(builtin, "spawn", { value: spawn });
  syncBuiltinESMExports();
  Object.defineProperty(globalThis, "setTimeout", {
    value: (fn: () => void, ms?: number) =>
      ms === 120000 && mode.startsWith("hang-") ? timer(fn, 750) : timeout(fn, ms),
  });
  async function run(name: string, work: Work = finish) {
    mode = name;
    const start = launched;
    try {
      return await withRecordingAttempt(pins, Buffer.of(1, 2), Buffer.of(3, 4), work);
    } finally {
      assert.equal(launched, start + 1, name);
      assert.equal(launched, reaped, name);
      assert(!watchdog, name);
      mode = "";
    }
  }
  try {
    const one = Buffer.of(1);
    await assert.rejects(
      withRecordingAttempt({ ...pins, definition: "A".repeat(64) }, one, one, finish),
      /invalid-pin/,
    );
    for (const bad of [Buffer.alloc(0), Buffer.alloc(16 * 1024 * 1024 + 1)]) {
      const reason = bad.length ? /limits.exceeded/ : /invalid-wire/;
      await assert.rejects(withRecordingAttempt(pins, bad, one, finish), reason);
      await assert.rejects(withRecordingAttempt(pins, one, bad, finish), reason);
    }
    assert.equal(launched, 0);
    for (const name of ["emfile", "missing-output"]) {
      let entered = false;
      await assert.rejects(
        run(name, async () => {
          entered = true;
        }),
        failure,
      );
      assert(!entered);
    }
    let escaped: Parameters<Work>[1] | undefined;
    await run("success", async (p, confirm, active) => {
      active();
      assert.deepEqual(p.checkpoint, Buffer.of(10, 11));
      p.position = 0;
      p.tracker = pins.definition;
      const copy = Buffer.from(note);
      const pending = confirm(copy);
      copy.fill(0);
      await assert.rejects(confirm(note), failure);
      const reply = await pending;
      assert.equal(launched, reaped);
      assert.deepEqual(reply.history, Buffer.of(7, 8));
      assert.equal(reply.position, 12);
      active();
      await assert.rejects(confirm(note), failure);
    });
    assert.equal(
      await run("abandon", async (_, confirm) => {
        escaped = confirm;
        return 7;
      }),
      7,
    );
    assert(escaped);
    await assert.rejects(escaped(note), failure);
    await assert.rejects(
      run("throw", async () => {
        throw Error("lost race");
      }),
      /lost race/,
    );
    await assert.rejects(
      run("orphan", async (_, confirm) => {
        void confirm(note);
      }),
      failure,
    );
    for (const name of [
      "early-end",
      "malformed",
      "bad-checkpoint",
      "extra-proposal",
      "huge-proposal",
      "hang-proposal",
      "refuse-proposal",
    ]) {
      let invoked = false;
      await assert.rejects(
        run(name, async () => {
          invoked = true;
        }),
        name === "refuse-proposal" ? { message: "ballot.part" } : failure,
        name,
      );
      assert(!invoked, name);
    }
    for (const name of [
      "hang-reply",
      "hang-exit",
      "extra",
      "truncated",
      "bad-exit",
      "false-refusal",
      "bad-position",
      "bad-head",
      "bad-tracker",
      "bad-revision",
      "bad-history",
      "huge",
    ]) {
      let released = false;
      await assert.rejects(
        run(name, async (_, confirm) => {
          await confirm(note, true);
          released = true;
        }),
        failure,
        name,
      );
      assert(!released, name);
    }
    await assert.rejects(run("refuse-confirm"), { message: "log.signature" });
    await assert.rejects(run("unsupported"), { message: "class.unsupported" });
    await assert.rejects(
      run("empty-note", async (_, confirm) => confirm(Buffer.alloc(0))),
      /invalid-wire/,
    );
    await assert.rejects(
      run("large-note", async (_, confirm) => confirm(Buffer.alloc(1048577))),
      /limits.exceeded/,
    );
    const blocked = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const events: string[] = [];
    const running = run("external", async (_, confirm, active) => {
      blocked.resolve();
      await release.promise;
      assert.throws(active, failure);
      await assert.rejects(confirm(note), failure);
      events.push("drained");
    });
    const rejected = assert.rejects(running, failure).then(() => events.push("returned"));
    try {
      await Promise.race([blocked.promise, rejected]);
      assert(live && closed && live.kill("SIGKILL"));
      await closed;
      await new Promise<void>((r) => setImmediate(r));
      assert.deepEqual(events, []);
    } finally {
      release.resolve();
    }
    await rejected;
    assert.deepEqual(events, ["drained", "returned"]);
  } finally {
    Object.defineProperty(builtin, "spawn", { value: original });
    syncBuiltinESMExports();
    Object.defineProperty(globalThis, "setTimeout", { value: timeout });
  }
}

function unexpected(): never {
  throw Error("Unexpected write or signing after verifier exit");
}

// The second existing() runs after the real proposal, inside the write
// transaction. A database read can outlive the verifier (e.g. PostgreSQL).
async function interruptedReservation() {
  const { evidence, submission } = draftFixture();
  const { pin, election } = amendedFixture();
  const trusted = { definition: pin, election };
  const { position: size, root } = await propose(trusted, evidence, submission);
  const head = { size, root, history: evidence };
  const writer = "supervisor";
  const spawned = channel("tracing:child_process.spawn:start");
  let stream: ChildProcess | undefined;
  function observe(event: unknown) {
    if (
      event &&
      typeof event === "object" &&
      "process" in event &&
      event.process instanceof ChildProcess &&
      event.process.spawnargs[1] === "recording-stream"
    )
      stream = event.process;
  }
  let interrupted = false;
  const store = recordingStore(
    trusted,
    {
      atomic: (work) =>
        work({
          latest: async () => head,
          existing: async () => {
            if (stream) {
              const closed = once(stream, "close");
              assert(stream.kill("SIGKILL"));
              await closed;
              interrupted = true;
            }
            return undefined;
          },
          pending: async () => undefined,
          frozen: async () => undefined,
          observeWindow: async () => true,
          first: unexpected,
          at: unexpected,
          reserve: unexpected,
          commit: unexpected,
          freeze: unexpected,
          save: unexpected,
          journal: unexpected,
        }),
      close() {},
    },
    false,
    {
      writer,
      authority: {
        id: "11".repeat(32),
        snapshot: () => initialCustody(trusted, writer, head),
        change: unexpected,
      },
    },
  );
  spawned.subscribe(observe);
  try {
    await assert.rejects(store.record(head, submission, unexpected), failure);
    assert(interrupted);
  } finally {
    spawned.unsubscribe(observe);
    store.close();
  }
}

async function signed() {
  const { evidence, submission } = draftFixture();
  const { pin, election, view, valid } = amendedFixture();
  const trusted = { definition: pin, election };
  const expected = await propose(trusted, evidence, submission);
  const official = await checkRecording(trusted, evidence, submission, view.rules.note);
  const caller = { ...trusted };
  const old = Buffer.from(evidence),
    ballot = Buffer.from(submission);
  const pending = withRecordingAttempt(caller, old, ballot, async (proposal, confirm) => {
    assert.deepEqual(proposal, expected);
    return confirm(view.rules.note, true);
  });
  old.fill(0);
  ballot.fill(0);
  caller.definition = "0".repeat(64);
  const receipt: Recording = await pending;
  assert.deepEqual(receipt, official);
  assert(receipt.history.equals(valid));
  const next = { size: 13, root: receipt.root };
  const retain = recordingRetainer(receipt, async (bytes) => {
    const link = takeRecordingLink(
      bytes,
      trusted,
      { size: 12, root: expected.root, history: evidence },
      valid,
    );
    assert.deepEqual(link, next);
    return next;
  });
  await retain(valid);
  const altered = Buffer.from(submission);
  altered[altered.length - 1] = altered.readUInt8(altered.length - 1) ^ 1;
  await assert.rejects(withRecordingAttempt(trusted, evidence, altered, finish), {
    message: "ballot.part",
  });
  await assert.rejects(
    withRecordingAttempt(trusted, evidence, submission, async (_, confirm) =>
      confirm(Buffer.of(1)),
    ),
    /log.checkpoint/,
  );
}
const mode = process.argv[2];
if (mode) await child(mode);
else {
  await host();
  await signed();
  await interruptedReservation();
  console.log("One-shot recording attempts verified, refused and reaped.");
}
