// Run only through ./deploy/test-postgres.sh deploy/test-ingress.ts.
import { Pool } from "pg";
import type { Served } from "../remote/server.ts";
import { randomBytes } from "node:crypto";
import { initializeGate, writerGate, bindingFor } from "./postgres/recovery.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { openHostedBox, provision, retainNext } from "./postgres/intake.ts";
import { connectionOptions, configuration } from "./runtime.ts";
import { setup } from "../remote/operations.ts";
import { read, B, signature } from "../remote/shared.ts";
import { serve } from "../remote/server.ts";
import { checkUnpublishedIntake } from "../tests/intake-routes.ts";
import { strings } from "./postgres/wire.ts";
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
  authority = connect("sv_owner", "authority"),
  gateIn = connect("sv_gate_in", "authority"),
  gateArchive = connect("sv_gate_archive", "authority");
const closed = (service: Served): Promise<unknown> =>
  new Promise((resolve) => {
    service.server.close(resolve);
  });
let host: Served | undefined, replica: Served | undefined;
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
  const refusals: string[] = [];
  const front = await serve(join(dir, "public"), {
    port: 0,
    hostedBox,
    log: (line) => {
      refusals.push(line);
    },
  });
  host = front;
  await checkUnpublishedIntake(front.origin);
  const electionReply = await fetch(front.origin + "/election");
  assert.equal(electionReply.status, 200);
  assert.deepEqual(await electionReply.json(), trust);
  const serviceTime = Number(electionReply.headers.get("SafeVote-Intake-Time"));
  assert(Math.abs(serviceTime - (await hostedBox.votingTime())) <= 2);
  const file = read(join(dir, "voters", "1.json"));
  const key = await B.unlock(file, readFileSync(join(dir, "voters", "1.pass"), "utf8").trim());
  const { body } = await B.prepare(hostedBox.e, key.voter, 1, [1, 1]);
  const packet = await B.authorize(hostedBox.e, key, body);
  async function post(path: string, data: unknown, service = front): Promise<[number, unknown]> {
    const r = await fetch(service.origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const reply: unknown = await r.json();
    return [r.status, reply];
  }
  replica = await serve(join(dir, "public"), {
    port: 0,
    hostedBox: await openHostedBox({ trust, intake: connect("sv_in"), gate }),
  });
  const status = await B.statusRequest(hostedBox.e, key);
  const both = await Promise.all([post("/status", status), post("/status", status, replica)]);
  assert.deepEqual(
    both.map((x) => x[0]).toSorted((a, b) => a - b),
    [200, 403],
  );
  assert.equal(both.find((x) => x[0] === 200)?.[1], null);
  assert.equal((await post("/status", status, replica))[0], 403);
  assert.deepEqual(await post("/cast", packet), [202, { state: "pending" }]);
  assert.deepEqual(await post("/status", await B.statusRequest(hostedBox.e, key)), [
    202,
    { state: "pending" },
  ]);
  const retained = new Map<string, Stored>(),
    archive: Archive = {
      read: async (k) => retained.get(k) || null,
      createOnce: async (k, bytes) => {
        retained.set(k, { bytes, version: "test-1" });
      },
    };
  const intakeKey = read(join(base, "key.json"));
  assert(typeof intakeKey === "string");
  const sign = (msg: Uint8Array): string => signature(intakeKey, msg);
  // The archive worker records a ballot with the authority and then with this
  // database. A worker that stops between the two leaves this database one step
  // behind, and the gate refuses the ingress until the worker resumes. That is
  // the service's condition: the voter is told to try again and nothing is spent.
  const workerGate = writerGate(gateArchive, pin, token);
  const interrupted: WriterGate = {
    ...workerGate,
    run: async (db, fn, slot) => {
      if (slot === undefined) return workerGate.run(db, fn);
      throw Error("lost-confirm");
    },
  };
  await assert.rejects(retainNext(worker, trust, sign, archive, interrupted), /lost-confirm/);
  const lagging = await B.statusRequest(hostedBox.e, key);
  assert.deepEqual(await post("/cast", packet), [503, { error: "busy" }]);
  assert.deepEqual(await post("/status", lagging), [503, { error: "busy" }]);
  // The operator is told why, at most once a second. Nothing else was refused without a reason.
  assert.equal(refusals[0], "Refused /cast authority-prefix-disagreement");
  assert(refusals.length <= 2);
  // Those two answers came after the gate had looked four times. A confirmation
  // normally follows within milliseconds, so the gate lets go of the writer lock
  // and looks again before it refuses. Here the worker resumes during the first
  // pause, which it could not do if the lock were still held, and the second
  // look passes.
  let pauses = 0;
  const patient = writerGate(gateIn, pin, token, async () => {
    pauses++;
    await retainNext(worker, trust, sign, archive, workerGate);
  });
  await patient.run(intake, async () => {});
  assert.equal(pauses, 1);
  const [code, ticket] = await post("/cast", packet);
  assert.equal(code, 200);
  await B.receipt(hostedBox.e, ticket);
  // The refused status request spent no nonce, so the same request is answered now.
  assert.deepEqual(await post("/status", lagging), [200, [packet, ticket]]);
  assert.deepEqual(await post("/status", await B.statusRequest(hostedBox.e, key)), [
    200,
    [packet, ticket],
  ]);
  assert.deepEqual(await post("/cast", packet), [200, ticket]);
  console.log(
    "HTTP /cast and /status withheld receipts until independent retention, then exact retry and verification passed.",
  );
} finally {
  if (replica) await closed(replica);
  if (host) await closed(host);
  else await intake.end();
  await Promise.all([worker.end(), owner.end(), gateIn.end(), gateArchive.end(), authority.end()]);
}
