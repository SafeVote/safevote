// Independently signed copies of one synthetic election. The native recorder
// admits each ballot. The ordinary tally producer closes each branch.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rehearse, type Operators } from "../remote/format2/operator.ts";
import {
  checkRecording,
  frame,
  operationReport,
  propose,
  verifyHead,
  type Pins,
} from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";

interface Signed {
  entry: Uint8Array;
  body: Uint8Array;
  id: Uint8Array;
}
interface Voter {
  original: Signed;
  renewed: Signed;
  credential: Uint8Array;
  part: Uint8Array;
}

// Called inside the generator, while its ephemeral authority keys are live.
export async function buildDisputeBranches(
  pins: Pins,
  opening: Buffer,
  ops: Operators,
  first: Voter,
  other: Voter,
  pendingOnly = false,
): Promise<Uint8Array[]> {
  for (const voter of [first, other]) {
    assert.deepEqual(voter.renewed.id, voter.original.id);
    assert.notDeepEqual(voter.renewed.body, voter.original.body);
    assert.notDeepEqual(voter.renewed.entry, voter.original.entry);
  }

  function packet(voter: Voter, signed: Signed) {
    return Buffer.concat([
      Buffer.from("SVB1"),
      frame(signed.entry),
      frame(signed.body),
      frame(voter.credential),
      Buffer.from([0, 0, 0, 1]),
      frame(voter.part),
    ]);
  }
  async function cast(prior: Buffer, voter: Voter, signed: Signed, position: number) {
    const submission = packet(voter, signed);
    const proposal = await propose(pins, prior, submission);
    const receipt = await checkRecording(
      pins,
      prior,
      submission,
      Buffer.from(await ops.witness(proposal.checkpoint)),
    );
    assert.equal(receipt.position, position);
    assert.equal(receipt.revision, 1);
    assert.equal(receipt.tracker, Buffer.from(signed.id).toString("hex"));
    return receipt.history;
  }
  // Positions 0..6 are the common ceremony and lock. Each voter casts once.
  const one = await cast(opening, first, first.original, 7);
  const two = await cast(one, other, other.original, 8);
  const forkFirst = await cast(opening, first, first.renewed, 7);
  const forkBefore = await cast(forkFirst, other, other.original, 8);
  const forkAfter = await cast(one, other, other.renewed, 8);
  if (pendingOnly) {
    const otherFirst = await cast(opening, other, other.original, 7);
    const later = await cast(otherFirst, first, first.original, 8);
    return [
      Buffer.from(pins.definition, "hex"),
      Buffer.from(pins.election, "hex"),
      first.original.id,
      other.original.id,
      packet(first, first.original),
      packet(other, other.original),
      opening,
      one,
      two,
      forkFirst,
      forkBefore,
      forkAfter,
      otherFirst,
      later,
    ];
  }
  async function finish(history: Buffer) {
    const { tally } = await rehearse(pins, history, ops);
    const result = await operationReport(pins, await verifyHead(pins, history), tally);
    return { tally, result };
  }
  const empty = await finish(opening);
  const short = await finish(one);
  const full = await finish(two);
  const fork = await finish(forkBefore);
  assert.deepEqual(full.result, { counted: 2, totals: [2, 0] });
  assert.deepEqual(fork.result, full.result);
  assert.notDeepEqual(fork.tally, full.tally);
  return [
    Buffer.from(pins.definition, "hex"),
    Buffer.from(pins.election, "hex"),
    first.original.id,
    other.original.id,
    one,
    two,
    forkBefore,
    forkAfter,
    empty.tally,
    short.tally,
    full.tally,
    fork.tally,
  ];
}

interface BranchCase {
  label: string;
  admission: Buffer;
  final: Buffer;
  position: number;
  tracker: Buffer;
  revision: number;
  history: "consistent" | "divergent" | "extends-past-close";
  ballot: "counted" | "outside-close" | "slot-conflict";
  firstDifference: number | null;
}

export async function disputeBranches(): Promise<{
  pins: Pins;
  cases: BranchCase[];
  pair: {
    position: number;
    revision: number;
    tracker: Buffer;
    admission: Buffer;
    matching: Buffer;
    fork: Buffer;
  };
}> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["tests/generate-views.ts", "--dispute-branches"],
    {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  const fields = parseDefinitionLines(stdout);
  assert.equal(fields.length, 12);
  const get = (index: number) => item(fields, index);
  const pins = { definition: get(0).toString("hex"), election: get(1).toString("hex") };
  const first = get(2),
    other = get(3),
    one = get(4),
    two = get(5),
    forkBefore = get(6),
    forkAfter = get(7);
  const empty = get(8),
    short = get(9),
    full = get(10),
    fork = get(11);
  function sample(
    label: string,
    admission: Buffer,
    final: Buffer,
    position: 7 | 8,
    history: BranchCase["history"],
    ballot: BranchCase["ballot"],
    firstDifference: number | null,
  ): BranchCase {
    return {
      label,
      admission,
      final,
      position,
      tracker: position === 7 ? first : other,
      revision: 1,
      history,
      ballot,
      firstDifference,
    };
  }
  return {
    pins,
    pair: { position: 7, revision: 1, tracker: first, admission: two, matching: full, fork },
    cases: [
      sample("shorter matching admission", one, full, 7, "consistent", "counted", null),
      sample("equal voting prefix", two, full, 8, "consistent", "counted", null),
      sample(
        "longer admission with selected position inside close",
        two,
        short,
        7,
        "extends-past-close",
        "counted",
        8,
      ),
      sample("selected position at close", two, short, 8, "extends-past-close", "outside-close", 8),
      sample(
        "selected position past close",
        two,
        empty,
        8,
        "extends-past-close",
        "outside-close",
        7,
      ),
      sample(
        "fork at selected position with same tracker and totals",
        two,
        fork,
        7,
        "divergent",
        "slot-conflict",
        7,
      ),
      sample(
        "fork before identical counted ballot",
        forkBefore,
        full,
        8,
        "divergent",
        "counted",
        7,
      ),
      sample("fork after identical counted ballot", forkAfter, full, 7, "divergent", "counted", 8),
      sample(
        "earlier fork and position outside close",
        forkBefore,
        short,
        8,
        "divergent",
        "outside-close",
        7,
      ),
    ],
  };
}
