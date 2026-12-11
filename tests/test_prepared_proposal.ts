// One history, one ballot, no signature port. Exercise real pipes with a
// controlled child, then the real Lean verifier on an amended election.
import assert from "node:assert/strict";
import type { SpawnOptions } from "node:child_process";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { setTimeout as timer } from "node:timers";
import { fileURLToPath } from "node:url";
import { prepareProposal, propose } from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { badWitness } from "./pending-fixture.ts";
import { expectRecordingCalls } from "./recording-calls.ts";

const failed = { message: "verifier-failure" };
const stale = { message: "stale-prefix" };
const pins = { definition: "ab".repeat(32), election: "cd".repeat(32) };
const history = Buffer.of(1, 2);
const ballot = Buffer.of(3, 4);
const candidate = {
  check: "candidate",
  position: 12,
  root: "ee".repeat(32),
  revision: 2,
  tracker: "af".repeat(32),
  checkpoint: "BQY=",
};
const line = JSON.stringify(candidate) + "\n";
const send = (text: string) => process.stdout.write(text);
const hang = () => timer(() => {}, 30000);

async function child(mode: string) {
  let input = Buffer.alloc(0);
  let received = false;
  for await (const chunk of process.stdin) {
    assert(Buffer.isBuffer(chunk));
    input = Buffer.concat([input, chunk]);
    if (received || input.length < 6) continue;
    assert.deepEqual(input, Buffer.from("000000020102", "hex"));
    received = true;
    input = Buffer.alloc(0);
    if (mode === "hang-start") continue;
    if (mode === "early") {
      send("rea");
      return;
    }
    if (mode === "bad-start") {
      send("ready!\n");
      continue;
    }
    if (mode === "refuse-start") {
      send("refuse log.signature\n");
      process.exitCode = 1;
      return;
    }
    send("rea");
    await new Promise<void>((resolve) => setImmediate(resolve));
    send("dy\n");
  }
  assert.deepEqual(input, Buffer.from("000000020304", "hex"));
  switch (mode) {
    case "hang-reply":
      hang();
      return;
    case "hang-exit":
      send(line);
      hang();
      return;
    case "wrong-status":
      process.exitCode = 1;
      send(line);
      return;
    case "false-refusal":
      send("refuse log.signature\n");
      return;
    case "sensitive":
      process.exitCode = 1;
      send("refuse " + candidate.tracker + "\n");
      return;
    case "extra":
      send(line + "private\n");
      return;
    case "extra-key":
      send(JSON.stringify({ ...candidate, extra: candidate.tracker }) + "\n");
      return;
    case "oversized":
      send(" ".repeat(1024) + line);
      return;
    case "bad-position":
      send(JSON.stringify({ ...candidate, position: 256 }) + "\n");
      return;
    case "bad-revision":
      send(JSON.stringify({ ...candidate, revision: 0 }) + "\n");
      return;
    case "bad-checkpoint":
      send(line.replace("BQY=", "BQY!"));
      return;
    case "malformed":
      send("private input\n");
      return;
    default:
      send(line);
  }
}

async function transport() {
  const builtin = process.getBuiltinModule("node:child_process");
  const original = builtin.spawn;
  const timeout = globalThis.setTimeout;
  const exe = fileURLToPath(new URL("../.lake/build/bin/safevote", import.meta.url));
  let mode = "";
  let launched = 0,
    reaped = 0;
  let exit: Promise<unknown> | undefined;
  function spawn(command: string, args: readonly string[], options: SpawnOptions) {
    assert.equal(command, exe);
    assert.deepEqual(args, ["proposal-stream", "test", pins.definition, pins.election]);
    assert.deepEqual(options.env, {});
    assert.deepEqual(options.stdio, ["pipe", "pipe", "ignore"]);
    const proc = original(process.execPath, [import.meta.filename, mode], options);
    launched++;
    proc.once("close", () => reaped++);
    exit = once(proc, "close");
    return proc;
  }
  Object.defineProperty(builtin, "spawn", { value: spawn });
  syncBuiltinESMExports();
  Object.defineProperty(globalThis, "setTimeout", {
    value: (fn: () => void, ms?: number) =>
      ms === 120000 && mode.startsWith("hang-") ? timer(fn, 750) : timeout(fn, ms),
  });
  function start(name: string) {
    assert.equal(launched, reaped, mode);
    mode = name;
    return prepareProposal(pins, history);
  }
  try {
    assert.throws(() => prepareProposal({ ...pins, definition: "x" }, history), /invalid-pin/);
    const large = Buffer.alloc(16 * 1024 * 1024 + 1);
    assert.throws(() => prepareProposal(pins, Buffer.alloc(0)), /invalid-wire/);
    assert.throws(() => prepareProposal(pins, large), /limits.exceeded/);
    assert.equal(launched, 0);
    const live = start("success");
    const input = Buffer.from(ballot);
    const pending = live.propose(pins, history, input);
    input.fill(0);
    await assert.rejects(live.propose(pins, history, ballot), failed);
    assert.deepEqual((await pending).checkpoint, Buffer.of(5, 6));
    await assert.rejects(live.propose(pins, history, ballot), failed);
    await live.close();

    // Lose authority while the separate Lean child is still preparing.
    // The final check must run after readiness, including for queued calls.
    const fenced = start("fenced");
    let authorized = true;
    let checked = 0;
    const queued = fenced.propose(pins, history, ballot, () => {
      checked++;
      if (!authorized) throw Error("custody-mismatch");
    });
    authorized = false;
    await assert.rejects(queued, /custody-mismatch/);
    assert.equal(checked, 1);
    await assert.rejects(fenced.propose(pins, history, ballot), failed);
    await fenced.close();

    // Dispose immediately without observing ready, and again after readiness.
    await start("unused").close();
    const prepared = start("ready");
    await prepared.ready;
    prepared.active();
    await Promise.all([prepared.close(), prepared.close()]);
    assert.throws(prepared.active, failed);
    await assert.rejects(prepared.propose(pins, history, ballot), failed);
    const cancelled = start("cancel");
    await cancelled.ready;
    const rejected = assert.rejects(cancelled.propose(pins, history, ballot), failed);
    await Promise.all([cancelled.close(), rejected]);
    const idle = start("hang-idle");
    await idle.ready;
    assert(exit);
    assert.deepEqual(await exit, [null, "SIGKILL"]);
    assert.throws(idle.active, failed);
    await assert.rejects(idle.propose(pins, history, ballot), failed);

    for (const name of ["hang-start", "early", "bad-start", "refuse-start"])
      await assert.rejects(start(name).ready, failed, name);
    for (const name of [
      "hang-reply",
      "hang-exit",
      "wrong-status",
      "false-refusal",
      "sensitive",
      "extra",
      "extra-key",
      "oversized",
      "bad-position",
      "bad-revision",
      "bad-checkpoint",
      "malformed",
    ])
      await assert.rejects(start(name).propose(pins, history, ballot), failed, name);
    for (const [scope, saved] of [
      [{ ...pins, election: "00".repeat(32) }, history],
      [{ ...pins, definition: "11".repeat(32) }, history],
      [pins, Buffer.of(1, 3)],
    ] as const) {
      const mismatched = start("mismatch");
      await mismatched.ready;
      await assert.rejects(mismatched.propose(scope, saved, ballot), stale);
      await assert.rejects(mismatched.propose(pins, history, ballot), failed);
    }
    await assert.rejects(start("empty").propose(pins, history, Buffer.alloc(0)), /invalid-wire/);
    await assert.rejects(start("large").propose(pins, history, large), /limits.exceeded/);
    assert.equal(launched, reaped);
  } finally {
    Object.defineProperty(builtin, "spawn", { value: original });
    syncBuiltinESMExports();
    Object.defineProperty(globalThis, "setTimeout", { value: timeout });
  }
}

async function signed() {
  const { evidence, submission } = draftFixture();
  const { pin, election } = amendedFixture();
  const trusted = { definition: pin, election };
  const expected = await propose(trusted, evidence, submission);
  await expectRecordingCalls(trusted, ["proposal-stream"], async () => {
    const scope = { ...trusted };
    const before = Buffer.from(evidence);
    const prepared = prepareProposal(scope, before);
    scope.definition = "00".repeat(32);
    before.fill(0);
    await prepared.ready;
    const answer = prepared.propose(trusted, evidence, submission);
    assert.deepEqual(await answer, expected);
  });
  const changed = Buffer.from(submission);
  changed.writeUInt8(changed.readUInt8(changed.length - 1) ^ 1, changed.length - 1);
  for (const [prior, input, message] of [
    [evidence, changed, "ballot.part"],
    [badWitness(evidence), submission, "log.signature"],
    [badWitness(evidence), Buffer.of(1), "invalid-wire"],
  ] as const) {
    await assert.rejects(propose(trusted, prior, input), { message });
    const prepared = prepareProposal(trusted, prior);
    // Ready cannot authorize a key. A bad prior is deliberately withheld
    // until Lean can decide whether the ballot itself must be refused first.
    await prepared.ready;
    await assert.rejects(prepared.propose(trusted, prior, input), { message });
  }
}

const mode = process.argv[2];
if (mode) await child(mode);
else {
  await transport();
  await signed();
  console.log("Prepared ballot proposals matched pinned Lean requests and released every child.");
}
