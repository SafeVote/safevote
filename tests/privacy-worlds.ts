// Synthetic ordinary records with a common witnessed prefix and two possible returns.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rehearse, rehearseElection, type Operators } from "../remote/format2/operator.ts";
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

interface Ballot {
  id: Uint8Array;
  entry: Uint8Array;
  body: Uint8Array;
  part: Uint8Array;
  credential: Uint8Array;
}
interface Voter {
  handle: Uint8Array;
  first: Ballot;
  second: Ballot;
}

// The generator keeps the private fixture keys. Only signed public evidence
// and the two handles already known to the synthetic issuer leave its process.
export async function buildPrivacyWorlds(
  pins: Pins,
  opening: Buffer,
  ops: Operators,
  target: Voter,
  other: Voter,
  withdrawBoth: (tally: Buffer, ballots: Ballot[]) => Promise<Buffer>,
): Promise<Uint8Array[]> {
  async function cast(prior: Buffer, ballot: Ballot, position: number, revision: number) {
    const submission = Buffer.concat([
      Buffer.from("SVB1"),
      frame(ballot.entry),
      frame(ballot.body),
      frame(ballot.credential),
      Buffer.from([0, 0, 0, 1]),
      frame(ballot.part),
    ]);
    const proposal = await propose(pins, prior, submission);
    const note = await ops.witness(proposal.checkpoint);
    const receipt = await checkRecording(pins, prior, submission, Buffer.from(note));
    assert.equal(receipt.position, position);
    assert.equal(receipt.revision, revision);
    assert.equal(receipt.tracker, Buffer.from(ballot.id).toString("hex"));
    return receipt;
  }
  assert.notDeepEqual(target.handle, other.handle);
  const first = await cast(opening, target.first, 7, 1);
  const second = await cast(first.history, other.first, 8, 1);
  async function finish(returning: Voter) {
    assert.deepEqual(returning.first.credential, returning.second.credential);
    const { history } = await cast(second.history, returning.second, 9, 2);
    const { tally } = await rehearse(pins, history, ops);
    const head = await verifyHead(pins, history);
    assert.deepEqual(await operationReport(pins, head, tally), {
      counted: 2,
      totals: [1, 1],
    });
    const closed = await withdrawBoth(tally, [target.first, other.first, returning.second]);
    const withdrawn = await rehearseElection(pins, closed, ops);
    assert.deepEqual(await operationReport(pins, head, withdrawn), { counted: 0, totals: [0, 0] });
    return { tally, withdrawn };
  }
  const a = await finish(target);
  const b = await finish(other);
  return [
    Buffer.from(pins.definition, "hex"),
    Buffer.from(pins.election, "hex"),
    Buffer.from(first.tracker, "hex"),
    Buffer.from(second.tracker, "hex"),
    target.handle,
    other.handle,
    second.history,
    a.tally,
    b.tally,
    a.withdrawn,
    b.withdrawn,
  ];
}

export async function privacyWorlds(): Promise<{
  pins: Pins;
  receipt: { pin: string; code: string; tracker: string; revision: 1 };
  otherTracker: string;
  targetHandle: string;
  otherHandle: string;
  common: Buffer;
  targetReturns: Buffer;
  otherReturns: Buffer;
  targetVoid: Buffer;
  otherVoid: Buffer;
}> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["tests/generate-views.ts", "--privacy-worlds"],
    {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  const fields = parseDefinitionLines(stdout);
  assert.equal(fields.length, 11);
  const hex = (i: number) => item(fields, i).toString("hex");
  const pins = { definition: hex(0), election: hex(1) };
  return {
    pins,
    receipt: { pin: pins.definition, code: pins.election, tracker: hex(2), revision: 1 },
    otherTracker: hex(3),
    targetHandle: hex(4),
    otherHandle: hex(5),
    common: item(fields, 6),
    targetReturns: item(fields, 7),
    otherReturns: item(fields, 8),
    targetVoid: item(fields, 9),
    otherVoid: item(fields, 10),
  };
}
