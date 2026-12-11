// Exercise the two pre-count stopping points with real Lean checks, randomized
// signatures and a controllable journal. No count or guardian port is needed.
import assert from "node:assert/strict";
import {
  checkClose,
  prepareCanvassClose,
  proposeClose,
  prepareVotingClose,
  type SignedRow,
} from "../remote/format2/close.ts";
import {
  closeContext,
  finalize,
  prepareCanvass,
  prepareClosed,
  prepareGuardedTally,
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
function request(stage: keyof typeof inputs) {
  return Buffer.concat([context, frame(Buffer.from(stage)), frame(inputs[stage])]);
}
function response(row: SignedRow) {
  return Buffer.concat([frame(row.entry), frame(row.body)]);
}

// A guarded close journal must never enter the ordinary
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
  // @ts-expect-error A guarded journal cannot serve unrestricted stage names.
  finalize(pins, frozen, disabled, guarded, "rehearsal"),
  { message: "custody-unsupported" },
);

// Even one progress hook would be silently ignored by ordinary batch signing.
for (const partial of [
  { read: unexpected, save: unexpected, countProgress: unexpected },
  { read: unexpected, save: unexpected, appendCount: unexpected },
]) {
  await assert.rejects(finalize(pins, frozen, disabled, partial, "rehearsal"), {
    message: "custody-unsupported",
  });
}

// A close-only journal supports both stopping points below. Tallying needs
// both progress hooks before the first read can reserve even the freeze.
for (const partial of [
  guarded,
  { ...guarded, countProgress: unexpected },
  { ...guarded, appendCount: unexpected },
]) {
  for (const guardians of ["rehearsal", unexpected] as const) {
    await assert.rejects(prepareGuardedTally(pins, frozen, disabled, partial, guardians), {
      message: "custody-unsupported",
    });
  }
}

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

// Each retained winner can differ from our own valid randomized reply.
// In particular the witness must see the checkpoint for the winning canvass.
const end = await operators.canvass(next);
const competing = await operators.canvass(next);
const checkpoint = await proposeClose(pins, history, rival, end);
assert.notDeepEqual(checkpoint, await proposeClose(pins, history, rival, competing));
const note = Buffer.from(await operators.witness(checkpoint));
const otherNote = Buffer.from(await operators.witness(checkpoint));
const closed = await checkClose(pins, history, rival, end, note);
assert.notDeepEqual(closed, await checkClose(pins, history, rival, end, otherNote));
const inputs = { freeze: history, voting: statement, canvass: next, "close-witness": checkpoint };
const replies = {
  freeze: Buffer.of(1),
  voting: response(candidate),
  canvass: response(competing),
  "close-witness": otherNote,
};
const saved = new Map<VotingStage, Buffer>();
const events: string[] = [];
function check(stage: VotingStage, key: Buffer): asserts stage is keyof typeof inputs {
  assert(
    stage === "freeze" || stage === "voting" || stage === "canvass" || stage === "close-witness",
    "unexpected count stage before the witnessed close",
  );
  assert.deepEqual(key, request(stage));
  key.fill(0); // No hook may change a later comparison or signer input.
}
function run(
  options: {
    stop?: string;
    sign?: SignedRow;
    winner?: Buffer;
    finish?: boolean;
    badWitness?: boolean;
  } = {},
) {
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
    async beforeSigning(key, stage) {
      check(stage, key);
      visit("before-" + stage);
    },
    async afterSigning(key, stage) {
      check(stage, key);
      visit("after-" + stage);
    },
    async save(stage, key, bytes) {
      check(stage, key);
      visit("save-" + stage);
      assert.deepEqual(bytes, replies[stage]);
      const overrides = {
        freeze: undefined,
        voting: options.winner,
        canvass: response(end),
        "close-witness": note,
      };
      const winner = Buffer.from(overrides[stage] ?? bytes);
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
  function voting(message: Buffer) {
    assert.deepEqual(message, statement);
    visit("sign-voting");
    message.fill(0);
    return options.sign ?? candidate;
  }
  if (!options.finish) return prepareCanvass(pins, frozen, "external", voting, journal);
  return prepareClosed(
    pins,
    frozen,
    "external",
    {
      voting,
      canvass(message) {
        assert.deepEqual(message, next);
        visit("sign-canvass");
        message.fill(0);
        return competing;
      },
      witness(message) {
        assert.deepEqual(message, checkpoint);
        visit("sign-close-witness");
        message.fill(0);
        return options.badWitness ? Buffer.of(0) : otherNote;
      },
    },
    journal,
  );
}

await assert.rejects(run({ stop: "validated-freeze" }), /stopped-validated-freeze/);
assert.deepEqual(events, ["read-freeze", "save-freeze", "validated-freeze"]);
const reads = ["read-freeze", "validated-freeze", "read-voting"];
await assert.rejects(run({ stop: "before-voting" }), /stopped-before/);
assert.deepEqual(events, [...reads, "before-voting"]);
const signed = [...reads, "before-voting", "sign-voting", "after-voting"];
await assert.rejects(run({ stop: "after-voting" }), /stopped-after/);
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
// Start at the saved voting row. Every read hit is checked and acknowledged
// again, and any interruption at a signing guard prevents a later save.
const finish = (stop?: string) => run(stop ? { finish: true, stop } : { finish: true });
const acknowledged = [...reads, "validated-voting"];
for (const stage of ["canvass", "close-witness"] as const) {
  const prefix = [...acknowledged, "read-" + stage, "before-" + stage];
  await assert.rejects(finish("before-" + stage), { message: "stopped-before-" + stage });
  assert.deepEqual(events, prefix);
  const attempted = [...prefix, "sign-" + stage, "after-" + stage];
  await assert.rejects(finish("after-" + stage), { message: "stopped-after-" + stage });
  assert.deepEqual(events, attempted);
  if (stage === "close-witness") {
    await assert.rejects(run({ finish: true, badWitness: true }), /log.checkpoint/);
    assert.deepEqual(events, attempted);
  }
  assert(!saved.has(stage));
  await assert.rejects(finish("validated-" + stage), { message: "stopped-validated-" + stage });
  assert.deepEqual(events, [...attempted, "save-" + stage, "validated-" + stage]);
  assert.deepEqual(saved.get(stage), stage === "canvass" ? response(end) : note);
  acknowledged.push("read-" + stage, "validated-" + stage);
}
assert.deepEqual(await finish(), closed);
assert.deepEqual(events, acknowledged);
saved.set("close-witness", Buffer.of(0));
await assert.rejects(finish(), /log.checkpoint/);
assert.deepEqual(events, acknowledged.slice(0, -1));
saved.set("canvass", Buffer.of(0));
await assert.rejects(finish(), /journal-corrupt/);
assert.deepEqual(events, acknowledged.slice(0, -3));
saved.set("freeze", Buffer.of(0));
await assert.rejects(run(), /journal-corrupt/);
assert.deepEqual(events, ["read-freeze"]);
console.log(
  "Guarded close rechecked winning signatures through the witnessed SVT1 before release.",
);
