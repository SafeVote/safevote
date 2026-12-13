// Cross-check sums for a test-mode open count. The guardian port supplies
// decryption shares and proofs. Lean checks them against this signed close.
import { checkOpenSumPrefix, type SignedRow } from "./close.ts";
import { signOperatorRow, type Guardians, type Operators } from "./operator.ts";
import { frame, type Pins } from "./recording.ts";
import { finishOpenSum, prepareOpenSum, rehearseOpenSum, type SumResult } from "./sum.ts";

const limit = 16 * 1024 * 1024;

async function signedOpenSums(
  pins: Pins,
  closed: Uint8Array,
  ops: Pick<Operators, "count">,
  produce: (trusted: Pins, frozen: Buffer) => Promise<SumResult>,
): Promise<readonly SignedRow[]> {
  const trusted = { ...pins };
  const { count } = ops;
  if (!(closed instanceof Uint8Array) || !closed.length || closed.length > limit)
    throw Error("limits.exceeded");
  const frozen = Buffer.alloc(closed.length);
  frozen.set(closed);
  const result = await produce(trusted, frozen);
  const rows: SignedRow[] = [];
  let remaining = limit;
  for (const statement of result.statements) {
    const row = await signOperatorRow(trusted, statement, count, remaining);
    remaining -= 8 + row.entry.length + row.body.length;
    rows.push(row);
  }
  const checked = await checkOpenSumPrefix(trusted, frozen, rows);
  const expected = Buffer.concat(result.statements.map((statement) => frame(statement)));
  if (!checked.equals(expected)) throw Error("verifier-failure");
  return rows;
}

/** Obtain shares from the supplied guardians and authenticate the resulting signed sums. */
export function produceOpenSums(
  pins: Pins,
  closed: Uint8Array,
  ops: Pick<Operators, "count">,
  guardians: Guardians,
): Promise<readonly SignedRow[]> {
  return signedOpenSums(pins, closed, ops, async (trusted, frozen) => {
    const request = await prepareOpenSum(trusted, frozen);
    const { canvassRoot, counted } = request;
    const contests = request.contests.length;
    const result = await finishOpenSum(trusted, frozen, await guardians(request));
    if (
      result.canvassRoot !== canvassRoot ||
      result.counted !== counted ||
      result.statements.length !== contests
    )
      throw Error("verifier-failure");
    return result;
  });
}

/** Compute shares from the synthetic election's public test secrets in Lean. */
export function rehearseSignedOpenSums(
  pins: Pins,
  closed: Uint8Array,
  ops: Pick<Operators, "count">,
): Promise<readonly SignedRow[]> {
  return signedOpenSums(pins, closed, ops, rehearseOpenSum);
}
