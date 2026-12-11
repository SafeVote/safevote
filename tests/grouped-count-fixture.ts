// Fresh views of the ordinary signed tally and district scenarios. Both start
// with three submissions. The earlier West credential is voided at position 8.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { checkCount } from "../remote/format2/close.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, parse } from "./helpers.ts";
import type { populatedCountFixture } from "./populated-count-fixture.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { readNote } from "./reference/log.ts";
import { frameElection } from "./tally-fixture.ts";

const limits = { depth: 16, size: 16 * 1024 * 1024 };
function list(bytes: Buffer): readonly Value[] {
  const decoded = decode(limits, bytes);
  assert(decoded.ok && Array.isArray(decoded.value));
  return decoded.value as readonly Value[];
}

function group(unit: string, ballots: number, totals: number[]) {
  return { cells: [{ unit, category: "voter" }], ballots, totals };
}

export async function groupedCountFixture(
  scenario: "tally" | "districts",
): Promise<Awaited<ReturnType<typeof populatedCountFixture>> & { groupBallots: number[][] }> {
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--" + scenario], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }),
  );
  const districts = scenario === "districts";
  assert.equal(fields.length, districts ? 75 : 143);
  const raw = (index: number) => item(fields, index);
  const pins = { definition: raw(1).toString("hex"), election: raw(2).toString("hex") };
  const election = districts
    ? { canvass: 37, end: [38, 40], bodies: [39, 41], first: [42], second: [43] }
    : { canvass: 95, end: [38, 96], bodies: [43, 97] };
  const closed = frameElection(raw, { ...election, checkpoint: election.canvass, counts: [] });
  const note = districts ? 58 : 102;
  const entries = districts ? [44, 46] : [103];
  const rows = entries.map((i) => ({ entry: raw(i), body: raw(i + 1) }));
  const final = frameElection(raw, {
    ...election,
    checkpoint: note,
    counts: entries.flatMap((i) => [i, i + 1]),
  });
  assert.deepEqual(await checkCount(pins, closed, raw(note), rows), final);
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-disposition", "test", pins.definition, pins.election],
    final,
    1024 * 1024,
  );
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stdout.toString());
  const report = fieldsOf(parse(result.stdout.toString()));
  assert.equal(report["counted"], 2);
  // Get all three trackers from the signed entries before reading their
  // disposition. Only the Annex/East ballot and the new West ballot win.
  const expected = [7, 9, 10].map((position) => {
    const tracker = item(list(raw(9 + position)), 3);
    assert(tracker instanceof Uint8Array);
    return {
      position,
      tracker: Buffer.from(tracker).toString("hex"),
      revision: position === 10 ? 2 : 1,
      counted: position !== 7,
    };
  });
  assert.deepEqual(report["ballots"], expected);
  const contests = districts
    ? [
        { id: "city", unknown: [], groups: [group("ward", 1, [0, 1]), group("annex", 1, [1, 0])] },
        { id: "library", unknown: [], groups: [group("ward", 1, [1, 0])] },
      ]
    : [{ id: "city", unknown: [], groups: [group("ward", 2, [1, 1])] }];
  assert.deepEqual(report["contests"], contests);
  // Preserve the predecessor fingerprints when removing the signatures.
  const statements = rows.map(({ body }) => {
    const unsigned = encode(limits, list(body).slice(0, -1));
    assert(unsigned.ok);
    return Buffer.from(unsigned.bytes);
  });
  return {
    pins,
    closed,
    rows,
    statements,
    counted: 2,
    checkpoint: Buffer.from(readNote(raw(note)).text),
    groupBallots: contests.map(({ groups }) => groups.map(({ ballots }) => ballots)),
  };
}
