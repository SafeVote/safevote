// Each supplied SVA1 is signed through its last (skippable) affidavit entry.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { ruleCombinations } from "./registry-combinations.ts";

function framed(fields: Buffer[]) {
  return Buffer.concat(
    fields.flatMap((value) => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(value.length);
      return [size, value];
    }),
  );
}
function exercise(type: string, replacement: string) {
  const index = ruleCombinations.findIndex(
    (p) =>
      p.kind === "measure" &&
      p.variation === "plurality" &&
      p.acceptance === "auto" &&
      p.replacement === replacement &&
      p.credentials.length === 1 &&
      p.credentials[0] === type,
  );
  assert(index >= 0);
  const bytes = parseDefinitionLines(
    execFileSync(
      process.execPath,
      ["tests/generate-views.ts", "--rule-combination", String(index), "--affidavit"],
      { encoding: "utf8", maxBuffer: 16 << 20 },
    ),
  );
  assert.equal(bytes.length, 28);
  const [pin, code, tracker, commitment] = bytes.slice(0, 4).map((b) => b.toString("hex"));
  assert(pin && code && tracker && commitment);
  const pins = [pin, code];
  const cases = Array.from({ length: 8 }, (_, i) => bytes.slice(4 + 3 * i, 7 + 3 * i));
  function check(fields: Buffer[], refusal?: string) {
    const r = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-affidavit", "test", ...pins],
      framed(fields),
    );
    if (r.error) throw r.error;
    const answer = r.stdout.toString().trimEnd();
    assert.equal(r.status, refusal ? 1 : 0, answer + " " + r.stderr.toString());
    if (refusal) assert.equal(answer, "refuse " + refusal);
    else assert.deepEqual(JSON.parse(answer), { tracker, commitment, time: "15" });
  }
  const authentic = item(cases, 0);
  if (replacement === "reissue") {
    // The row was signed by the ballot's old key. Its owner now has a different credential.
    check(authentic, "class.unsupported");
    return;
  }
  check(authentic);
  for (const [i, refusal] of [
    "row.signature",
    "row.signature",
    "row.signature",
    "row.public",
    "ballot.handle",
    "log.inclusion",
    "row.signature",
  ].entries()) {
    check(item(cases, i + 1), refusal);
  }
  check(authentic.with(1, item(item(cases, 1), 1)), "row.body-digest");
  check(authentic.with(2, Buffer.alloc(16)), "row.body-digest");
}
for (const type of ["voter-hybrid", "voter-hybrid-prf"]) exercise(type, "none");
exercise("voter-hybrid", "reissue");
console.log(
  "Verified witnessed affidavit commitments for both hybrid credentials and refused altered, foreign and ambiguous attachments.",
);
