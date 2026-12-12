// Replay complete public SVT1 records, including the witnessed final checkpoint.
// To inspect a packet independently, use --emit 'copied group proof' > case.svt1.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { districtsFixture } from "./districts-fixture.ts";
import { fieldsOf, itemsOf, parse, textOf } from "./helpers.ts";

const manifest = fieldsOf(parse(readFileSync("tests/fixtures/wire-districts.json", "utf8")));
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const source = "tests/fixtures/districts.txt";
assert.equal(manifest["source"], source);
assert.equal(sha256(readFileSync(source)), manifest["sourceSha256"]);
const fixture = districtsFixture();
assert.equal(fixture.pin, manifest["definitionPin"]);
assert.equal(fixture.election, manifest["electionCode"]);
assert.deepEqual(manifest["command"], ["verify-tally", "test"]);

const inputs = new Map<string, { packet: Buffer; refusal?: string }>([
  ["city-first", { packet: fixture.valid }],
  ...fixture.refusals.map(([label, packet, refusal]) => [label, { packet, refusal }] as const),
]);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
const selectors = cases.map((c) => textOf(c["selector"]));
assert.equal(inputs.size, 5);
assert.deepEqual(selectors.toSorted(), [...inputs.keys()].toSorted(), "missing or duplicate case");
export function replayDistricts(args: string[] = []): unknown {
  let accepted: unknown;
  assert(
    args.length === 0 ||
      (args.length === 2 && args[0] === "--emit" && selectors.includes(args[1] ?? "")),
    "Usage: node tests/test_wire_districts.ts [--emit SELECTOR]",
  );
  for (const entry of cases) {
    const selector = textOf(entry["selector"]);
    if (args.length && selector !== args[1]) continue;
    const input = inputs.get(selector);
    assert(input);
    assert.equal(input.packet.subarray(0, 4).toString("ascii"), "SVT1");
    assert.equal(input.packet.length, entry["bytes"], selector);
    assert.equal(sha256(input.packet), entry["sha256"], selector);
    if (args.length) {
      process.stdout.write(input.packet);
      continue;
    }
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-tally", "test", fixture.pin, fixture.election],
      input.packet,
      1 << 20,
    );
    if (result.error) throw result.error;
    assert.equal(result.stderr.length, 0, result.stderr.toString());
    if (input.refusal) {
      assert.equal(entry["refusal"], input.refusal, selector);
      assert.equal(result.status, 1, selector);
      assert.equal(result.stdout.toString(), `refuse ${input.refusal}\n`, selector);
    } else {
      assert.equal(result.status, 0, result.stdout.toString());
      accepted = parse(result.stdout.toString());
      assert.deepEqual(accepted, entry["report"], selector);
    }
    console.log(`${selector}: ${input.refusal ?? "accepted"}`);
  }
  return accepted;
}

if (import.meta.main) replayDistricts(process.argv.slice(2));
