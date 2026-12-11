// Exercise the first two finalization steps with real Lean checks and a
// controllable journal. No canvass signer or later stage is available.
import assert from "node:assert/strict";
import {
  prepareCanvassClose,
  prepareVotingClose,
  type SignedRow,
} from "../remote/format2/close.ts";
import {
  closeContext,
  finalize,
  prepareCanvass,
  type VotingJournal,
  type VotingStage,
} from "../remote/format2/finalize.ts";
import {
  frame,
  matchSignedRow,
  operatorBytes,
  setupReport,
  verifyHead,
} from "../remote/format2/recording.ts";
import { setupTestElection } from "./setup-election.ts";

const { pins, history, operators } = await setupTestElection();
const frozen = { history, ...(await verifyHead(pins, history)) };
const statement = await prepareVotingClose(pins, history);
const context = frame(
  Buffer.from(
    JSON.stringify([
      "finalize-1",
      pins.definition,
      pins.election,
      frozen.size,
      frozen.root,
      "external",
    ]),
  ),
);
assert.deepEqual(closeContext(pins, frozen, "external"), context);
assert.notDeepEqual(closeContext(pins, frozen, "rehearsal"), context);
function request(stage: VotingStage) {
  return Buffer.concat([
    context,
    frame(Buffer.from(stage)),
    frame(stage === "freeze" ? history : statement),
  ]);
}
function response(row: SignedRow) {
  return Buffer.concat([frame(row.entry), frame(row.body)]);
}

// A journal with only the first two stages must never enter the ordinary
// seven-stage workflow, even if freeze already has a committed response.
function unexpected(): never {
  throw Error("unexpected-call");
}
const guarded: VotingJournal = {
  read: unexpected,
  save: unexpected,
  beforeSigning: unexpected,
  afterSigning: unexpected,
  validated: unexpected,
};
const disabled = {
  voting: unexpected,
  canvass: unexpected,
  count: unexpected,
  witness: unexpected,
};
await assert.rejects(
  // @ts-expect-error A voting journal cannot serve later finalization stages.
  finalize(pins, frozen, disabled, guarded, "rehearsal"),
  { message: "custody-unsupported" },
);

// A matching attachment can still have an invalid signature. The close
// verifier must reject it before either saving or acknowledging a winner.
const attached = await setupReport(
  pins,
  "attach-record",
  Buffer.concat([frame(statement), frame(Buffer.alloc(19629))]),
);
const invalid = {
  entry: operatorBytes(attached["entry"], 65535),
  body: operatorBytes(attached["body"], 1048576),
};
await matchSignedRow(pins, statement, invalid.entry, invalid.body);
const candidate = await operators.voting(statement);
const rival = await operators.voting(statement);
const next = await prepareCanvassClose(pins, history, rival);
assert.notDeepEqual(next, await prepareCanvassClose(pins, history, candidate));

const saved = new Map<VotingStage, Buffer>();
const events: string[] = [];
function check(stage: VotingStage, key: Buffer) {
  assert.deepEqual(key, request(stage));
  key.fill(0); // No hook may change a later comparison or signer input.
}
function run(options: { stop?: string; sign?: SignedRow; winner?: Buffer } = {}) {
  events.length = 0;
  function visit(name: string) {
    events.push(name);
    if (options.stop === name) throw Error("stopped-" + name);
  }
  const journal: VotingJournal = {
    async read(stage, key) {
      check(stage, key);
      visit("read-" + stage);
      return saved.get(stage);
    },
    async beforeSigning(key) {
      check("voting", key);
      visit("before");
    },
    async afterSigning(key) {
      check("voting", key);
      visit("after");
    },
    async save(stage, key, bytes) {
      check(stage, key);
      visit("save-" + stage);
      assert.deepEqual(bytes, stage === "freeze" ? Buffer.of(1) : response(candidate));
      const winner = stage === "voting" && options.winner ? options.winner : Buffer.from(bytes);
      saved.set(stage, winner);
      bytes.fill(0);
      return winner;
    },
    async validated(stage, key, bytes) {
      check(stage, key);
      visit("validated-" + stage);
      assert.deepEqual(bytes, saved.get(stage));
      bytes.fill(0);
    },
  };
  return prepareCanvass(
    pins,
    frozen,
    "external",
    (message) => {
      assert.deepEqual(message, statement);
      visit("sign");
      message.fill(0);
      return options.sign ?? candidate;
    },
    journal,
  );
}

await assert.rejects(run({ stop: "validated-freeze" }), /stopped-validated-freeze/);
assert.deepEqual(events, ["read-freeze", "save-freeze", "validated-freeze"]);
const reads = ["read-freeze", "validated-freeze", "read-voting"];
await assert.rejects(run({ stop: "before" }), /stopped-before/);
assert.deepEqual(events, [...reads, "before"]);
const signed = [...reads, "before", "sign", "after"];
await assert.rejects(run({ stop: "after" }), /stopped-after/);
assert.deepEqual(events, signed);
await assert.rejects(run({ sign: invalid }), /close.quorum/);
assert.deepEqual(events, signed);
assert(!saved.has("voting"));

// Even a valid candidate cannot authorize a different unchecked winner.
await assert.rejects(run({ winner: response(invalid) }), /close.quorum/);
assert.deepEqual(events, [...signed, "save-voting"]);
await assert.rejects(run(), /close.quorum/);
assert.deepEqual(events, reads);
saved.delete("voting");

assert.deepEqual(await run({ winner: response(rival) }), next);
assert.deepEqual(events, [...signed, "save-voting", "validated-voting"]);
assert.deepEqual(saved.get("voting"), response(rival));
await assert.rejects(run({ stop: "validated-voting" }), /stopped-validated-voting/);
assert.deepEqual(events, [...reads, "validated-voting"]);
assert.deepEqual(await run(), next);
assert.deepEqual(events, [...reads, "validated-voting"]);
saved.set("freeze", Buffer.of(0));
await assert.rejects(run(), /journal-corrupt/);
assert.deepEqual(events, ["read-freeze"]);
console.log("Voting close guarded signer calls and revalidated the winning row before canvass.");
