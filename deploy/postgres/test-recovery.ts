// Run in the isolated cluster from deploy/test-postgres.sh. No cloud clients.
import assert from "node:assert/strict";
import type { Pool as PgPool, PoolClient } from "pg";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { B, W, read, save, signature, audit } from "../../remote/shared.ts";
import type { Envelope } from "../../remote/shared.ts";
import type { Attestation } from "../../remote/witness-state.ts";
import { setup, witness, seal } from "../../remote/operations.ts";
import { provision, openHostedBox, retainNext } from "./intake.ts";
import {
  initializeGate,
  writerGate,
  bindingFor,
  challenge,
  attest,
  certify,
  verifyCheckpoint,
  halt,
  settle,
  stagePromotion,
  finishPromotion,
  type LiveRequest,
} from "./recovery.ts";
import { at, checkedTrust, isCastRow, isPacket, record, rows, strings } from "./wire.ts";
import type { Archive, Stored, WriterGate } from "./wire.ts";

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
const path = (...names: string[]): string => join(socket, "poll", ...names);
const sql = (file: string): string => readFileSync(new URL(file, import.meta.url), "utf8");
const pools: PgPool[] = [];
function pool(user: string, database = "postgres"): PgPool {
  const p = new Pool({ host: socket, port: 5432, user, database, ssl: false, max: 6 });
  pools.push(p);
  return p;
}
const primary = pool("sv_owner"),
  intake = pool("sv_in"),
  worker = pool("sv_archive");
const owner = pool("sv_owner", "authority"),
  gateIn = pool("sv_gate_in", "authority"),
  gateWorker = pool("sv_gate_archive", "authority"),
  observer = pool("sv_gate_observer", "authority");
const names = ["replacement", "competitor"];
const fresh = names.map((name) => pool("sv_owner", name));
const [spare] = fresh;
assert(spare);
const roles = { intake: "sv_in", archive: "sv_archive", close: "sv_close" };
const objects = new Map<string, Stored>();
const archive: Archive = {
  read: async (key) => objects.get(key) || null,
  createOnce: async (key, bytes) => {
    if (!objects.has(key)) objects.set(key, { bytes, version: "v" + objects.size });
  },
};
const secret = (): string => randomBytes(32).toString("hex");
// A coordinator that is lost before its outer commit. Every COMMIT on this pool
// fails, and the transaction is rolled back as the server would on a dropped
// connection. What an inner transaction on another database committed stays.
function losingCommits(source: PgPool): PgPool {
  return new Proxy(source, {
    get(target, name, receiver): unknown {
      if (name !== "connect") return Reflect.get(target, name, receiver);
      return async (): Promise<PoolClient> =>
        new Proxy(await target.connect(), {
          get(client, field, self): unknown {
            if (field !== "query") return Reflect.get(client, field, self);
            return (text: string, values?: unknown[]): unknown =>
              text === "COMMIT"
                ? Promise.reject(new Error("coordinator-lost"))
                : client.query(text, values);
          },
        });
    },
  });
}
try {
  await primary.query(
    "CREATE ROLE sv_in LOGIN; CREATE ROLE sv_archive LOGIN; CREATE ROLE sv_close LOGIN; CREATE ROLE sv_gate_in LOGIN; CREATE ROLE sv_gate_archive LOGIN; CREATE ROLE sv_gate_observer LOGIN",
  );
  // CREATE DATABASE and the migrations run one at a time.
  for (const db of ["authority", ...names]) await primary.query("CREATE DATABASE " + db);
  for (const db of [primary, ...fresh]) {
    await db.query(sql("001_intake.sql"));
    await db.query(sql("grants.sql"));
  }
  await owner.query(sql("authority.sql"));
  await owner.query(sql("authority-grants.sql"));
  await assert.rejects(gateIn.query("SELECT * FROM sv_guard.writer"), /permission denied/);
  await assert.rejects(observer.query("SELECT * FROM sv_guard.enter('x','')"), /permission denied/);
  const { pin } = await setup(path(), {
    start: Math.floor(Date.now() / 1000) - 5,
    seconds: 300,
    participants: 2,
    manifest: { title: "Recovery", contests: [["Measure", ["Yes", "No"]]] },
  });
  const trust = checkedTrust(read(path("intake", "election.json"))),
    roll = strings(read(path("intake", "roll.json")), "invalid-roll");
  const e = await B.election(trust[0], trust[1]);
  const key = read(path("intake", "key.json"));
  assert(typeof key === "string");
  const sign = async (msg: Uint8Array): Promise<string> => signature(key, msg);
  const voter = await B.unlock(
    read(path("voters", "1.json")),
    readFileSync(path("voters", "1.pass"), "utf8").trim(),
  );
  const make = async (rev: number): Promise<Envelope> =>
    B.authorize(e, voter, (await B.prepare(e, voter.voter, rev, [rev % 2])).body);
  const cli = (...args: string[]) =>
    execFileSync(process.execPath, ["deploy/recovery.ts", ...args], {
      encoding: "utf8",
      env: { ...process.env, SV_ELECTION_PIN: pin },
    });
  const token = secret(),
    generation2File = path("successor.key");
  const digest = cli("keygen", generation2File).trim();
  const generation2 = readFileSync(generation2File, "utf8").trim();
  assert.equal(digest, bindingFor(generation2));
  const binding = bindingFor(token),
    successor = bindingFor(generation2);
  await provision(primary, trust, roll, roles, binding);
  await initializeGate(owner, pin, token);
  const gate = writerGate(gateIn, pin, token),
    workerGate = writerGate(gateWorker, pin, token);
  await assert.rejects(openHostedBox({ trust, intake }), /writer-binding/);
  await assert.rejects(
    openHostedBox({ trust, intake, gate: writerGate(gateIn, pin, generation2) }),
    /writer-binding/,
  );
  const box = await openHostedBox({ trust, intake, gate });
  const first = await make(1);
  assert.deepEqual(await box.accept(first), { state: "pending" });
  await assert.rejects(halt(owner, primary, pin, binding, successor), /drain-required/);
  // A lost reply after the authority commits but before the local DB confirms
  // must not release a ticket. The same worker resumes from immutable bytes.
  const interrupted: WriterGate = {
    ...workerGate,
    run: async (db, fn, slot) => {
      if (slot === undefined) return workerGate.run(db, fn);
      throw Error("lost-confirm");
    },
  };
  await assert.rejects(retainNext(worker, trust, sign, archive, interrupted), /lost-confirm/);
  await assert.rejects(box.lookup(voter.voter), /authority-prefix-disagreement/);
  await retainNext(worker, trust, sign, archive, workerGate);
  const receipt = await box.accept(first);
  assert.deepEqual(await box.lookup(voter.voter), [first, receipt]);
  const options = { observer, trust, roll, archive };
  const attestBy = (request: LiveRequest, i: number): Promise<Attestation> =>
    attest({ ...options, request }, path("witnesses", i + ".json"));
  const votes = (request: LiveRequest): Promise<Attestation[]> =>
    Promise.all([1, 2, 3].map((i) => attestBy(request, i)));
  const live = await challenge(observer, pin),
    signatures = await votes(live);
  const liveCert = await certify(trust, live, signatures);
  assert.equal((await verifyCheckpoint(trust, live, liveCert)).admissions, 1);
  const requestFile = path("live.json"),
    certificateFile = path("live-certificate.json");
  save(requestFile, live);
  const parts = signatures.map((sig, i) => {
    const p = path("sig" + i + ".json");
    save(p, sig);
    return p;
  });
  cli("certify", path("intake"), requestFile, certificateFile, ...parts);
  assert.deepEqual(read(certificateFile), liveCert);
  const verified: unknown = JSON.parse(cli("verify", path("intake"), requestFile, certificateFile));
  assert.equal(record(verified)?.["admissions"], 1);
  await assert.rejects(
    certify(trust, live, [signatures[0], signatures[0], signatures[2]]),
    /checkpoint-quorum/,
  );
  await assert.rejects(certify(trust, live, signatures.slice(0, 2)), /checkpoint-quorum/);
  await assert.rejects(
    verifyCheckpoint(trust, await challenge(observer, pin), liveCert),
    /checkpoint-disagreement/,
  );
  const [original] = objects.values();
  assert(original);
  original.version = "forged";
  await assert.rejects(attestBy(live, 1), /archive-mismatch/);
  // Even a consistent rewrite of both the archive version and authority
  // digest chain conflicts with the independent witness's durable cursor.
  await owner.query(`UPDATE sv_guard.record SET object_version='forged',
    head=sha256(sha256(decode(pin,'hex')) || int8send(slot) || body_hash || sha256(convert_to('forged','UTF8')))`);
  await owner.query("UPDATE sv_guard.writer SET head=(SELECT head FROM sv_guard.record)");
  await assert.rejects(attestBy(await challenge(observer, pin), 1), /checkpoint-fork/);
  await owner.query("UPDATE sv_guard.record SET object_version='v0',head=decode($1,'hex')", [
    live[5],
  ]);
  await owner.query("UPDATE sv_guard.writer SET head=(SELECT head FROM sv_guard.record)");
  original.version = "v0";
  await primary.query("UPDATE sv_box.poll SET archive_root=sha256(archive_root)");
  await assert.rejects(box.accept(first), /authority-prefix-disagreement/);
  await primary.query("UPDATE sv_box.poll SET archive_root=decode($1,'hex')", [live[5]]);
  const next = await make(2);
  assert.deepEqual(await box.accept(next), { state: "pending" });
  // A caller that enters while a retention holds the writer row waits for it,
  // and must then see the prefix that retention left: the new count, the new
  // head and the head before it. The worker's comparison with the primary is
  // delayed here until the entering caller is waiting for the lock.
  let late: Promise<unknown[]> | undefined;
  const whileRetaining = new Proxy(worker, {
    get(target, name, receiver): unknown {
      if (name !== "query") return Reflect.get(target, name, receiver);
      return async (text: string, values?: unknown[]): Promise<unknown> => {
        if (text.includes("sv_box.prefix") && !late) {
          late = rows(gateIn, "SELECT * FROM sv_guard.enter($1,$2)", [
            pin,
            Buffer.from(token, "hex"),
          ]);
          const blocked = async (): Promise<boolean> =>
            (
              await rows(
                owner,
                "SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%sv_guard.enter%'",
              )
            ).length === 1;
          while (!(await blocked())) await wait(5);
        }
        return target.query(text, values);
      };
    },
  });
  await retainNext(worker, trust, sign, archive, {
    ...workerGate,
    retain: (_, slot, version, hash) => workerGate.retain(whileRetaining, slot, version, hash),
  });
  assert(late);
  const [afterRetention] = await late;
  const [before] = await rows(owner, "SELECT head FROM sv_guard.record WHERE slot=0");
  const [now] = await rows(owner, "SELECT retained,head FROM sv_guard.writer");
  assert(afterRetention && before && now && Buffer.isBuffer(before["head"]));
  assert.deepEqual(afterRetention, {
    retained: "2",
    head: now["head"],
    previous_head: before["head"],
  });
  await attestBy(await challenge(observer, pin), 1);
  await assert.rejects(attestBy(live, 1), /checkpoint-rollback/);
  const third = await make(3);
  assert.deepEqual(await box.accept(third), { state: "pending" });
  // Interrupt during a remote PUT. A stopped writer cannot replace the
  // signature or discard its durable intent even when no object exists yet.
  const fault = {
    ...archive,
    createOnce: async () => {
      throw Error("lost-write");
    },
  };
  await assert.rejects(retainNext(worker, trust, sign, fault, workerGate), /lost-write/);
  await assert.rejects(halt(owner, primary, pin, binding, binding), /reused-writer/);
  await assert.rejects(halt(owner, spare, pin, binding, successor), /wrong-primary/);
  const proofNonce = secret(),
    proofSecond = Math.floor(Date.now() / 1000);
  await box.consumeStatus(proofNonce, proofSecond);
  // An already admitted operation holds the fence until it has returned.
  const locked = Promise.withResolvers<void>(),
    hold = Promise.withResolvers<void>();
  const during = gate.run(intake, async () => {
    locked.resolve();
    await hold.promise;
  });
  await locked.promise;
  let halted = false;
  // This coordinator is lost between its two commits. The source is retired and
  // the authority is not stopped.
  const stopping = (async (): Promise<void> => {
    await assert.rejects(
      halt(losingCommits(owner), primary, pin, binding, successor),
      /coordinator-lost/,
    );
    halted = true;
  })();
  await wait(35);
  assert.equal(halted, false);
  hold.resolve();
  await during;
  await stopping;
  // A worker that was past its offer finishes its upload now. It must not move
  // the authority beyond the retired source: no confirmation and no repeated
  // halt could bring the two together again. The retention is refused and
  // undone, the intent stays, and the same halt passes.
  const authorityState = async (): Promise<unknown> =>
    (
      await rows(observer, "SELECT stopped,retained,pending FROM sv_guard.observation($1)", [pin])
    )[0];
  const offered = await workerGate.offer(2, Buffer.from("x"));
  await assert.rejects(
    workerGate.retain(worker, 2, "v2", createHash("sha256").update(offered).digest()),
    /authority-prefix-disagreement/,
  );
  assert.deepEqual(await authorityState(), { stopped: false, retained: "2", pending: true });
  await assert.rejects(box.lookup(voter.voter), /authority-prefix-disagreement/);
  await halt(owner, primary, pin, binding, successor);
  assert.deepEqual(await authorityState(), { stopped: true, retained: "2", pending: true });
  await assert.rejects(box.lookup(voter.voter), /writer-fenced/);
  // A halted writer says so. It never tells an enrolled voter the key is unknown.
  await assert.rejects(box.enrolled(voter.voter), /writer-fenced/);
  await assert.rejects(box.accept(third), /writer-fenced/);
  await assert.rejects(
    intake.query("SELECT * FROM sv_box.reserve($1,$2,$3,$4)", [
      pin,
      JSON.stringify(third[0]),
      third[1],
      binding,
    ]),
    /unknown-election/,
  );
  await assert.rejects(workerGate.offer(2, Buffer.from("x")), /writer-fenced/);
  await assert.rejects(challenge(observer, pin), /unsettled-authority/);
  await assert.rejects(settle(owner, trust, fault), /lost-write/);
  await settle(owner, trust, archive);
  await settle(owner, trust, archive);
  const stopped = await challenge(observer, pin);
  assert.equal(stopped[4], "3");
  const handoff = await certify(trust, stopped, await votes(stopped));
  const promote = { owner, roles, trust, roll, archive, certificate: handoff, token: generation2 };
  await assert.rejects(
    stagePromotion({ ...promote, target: spare, certificate: liveCert }),
    /checkpoint-disagreement/,
  );
  await assert.rejects(stagePromotion({ ...promote, target: spare, token }), /wrong-successor/);
  const race = await Promise.allSettled(
    fresh.map((target) => stagePromotion({ ...promote, target })),
  );
  assert.equal(
    race.filter((r) => r.status === "fulfilled").length,
    1,
    String(race.find((r) => r.status === "rejected")?.reason),
  );
  const winner = race.findIndex((r) => r.status === "fulfilled");
  const target = fresh[winner],
    loser = fresh[1 - winner],
    database = names[winner];
  assert(target && loser && database);
  const newIntake = pool("sv_in", database),
    newWorker = pool("sv_archive", database);
  const newGate = writerGate(gateIn, pin, generation2);
  await assert.rejects(
    openHostedBox({ trust, intake: newIntake, gate: newGate }),
    /unknown-election/,
  );
  await assert.rejects(finishPromotion({ ...promote, target: loser }), /wrong-candidate/);
  await target.query("UPDATE sv_box.evidence SET object_version='changed' WHERE slot=0");
  await assert.rejects(finishPromotion({ ...promote, target }), /damaged-candidate/);
  await target.query("UPDATE sv_box.evidence SET object_version='v0' WHERE slot=0");
  await finishPromotion({ ...promote, target });
  const restored = await openHostedBox({ trust, intake: newIntake, gate: newGate });
  await assert.rejects(restored.consumeStatus(proofNonce, proofSecond), /invalid-status-proof/);
  await restored.consumeStatus(secret(), Math.floor(Date.now() / 1000));
  assert.deepEqual(await restored.accept(first), receipt);
  const latest = async (): Promise<unknown> => {
    const found = await restored.lookup(voter.voter);
    return Array.isArray(found) ? found[0] : found;
  };
  assert.deepEqual(await latest(), third);
  const fourth = await make(4);
  assert.deepEqual(await restored.accept(fourth), { state: "pending" });
  await retainNext(newWorker, trust, sign, archive, writerGate(gateWorker, pin, generation2));
  assert.deepEqual(await latest(), fourth);
  await assert.rejects(box.accept(first), /writer-fenced/);
  await assert.rejects(halt(owner, target, pin, successor, binding), /writer-fenced/);
  // The candidate that lost the promotion carries the new writer's binding too.
  // It is not the source: only the instance the authority bound may be retired.
  await assert.rejects(halt(owner, loser, pin, successor, bindingFor(secret())), /wrong-primary/);
  const resumed = await challenge(observer, pin);
  assert.equal(resumed[2], "2");
  assert.equal(resumed[4], "4");
  await attestBy(resumed, 1);
  // The terminal command must extend this key's own signed prefix, even when a
  // shorter or different board is otherwise entirely valid in Lean.
  const witnessKey = (i: number) => path("witnesses", i + ".json");
  const afterClose = () => e.stop;
  const retained = [...objects.values()].map(({ bytes }) => {
    const row: unknown = JSON.parse(bytes.toString("utf8"));
    assert(isCastRow(row));
    return row;
  });
  function board(name: string, casts: unknown[]): string {
    const file = path(name + ".ndjson");
    const all = [["sv-box-1", trust[1]], ...roll.map((v) => ["key", v]), ...casts];
    writeFileSync(file, all.map((row) => JSON.stringify(row) + "\n").join(""), { flag: "wx" });
    assert.equal(audit("inspect", pin, file).admissions, casts.length);
    return file;
  }
  const complete = board("complete", retained);
  const short = board("short", retained.slice(0, 3));
  await assert.rejects(witness(witnessKey(1), short, afterClose), /checkpoint-rollback/);

  // Change the encrypted contents of the fourth return and sign a valid alternative.
  const fork = structuredClone(retained);
  const last = fork.at(-1),
    replacement = await make(4);
  assert(last && isPacket(replacement));
  last[1] = replacement;
  last[2][3] = W.hex(await B.tracker(e, replacement[0]));
  last[2][4] = signature(key, await B.message(e, 3, +last[2][2], last[2][3]));
  const conflicting = board("conflicting", fork);
  assert.notEqual(audit("inspect", pin, conflicting).close, audit("inspect", pin, complete).close);
  await assert.rejects(witness(witnessKey(1), conflicting, afterClose), /checkpoint-fork/);

  // Changing just a PSS salt preserves the ordinary close digest. The live cursor
  // must additionally protect the exact bytes that were independently witnessed.
  const resigned = structuredClone(retained);
  const t = resigned[0]?.[2];
  assert(t);
  t[4] = signature(key, await B.message(e, 0, +t[2], t[3]));
  const changed = board("different-signature", resigned);
  assert.equal(audit("inspect", pin, changed).close, audit("inspect", pin, complete).close);
  await assert.rejects(witness(witnessKey(1), changed, afterClose), /checkpoint-fork/);

  // The old cursor stored only a bare request. Neither path may silently forget it.
  save(witnessKey(4) + ".prefix", resumed);
  await assert.rejects(witness(witnessKey(4), complete, afterClose), /unsupported-witness-cursor/);
  await assert.rejects(attestBy(resumed, 4), /unsupported-witness-cursor/);
  const cursor = witnessKey(3) + ".prefix";
  // A saved cursor is [format, [statement, vote]]. Replace the statement's board hash.
  const originalCursor = readFileSync(cursor),
    altered: unknown = JSON.parse(originalCursor.toString());
  const savedStatement = at(at(altered, 1), 0);
  assert(Array.isArray(savedStatement));
  savedStatement[2] = secret();
  writeFileSync(cursor, JSON.stringify(altered));
  await assert.rejects(witness(witnessKey(3), complete, afterClose), /invalid-witness-cursor/);
  await assert.rejects(attestBy(resumed, 3), /invalid-witness-cursor/);
  writeFileSync(cursor, originalCursor);

  // Hold a live verification at the archive read, then try to sign the close with that key.
  const reading = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  const observing = attest(
    {
      ...options,
      request: resumed,
      archive: {
        ...archive,
        async read(name: string) {
          reading.resolve();
          await resume.promise;
          return archive.read(name);
        },
      },
    },
    witnessKey(1),
  );
  await Promise.race([
    reading.promise,
    observing.then(() => {
      throw Error("expected-archive-read");
    }),
  ]);
  try {
    await assert.rejects(witness(witnessKey(1), complete, afterClose), /witness-busy/);
  } finally {
    resume.resolve();
  }
  await observing;

  // Race the other way. The clock runs inside the terminal critical section.
  // Witness 2's last checkpoint has three returns. The fourth is a valid extension.
  const concurrent: Promise<void>[] = [];
  const extension = await witness(witnessKey(2), complete, () => {
    concurrent.push(assert.rejects(attestBy(resumed, 2), /witness-busy/));
    return e.stop;
  });
  await Promise.all(concurrent);
  await assert.rejects(attestBy(resumed, 2), /witness-closed/);
  await assert.rejects(attestBy(stopped, 2), /witness-closed/);
  await assert.rejects(witness(witnessKey(2), short, afterClose), /conflicting-close/);
  const retry = await witness(witnessKey(2), complete, afterClose);
  const closeDigest = W.raw(audit("inspect", pin, complete).close, 32);
  for (const [index, sig] of [extension, retry])
    // Two assertions, in order.
    assert(await W.signed(e.witnesses[+index], closeDigest, sig));
  const terminalVotes = [
    await witness(witnessKey(1), complete, afterClose),
    retry,
    await witness(witnessKey(3), complete, afterClose),
  ];
  assert.equal(seal(pin, complete, path("sealed.ndjson"), terminalVotes).admissions, 4);

  // Model a committed freeze without waiting for the database wall clock: it
  // stores the deadline's latch and the frozen flag. A slower destination must
  // never get an unfrozen copy after this boundary.
  await target.query("UPDATE sv_box.poll SET ended=true, frozen=true WHERE pin=$1", [pin]);
  await assert.rejects(halt(owner, target, pin, successor, bindingFor(secret())), /already-frozen/);
  const [source] = await rows(target, "SELECT frozen,retired FROM sv_box.poll WHERE pin=$1", [pin]);
  assert.deepEqual(source, { frozen: true, retired: false });
  assert.deepEqual(await challenge(observer, pin, resumed[6]), resumed);
  console.log(
    "Live prefix, interruption, hard fence, competing restore, resume and witness continuity through close passed",
  );
} finally {
  await Promise.all(pools.map((p) => p.end()));
}
