// Native replay of the retained ordinary counts. --emit SELECTOR writes one verified SVT1.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { frameElection, tallyFixture } from "./tally-fixture.ts";

const manifest = fieldsOf(parse(readFileSync("tests/fixtures/wire-tallies.json", "utf8")));
const source = "tests/fixtures/tally.txt";
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function replayTallies(args: string[] = []): ReadonlyMap<number, string> {
  const replies = new Map<number, string>();
  const fixture = tallyFixture();
  const bytes = readFileSync(source);
  assert.equal(manifest["source"], source);
  assert.equal(manifest["sourceSha256"], hash(bytes));
  assert.equal(manifest["definitionPin"], fixture.pin);
  assert.equal(manifest["electionCode"], fixture.election);
  assert.deepEqual(manifest["command"], ["verify-tally", "test"]);
  const fields = bytes.toString("utf8").trim().split(/\r?\n/);
  const packets = new Map(fixture.cases);
  packets.set(
    95,
    frameElection((i) => Buffer.from(item(fields, i), "base64"), {
      canvass: 95,
      checkpoint: 95,
      end: [38, 96],
      bodies: [43, 97],
      counts: [],
    }),
  );
  const cases = itemsOf(manifest["cases"]).map(fieldsOf);
  const selectors = cases.map((c) => textOf(c["selector"]));
  assert.equal(new Set(selectors).size, selectors.length);
  const checkpoints = cases.map((c) => c["checkpointField"]);
  assert.equal(checkpoints.length, packets.size);
  assert.deepEqual(new Set(checkpoints), new Set(packets.keys()), "missing or duplicate record");
  assert(
    args.length === 0 ||
      (args.length === 2 && args[0] === "--emit" && selectors.includes(args[1] ?? "")),
    "Usage: node tests/test_wire_tallies.ts [--emit SELECTOR]",
  );
  for (const c of cases) {
    const label = textOf(c["selector"]);
    if (args.length && args[1] !== label) continue;
    const checkpoint = c["checkpointField"];
    assert(typeof checkpoint === "number");
    const packet = packets.get(checkpoint);
    assert(packet);
    assert.equal(packet.length, c["bytes"], label);
    assert.equal(hash(packet), c["sha256"], label);
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-tally", "test", fixture.pin, fixture.election],
      packet,
    );
    if (result.error) throw result.error;
    assert.equal(result.stderr.length, 0, result.stderr.toString());
    const accepted = checkpoint === 102 || checkpoint === 140;
    if (accepted) {
      assert.equal(result.status, 0, result.stdout.toString());
      assert.deepEqual(parse(result.stdout.toString()), fieldsOf(c["report"]), label);
    } else {
      assert.equal(result.status, 1, label);
      assert.equal(result.stdout.toString(), `refuse ${textOf(c["refusal"])}\n`, label);
    }
    replies.set(checkpoint, result.stdout.toString().trimEnd());
    if (args.length) process.stdout.write(packet);
    else console.log(`${label}: ${accepted ? "accepted" : textOf(c["refusal"])}`);
  }
  return replies;
}

if (import.meta.main) replayTallies(process.argv.slice(2));
