// Frozen chapter 8 cases. The fallback ruling and every ballot have real
// signatures under the same witnessed election the public verifier checks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { tallyLog } from "./results-export-fixture.ts";

function entry(raw: Uint8Array) {
  const decoded = decode({ depth: 16, size: 1 << 16 }, raw);
  assert(decoded.ok);
  return itemsOf(decoded.value);
}
for (const [index, expectedHash] of [
  ["0", "693ee5d921613676ba7afdc9315b43849daa5ceba376cd89c5e4ec46cbb32120"],
  ["24", "4cf02b18efc8a414981235f140e48826f7b91453565a5eeaacb9ad1ea69f3550"],
]) {
  assert(index && expectedHash);
  const single = index === "0";
  const source = execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--fixed-vectors", "--rule-combination", index, "--chapter-eight"],
    { maxBuffer: 3 << 20 },
  );
  assert.equal(hash("sha256", source), expectedHash);
  const fields = parseDefinitionLines(source.toString("utf8"));
  assert.equal(fields.length, single ? 6 : 4);
  const [definition, tally, pin, code] = fields;
  assert(definition && tally && pin && code);
  const args = ["test", pin.toString("hex"), code.toString("hex")];
  function verify(op: string, packet: Buffer, refusal?: string) {
    const r = runPublicVerifier(".lake/build/bin/safevote", [op, ...args], packet);
    assert.ifError(r.error);
    assert.equal(r.stderr.length, 0, r.stderr.toString());
    assert.equal(r.status, refusal ? 1 : 0, op + " " + r.stdout.toString());
    if (refusal) {
      assert.equal(r.stdout.toString(), "refuse " + refusal + "\n");
      return {};
    }
    return fieldsOf(parse(r.stdout.toString()));
  }
  const rules = itemsOf(verify("verify-definition", definition)["rules"]);
  assert.deepEqual(rules[7], ["replacement", single ? "none" : "last-counts"]);
  assert.deepEqual(rules[9], ["acceptance", "auto"]);
  const result = verify("verify-disposition", tally);
  const listed = itemsOf(result["ballots"]).map(fieldsOf);
  const positions = listed.map((b) => [b["position"], b["revision"], b["counted"]]);
  const expected = [
    [7, 1, true],
    [8, 1, true],
  ];
  if (!single) expected.push([9, 2, false]);
  assert.deepEqual(positions, expected);
  assert.equal(result["counted"], 2);
  assert.deepEqual(result["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: 2, totals: [1, 1] }],
    },
  ]);
  const { entries } = tallyLog(tally);
  const original = entry(item(entries, 8));
  const first = itemsOf(original[5]);
  assert.equal(first[3], 1n);
  const later = single
    ? entry(item(fields, 5).subarray(8, 8 + item(fields, 5).readUInt32BE(4)))
    : entry(item(entries, 9));
  assert.equal(original[0], "ballot-header");
  assert.equal(later[0], "ballot-header");
  assert.deepEqual(itemsOf(later[5]), [...first.slice(0, 3), 2n]);
  assert.notDeepEqual(later[3], original[3]);
  if (single) {
    const history = item(fields, 4);
    assert.equal(verify("verify-admissions", history)["size"], 9);
    verify(
      "check-submission",
      Buffer.concat([frame(history), item(fields, 5)]),
      "ballot.replacement",
    );
  } else {
    const ruling = entry(item(entries, 11));
    assert.equal(ruling[0], "decision");
    assert.deepEqual(ruling[5], [first[0], [later[3]], "rejected"]);
  }
}
console.log(
  "Signed chapter 8 elections restored revision 1 after rejection and refused revision 2 under none.",
);
