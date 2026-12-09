// Run in the isolated cluster from deploy/test-postgres.sh. No cloud clients.
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { B, read, save, signature } from "../../remote/shared.ts";
import { setup } from "../../remote/operations.ts";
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
} from "./recovery.ts";

const { Pool } = createRequire(import.meta.url)(process.env.SAFEVOTE_TEST_PG || "pg");
const socket = process.argv[2];
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const path = (...names) => join(socket, "poll", ...names);
const sql = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const pools = [];
function pool(user, database = "postgres") {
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
const roles = { intake: "sv_in", archive: "sv_archive", close: "sv_close" };
const objects = new Map();
const archive = {
  read: async (key) => objects.get(key) || null,
  createOnce: async (key, bytes) => {
    if (!objects.has(key)) objects.set(key, { bytes, version: "v" + objects.size });
  },
};
const secret = () => randomBytes(32).toString("hex");
try {
  await primary.query(
    "CREATE ROLE sv_in LOGIN; CREATE ROLE sv_archive LOGIN; CREATE ROLE sv_close LOGIN; CREATE ROLE sv_gate_in LOGIN; CREATE ROLE sv_gate_archive LOGIN; CREATE ROLE sv_gate_observer LOGIN",
  );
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
  const trust = read(path("intake", "election.json")),
    roll = read(path("intake", "roll.json"));
  const e = await B.election(trust[0], trust[1]);
  const key = read(path("intake", "key.json"));
  const sign = async (msg) => signature(key, msg);
  const voter = await B.unlock(
    read(path("voters", "1.json")),
    readFileSync(path("voters", "1.pass"), "utf8").trim(),
  );
  const make = async (rev) =>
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
  const interrupted = {
    ...workerGate,
    run: async <T>(db, fn: (binding: string, client: PoolClient) => Promise<T>, slot?: number) => {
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
  const attestBy = (request, i) => attest({ ...options, request }, path("witnesses", i + ".json"));
  const votes = (request) => Promise.all([1, 2, 3].map((i) => attestBy(request, i)));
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
  assert.equal(JSON.parse(cli("verify", path("intake"), requestFile, certificateFile)).admissions, 1);
  await assert.rejects(
    certify(trust, live, [signatures[0], signatures[0], signatures[2]]),
    /checkpoint-quorum/,
  );
  await assert.rejects(certify(trust, live, signatures.slice(0, 2)), /checkpoint-quorum/);
  await assert.rejects(
    verifyCheckpoint(trust, await challenge(observer, pin), liveCert),
    /checkpoint-disagreement/,
  );
  const original = objects.values().next().value;
  original.version = "forged";
  await assert.rejects(attestBy(live, 1), /archive-mismatch/);
  // Even a consistent rewrite of both the archive version and authority
  // digest chain conflicts with the independent witness's durable cursor.
  await owner.query(`UPDATE sv_guard.record SET object_version='forged',
    head=sha256(sha256(decode(pin,'hex')) || int8send(slot) || body_hash || sha256(convert_to('forged','UTF8')))`);
  await owner.query("UPDATE sv_guard.writer SET head=(SELECT head FROM sv_guard.record)");
  await assert.rejects(attestBy(await challenge(observer, pin), 1), /checkpoint-fork/);
  await owner.query("UPDATE sv_guard.record SET object_version='v0',head=decode($1,'hex')", [live[5]]);
  await owner.query("UPDATE sv_guard.writer SET head=(SELECT head FROM sv_guard.record)");
  original.version = "v0";
  await primary.query("UPDATE sv_box.poll SET archive_root=sha256(archive_root)");
  await assert.rejects(box.accept(first), /authority-prefix-disagreement/);
  await primary.query("UPDATE sv_box.poll SET archive_root=decode($1,'hex')", [live[5]]);
  const next = await make(2);
  assert.deepEqual(await box.accept(next), { state: "pending" });
  await retainNext(worker, trust, sign, archive, workerGate);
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
  await assert.rejects(halt(owner, fresh[0], pin, binding, successor), /wrong-primary/);
  const proofNonce = secret(),
    proofSecond = Math.floor(Date.now() / 1000);
  await box.consumeStatus(proofNonce, proofSecond);
  // An already admitted operation holds the fence until it has returned.
  let entered, release;
  const locked = new Promise((resolve) => {
    entered = resolve;
  });
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const during = gate.run(intake, async () => {
    entered();
    await hold;
  });
  await locked;
  let halted = false;
  const stopping = halt(owner, primary, pin, binding, successor).then(() => {
    halted = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(halted, false);
  release();
  await during;
  await stopping;
  await assert.rejects(box.lookup(voter.voter), /writer-fenced/);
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
    stagePromotion({ ...promote, target: fresh[0], certificate: liveCert }),
    /checkpoint-disagreement/,
  );
  await assert.rejects(stagePromotion({ ...promote, target: fresh[0], token }), /wrong-successor/);
  const race = await Promise.allSettled(fresh.map((target) => stagePromotion({ ...promote, target })));
  assert.equal(
    race.filter((r) => r.status === "fulfilled").length,
    1,
    String(race.find((r) => r.status === "rejected")?.reason),
  );
  const winner = race.findIndex((r) => r.status === "fulfilled");
  const target = fresh[winner],
    newIntake = pool("sv_in", names[winner]),
    newWorker = pool("sv_archive", names[winner]);
  const newGate = writerGate(gateIn, pin, generation2);
  await assert.rejects(openHostedBox({ trust, intake: newIntake, gate: newGate }), /unknown-election/);
  await assert.rejects(finishPromotion({ ...promote, target: fresh[1 - winner] }), /wrong-candidate/);
  await target.query("UPDATE sv_box.evidence SET object_version='changed' WHERE slot=0");
  await assert.rejects(finishPromotion({ ...promote, target }), /damaged-candidate/);
  await target.query("UPDATE sv_box.evidence SET object_version='v0' WHERE slot=0");
  await finishPromotion({ ...promote, target });
  const restored = await openHostedBox({ trust, intake: newIntake, gate: newGate });
  await assert.rejects(restored.consumeStatus(proofNonce, proofSecond), /invalid-status-proof/);
  await restored.consumeStatus(secret(), Math.floor(Date.now() / 1000));
  assert.deepEqual(await restored.accept(first), receipt);
  assert.deepEqual((await restored.lookup(voter.voter))[0], third);
  const fourth = await make(4);
  assert.deepEqual(await restored.accept(fourth), { state: "pending" });
  await retainNext(newWorker, trust, sign, archive, writerGate(gateWorker, pin, generation2));
  assert.deepEqual((await restored.lookup(voter.voter))[0], fourth);
  await assert.rejects(box.accept(first), /writer-fenced/);
  await assert.rejects(halt(owner, target, pin, successor, binding), /writer-fenced/);
  const resumed = await challenge(observer, pin);
  assert.equal(resumed[2], "2");
  assert.equal(resumed[4], "4");
  await attestBy(resumed, 1);
  console.log(
    "Live prefix, interruption, independent witnesses, hard fence, competing restore and resumed voting passed",
  );
} finally {
  await Promise.all(pools.map((p) => p.end()));
}
