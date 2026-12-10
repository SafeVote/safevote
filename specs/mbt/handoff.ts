/* Replays the `lostHaltTest` run of specs/handoff.qnt against the hosted coordinator on
   PostgreSQL, from the reservation through activation of a slower successor. After every step the code must give the
   outcome the model gives. Run it in the disposable cluster of deploy/test-postgres.sh:
     PG_BINDIR=... ./deploy/test-postgres.sh specs/mbt/handoff.ts
   A `halt` is lost between its two commits while one signed row is in flight. The worker's
   retention must be refused and undone, the same `halt` must pass, and `settle` must complete the
   row. If the coordinator changes so that an outcome differs, this test fails and the model must
   change with it. The cutoff observation and check on the promoted writer also exercise cutoffHandoffTest. */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Pool as PgPool, PoolClient } from "pg";
import { provision, openHostedBox, retainNext } from "../../deploy/postgres/intake.ts";
import {
  attest,
  certify,
  finishPromotion,
  stagePromotion,
  bindingFor,
  challenge,
  halt,
  initializeGate,
  settle,
  writerGate,
} from "../../deploy/postgres/recovery.ts";
import { bytea, checkedTrust, rows, strings, text } from "../../deploy/postgres/wire.ts";
import type { Archive, Stored } from "../../deploy/postgres/wire.ts";
import { setup } from "../../remote/operations.ts";
import { B, read, signature } from "../../remote/shared.ts";

// SAFEVOTE_TEST_PG may name another node-postgres build with the same Pool.
type Driver = { Pool: typeof PgPool };
const isDriver = (value: unknown): value is Driver =>
  typeof value === "object" &&
  value !== null &&
  "Pool" in value &&
  typeof value.Pool === "function";
const postgres = new URL("../../deploy/postgres/", import.meta.url);
const driver: unknown = createRequire(postgres)(process.env["SAFEVOTE_TEST_PG"] ?? "pg");
assert(isDriver(driver));
const { Pool } = driver;
const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const path = (...names: string[]): string => join(socket, "poll", ...names);
const sql = (file: string): string => readFileSync(new URL(file, postgres), "utf8");
const pools: PgPool[] = [];
function pool(user: string, database = "postgres"): PgPool {
  const p = new Pool({ host: socket, port: 5432, user, database, ssl: false, max: 6 });
  pools.push(p);
  return p;
}
/** The error code of a refused call, or "" when the call succeeds. */
async function refusal(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
/** A coordinator process that is lost before its outer commit: on this pool every COMMIT fails
    and the transaction rolls back. This is `haltInterrupted` in the model. */
function losingCommits(source: PgPool): PgPool {
  return new Proxy(source, {
    get(target, name, receiver): unknown {
      if (name !== "connect") return Reflect.get(target, name, receiver);
      return async (): Promise<PoolClient> =>
        new Proxy(await target.connect(), {
          get(client, field, self): unknown {
            if (field !== "query") return Reflect.get(client, field, self);
            return (statement: string, values?: unknown[]): unknown =>
              statement === "COMMIT"
                ? Promise.reject(new Error("coordinator-lost"))
                : client.query(statement, values);
          },
        });
    },
  });
}

const primary = pool("sv_owner"),
  intake = pool("sv_in"),
  worker = pool("sv_archive");
const owner = pool("sv_owner", "authority"),
  gateIn = pool("sv_gate_in", "authority"),
  gateWorker = pool("sv_gate_archive", "authority"),
  observer = pool("sv_gate_observer", "authority");
const objects = new Map<string, Stored>();
const archive: Archive = {
  read: (key) => Promise.resolve(objects.get(key) ?? null),
  createOnce: (key, bytes) => {
    if (!objects.has(key)) objects.set(key, { bytes, version: "v" + String(objects.size) });
    return Promise.resolve();
  },
};
try {
  await primary.query(
    "CREATE ROLE sv_in LOGIN; CREATE ROLE sv_archive LOGIN; CREATE ROLE sv_close LOGIN; CREATE ROLE sv_gate_in LOGIN; CREATE ROLE sv_gate_archive LOGIN; CREATE ROLE sv_gate_observer LOGIN",
  );
  await primary.query("CREATE DATABASE authority");
  await primary.query(sql("001_intake.sql"));
  await primary.query(sql("grants.sql"));
  await owner.query(sql("authority.sql"));
  await owner.query(sql("authority-grants.sql"));
  const { pin } = await setup(path(), {
    start: Math.floor(Date.now() / 1000) - 5,
    seconds: 300,
    participants: 2,
    manifest: { title: "Handoff", contests: [["Measure", ["Yes", "No"]]] },
  });
  const trust = checkedTrust(read(path("intake", "election.json"))),
    roll = strings(read(path("intake", "roll.json")), "invalid-roll");
  const e = await B.election(trust[0], trust[1]);
  const key = read(path("intake", "key.json"));
  assert(typeof key === "string");
  const sign = (message: Uint8Array): string => signature(key, message);
  const voter = await B.unlock(
    read(path("voters", "1.json")),
    readFileSync(path("voters", "1.pass"), "utf8").trim(),
  );
  const first = await B.authorize(e, voter, (await B.prepare(e, voter.voter, 1, [1])).body);
  const token = randomBytes(32).toString("hex"),
    binding = bindingFor(token),
    nextToken = randomBytes(32).toString("hex"),
    successor = bindingFor(nextToken);
  await provision(
    primary,
    trust,
    roll,
    { intake: "sv_in", archive: "sv_archive", close: "sv_close" },
    binding,
  );
  await initializeGate(owner, pin, token);
  const gate = writerGate(gateIn, pin, token),
    workerGate = writerGate(gateWorker, pin, token);
  const box = await openHostedBox({ trust, intake, gate });
  /** What the model keeps of the authority and of the source database. */
  const state = async (): Promise<unknown> => {
    const [authority] = await rows(
      owner,
      "SELECT stopped,retained,intent IS NOT NULL AS intent FROM sv_guard.writer WHERE pin=$1",
      [pin],
    );
    const [source] = await rows(
      primary,
      "SELECT retired,slots,retained FROM sv_box.poll WHERE pin=$1",
      [pin],
    );
    return { ...authority, source };
  };

  // reserve("t1", "d1", "r1"), and `not(mayHalt("d1", "t2"))` in drainTest.
  assert.deepEqual(await box.accept(first), { state: "pending" });
  assert.equal(await refusal(halt(owner, primary, pin, binding, successor)), "drain-required");

  // Only the source observes the cutoff. A second, valid revision must
  // still be refused once the replacement is serving on its earlier clock.
  const second = await B.authorize(e, voter, (await B.prepare(e, voter.voter, 2, [0])).body);
  assert(Number.isSafeInteger(e.stop));
  await primary.query(
    `CREATE OR REPLACE FUNCTION sv_box.clock() RETURNS bigint LANGUAGE sql AS 'SELECT ${e.stop}::bigint'`,
  );
  assert.equal(await refusal(box.accept(second)), "outside-window");
  assert.deepEqual(await rows(primary, "SELECT ended,frozen FROM sv_box.poll"), [
    { ended: true, frozen: false },
  ]);

  // clear, offer, haltInterrupted, store. One call of the worker makes them in this order when
  // the halt arrives between its offer and its conditional write. The retention that the worker
  // then attempts is refused and undone: `not(mayRetain(task("t1", "d1", 0, "r1")))`.
  let interrupted = "";
  const racing: Archive = {
    read: (name) => archive.read(name),
    createOnce: async (name, bytes) => {
      if (interrupted === "") {
        assert.deepEqual(await state(), {
          stopped: false,
          retained: "0",
          intent: true,
          source: { retired: false, slots: "1", retained: "0" },
        });
        interrupted = await refusal(halt(losingCommits(owner), primary, pin, binding, successor));
      }
      await archive.createOnce(name, bytes);
    },
  };
  const disagreement = "authority-prefix-disagreement";
  assert.equal(await refusal(retainNext(worker, trust, sign, racing, workerGate)), disagreement);
  assert.equal(interrupted, "coordinator-lost");
  assert.deepEqual(await rows(owner, "SELECT ended FROM sv_guard.writer"), [{ ended: false }]);

  // `not(stopped) and records == [] and intent == "r1"`, and the source is retired with its row:
  // `db.get("d1").retired and db.get("d1").rows == ["r1"] and db.get("d1").kept == 0`.
  const lost = {
    stopped: false,
    retained: "0",
    intent: true,
    source: { retired: true, slots: "1", retained: "0" },
  };
  assert.deepEqual(await state(), lost);
  const [object] = [...objects.values()];
  assert(object !== undefined && objects.size === 1);
  const hash = createHash("sha256").update(object.bytes).digest();
  // The same retention again, and a worker that starts now: `not(mayRetainFound("t1", "d1"))`.
  // Nothing is served and nothing is confirmed: `servers == Set()`, `not(mayConfirm("t1", "d1"))`.
  // `settle` needs a stopped generation.
  assert.equal(await refusal(workerGate.retain(worker, 0, object.version, hash)), disagreement);
  assert.equal(await refusal(retainNext(worker, trust, sign, archive, workerGate)), disagreement);
  assert.equal(await refusal(box.accept(first)), disagreement);
  assert.equal(await refusal(box.lookup(voter.voter)), disagreement);
  assert.equal(await refusal(settle(owner, trust, archive)), "stop-required");
  assert.deepEqual(await state(), lost);

  // `mayHalt("d1", "t2")`, then halt("d1", "t2"):
  // `stopped and heir == "t2" and records == [] and intent == "r1"`. The witnesses are not asked
  // to sign before the row is settled, as in drainTest.
  assert.equal(await refusal(halt(owner, primary, pin, binding, successor)), "");
  assert.deepEqual(await rows(owner, "SELECT ended FROM sv_guard.writer"), [{ ended: true }]);
  const stopped = { ...lost, stopped: true };
  assert.deepEqual(await state(), stopped);
  const [writer] = await rows(owner, "SELECT successor,intent FROM sv_guard.writer WHERE pin=$1", [
    pin,
  ]);
  assert(writer !== undefined);
  assert.equal(text(writer, "successor"), successor);
  assert(bytea(writer, "intent").equals(object.bytes));
  assert.equal(await refusal(challenge(observer, pin)), "unsettled-authority");

  // settle: `stopped and records == ["r1"] and intent == "" and archive.get(0) == "r1"`.
  assert.equal(await refusal(settle(owner, trust, archive)), "");
  const settled = { ...stopped, retained: "1", intent: false };
  assert.deepEqual(await state(), settled);
  assert.deepEqual([...objects.values()], [object]);
  const [record] = await rows(
    owner,
    "SELECT slot,body_hash,object_version,head FROM sv_guard.record WHERE pin=$1",
    [pin],
  );
  assert(record !== undefined);
  assert.equal(text(record, "slot"), "0");
  assert.equal(text(record, "object_version"), object.version);
  assert(bytea(record, "body_hash").equals(hash));
  // The stopped authority reports the row. This is the request that `certifyHandoff` signs.
  const head = bytea(record, "head").toString("hex");
  assert.deepEqual((await challenge(observer, pin)).slice(2, 6), ["1", "handoff", "1", head]);
  assert.equal((await challenge(observer, pin))[7], successor);
  // `settle` is safe to repeat, and the stopped source stays as it was.
  assert.equal(await refusal(settle(owner, trust, archive)), "");
  assert.deepEqual(await state(), settled);
  const request = await challenge(observer, pin);
  const votes = await Promise.all(
    [1, 2, 3].map((i) =>
      attest({ observer, trust, roll, archive, request }, path("witnesses", i + ".json")),
    ),
  );
  await primary.query("CREATE DATABASE replacement");
  const target = pool("sv_owner", "replacement");
  await target.query(sql("001_intake.sql"));
  await target.query(sql("grants.sql"));
  const promotion = {
    owner,
    target,
    trust,
    roll,
    archive,
    token: nextToken,
    roles: { intake: "sv_in", archive: "sv_archive", close: "sv_close" },
    certificate: await certify(trust, request, votes),
  };
  await stagePromotion(promotion);
  await finishPromotion(promotion);
  const restored = await openHostedBox({
    trust,
    intake: pool("sv_in", "replacement"),
    gate: writerGate(gateIn, pin, nextToken),
  });
  assert.deepEqual(
    await rows(target, "SELECT ended,retired,sv_box.clock() < stops AS early FROM sv_box.poll"),
    [{ ended: true, retired: false, early: true }],
  );
  const retry = await restored.accept(first);
  assert(Array.isArray(retry));
  assert.deepEqual(await restored.lookup(voter.voter), [first, retry]);
  assert.equal(await refusal(restored.accept(second)), "outside-window");
  assert.deepEqual(await rows(target, "SELECT slots FROM sv_box.poll"), [{ slots: "1" }]);
  console.log("The successor with an earlier clock preserved the cutoff and the original receipt.");
  console.log(
    "lostHaltTest of handoff.qnt agrees with deploy/postgres: after a halt lost between its commits the retention is refused, the same halt passes and settle completes the row",
  );
} finally {
  await Promise.all(pools.map((p) => p.end()));
}
