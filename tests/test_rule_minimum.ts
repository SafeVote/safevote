// Two fresh signed count layouts for the same West replacement and East ballot.
// All four variants retain both verified closes and a matching final checkpoint.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { districtContestTotals } from "./districts-fixture.ts";
import { fieldsOf, item, parse } from "./helpers.ts";

for (const minimum of [1, 2, 3]) {
  const [pin, code, ...packets] = parseDefinitionLines(
    execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--group-minimum", String(minimum)],
      {
        encoding: "utf8",
        maxBuffer: 8 << 20,
      },
    ),
  );
  assert(pin && code && packets.length === 4);
  const check = (index: number, refusal?: string) => {
    const reply = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-tally", "test", pin.toString("hex"), code.toString("hex")],
      item(packets, index),
    );
    if (reply.error) throw reply.error;
    const answer = reply.stdout.toString().trimEnd();
    assert.equal(reply.status, refusal ? 1 : 0, answer);
    if (refusal) {
      assert.equal(answer, "refuse " + refusal);
      return undefined;
    }
    const report = fieldsOf(parse(answer));
    assert.equal(report["counted"], 2);
    return report["contests"];
  };
  const split = districtContestTotals("city-first");
  if (minimum === 1) assert.deepEqual(check(0), split);
  else check(0, "tally.group");
  assert.deepEqual(check(1), [
    {
      id: "city",
      unknown: [],
      groups: [
        {
          cells: [
            { unit: "ward", category: "voter" },
            { unit: "annex", category: "voter" },
          ],
          ballots: 2,
          totals: [1, 1],
        },
      ],
    },
    item(split, 1),
  ]);
  check(2, "tally.quorum");
  check(3, "tally.combine");
}
console.log(
  "Verified split and merged signed count rows at group minima 1, 2 and 3, including guardian and total refusals.",
);
