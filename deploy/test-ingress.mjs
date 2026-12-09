// Run only through ./deploy/test-postgres.sh deploy/test-ingress.mjs.
import { Pool } from "pg";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { openHostedBox, provision, retainNext } from "./postgres/intake.mjs";
import { connectionOptions, configuration } from "./runtime.mjs";
import { setup } from "../remote/operations.mjs";
import { read, B, signature } from "../remote/shared.mjs";
import { serve } from "../remote/server.mjs";
const socket = process.argv[2];
assert.match(socket, /^\/tmp\/safevote-pg-[A-Za-z0-9]+$/);
const dir = join(socket, "public-test");
const cfg = connectionOptions({
  SV_DATABASE_URL: "postgres://name:secret@localhost/db?sslmode=require",
});
assert.equal(cfg.ssl.rejectUnauthorized, true);
assert.throws(() =>
  connectionOptions({ SV_DATABASE_URL: "postgres://name:secret@localhost/db?sslmode=disable" }),
);
const connect = (user) => new Pool({ host: socket, user, database: "postgres", port: 5432, ssl: false });
const owner = connect("sv_owner"),
  worker = connect("sv_archive"),
  intake = connect("sv_in");
let host, replica;
try {
  const install = (name) =>
    owner.query(readFileSync(new URL("./postgres/" + name, import.meta.url), "utf8"));
  await install("001_intake.sql");
  await owner.query("CREATE ROLE sv_in LOGIN; CREATE ROLE sv_archive LOGIN; CREATE ROLE sv_close LOGIN");
  await install("grants.sql");
  const { pin } = await setup(dir, { participants: 1 });
  const base = join(dir, "intake"),
    trust = configuration(base, pin);
  assert.throws(() => configuration(base, "00".repeat(32)), /wrong-deployment-pin/);
  await provision(owner, trust, read(join(base, "roll.json")), {
    intake: "sv_in",
    archive: "sv_archive",
    close: "sv_close",
  });
  const hostedBox = await openHostedBox({ trust, intake });
  host = await serve(join(dir, "public"), { port: 0, hostedBox });
  const file = read(join(dir, "voters", "1.json"));
  const key = await B.unlock(file, readFileSync(join(dir, "voters", "1.pass"), "utf8").trim());
  const { body } = await B.prepare(hostedBox.e, key.voter, 1, [1, 1]);
  const packet = await B.authorize(hostedBox.e, key, body);
  async function post(path, data, service = host) {
    const r = await fetch(service.origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    return [r.status, await r.json()];
  }
  replica = await serve(join(dir, "public"), {
    port: 0,
    hostedBox: await openHostedBox({ trust, intake: connect("sv_in") }),
  });
  const status = await B.statusRequest(hostedBox.e, key);
  const both = await Promise.all([post("/status", status), post("/status", status, replica)]);
  assert.deepEqual(both.map((x) => x[0]).sort(), [200, 403]);
  assert.equal(both.find((x) => x[0] === 200)[1], null);
  assert.equal((await post("/status", status, replica))[0], 403);
  assert.deepEqual(await post("/cast", packet), [202, { state: "pending" }]);
  assert.deepEqual(await post("/status", await B.statusRequest(hostedBox.e, key)), [
    202,
    { state: "pending" },
  ]);
  const retained = new Map(),
    archive = {
      read: async (k) => retained.get(k) || null,
      createOnce: async (k, bytes) => {
        retained.set(k, { bytes, version: "test-1" });
      },
    };
  const sign = (msg) => signature(read(join(base, "key.json")), msg);
  await retainNext(worker, trust, sign, archive);
  const [code, ticket] = await post("/cast", packet);
  assert.equal(code, 200);
  await B.receipt(hostedBox.e, ticket);
  assert.deepEqual(await post("/status", await B.statusRequest(hostedBox.e, key)), [
    200,
    [packet, ticket],
  ]);
  assert.deepEqual(await post("/cast", packet), [200, ticket]);
  console.log(
    "HTTP /cast and /status withheld receipts until independent retention, then exact retry and verification passed.",
  );
} finally {
  if (replica) await new Promise((resolve) => replica.server.close(resolve));
  if (host) await new Promise((resolve) => host.server.close(resolve));
  else await intake.end();
  await Promise.all([worker.end(), owner.end()]);
}
