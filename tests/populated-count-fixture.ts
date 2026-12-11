// Each count covers one marked ballot, a pair of encrypted columns and both
// synthetic guardians' opening proofs. Only public evidence crosses the pipe.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import type { SignedRow } from "../remote/format2/close.ts";
import type { Pins } from "../remote/format2/recording.ts";
import { finishSum, prepareSum } from "../remote/format2/sum.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";

function array(value: Value): readonly Value[] {
  assert(Array.isArray(value));
  return value as readonly Value[];
}

export async function populatedCountFixture(count: number): Promise<{
  pins: Pins;
  closed: Buffer;
  rows: SignedRow[];
  statements: readonly Buffer[];
  checkpoint: Buffer;
  counted: number;
}> {
  assert(count === 1 || count === 8, "expected 1 or 8 populated contests");
  const fields = parseDefinitionLines(
    execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--populated-count", String(count)],
      {
        encoding: "utf8",
        maxBuffer: 2 * 1024 * 1024,
      },
    ),
  );
  assert.equal(fields.length, 5 + 2 * count);
  const pins = {
    definition: item(fields, 0).toString("hex"),
    election: item(fields, 1).toString("hex"),
  };
  const closed = item(fields, 2);
  const checkpoint = item(fields, 3);
  const request = await prepareSum(pins, closed);
  assert.equal(request.counted, 1);
  assert.equal(request.contests.length, count);
  const result = await finishSum(pins, closed, item(fields, 4));
  assert.equal(result.canvassRoot, request.canvassRoot);
  assert.equal(result.counted, request.counted);
  assert.equal(result.statements.length, count);
  const rows = request.contests.map((contest, i) => {
    assert.equal(contest.id, `measure-${i + 1}`);
    assert.equal(contest.groups.length, 1);
    const group = item(contest.groups, 0);
    assert.equal(group.ballots, 1);
    assert.equal(group.columns.length, 2);
    const statement = decode({ depth: 16, size: 1 << 20 }, item(result.statements, i));
    assert(statement.ok);
    const statementFields = array(statement.value);
    const [id, kind] = statementFields;
    const groups = array(item(statementFields, 2));
    assert.equal(id, contest.id);
    assert.equal(kind, "sum");
    assert.equal(groups.length, 1);
    const opened = array(item(groups, 0));
    const [cells, ballots, totals] = opened;
    const shares = array(item(opened, 3));
    assert.deepEqual(cells, [["ward", "voter"]]);
    assert.equal(ballots, 1n);
    assert.deepEqual(totals, i % 2 === 0 ? [1n, 0n] : [0n, 1n]);
    assert.deepEqual(
      shares.map((share) => item(array(share), 0)),
      [1n, 2n],
    );
    return { entry: item(fields, 5 + 2 * i), body: item(fields, 6 + 2 * i) };
  });
  return { pins, closed, rows, statements: result.statements, checkpoint, counted: result.counted };
}
