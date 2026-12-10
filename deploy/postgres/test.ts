// Run exclusively through deploy/test-postgres.sh, which creates a temporary cluster.
import assert from "node:assert/strict";
import type { Pool as PgPool } from "pg";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { chmod, copyFile, link, mkdtemp, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { B, W, read, signature } from "../../remote/shared.ts";
import type { Credential, Envelope } from "../../remote/shared.ts";
import { setup, witness, seal, decrypt, tally } from "../../remote/operations.ts";
import {
  provision,
  openHostedBox,
  submit,
  retainNext,
  drainArchive,
  freeze,
  recoverBoard,
} from "./intake.ts";
import { finalCommitment, type FinalCommitment } from "../commitment.ts";
import { checkedTrust, retainedTicket, rows, strings, text } from "./wire.ts";
import type { Archive, Stored } from "./wire.ts";

// SAFEVOTE_TEST_PG may name another node-postgres build with the same Pool.
type Driver = { Pool: typeof PgPool };
const isDriver = (value: unknown): value is Driver =>
  typeof value === "object" &&
  value !== null &&
  "Pool" in value &&
  typeof value.Pool === "function";
const driver: unknown = createRequire(import.meta.url)(process.env["SAFEVOTE_TEST_PG"] || "pg");
assert(isDriver(driver));
const { Pool } = driver;
const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const path = (...names: string[]): string => join(socket, ...names);
const pool = (user: string): PgPool =>
  new Pool({ host: socket, port: 5432, user, database: "postgres", ssl: false, max: 6 });
const owner = pool("sv_owner"),
  intake = pool("sv_in"),
  worker = pool("sv_archive"),
  close = pool("sv_close");
const roles = { intake: "sv_in", archive: "sv_archive", close: "sv_close" };
const files = new Map<string, Stored>();
const archive: Archive = {
  read: async (key) => files.get(key) || null,
  createOnce: async (key, bytes) => {
    if (!files.has(key)) files.set(key, { version: "v" + files.size, bytes });
  },
};
// Exercise offline publication after every database connection has closed.
// Verify the staged bytes and link that same file into place exactly once.
async function publishVerified(
  pin: string,
  frozenClose: string,
  source: string,
  directory: string,
): Promise<FinalCommitment> {
  const stage = await mkdtemp(join(directory, ".safevote-final-"));
  const staged = join(stage, "record");
  try {
    await copyFile(source, staged);
    const out = await open(staged, "r");
    try {
      await out.sync();
    } finally {
      await out.close();
    }
    const manifest = await finalCommitment(pin, staged, frozenClose);
    await chmod(staged, 0o444);
    await link(staged, join(directory, "result.ndjson"));
    return manifest;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

// A revision gap and a freeze blocked on the archive must each latch
// the deadline, even when the next request sees an earlier clock.
async function deadlineLatches(
  clockAt: (second: number, during: () => Promise<void>) => Promise<void>,
  latch: (pin: string) => Promise<unknown>,
): Promise<void> {
  const { pin, stop } = await setup(path("draining"), {
    start: Math.floor(Date.now() / 1000) - 10,
    seconds: 3600,
    participants: 2,
    manifest: { title: "Draining rehearsal", contests: [["Measure", ["Yes", "No"]]] },
  });
  const dir = path("draining", "intake");
  const trust = checkedTrust(read(join(dir, "election.json"))),
    roll = strings(read(join(dir, "roll.json")), "invalid-roll");
  const e = await B.election(trust[0], trust[1]);
  const cast = async (seat: number, revision = 1): Promise<Envelope> => {
    const voter = await B.unlock(
      read(path("draining", "voters", seat + ".json")),
      readFileSync(path("draining", "voters", seat + ".pass"), "utf8").trim(),
    );
    return B.authorize(e, voter, (await B.prepare(e, voter.voter, revision, [0])).body);
  };
  const reserved = await cast(1),
    refused = await cast(2),
    gap = await cast(2, 2);
  for (const test of ["gap", "freeze"]) {
    await provision(owner, trust, roll, roles);
    await clockAt(e.start - 1, () => assert.rejects(submit(intake, trust, gap), /outside-window/));
    assert.deepEqual(await submit(intake, trust, reserved), { state: "pending" });
    await clockAt(e.start, () =>
      assert.rejects(submit(intake, trust, refused), /invalid-clock-or-size/),
    );
    assert.deepEqual(await latch(pin), { ended: false, frozen: false });
    await clockAt(stop, () =>
      test === "gap"
        ? assert.rejects(submit(intake, trust, gap), /outside-window/)
        : assert.rejects(
            freeze(close, trust, roll, archive, path("draining-board")),
            /archive-pending/,
          ),
    );
    assert.deepEqual(await latch(pin), { ended: true, frozen: false });
    await assert.rejects(submit(intake, trust, refused), /outside-window/);
    assert.deepEqual(await submit(intake, trust, reserved), { state: "pending" });
    assert.deepEqual(
      await rows(owner, "SELECT slots,retained FROM sv_box.poll WHERE pin=$1", [pin]),
      [{ slots: "1", retained: "0" }],
    );
    // The checks that follow have the database to themselves.
    for (const table of ["admission", "roll", "poll"])
      await owner.query(`DELETE FROM sv_box.${table} WHERE pin=$1`, [pin]);
  }
}
try {
  await owner.query(readFileSync(new URL("001_intake.sql", import.meta.url), "utf8"));
  await owner.query(`
    CREATE ROLE sv_in LOGIN;
    CREATE ROLE sv_archive LOGIN;
    CREATE ROLE sv_close LOGIN;
  `);
  await owner.query(readFileSync(new URL("grants.sql", import.meta.url), "utf8"));
  await assert.rejects(intake.query("SELECT * FROM sv_box.roll"), /permission denied/);
  await assert.rejects(worker.query("SELECT sv_box.freeze('x')"), /permission denied/);
  await assert.rejects(intake.query("UPDATE sv_box.poll SET frozen=false"), /permission denied/);
  await assert.rejects(intake.query("UPDATE sv_box.poll SET ended=false"), /permission denied/);
  await assert.rejects(intake.query("SELECT sv_box.clock()"), /permission denied/);
  // sv_box.clock is the one clock the schema reads, and only its owner can
  // replace it. While `during` runs it reads `second`. The real clock then returns.
  async function clockAt(second: number, during: () => Promise<void>): Promise<void> {
    assert(Number.isSafeInteger(second));
    const [real] = await rows(
      owner,
      "SELECT pg_get_functiondef('sv_box.clock()'::regprocedure) AS definition",
    );
    assert(real);
    await owner.query(
      `CREATE OR REPLACE FUNCTION sv_box.clock() RETURNS bigint LANGUAGE sql AS 'SELECT ${second}::bigint'`,
    );
    try {
      await during();
    } finally {
      await owner.query(text(real, "definition"));
    }
  }
  const latch = async (of: string): Promise<unknown> =>
    (await rows(owner, "SELECT ended,frozen FROM sv_box.poll WHERE pin=$1", [of]))[0];
  await deadlineLatches(clockAt, latch);
  const start = Math.floor(Date.now() / 1000) - 10;
  const { pin, stop } = await setup(path("poll"), {
    start,
    seconds: 25,
    participants: 2,
    manifest: { title: "Hosted rehearsal", contests: [["Measure", ["Yes", "No"]]] },
  });
  const dir = path("poll", "intake");
  const trust = checkedTrust(read(join(dir, "election.json"))),
    roll = strings(read(join(dir, "roll.json")), "invalid-roll");
  const e = await B.election(trust[0], trust[1]);
  await assert.rejects(provision(owner, trust, roll.toReversed(), roles), /invalid-roll/);
  await assert.rejects(openHostedBox({ trust, intake }), /unknown-election/);
  await provision(owner, trust, roll, roles);
  await assert.rejects(
    openHostedBox({ trust: ["00".repeat(32), trust[1]], intake }),
    /pin-mismatch/,
  );
  await assert.rejects(
    worker.query("SELECT * FROM sv_box.latest($1,$2)", [pin, roll[0]]),
    /permission denied/,
  );
  await owner.query("UPDATE sv_box.poll SET opens=opens-1 WHERE pin=$1", [pin]);
  await assert.rejects(openHostedBox({ trust, intake }), /wrong-database/);
  await owner.query("UPDATE sv_box.poll SET opens=opens+1 WHERE pin=$1", [pin]);
  const box = await openHostedBox({ trust, intake });
  assert.equal(box.e.pin, pin);
  assert.deepEqual(box.trust, trust);
  assert.equal(await box.lookup(roll[0]), null);
  await assert.rejects(box.lookup("f".repeat(512)), /unknown-key/);
  await assert.rejects(freeze(close, trust, roll, archive, path("before")), /still-open/);
  const key = read(join(dir, "key.json"));
  assert(typeof key === "string");
  const sign = async (msg: Uint8Array): Promise<string> => signature(key, msg);
  const work = { worker, trust, sign, archive };
  await assert.rejects(drainArchive({ ...work, maxRows: 0 }), /invalid-work-budget/);
  assert.deepEqual(await drainArchive(work), { processed: 0, reason: "idle" });
  async function voter(i: number): Promise<Credential> {
    return B.unlock(
      read(path("poll", "voters", i + ".json")),
      readFileSync(path("poll", "voters", i + ".pass"), "utf8").trim(),
    );
  }
  const alice = await voter(1),
    bob = await voter(2);
  async function cast(v: Credential, rev: number, mark: number): Promise<Envelope> {
    return B.authorize(e, v, (await B.prepare(e, v.voter, rev, [mark])).body);
  }
  const first = await cast(alice, 1, 0),
    replacement = await cast(alice, 2, 1),
    conflict = await cast(alice, 2, 2);
  const late = await cast(bob, 1, 1);
  await assert.rejects(submit(intake, trust, replacement), /revision-conflict/);
  const invalid = structuredClone(first);
  invalid[1] = "00".repeat(256);
  await assert.rejects(submit(intake, trust, invalid), /invalid-voter-signature/);
  // Roll membership and the voter signature are settled before the Lean
  // verifier starts. These two envelopes carry no contests, so an intake that
  // ran the verifier first would report a malformed ballot instead.
  const passphrase = "off-roll passphrase";
  const outsider = await B.unlock(await B.register(passphrase), passphrase);
  assert(!roll.includes(outsider.voter));
  const unlisted = await B.authorize(e, outsider, [outsider.voter, "1", []]);
  await assert.rejects(submit(intake, trust, unlisted), /unknown-key/);
  await assert.rejects(box.accept(unlisted), /unknown-key/);
  const unsigned = [[alice.voter, "1", []], "00".repeat(256)];
  await assert.rejects(submit(intake, trust, unsigned), /invalid-voter-signature/);
  // The signature is settled before any database call. This pool cannot
  // connect, so a query would fail with a connection error instead.
  const unreachable = new Pool({ host: path("absent"), port: 5432, user: "sv_in", max: 1 });
  try {
    for (const named of [alice.voter, outsider.voter])
      await assert.rejects(
        submit(unreachable, trust, [[named, "1", []], "00".repeat(256)]),
        /invalid-voter-signature/,
      );
    await assert.rejects(submit(unreachable, trust, unlisted), (error) => {
      assert(error instanceof Error);
      assert.doesNotMatch(error.message, /unknown-key|invalid-voter-signature/);
      return true;
    });
  } finally {
    await unreachable.end();
  }
  // The roll check is one read for an enrolled key, and `enrolled` writes nothing.
  await box.enrolled(alice.voter);
  await assert.rejects(box.enrolled(outsider.voter), /unknown-key/);
  await assert.rejects(box.enrolled("not a key"), /unknown-key/);
  // A complete, correctly signed ballot from an unlisted key fares no better.
  await assert.rejects(submit(intake, trust, await cast(outsider, 1, 0)), /unknown-key/);
  assert.equal((await rows(owner, "SELECT slots FROM sv_box.poll"))[0]?.["slots"], "0");
  const initial = await Promise.all([box.accept(first), box.accept(first)]);
  await assert.rejects(box.accept(await B.authorize(e, alice, first[0])), /revision-conflict/);
  assert.deepEqual(await box.lookup(alice.voter), { state: "pending" });
  assert.deepEqual(initial, [{ state: "pending" }, { state: "pending" }]);
  assert.equal((await rows(owner, "SELECT slots FROM sv_box.poll"))[0]?.["slots"], "1");
  assert.deepEqual(await drainArchive({ ...work, budgetMs: 0 }), {
    processed: 0,
    reason: "budget",
  });
  assert.deepEqual(await drainArchive({ ...work, signal: AbortSignal.abort() }), {
    processed: 0,
    reason: "aborted",
  });
  assert.equal(files.size, 0);
  await assert.rejects(
    drainArchive({
      ...work,
      archive: {
        ...archive,
        createOnce: async (k, b) => {
          await archive.createOnce(k, b);
          throw Error("write-response-lost");
        },
      },
    }),
    /write-response-lost/,
  );
  assert.deepEqual(await submit(intake, trust, first), { state: "pending" });
  assert.deepEqual(
    await drainArchive({
      ...work,
      maxRows: 1,
      sign: () => {
        throw Error("should-not-resign");
      },
    }),
    { processed: 1, reason: "limit" },
  );
  const copy = structuredClone(first);
  const replay = submit(intake, trust, copy);
  copy[1] = "00".repeat(256);
  const previous = await replay;
  assert(previous.state === "accepted");
  assert.deepEqual(await box.lookup(alice.voter), [first, previous.ticket]);
  const [retained] = files.values();
  assert(retained);
  assert.deepEqual(previous.ticket, retainedTicket(retained.bytes));
  const race = await Promise.allSettled([
    submit(intake, trust, replacement),
    submit(intake, trust, conflict),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const lost = race.find((r) => r.status === "rejected");
  assert.match(String(lost?.reason), /revision-conflict/);
  const winner = race[0]?.status === "fulfilled" ? replacement : conflict;
  await assert.rejects(
    retainNext(worker, trust, sign, { ...archive, read: async () => retained }),
    /archive-conflict/,
  );
  assert.deepEqual(await submit(intake, trust, winner), { state: "pending" });
  assert.deepEqual(await box.lookup(alice.voter), { state: "pending" });
  // A transaction that starts while polls are open but acquires its lock too
  // late must be rejected. Exercise an actual concurrent PostgreSQL lock wait.
  const blocker = await owner.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT * FROM sv_box.poll FOR UPDATE");
    const delayed = assert.rejects(submit(intake, trust, late), /outside-window/);
    let blocked = false;
    // Polls until PostgreSQL reports the blocked writer.
    while (Date.now() < stop * 1000 && !blocked) {
      blocked =
        (
          await owner.query(
            "SELECT 1 FROM pg_stat_activity WHERE usename='sv_in' AND wait_event_type='Lock'",
          )
        ).rows.length > 0;
      await wait(30);
    }
    assert(blocked, "Cutoff test needs enough time to observe the blocked write");
    await wait(Math.max(0, stop * 1000 - Date.now() + 50));
    await blocker.query("COMMIT");
    await delayed;
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
  }
  // The deadline is a latch. That refusal read the clock at the deadline and
  // stored the latch, so a clock that steps back into the window reserves nothing
  // more, for this pool or for a new one. A return reserved before the deadline
  // is still answered.
  assert.deepEqual(await latch(pin), { ended: true, frozen: false });
  await clockAt(stop - 1, async () => {
    await assert.rejects(submit(intake, trust, late), /outside-window/);
    const restarted = pool("sv_in");
    try {
      const again = await openHostedBox({ trust, intake: restarted });
      assert.equal(await again.votingTime(), stop);
      await assert.rejects(again.accept(late), /outside-window/);
      assert.deepEqual(await again.accept(winner), { state: "pending" });
    } finally {
      await restarted.end();
    }
    await assert.rejects(freeze(close, trust, roll, archive, path("stepped")), /still-open/);
  });
  assert.equal(await box.lookup(bob.voter), null);
  await assert.rejects(freeze(close, trust, roll, archive, path("pending")), /archive-pending/);
  await Promise.all([
    retainNext(worker, trust, sign, archive),
    retainNext(worker, trust, sign, archive),
  ]);
  assert.equal(await retainNext(worker, trust, sign, archive), false);
  assert.deepEqual(await drainArchive(work), { processed: 0, reason: "idle" });
  const finalTicket = await submit(intake, trust, winner);
  assert(finalTicket.state === "accepted");
  assert.equal(finalTicket.ticket[1], "1");
  assert.deepEqual(await box.lookup(alice.voter), [winner, finalTicket.ticket]);
  assert.equal(await box.lookup(bob.voter), null);
  const board = path("board");
  const checked = await freeze(close, trust, roll, archive, board);
  assert.equal(checked.admissions, 2);
  assert.equal(checked.turnout, 1);
  assert.deepEqual(await submit(intake, trust, first), previous);
  await assert.rejects(
    freeze(
      close,
      trust,
      roll,
      {
        ...archive,
        read: async (k) => {
          const stored = await archive.read(k);
          return stored ? { ...stored, version: "wrong-version" } : null;
        },
      },
      path("wrong"),
    ),
    /archive-mismatch/,
  );
  assert.equal(checked.boardHash, createHash("sha256").update(readFileSync(board)).digest("hex"));
  await assert.rejects(
    recoverBoard(trust, roll, { ...checked, admissions: 1 }, archive, path("short")),
    /stale-primary/,
  );
  await assert.rejects(
    recoverBoard(trust, roll, { ...checked, electionPin: "00".repeat(32) }, archive, path("other")),
    /invalid-recovery-checkpoint/,
  );
  // Remove every database connection. Recover only from separately held artifacts.
  assert.deepEqual(await box.accept(first), previous.ticket);
  await Promise.all([owner.end(), box.close(), worker.end(), close.end()]);
  const recovered = path("recovered");
  for (const field of ["close", "boardHash"]) {
    // Both attempts name the same output file.
    await assert.rejects(
      recoverBoard(trust, roll, { ...checked, [field]: "00".repeat(32) }, archive, recovered),
      /recovery-mismatch/,
    );
    assert(!existsSync(recovered));
  }
  await assert.rejects(
    recoverBoard(trust, roll, checked, { ...archive, read: async () => null }, recovered),
    /invalid-archive-row/,
  );
  assert(!existsSync(recovered));
  assert.deepEqual(await recoverBoard(trust, roll, checked, archive, recovered), checked);
  assert.deepEqual(readFileSync(recovered), readFileSync(board));
  const sigs = await Promise.all(
    [1, 2, 3].map((i) => witness(path("poll", "witnesses", i + ".json"), recovered)),
  );
  const sealed = path("sealed"),
    final = path("final");
  seal(pin, recovered, sealed, sigs);
  const shares = await Promise.all(
    [1, 3].map((i) => decrypt(path("poll", "guardians", i + ".json"), sealed)),
  );
  await tally(pin, sealed, final, shares);
  const evidence = await finalCommitment(pin, final, checked.close);
  const publicDir = path("poll", "public");
  const published = join(publicDir, "result.ndjson");
  await assert.rejects(
    publishVerified(pin, W.hex(B.random(32)), final, publicDir),
    /unverified-publication/,
  );
  assert(!existsSync(published));
  assert.deepEqual(await publishVerified(pin, checked.close, final, publicDir), evidence);
  assert.deepEqual(readFileSync(published), readFileSync(final));
  await assert.rejects(publishVerified(pin, checked.close, final, publicDir), { code: "EEXIST" });
  assert.deepEqual(readFileSync(published), readFileSync(final));
  assert.deepEqual(Object.keys(evidence).toSorted(), [
    "close",
    "commitment",
    "kind",
    "pin",
    "recordHash",
  ]);
  assert.equal(evidence.recordHash, createHash("sha256").update(readFileSync(final)).digest("hex"));
  await assert.rejects(finalCommitment(pin, final, W.hex(B.random(32))));
  writeFileSync(path("truncated"), readFileSync(final).subarray(0, -1));
  await assert.rejects(finalCommitment(pin, path("truncated"), checked.close));
  console.log(
    "PostgreSQL privileges, retries, lock deadline, deadline latch, archive loss, frozen export, database-free recovery and final digest passed.",
  );
} finally {
  await Promise.all([owner, intake, worker, close].filter((p) => !p.ending).map((p) => p.end()));
}
