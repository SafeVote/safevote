// Generate a fresh zero-turnout election for count verification benchmarks.
// Each signed row corresponds to a distinct contest in the original close.
import assert from "node:assert/strict";
import { proposeCount, type SignedRow } from "../remote/format2/close.ts";
import { closeElection } from "../remote/format2/operator.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { finishSum, prepareSum } from "../remote/format2/sum.ts";
import { emptyContestFixture } from "./two-contest-fixture.ts";

export async function manyContestFixture(count: number): Promise<{
  pins: Pins;
  closed: Buffer;
  rows: SignedRow[];
  statements: readonly Buffer[];
  checkpoint: Buffer;
}> {
  const { pins, history, operators, guardians } = await emptyContestFixture(count);
  const closed = await closeElection(pins, history, operators);
  const request = await prepareSum(pins, closed);
  const { statements } = await finishSum(pins, closed, await guardians(request));
  assert.equal(statements.length, count);
  const rows: SignedRow[] = [];
  for (const statement of statements) rows.push(await operators.count(statement));
  const checkpoint = await proposeCount(pins, closed, rows);
  return { pins, closed, rows, statements, checkpoint };
}
