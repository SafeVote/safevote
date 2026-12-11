// Exercise the supervisor's real file layout. Only move stopped databases,
// after the final SQLite handles have closed and checkpointed their WALs.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { electionService } from "../remote/format2/service.ts";
import { openSqliteCloseCustody } from "../remote/format2/sqlite-close-custody.ts";
import { openSqliteCustody } from "../remote/format2/sqlite-custody.ts";
import { openPollRecording } from "../scripts/dev/poll-recording.ts";
import { sqlitePollBackend } from "../scripts/dev/sqlite-poll.ts";
import { expectRecordingCalls } from "./recording-calls.ts";
import { scheduledElection } from "./recording-window.ts";
import { contestFixture } from "./two-contest-fixture.ts";

const {
  pins,
  history,
  operators,
  reissue,
  replacement,
  votingKeyDigest,
  canvassKeyDigest,
  checkpointKeys,
} = await scheduledElection();
const key = replacement.credential;
const folder = mkdtempSync(join(tmpdir(), "sv-poll-recording-"));
const primary = join(folder, "primary.sqlite");
const reservation = join(folder, "reservation.sqlite");
const ledger = join(folder, "close.sqlite");
const mismatch = { message: "custody-mismatch" };
let now = 150;
const backend = sqlitePollBackend(primary, () => now);
const open = (restart = true, keys = checkpointKeys) =>
  openPollRecording(
    folder,
    pins,
    history,
    backend,
    restart,
    votingKeyDigest,
    canvassKeyDigest,
    keys,
  );

function unexpected(): never {
  assert.fail("unexpected signature request");
}
const blocked = { voting: unexpected, canvass: unexpected, count: unexpected };
const disabled = {
  ...checkpointKeys,
  now: unexpected,
  intake: { publicKey: checkpointKeys.intake.publicKey, sign: unexpected },
  witness: { publicKey: checkpointKeys.witness.publicKey, sign: unexpected },
};

// A fresh, valid journal for the same election and writer cannot take the
// place of a missing one. The failed restart must not create a replacement.
async function substitute(path: string, create: () => void) {
  renameSync(path, path + ".saved");
  await assert.rejects(open(), { code: "ENOENT" });
  assert(!existsSync(path));
  create();
  await assert.rejects(open(), mismatch);
  renameSync(path + ".saved", path);
}

async function refuseRollback(path: string) {
  renameSync(path, path + ".current");
  renameSync(path + ".earlier", path);
  await assert.rejects(open(), mismatch);
  renameSync(path + ".current", path);
}

function boundary(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      ...db
        .prepare(
          "SELECT high, (SELECT count(*) FROM slots WHERE note IS NULL) AS pending FROM election",
        )
        .get(),
    };
  } finally {
    db.close();
  }
}

async function recoverReplacement() {
  const fresh = await open(false);
  const initial = await fresh.store.head();
  try {
    await assert.rejects(fresh.finish(initial, blocked), /stale-head/);
    assert(!existsSync(ledger));
    // Persist the same second as the later reservation, with no slot yet.
    await assert.rejects(fresh.store.freeze(initial), /still-open/);
  } finally {
    fresh.close();
  }
  await substitute(reservation, () => {
    openSqliteCustody(reservation, pins, { writer: backend.writer, head: initial }).close();
  });
  for (const path of [primary, reservation]) copyFileSync(path, path + ".earlier");
  let interrupted: Buffer | undefined;
  let signed: Uint8Array | undefined;
  const pending = await open();
  try {
    await assert.rejects(
      pending.store.reissue(initial, reissue, key, async (note) => {
        interrupted = Buffer.from(note);
        // Lose the complete reply before the recorder can retain its winner.
        signed = await pending.witness(note);
        throw Error("witness-offline");
      }),
      /witness-offline/,
    );
    assert.deepEqual(await pending.store.head(), initial);
  } finally {
    pending.close();
  }

  assert.deepEqual(boundary(primary), { high: now, pending: 1 });
  assert.deepEqual(boundary(primary + ".earlier"), { high: now, pending: 0 });
  // Restoring both databases can hide the interrupted reservation while
  // leaving independent evidence at the next signing position.
  for (const path of [primary, reservation]) {
    renameSync(path, path + ".saved");
    copyFileSync(path + ".earlier", path);
  }
  try {
    await assert.rejects(open(true, disabled), { message: "witness-signer-mismatch" });
  } finally {
    for (const path of [primary, reservation]) renameSync(path + ".saved", path);
  }
  await refuseRollback(primary);
  await refuseRollback(reservation);
  const signer = join(folder, `admission-${initial.size}-signer.sqlite`);
  renameSync(signer, signer + ".saved");
  await assert.rejects(open(true, disabled), { message: "witness-signer-mismatch" });
  assert(!existsSync(signer));
  renameSync(signer + ".saved", signer);

  let replies = 0;
  const resumed = await open(true, disabled);
  try {
    const recovered = await resumed.store.recoverPoll(history, reissue, key, async (note) => {
      replies++;
      assert.deepEqual(note, interrupted);
      const replayed = await resumed.witness(note);
      assert.deepEqual(replayed, signed);
      return replayed;
    });
    assert.equal(replies, 1);
    assert.equal(recovered.frozen, false);
    assert.deepEqual(recovered.replacement?.before, initial);
    assert.deepEqual(
      recovered.replacement?.result,
      await resumed.store.reissue(initial, reissue, key, unexpected),
    );
    assert.equal(recovered.head.size, initial.size + 1);
    return recovered;
  } finally {
    resumed.close();
  }
}

type Election = Awaited<ReturnType<typeof contestFixture>>;
function trackedPoll(dir: string, election: Election, loseReply: () => boolean) {
  const db = sqlitePollBackend(join(dir, "primary.sqlite"));
  const calls: string[] = [];
  const track = (role: "intake" | "witness") => ({
    publicKey: checkpointKeys[role].publicKey,
    async sign(message: Uint8Array) {
      calls.push(role);
      const signature = await checkpointKeys[role].sign(message);
      if (role === "witness" && loseReply()) throw Error("lost-witness-reply");
      return signature;
    },
  });
  const keys = { ...checkpointKeys, intake: track("intake"), witness: track("witness") };
  const start = (restart: boolean) =>
    openPollRecording(
      dir,
      election.pins,
      election.history,
      db,
      restart,
      election.votingKeyDigest,
      election.canvassKeyDigest,
      keys,
    );
  return { calls, start };
}

// Kill the independent verifier at the second frame so another connection
// can check for a durable reservation without racing the verifier or relying
// on how many bytes the OS pipe buffers. Leave the malformed case untouched.
async function interruptedCast(path: string, cast: () => Promise<unknown>, interrupt: boolean) {
  const spawned = channel("tracing:child_process.spawn:start");
  const streams: ChildProcess[] = [];
  const closed = new Set<ChildProcess>();
  let atSend: ReturnType<typeof boundary> | undefined;
  function observe(event: unknown) {
    if (!event || typeof event !== "object" || !("process" in event)) return;
    const proc = event.process;
    if (!(proc instanceof ChildProcess)) return;
    const operation = proc.spawnargs[1];
    if (operation !== "proposal-stream" && operation !== "recording-stream") return;
    streams.push(proc);
    proc.once("close", () => closed.add(proc));
    if (interrupt && operation === "proposal-stream") {
      proc.once("spawn", () => {
        const pipe = proc.stdin;
        if (!pipe) return;
        const end = pipe.end.bind(pipe);
        Object.defineProperty(pipe, "end", {
          value(packet: Buffer) {
            atSend = boundary(path);
            proc.kill("SIGKILL");
            return end(packet);
          },
        });
      });
    }
  }
  spawned.subscribe(observe);
  try {
    await assert.rejects(cast(), { message: interrupt ? "verifier-failure" : "invalid-wire" });
    assert.deepEqual(
      streams.map((child) => child.spawnargs[1]),
      ["proposal-stream", "recording-stream"],
    );
    assert.equal(closed.size, 2);
    assert.equal(streams[0]?.signalCode, "SIGKILL");
    assert.deepEqual(atSend, interrupt ? { high: 0, pending: 1 } : undefined);
    assert.deepEqual(boundary(path), { high: 0, pending: Number(interrupt) });
  } finally {
    spawned.unsubscribe(observe);
    for (const proc of streams) if (!closed.has(proc)) proc.kill("SIGKILL");
  }
}

async function independentProposals(election: Election) {
  const { pins: scope, submissions } = election;
  assert(submissions);
  const dir = mkdtempSync(join(folder, "proposals-"));
  const path = join(dir, "primary.sqlite");
  const { calls, start } = trackedPoll(dir, election, () => false);
  const fresh = await start(false);
  try {
    const { voter } = electionService(fresh.store, fresh.witness);
    const initial = await voter.head();
    await interruptedCast(path, () => voter.cast(initial, Buffer.of(1)), false);
    assert.deepEqual(calls, []);
    assert.deepEqual(await voter.head(), initial);
    // A genuine ready reply is not a lease. Make the prepared child
    // disappear before the coordinator can reserve this valid ballot.
    const expired = Object.assign(async () => unexpected(), {
      prepareBallot(before: Buffer) {
        const attempt = fresh.witness.prepareBallot?.(before);
        assert(attempt);
        return { ...attempt, ready: attempt.ready.then(() => attempt.close()) };
      },
    });
    await assert.rejects(fresh.store.record(initial, submissions.original, expired), {
      message: "verifier-failure",
    });
    assert.deepEqual(boundary(path), { high: 0, pending: 0 });
    assert.deepEqual(calls, []);

    const cast = () => voter.cast(initial, submissions.original);
    const first = await expectRecordingCalls(scope, ["proposal-stream", "recording-stream"], cast);
    assert.equal(first.position, initial.size);
    assert.deepEqual(await expectRecordingCalls(scope, ["check-recording"], cast), first);
    const latest = await voter.head();
    await interruptedCast(path, () => voter.cast(latest, submissions.east), true);
    assert.deepEqual(await voter.head(), latest);
    assert.deepEqual(calls, ["intake", "witness"]);
    assert(!existsSync(join(dir, `admission-${latest.size}-signer.sqlite`)));

    // Even a genuine preparation for the same election cannot serve a
    // different predecessor. Preserve the pending bytes for a clean restart.
    const stale = fresh.witness.prepareBallot?.(initial.history);
    assert(stale);
    try {
      await stale.ready;
      await assert.rejects(fresh.store.resume(stale.witness), { message: "stale-prefix" });
    } finally {
      await stale.close();
    }
    assert.deepEqual(calls, ["intake", "witness"]);
    assert.deepEqual(boundary(path), { high: 0, pending: 1 });
  } finally {
    fresh.close();
  }

  const resumed = await expectRecordingCalls(
    scope,
    ["verify-admission-prefix", "propose-recording"],
    () => start(true),
  );
  try {
    const { voter, recovery } = electionService(resumed.store, resumed.witness);
    const before = await voter.head();
    const second = await expectRecordingCalls(
      scope,
      ["propose-recording", "propose-recording", "check-recording", "verify-admission-prefix"],
      recovery.resume,
    );
    assert(second && "tracker" in second);
    assert.equal(second.position, before.size);
    assert.deepEqual(await voter.cast(before, submissions.east), second);
    assert.deepEqual(calls, ["intake", "witness", "intake", "witness"]);
  } finally {
    resumed.close();
  }
}

// A real ballot followed by the registrar's amendment must start two distinct
// signing rounds. Neither an exact retry nor startup may grant either key again.
async function successivePositions() {
  const dir = mkdtempSync(join(folder, "positions-"));
  const election = await contestFixture("districts", undefined, {
    intakeKey: checkpointKeys.intake.publicKey,
    witnessKey: checkpointKeys.witness.publicKey,
    witness: async (text) => operators.witness(text),
  });
  await independentProposals(election);
  const { submissions } = election;
  assert(submissions);
  const { original, amendment, credential } = submissions;
  let loseWitnessReply = false;
  const { calls, start } = trackedPoll(dir, election, () => loseWitnessReply);
  const fresh = await start(false);
  try {
    // Wrapping the callback removes its preparation capability. The signer
    // must still reconstruct a standalone proposal under the same pins.
    const { pins: scope } = election;
    const { voter } = electionService(fresh.store, (text) =>
      expectRecordingCalls(scope, ["propose-recording"], () => fresh.witness(text)),
    );
    const initial = await voter.head();
    const cast = () => voter.cast(initial, original);
    const result = await expectRecordingCalls(
      scope,
      ["recording-stream", "propose-recording"],
      cast,
    );
    assert.equal(result.position, initial.size);
    assert.deepEqual(await expectRecordingCalls(scope, ["check-recording"], cast), result);
    assert.deepEqual(calls, ["intake", "witness"]);
  } finally {
    fresh.close();
  }
  const next = await start(true);
  try {
    const { voter, registrar } = electionService(next.store, next.witness);
    const state = await next.store.recoverPoll(
      election.history,
      amendment,
      credential,
      next.witness,
    );
    assert.equal(state.head.size, 8);
    assert.deepEqual(calls, ["intake", "witness"]);
    const replace = () => registrar.replace(state.head, amendment, credential);
    const changed = await expectRecordingCalls(
      election.pins,
      ["propose-reissue", "propose-reissue", "check-reissue", "verify-admission-prefix"],
      replace,
    );
    assert.equal(changed.position, state.head.size);
    assert.deepEqual(
      await expectRecordingCalls(election.pins, ["check-reissue"], replace),
      changed,
    );
    assert.deepEqual(calls, ["intake", "witness", "intake", "witness"]);
    for (const position of [state.head.size - 1, state.head.size])
      assert(existsSync(join(dir, `admission-${position}-signer.sqlite`)));

    // This time the key acted, but the signer could not save its reply.
    // Startup must stop before offering the service another signing attempt.
    loseWitnessReply = true;
    await assert.rejects(voter.cast(await voter.head(), submissions.east), /lost-witness-reply/);
  } finally {
    next.close();
  }
  loseWitnessReply = false;
  await assert.rejects(start(true), { message: "witness-signer-unresolved" });
  assert.deepEqual(calls, ["intake", "witness", "intake", "witness", "intake", "witness"]);
}

try {
  const recovered = await recoverReplacement();
  const { head } = recovered;
  now = 200;
  const closing = await open(true, {
    ...checkpointKeys,
    now() {
      throw Error("clock-offline");
    },
  });
  try {
    assert.deepEqual(await closing.store.recoverPoll(history, reissue, key, unexpected), recovered);
    await closing.store.freeze(head);
    await assert.rejects(
      closing.finish(head, {
        ...blocked,
        voting: operators.voting,
        canvass: operators.canvass,
      }),
      /clock-offline/,
    );
  } finally {
    closing.close();
  }
  await substitute(ledger, () => {
    const authority = openSqliteCustody(reservation, pins);
    try {
      openSqliteCloseCustody(ledger, pins, authority, true).close();
    } finally {
      authority.close();
    }
  });

  for (const role of ["voting", "canvass", "close-witness"]) {
    const signing = [
      join(folder, role + "-signer.sqlite"),
      join(folder, role + "-checkpoint.sqlite"),
    ] as const;
    for (const missing of [[signing[0]], [signing[1]], signing]) {
      for (const path of missing) renameSync(path, path + ".missing");
      await assert.rejects(open(), { code: "ENOENT" });
      for (const path of missing) {
        assert(!existsSync(path));
        renameSync(path + ".missing", path);
      }
    }
  }
  for (const [first, second] of [
    [canvassKeyDigest, canvassKeyDigest],
    [votingKeyDigest, votingKeyDigest],
  ] as const)
    await assert.rejects(
      openPollRecording(folder, pins, history, backend, true, first, second, checkpointKeys),
      {
        message: "row.signature",
      },
    );
  for (const path of [primary, ledger]) copyFileSync(path, path + ".earlier");
  const restart = await open();
  let outcome;
  try {
    assert.deepEqual(await restart.store.recoverPoll(history, reissue, key, unexpected), {
      ...recovered,
      frozen: true,
    });
    assert(recovered.replacement);
    await assert.rejects(
      restart.store.reissue(recovered.replacement.before, reissue, key, unexpected),
      /recording-frozen/,
    );
    outcome = await restart.finish(head, {
      ...operators,
      voting: unexpected,
      canvass: unexpected,
    });
    assert(outcome.closed.length && outcome.tally.length);
  } finally {
    restart.close();
  }
  // Both backups have the right journal IDs and frozen head. Restoring
  // either alone would lose already acknowledged close stages.
  await refuseRollback(primary);
  await refuseRollback(ledger);
  for (const changed of [
    { ...disabled, origin: "log.example/other" },
    { ...disabled, name: "witness.example/other" },
    { ...disabled, intake: disabled.witness, witness: disabled.intake },
  ])
    await assert.rejects(open(true, changed), { message: "witness-signer-mismatch" });
  const replay = await open(true, disabled);
  try {
    assert.deepEqual(await replay.finish(head, blocked), outcome);
  } finally {
    replay.close();
  }
  await successivePositions();
  console.log(
    "Supervised SQLite poll recovered a signed admission and interrupted close, refusing stale stores and unresolved signing grants.",
  );
} finally {
  rmSync(folder, { recursive: true, force: true });
}
