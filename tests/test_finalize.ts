// Durable store semantics with explicit loss of replies. The host test
// doubles retain only the same opaque public bytes as the database adapters.
import assert from "node:assert/strict";
import { finalize, type Journal } from "../remote/format2/finalize.ts";
import type { Operators, Guardians } from "../remote/format2/operator.ts";
import { verifyHead } from "../remote/format2/recording.ts";
import { setupTestElection } from "../remote/format2/setup.ts";
import { encode } from "./reference/cbor.ts";

type Saved = Map<string, { request: Buffer; response: Buffer }>;
const stages = [
  "freeze",
  "voting",
  "canvass",
  "close-witness",
  "guardians",
  "counts",
  "count-witness",
];
function journal(db: Saved, lose = false): Journal {
  function lookup(stage: string, request: Buffer) {
    const saved = db.get(stage);
    if (saved && !saved.request.equals(request)) throw Error("journal-conflict");
    return saved?.response;
  }
  return {
    async read(stage, request) {
      return lookup(stage, request);
    },
    async save(stage, request, response) {
      const winner = lookup(stage, request);
      if (winner) return winner;
      assert.equal(stage, stages[db.size]);
      assert(request.length <= 16 * 1024 * 1024 + 1024 && response.length <= 16 * 1024 * 1024);
      db.set(stage, { request: Buffer.from(request), response: Buffer.from(response) });
      if (lose) throw Error("lost-" + stage);
      return response;
    },
  };
}
function unexpected(): never {
  throw Error("unexpected-signer");
}
const retired: Operators = {
  voting: unexpected,
  canvass: unexpected,
  count: unexpected,
  witness: unexpected,
};
const { pins, history, operators } = await setupTestElection();
const frozen = { history, ...(await verifyHead(pins, history)) };
const calls: string[] = [];
const ops: Operators = {
  voting(input) {
    calls.push("voting");
    return operators.voting(input);
  },
  canvass(input) {
    calls.push("canvass");
    return operators.canvass(input);
  },
  count(input) {
    calls.push("counts");
    return operators.count(input);
  },
  witness(input) {
    calls.push("witness");
    return operators.witness(input);
  },
};
const answer = encode({ depth: 16, size: 1024 }, [["city", []]]);
assert(answer.ok);
const guardians: Guardians = (request) => {
  calls.push("guardians");
  assert.equal(request.counted, 0);
  assert.deepEqual(request.contests, [{ id: "city", groups: [] }]);
  return answer.bytes;
};

const db: Saved = new Map();
await assert.rejects(
  finalize(pins, { ...frozen, size: frozen.size + 1 }, retired, journal(db), unexpected),
  /stale-head/,
);
await assert.rejects(
  finalize(pins, { ...frozen, root: "00".repeat(32) }, retired, journal(db), unexpected),
  /stale-head/,
);
await assert.rejects(
  finalize({ ...pins, election: "00".repeat(32) }, frozen, retired, journal(db), unexpected),
  /lock.code/,
);
assert.equal(db.size, 0);

// A fresh caller after every committed write. Even a lost final response
// requires neither the original keys nor another guardian opening.
for (const stage of stages) {
  if (stage === "voting") {
    const bad = { ...retired, voting: () => ({ entry: Buffer.of(0), body: Buffer.of(1) }) };
    await assert.rejects(finalize(pins, frozen, bad, journal(db), unexpected), /encoding\.|row\./);
  }
  if (stage === "close-witness" || stage === "count-witness") {
    const bad = { ...retired, witness: () => Buffer.of(0) };
    await assert.rejects(finalize(pins, frozen, bad, journal(db), unexpected), /log.checkpoint/);
  }
  if (stage === "guardians") {
    await assert.rejects(
      finalize(pins, frozen, retired, journal(db), () => {
        throw Error("offline");
      }),
      /offline/,
    );
    await assert.rejects(
      finalize(pins, frozen, retired, journal(db), () => Buffer.of(0x80)),
      /tally.rows/,
    );
  }
  assert(!db.has(stage));
  await assert.rejects(
    finalize(pins, frozen, ops, journal(db, true), guardians),
    new RegExp("^Error: lost-" + stage + "$"),
  );
}
assert.deepEqual(calls, ["voting", "canvass", "witness", "guardians", "counts", "witness"]);
const retry = () => finalize(pins, frozen, retired, journal(db), unexpected);
const first = await retry();
const second = await retry();
assert.deepEqual(first, second);
first.tally.fill(0);
first.closed.fill(0);
assert.deepEqual(await retry(), second);
await assert.rejects(finalize(pins, frozen, retired, journal(db), "rehearsal"), /journal-conflict/);
for (const [stage, record] of db) {
  const original = record.response;
  const corrupted = Buffer.from(original);
  corrupted[corrupted.length - 1] = (corrupted.at(-1) ?? 0) ^ 1;
  record.response = corrupted;
  await assert.rejects(
    retry(),
    (e: unknown) => e instanceof Error && e.message !== "unexpected-signer",
    stage,
  );
  record.response = original;
  if (stage === "counts") {
    record.request = Buffer.concat([record.request, Buffer.of(0)]);
    await assert.rejects(retry(), /journal-conflict/);
  }
}

// Force both finalizers to observe the same missing voting step. Their
// randomized rows differ. Neither may ask the next signer about a losing row.
const other = await setupTestElection();
const otherHead = { history: other.history, ...(await verifyHead(other.pins, other.history)) };
const ledger: Saved = new Map();
const shared = journal(ledger);
const both = Promise.withResolvers<void>();
let waiting = 0;
const race: Journal = {
  ...shared,
  async read(stage, request) {
    const value = await shared.read(stage, request);
    if (stage === "voting") {
      assert.equal(value, undefined);
      if (++waiting === 2) both.resolve();
      await both.promise;
    }
    return value;
  },
};
const raceRun = () => finalize(other.pins, otherHead, other.operators, race, "rehearsal");
const [left, right] = await Promise.all([raceRun(), raceRun()]);
assert.deepEqual(left, right);
assert.deepEqual([...ledger.keys()], stages);
const replay = () => finalize(other.pins, otherHead, retired, shared, "rehearsal");
assert.deepEqual(await replay(), left);
const synthetic = ledger.get("guardians");
assert(synthetic);
synthetic.response = Buffer.of(1);
await assert.rejects(replay(), /journal-corrupt/);
console.log(
  "Finalization: recovered every lost stage, verified saved replies, rejected conflicts and damage, converged under racing signers",
);
