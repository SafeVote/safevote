// Run only through ./deploy/test-postgres.sh deploy/test-ingress.ts.
import { Pool } from "pg";
import { randomBytes } from "node:crypto";
import { initializeGate, writerGate, bindingFor } from "./postgres/recovery.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { openHostedBox, provision, retainNext } from "./postgres/intake.ts";
import { connectionOptions, configuration } from "./runtime.ts";
import { setup } from "../remote/operations.ts";
import { read, B, signature } from "../remote/shared.ts";
import { retainedTicket, strings } from "./postgres/wire.ts";
import type { Archive, Stored, WriterGate } from "./postgres/wire.ts";
const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[A-Za-z0-9]+$/);
const dir = join(socket, "public-test");
const cfg = connectionOptions({
  SV_DATABASE_URL: "postgres://name:secret@localhost/db?sslmode=require",
});
assert.equal(cfg.ssl.rejectUnauthorized, true);
assert.throws(() =>
  connectionOptions({ SV_DATABASE_URL: "postgres://name:secret@localhost/db?sslmode=disable" }),
);
const connect = (user: string, database = "postgres"): Pool =>
  new Pool({ host: socket, user, database, port: 5432, ssl: false });
const owner = connect("sv_owner"),
  worker = connect("sv_archive"),
  intake = connect("sv_in"),
  replicaIntake = connect("sv_in"),
  authority = connect("sv_owner", "authority"),
  gateIn = connect("sv_gate_in", "authority"),
  replicaGate = connect("sv_gate_in", "authority"),
  gateArchive = connect("sv_gate_archive", "authority");
try {
  const install = async (name: string, db = owner): Promise<void> => {
    await db.query(readFileSync(new URL("./postgres/" + name, import.meta.url), "utf8"));
  };
  await install("001_intake.sql");
  await owner.query(
    "CREATE ROLE sv_in LOGIN; CREATE ROLE sv_archive LOGIN; CREATE ROLE sv_close LOGIN",
  );
  await install("grants.sql");
  await owner.query("CREATE DATABASE authority");
  await owner.query(
    "CREATE ROLE sv_gate_in LOGIN; CREATE ROLE sv_gate_archive LOGIN; CREATE ROLE sv_gate_observer LOGIN",
  );
  await install("authority.sql", authority);
  await install("authority-grants.sql", authority);
  const { pin } = await setup(dir, { participants: 1 });
  const base = join(dir, "intake"),
    trust = configuration(base, pin);
  assert.throws(() => configuration(base, "00".repeat(32)), /wrong-deployment-pin/);
  const token = randomBytes(32).toString("hex");
  await initializeGate(authority, pin, token);
  const gate = writerGate(gateIn, pin, token);
  await provision(
    owner,
    trust,
    strings(read(join(base, "roll.json")), "invalid-roll"),
    {
      intake: "sv_in",
      archive: "sv_archive",
      close: "sv_close",
    },
    bindingFor(token),
  );
  const hostedBox = await openHostedBox({ trust, intake, gate });
  const replica = await openHostedBox({
    trust,
    intake: replicaIntake,
    gate: writerGate(replicaGate, pin, token),
  });
  assert.deepEqual(hostedBox.trust, trust);
  const file = read(join(dir, "voters", "1.json"));
  const key = await B.unlock(file, readFileSync(join(dir, "voters", "1.pass"), "utf8").trim());
  const { body } = await B.prepare(hostedBox.e, key.voter, 1, [1, 1]);
  const packet = await B.authorize(hostedBox.e, key, body);
  // Separate intake and authority pools model two replicas racing the same
  // nonce. An expired attempt must not consume it before the race.
  const second = Math.floor(Date.now() / 1000);
  assert(second >= hostedBox.e.start && second < hostedBox.e.stop);
  const nonce = randomBytes(32).toString("hex");
  await assert.rejects(replica.consumeStatus(nonce, second - 91), /status-expired/);
  const both = await Promise.allSettled([
    hostedBox.consumeStatus(nonce, second),
    replica.consumeStatus(nonce, second),
  ]);
  assert.equal(both.filter((outcome) => outcome.status === "fulfilled").length, 1);
  const refusal = both.find((outcome) => outcome.status === "rejected");
  assert(refusal?.reason instanceof Error);
  assert.equal(refusal.reason.message, "invalid-status-proof");
  await assert.rejects(replica.consumeStatus(nonce, second), /invalid-status-proof/);
  assert.equal(await replica.lookup(key.voter), null);
  assert.deepEqual(await hostedBox.accept(packet), { state: "pending" });
  assert.deepEqual(await replica.lookup(key.voter), { state: "pending" });
  const retained = new Map<string, Stored>(),
    archive: Archive = {
      read: async (k) => retained.get(k) || null,
      createOnce: async (k, bytes) => {
        assert(!retained.has(k), "an exact retry must reuse the retained bytes");
        retained.set(k, { bytes, version: "test-1" });
      },
    };
  const intakeKey = read(join(base, "key.json"));
  assert(typeof intakeKey === "string");
  const sign = (msg: Uint8Array): string => signature(intakeKey, msg);
  // Interrupt the worker after the authority has recorded the ballot but
  // before the primary confirms it. Neither replica may release the receipt.
  const workerGate = writerGate(gateArchive, pin, token);
  const interrupted: WriterGate = {
    ...workerGate,
    run: async (db, fn, slot) => {
      if (slot === undefined) return workerGate.run(db, fn);
      throw Error("lost-confirm");
    },
  };
  await assert.rejects(retainNext(worker, trust, sign, archive, interrupted), /lost-confirm/);
  const lagging = randomBytes(32).toString("hex");
  const when = Math.floor(Date.now() / 1000);
  const disagreement = /authority-prefix-disagreement/;
  await assert.rejects(hostedBox.accept(packet), disagreement);
  await assert.rejects(replica.lookup(key.voter), disagreement);
  await assert.rejects(replica.consumeStatus(lagging, when), disagreement);

  // The archive worker can acquire its lock during the first pause only if
  // the gate released the writer lock before waiting for confirmation.
  let pauses = 0;
  const patient = writerGate(gateIn, pin, token, async () => {
    pauses++;
    assert(await retainNext(worker, trust, sign, archive, workerGate));
  });
  await patient.run(intake, async () => {});
  assert.equal(pauses, 1);
  // A refused call did not spend its nonce. After repair it works once.
  await hostedBox.consumeStatus(lagging, when);
  await assert.rejects(replica.consumeStatus(lagging, when), /invalid-status-proof/);
  const ticket = await hostedBox.accept(packet);
  assert.equal(retained.size, 1);
  const [stored] = retained.values();
  assert(stored);
  assert.deepEqual(ticket, retainedTicket(stored.bytes));
  await B.receipt(
    hostedBox.e,
    ticket,
    Buffer.from(await B.tracker(hostedBox.e, body)).toString("hex"),
  );
  assert.deepEqual(await replica.lookup(key.voter), [packet, ticket]);
  assert.deepEqual(await replica.accept(packet), ticket);
  console.log("PostgreSQL nonce race, gated retry and independently retained receipt passed.");
} finally {
  await Promise.all([
    intake.end(),
    replicaIntake.end(),
    worker.end(),
    owner.end(),
    gateIn.end(),
    replicaGate.end(),
    gateArchive.end(),
    authority.end(),
  ]);
}
