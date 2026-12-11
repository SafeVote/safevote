// Recount ballots marking every option and ballots marking none under a signed limit of two.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { ruleCombinations } from "./registry-combinations.ts";

function checkElection(index: number, wrongLimit: boolean) {
  const profile = item(ruleCombinations, index);
  const [definition, election, pin, code] = parseDefinitionLines(
    execFileSync(
      process.execPath,
      [
        "tests/generate-views.ts",
        "--rule-combination",
        String(index),
        wrongLimit ? "--wrong-mark-limit" : "--two-marks",
      ],
      { encoding: "utf8", maxBuffer: 4 << 20 },
    ),
  );
  assert(definition && election && pin && code);
  const pins = [pin.toString("hex"), code.toString("hex")];
  function check(command: string, packet: Buffer, status: number) {
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", ...pins],
      packet,
    );
    if (result.error) throw result.error;
    assert.equal(result.status, status, result.stdout.toString() + result.stderr.toString());
    return result.stdout.toString().trimEnd();
  }
  const definitionReport = fieldsOf(parse(check("verify-definition", definition, 0)));
  assert.deepEqual(itemsOf(itemsOf(definitionReport["rules"])[19]).slice(0, 5), [
    "contest",
    "city",
    profile.variation,
    wrongLimit ? "1" : "2",
    profile.kind === "measure" ? "0" : "1",
  ]);
  if (wrongLimit) {
    assert.equal(check("verify-disposition", election, 1), "refuse ballot.shape");
    return;
  }
  const report = fieldsOf(parse(check("verify-disposition", election, 0)));
  const auto = profile.acceptance === "auto";
  const revoted = profile.replacement !== "none";
  const counted = Number(auto) + 1;
  const markedBoth = Number(auto) + Number(revoted);
  assert.equal(report["counted"], counted);
  assert.deepEqual(report["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [
        {
          cells: [{ unit: "ward", category: "voter" }],
          ballots: counted,
          totals: [markedBoth, markedBoth],
        },
      ],
    },
  ]);
}
for (const kind of ["candidate", "measure"]) {
  for (const [i, replacement] of ["none", "last-counts", "reissue"].entries()) {
    for (const [j, acceptance] of ["auto", "reviewed"].entries()) {
      const variation = item(["approval", "plurality", "n-of-m"], (i + j) % 3);
      const index = ruleCombinations.findIndex(
        (p) =>
          p.kind === kind &&
          p.replacement === replacement &&
          p.acceptance === acceptance &&
          p.variation === variation &&
          p.credentials.length === 1 &&
          p.credentials[0] === "voter-hybrid",
      );
      assert(index >= 0);
      checkElection(index, false);
      if (i === 0 && j === 0) checkElection(index, true);
    }
  }
}
console.log("Verified 12 signed two-mark elections and two mismatched ballot proof shapes.");
