// Test elections only. The caller freezes intake and retains that snapshot.
// Lean prepares the statements and validates every signed prefix before we
// request its checkpoint. No stage persists keys or publishes a result.
import { ordinaryClose, openClose, checkCount, proposeCount, type SignedRow } from "./close.ts";
import { matchSignedRow, type Pins } from "./recording.ts";
import { finishSum, prepareSum, rehearseSum, type SumRequest, type SumResult } from "./sum.ts";

type Reply<T> = T | Promise<T>;
type Sign = (statement: Buffer) => Reply<SignedRow>;
export interface Operators {
  readonly voting: Sign;
  readonly canvass: Sign;
  readonly count: Sign;
  readonly witness: (checkpoint: Buffer) => Reply<Uint8Array>;
}
export type Guardians = (request: SumRequest) => Reply<Uint8Array>;
export interface Outcome {
  readonly closed: Buffer;
  readonly tally: Buffer;
}
type Counting = Pick<Operators, "count" | "witness">;
const packet = 16 * 1024 * 1024;
const header = 1024 * 1024;

function copy(input: Uint8Array, max = packet): Buffer {
  if (!(input instanceof Uint8Array) || !input.length || input.length > max)
    throw Error("limits.exceeded");
  const out = Buffer.alloc(input.length);
  out.set(input);
  return out;
}

// Preserve the statement across the callback, and the returned signed row
// across subsequent callbacks. A different valid statement is not a match.
export async function signOperatorRow(
  pins: Pins,
  statement: Buffer,
  sign: Sign,
  remaining: number = packet,
  bodyLimit: number = packet,
): Promise<SignedRow> {
  const response = await sign(copy(statement));
  const entry = copy(response.entry, Math.min(65535, remaining - 8));
  const body = copy(response.body, Math.min(remaining - 8 - entry.length, bodyLimit));
  await matchSignedRow(pins, statement, entry, body);
  return { entry, body };
}

type Closing = Pick<Operators, "voting" | "canvass" | "witness">;

async function closeWith(
  commands: typeof ordinaryClose,
  pins: Pins,
  history: Uint8Array,
  ops: Closing,
): Promise<Buffer> {
  const trusted = { ...pins };
  const frozen = copy(history);
  const { voting, canvass, witness } = ops;
  const first = await signOperatorRow(
    trusted,
    await commands.voting(trusted, frozen),
    voting,
    packet,
    header,
  );
  const second = await signOperatorRow(
    trusted,
    await commands.canvass(trusted, frozen, first),
    canvass,
    packet,
    header,
  );
  const checkpoint = await commands.propose(trusted, frozen, first, second);
  return commands.check(
    trusted,
    frozen,
    first,
    second,
    copy(await witness(copy(checkpoint)), header),
  );
}

export function closeElection(pins: Pins, history: Uint8Array, ops: Closing): Promise<Buffer> {
  return closeWith(ordinaryClose, pins, history, ops);
}

/** Authenticate an open-profile history and produce its witnessed closed SVT1. */
export function closeOpenElection(pins: Pins, history: Uint8Array, ops: Closing): Promise<Buffer> {
  return closeWith(openClose, pins, history, ops);
}

async function signCounts(
  pins: Pins,
  closed: Buffer,
  ops: Counting,
  sum: SumResult,
): Promise<Buffer> {
  const rows: SignedRow[] = [];
  let remaining = packet;
  for (const statement of sum.statements) {
    const row = await signOperatorRow(pins, statement, ops.count, remaining);
    remaining -= 8 + row.body.length + row.entry.length;
    rows.push(row);
  }
  const checkpoint = await proposeCount(pins, closed, rows);
  return checkCount(pins, closed, copy(await ops.witness(copy(checkpoint)), header), rows);
}

export async function countElection(
  pins: Pins,
  closed: Uint8Array,
  ops: Counting,
  guardians: Guardians,
): Promise<Buffer> {
  const trusted = { ...pins };
  const frozen = copy(closed);
  const signers = { count: ops.count, witness: ops.witness };
  const request = await prepareSum(trusted, frozen);
  const { canvassRoot, counted } = request;
  const contests = request.contests.length;
  const sum = await finishSum(trusted, frozen, await guardians(request));
  if (
    sum.canvassRoot !== canvassRoot ||
    sum.counted !== counted ||
    sum.statements.length !== contests
  )
    throw Error("verifier-failure");
  return signCounts(trusted, frozen, signers, sum);
}

/** Explicitly use known synthetic guardian secrets. Never a fallback. */
export async function rehearseElection(
  pins: Pins,
  closed: Uint8Array,
  ops: Counting,
): Promise<Buffer> {
  const trusted = { ...pins };
  const frozen = copy(closed);
  const signers = { count: ops.count, witness: ops.witness };
  return signCounts(trusted, frozen, signers, await rehearseSum(trusted, frozen));
}

export async function operate(
  pins: Pins,
  history: Uint8Array,
  ops: Operators,
  guardians: Guardians,
): Promise<Outcome> {
  const trusted = { ...pins };
  const signers = { ...ops };
  const closed = await closeElection(trusted, history, signers);
  return { closed, tally: await countElection(trusted, closed, signers, guardians) };
}

export async function rehearse(pins: Pins, history: Uint8Array, ops: Operators): Promise<Outcome> {
  const trusted = { ...pins };
  const signers = { ...ops };
  const closed = await closeElection(trusted, history, signers);
  return { closed, tally: await rehearseElection(trusted, closed, signers) };
}
