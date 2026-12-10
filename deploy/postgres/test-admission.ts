// One decision table for both adapters. Only retention delays receipt delivery
// on the hosted path. Run inside the disposable deploy/test-postgres.sh cluster.
import assert from "node:assert/strict";
import { ChildProcess } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { openIntake } from "../../remote/intake.ts";
import { setup } from "../../remote/operations.ts";
import { B, W, read, signature, type Receipt } from "../../remote/shared.ts";
import { item } from "../../tests/helpers.ts";
import { provision, retainNext, submit, type Submission } from "./intake.ts";
import { checkedTrust, strings, type Stored } from "./wire.ts";

// Count the host's RSA checks and asynchronous Lean envelope checks. The
// synchronous check of a returned receipt and the archive worker are separate.
type Outcome = [code: string, signatures: number, envelopes: number];
async function observe(
  send: () => Promise<Submission>,
  receipts: Map<string, Receipt>,
): Promise<Outcome> {
  const signed = W.signed;
  let signatures = 0,
    envelopes = 0;
  const launches = channel("child_process");
  const watch = (message: unknown): void => {
    if (!message || typeof message !== "object" || !("process" in message)) return;
    const child = message.process;
    if (child instanceof ChildProcess)
      child.once("spawn", () => {
        if (child.spawnfile.endsWith("/.lake/build/bin/safevote-reference")) envelopes++;
      });
  };
  W.signed = (...args) => {
    signatures++;
    return signed(...args);
  };
  launches.subscribe(watch);
  let answer: Submission;
  try {
    answer = await send();
  } catch (error) {
    assert(error instanceof Error);
    return [error.message, signatures, envelopes];
  } finally {
    launches.unsubscribe(watch);
    W.signed = signed;
  }
  if (answer.state === "accepted") {
    const old = receipts.get(answer.ticket[1]);
    if (old) assert.deepEqual(answer.ticket, old, "retry must return the identical receipt");
    else receipts.set(answer.ticket[1], answer.ticket);
  }
  return [answer.state, signatures, envelopes];
}

const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const pool = (user: string): Pool =>
  new Pool({ host: socket, port: 5432, database: "postgres", user, ssl: false });
const roles = { intake: "sv_in", archive: "sv_archive", close: "sv_close" };
const owner = pool("sv_owner"),
  intake = pool(roles.intake),
  worker = pool(roles.archive);
const root = join(socket, "poll");
const start = 1800000000;
const { stop } = await setup(root, {
  start,
  seconds: 60,
  participants: 1,
  manifest: { title: "Admission", contests: [["Measure", ["Yes", "No"]]] },
});
const dir = join(root, "intake");
let now = start;
const local = await openIntake(dir, () => now);
try {
  await owner.query(readFileSync(new URL("001_intake.sql", import.meta.url), "utf8"));
  await owner.query(
    "CREATE ROLE sv_in LOGIN; CREATE ROLE sv_archive LOGIN; CREATE ROLE sv_close LOGIN",
  );
  await owner.query(readFileSync(new URL("grants.sql", import.meta.url), "utf8"));
  const trust = checkedTrust(read(join(dir, "election.json")));
  const roll = strings(read(join(dir, "roll.json")), "invalid-roll");
  await provision(owner, trust, roll, roles);
  const key = read(join(dir, "key.json"));
  assert(typeof key === "string");
  const files = new Map<string, Stored>();
  const e = local.e;
  const alice = await B.unlock(
    read(join(root, "voters/1.json")),
    readFileSync(join(root, "voters/1.pass"), "utf8").trim(),
  );
  const pass = "unlisted test key";
  const outsider = await B.unlock(await B.register(pass), pass);
  const cast = async (rev: number) =>
    B.authorize(e, alice, (await B.prepare(e, alice.voter, rev, [0])).body);
  const first = await cast(1),
    next = await cast(2),
    gap = await cast(3);
  const resigned = await B.authorize(e, alice, first[0]);
  assert.notEqual(resigned[1], first[1]);
  const broken = structuredClone(next[0]);
  const proof = item(broken[2], 0)[1];
  proof[1] = proof[1].slice(0, -1) + (proof[1].endsWith("0") ? "1" : "0");
  const badProof = await B.authorize(e, alice, broken);
  const zeros = "0".repeat(512);
  const unlisted = await B.authorize(e, outsider, [outsider.voter, "1", []]);
  const admitted = start + 5;
  type Case = [
    name: string,
    second: number,
    packet: unknown,
    outcome: Outcome,
    retention?: "pending" | "retain",
  ];
  const cases: Case[] = [
    ["malformed", start, [], ["invalid-wire", 0, 0]],
    ["oversize", start, [[alice.voter, "1", "x".repeat(1048576)], zeros], ["request-limit", 0, 0]],
    ["not a modulus", start, [[zeros, "1", []], zeros], ["invalid-election-keys", 1, 0]],
    ["short signature", start, [first[0], ""], ["invalid-envelope", 0, 0]],
    ["unlisted unsigned", start, [unlisted[0], zeros], ["invalid-voter-signature", 1, 0]],
    ["unlisted signed", start, unlisted, ["unknown-key", 1, 0]],
    ["early gap", start - 1, next, ["outside-window", 1, 0]],
    ["gap with bad proof", start, badProof, ["revision-conflict", 1, 0]],
    ["first", admitted, first, ["accepted", 1, 1], "pending"],
    ["pending retry", admitted, first, ["accepted", 1, 0], "pending"],
    ["unsigned retry", admitted, [first[0], zeros], ["invalid-voter-signature", 1, 0]],
    ["new signature on same body", admitted, resigned, ["revision-conflict", 1, 0]],
    ["clock rollback", admitted - 1, next, ["invalid-clock-or-size", 1, 0]],
    ["retained retry", admitted, first, ["accepted", 1, 0], "retain"],
    ["bad proof at next revision", admitted, badProof, ["invalid-contest-proof", 1, 1]],
    ["gap at deadline", stop, gap, ["outside-window", 1, 0]],
    ["stored after deadline", stop, first, ["accepted", 1, 0]],
    // Both clocks have observed the deadline. Roll back into the window.
    ["after deadline observation", admitted + 1, next, ["outside-window", 1, 0]],
  ];
  const here = new Map<string, Receipt>(),
    there = new Map<string, Receipt>();
  for (const [name, second, packet, expected, retention] of cases) {
    now = second;
    assert(Number.isSafeInteger(second));
    await owner.query(
      `CREATE OR REPLACE FUNCTION sv_box.clock() RETURNS bigint LANGUAGE sql AS 'SELECT ${second}::bigint'`,
    );
    if (retention === "retain") {
      assert(
        await retainNext(worker, trust, (data) => signature(key, data), {
          read: async (path) => files.get(path) ?? null,
          createOnce: async (path, bytes) => {
            assert(!files.has(path));
            files.set(path, { version: "v1", bytes });
          },
        }),
      );
    }
    // Neither adapter may defer taking its snapshot until after an await.
    const snapshotRetry = (send: (copy: typeof first) => Promise<Submission>) => {
      const copy = structuredClone(first);
      const pending = send(copy);
      copy[1] = zeros;
      return pending;
    };
    if (retention === "retain") {
      const localRetry = await observe(
        () =>
          snapshotRetry(async (copy) => ({ state: "accepted", ticket: await local.accept(copy) })),
        here,
      );
      const hostedRetry = await observe(
        () => snapshotRetry((copy) => submit(intake, trust, copy)),
        there,
      );
      assert.deepEqual(localRetry, ["accepted", 1, 0]);
      assert.deepEqual(hostedRetry, localRetry);
    }
    const a = await observe(
      async () => ({ state: "accepted", ticket: await local.accept(packet) }),
      here,
    );
    const b = await observe(() => submit(intake, trust, packet), there);
    assert.deepEqual(a, expected, "SQLite " + name);
    const hosted = [...expected];
    if (retention === "pending") hosted[0] = "pending";
    assert.deepEqual(b, hosted, "PostgreSQL " + name);
  }
  const id = W.hex(await B.tracker(e, first[0]));
  for (const tickets of [here, there]) {
    const ticket = tickets.get("0");
    assert(ticket);
    assert.deepEqual(ticket.slice(0, 4), [e.pin, "0", String(admitted), id]);
    await B.receipt(e, ticket, id);
  }
  assert.deepEqual([...here.keys()], ["0"]);
  assert.deepEqual([...there.keys()], ["0"]);
  assert.deepEqual((await owner.query("SELECT slots,retained,ended FROM sv_box.poll")).rows, [
    { slots: "1", retained: "1", ended: true },
  ]);
  console.log(
    cases.length,
    "admission cases agreed on SQLite and PostgreSQL including proof counts",
  );
} finally {
  local.close();
  await Promise.all([owner.end(), intake.end(), worker.end()]);
}
