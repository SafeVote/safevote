// Exercise the production host with real pipes and a disposable Node child.
// Only this test process replaces spawn. The shipped CLI path stays fixed.
import assert from "node:assert/strict";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { setTimeout as timer } from "node:timers";
import { fileURLToPath } from "node:url";
import type { SignedRow } from "../remote/format2/close.ts";
import { withCountStream } from "../remote/format2/count-stream.ts";

const pins = { definition: "a1".repeat(32), election: "b2".repeat(32) };
const closed = Buffer.of(1, 2, 3);
const row = { entry: Buffer.of(4, 5), body: Buffer.of(6, 7) };
const failure = { message: "verifier-failure" };
const refused = { message: "tally.rows" };
const reply = '{"statement":"AP8="}\n';
type Accept = (signed: SignedRow) => Promise<Buffer>;

const send = (text: string) => process.stdout.write(text);

// Compare literal wire bytes so a change in the adapter's frame encoder
// cannot make the child quietly agree with a malformed request.
async function verifier(scenario: string) {
  const opening = Buffer.from("00000003010203", "hex");
  const pair = Buffer.from("000000020405000000020607", "hex");
  let input = Buffer.alloc(0);
  let ready = false;
  for await (const chunk of process.stdin) {
    assert(Buffer.isBuffer(chunk));
    input = Buffer.concat([input, chunk]);
    if (!ready && input.length >= opening.length) {
      assert.deepEqual(input.subarray(0, opening.length), opening);
      input = input.subarray(opening.length);
      ready = true;
      if (scenario === "hang-ready") continue;
      if (scenario === "bad-ready") send("ready!\n");
      else if (scenario === "early-eof") {
        send("rea");
        return;
      } else if (scenario === "refuse-ready") {
        send("refuse tally.rows\n");
        process.exitCode = 1;
        return;
      } else send("ready\n");
    }
    while (input.length >= pair.length) {
      assert.deepEqual(input.subarray(0, pair.length), pair);
      input = input.subarray(pair.length);
      switch (scenario) {
        case "hang-row":
          break;
        case "bad-json":
          send("{\n");
          break;
        case "bad-base64":
          send('{"statement":"AP8!"}\n');
          break;
        case "empty":
          send('{"statement":""}\n');
          break;
        case "truncated":
          send(reply.trimEnd());
          return;
        case "oversized":
          send("A".repeat(24 * 1024 * 1024 + 1));
          break;
        case "refuse-row":
          send("refuse tally.rows\n");
          process.exitCode = 1;
          return;
        case "split":
          send(reply.slice(0, 6));
          await new Promise<void>((resolve) => setImmediate(resolve));
          send(reply.slice(6));
          break;
        default:
          send(reply);
      }
    }
  }
  assert(ready && !input.length);
  switch (scenario) {
    case "no-done":
      return;
    case "bad-done":
      send("done!\n");
      return;
    case "truncated-done":
      send("done");
      return;
    case "extra":
      send("done\nextra\n");
      return;
    case "bad-exit":
      send("done\n");
      process.exitCode = 1;
      return;
    case "false-refusal":
      send("refuse tally.rows\n");
      return;
    case "refuse-end":
      send("refuse tally.rows\n");
      process.exitCode = 1;
      return;
    case "hang-exit":
      send("done\n");
      timer(() => {}, 30000);
      return;
    default:
      send("done\n");
  }
}

async function suite() {
  const builtin = process.getBuiltinModule("node:child_process");
  const original = builtin.spawn;
  const originalTimer = globalThis.setTimeout;
  const executable = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
  let scenario = "";
  let finished: Promise<void> | undefined;
  let externalChild: ChildProcess | undefined;
  let timedOut = false;
  let shortened = false;
  let launched = 0;
  let reaped = 0;
  let exchanges = 0;
  function start(command: string, args: readonly string[], options: SpawnOptions): ChildProcess {
    assert.equal(command, executable);
    assert.deepEqual(args, ["check-count-stream", "test", pins.definition, pins.election]);
    assert.deepEqual(options.env, {});
    assert.deepEqual(options.stdio, ["pipe", "pipe", "ignore"]);
    assert(!finished && scenario);
    launched++;
    const child = original(process.execPath, [import.meta.filename, scenario], options);
    if (scenario === "external") externalChild = child;
    finished = new Promise<void>((resolve) => {
      const watchdog = timer(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, 8000);
      child.once("close", () => {
        reaped++;
        clearTimeout(watchdog);
        resolve();
      });
    });
    return child;
  }
  Object.defineProperty(builtin, "spawn", { value: start });
  syncBuiltinESMExports();
  // The independent watchdog above still uses real time. Expire only the
  // host's operation deadline so a stuck child never costs two minutes.
  Object.defineProperty(globalThis, "setTimeout", {
    value: (callback: () => void, ms?: number) => {
      if (ms === 120000) exchanges++;
      const target = ["hang-ready", "hang-row", "hang-exit"].indexOf(scenario) + 1;
      if (ms === 120000 && exchanges === target) {
        shortened = true;
        return timer(callback, 500);
      }
      return originalTimer(callback, ms);
    },
  });
  async function run<T>(
    name: string,
    work: (accept: Accept, assertActive: () => void) => Promise<T>,
  ): Promise<T> {
    scenario = name;
    const before = launched;
    exchanges = 0;
    timedOut = false;
    shortened = false;
    try {
      return await withCountStream(pins, closed, work);
    } finally {
      const closedBeforeReturn = reaped === launched;
      await finished;
      finished = undefined;
      assert.equal(launched, before + 1, name);
      assert(closedBeforeReturn, "host returned before child closed: " + name);
      assert(!timedOut, "host left child running: " + name);
      if (name.startsWith("hang-")) assert(shortened, name);
      scenario = "";
    }
  }
  try {
    const acceptOne = async (accept: Accept) => {
      assert.deepEqual(await accept(row), Buffer.of(0, 255));
      return "accepted";
    };
    await assert.rejects(
      withCountStream({ ...pins, definition: pins.definition.toUpperCase() }, closed, acceptOne),
      { message: "invalid-pin" },
    );
    for (const size of [0, 16 * 1024 * 1024 + 1])
      await assert.rejects(withCountStream(pins, Buffer.alloc(size), acceptOne), {
        message: "limits.exceeded",
      });
    assert.equal(launched, 0);
    let escaped: Accept | undefined;
    const answer = await run("split", async (accept) => {
      escaped = accept;
      const first = await accept(row);
      assert.deepEqual(first, Buffer.of(0, 255));
      first.fill(0);
      return acceptOne(accept);
    });
    assert.equal(answer, "accepted");
    assert(escaped);
    await assert.rejects(escaped(row), failure);
    for (const name of [
      "bad-ready",
      "early-eof",
      "hang-ready",
      "bad-json",
      "bad-base64",
      "empty",
      "truncated",
      "oversized",
      "hang-row",
    ]) {
      await assert.rejects(run(name, acceptOne), failure, name);
    }
    // A valid row alone cannot release the work result. Exercise EOF,
    // trailing output, refusals and child exit status separately.
    for (const name of [
      "no-done",
      "bad-done",
      "truncated-done",
      "extra",
      "bad-exit",
      "false-refusal",
      "hang-exit",
      "refuse-end",
    ]) {
      let completed = false;
      await assert.rejects(
        run(name, async (accept) => {
          const value = await acceptOne(accept);
          completed = true;
          return value;
        }),
        name === "refuse-end" ? refused : failure,
        name,
      );
      assert(completed, name);
    }
    for (const name of ["refuse-ready", "refuse-row"])
      await assert.rejects(run(name, acceptOne), refused, name);
    await assert.rejects(
      run("refuse-end", async () => true),
      refused,
    );
    const marker = Error("work stopped");
    await assert.rejects(
      run("abort", async (accept) => {
        await acceptOne(accept);
        throw marker;
      }),
      (error: unknown) => error === marker,
    );
    // A child can die while a signer is awaiting external work. Observe
    // actual process closure before letting the pending callback continue.
    const blocked = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const events: string[] = [];
    const running = run("external", async (accept, assertActive) => {
      await acceptOne(accept);
      assertActive();
      blocked.resolve();
      try {
        await release.promise;
        assertActive();
        events.push("effect");
      } finally {
        events.push("drained");
      }
    });
    const rejected = assert.rejects(running, failure).then(() => events.push("returned"));
    try {
      await Promise.race([blocked.promise, rejected]);
      assert(externalChild && finished);
      assert(externalChild.kill("SIGKILL"));
      await finished;
      // Flush any early rejection scheduled by the close handler.
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(events, []);
    } finally {
      release.resolve();
    }
    await rejected;
    assert.deepEqual(events, ["drained", "returned"]);
    let concurrent: Promise<Buffer> | undefined;
    await assert.rejects(
      run("concurrent", async (accept) => {
        const pending = accept(row);
        concurrent = accept(row);
        await Promise.allSettled([pending, concurrent]);
      }),
      failure,
    );
    assert(concurrent);
    await assert.rejects(concurrent, failure);
    await assert.rejects(
      run("dangling", async (accept) => {
        void accept(row).catch(() => undefined);
      }),
      failure,
    );
    await assert.rejects(
      run("too-many", async (accept) => {
        for (let i = 0; i < 256; i++) await acceptOne(accept);
        await accept(row);
      }),
      { message: "limits.exceeded" },
    );
    await assert.rejects(
      run("oversize-input", async (accept) => {
        await accept({ ...row, entry: Buffer.alloc(65536) });
      }),
      { message: "limits.exceeded" },
    );
  } finally {
    Object.defineProperty(globalThis, "setTimeout", { value: originalTimer });
    Object.defineProperty(builtin, "spawn", { value: original });
    syncBuiltinESMExports();
  }
}
const scenario = process.argv[2];
if (scenario) await verifier(scenario);
else {
  await suite();
  console.log("Count stream host checked framing, refusal, deadlines, cleanup and final exit.");
}
