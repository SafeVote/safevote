// One signed n-of-m ballot selects the first and third of three options.
// The signed control moves the third vote to the second column.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";
import { tallyLog } from "./results-export-fixture.ts";
import type { WireCase } from "./wire-case.ts";

function fixture(fresh: boolean) {
  const text = fresh
    ? execFileSync(
        process.execPath,
        ["tests/generate-views.ts", "--rule-combination", "4", "--vote-for-two"],
        {
          encoding: "utf8",
          maxBuffer: 4 << 20,
        },
      )
    : gunzipSync(
        readFileSync(new URL("./fixtures/vote-for-two.txt.gz", import.meta.url)),
      ).toString();
  const fields = parseDefinitionLines(text);
  assert.equal(fields.length, 7);
  const [opening, record, pin, code, changed, header, part] = fields;
  assert(opening && record && pin && code && changed && header && part);
  return { opening, record, pin, code, changed, header, part };
}

function cases(f: ReturnType<typeof fixture>): WireCase[] {
  const args = ["verify-tally", "test", f.pin.toString("hex"), f.code.toString("hex")];
  return [
    { id: "vote-for-two-counted", args, input: f.record },
    { id: "vote-for-two-changed-total", args, input: f.changed, refusal: "tally.combine" },
  ];
}

export function voteForTwoCases(): WireCase[] {
  return cases(fixture(false));
}

function array(raw: Buffer) {
  const result = decode({ depth: 16, size: raw.length }, raw);
  assert(result.ok);
  return itemsOf(result.value);
}

function verify(c: WireCase) {
  const r = runPublicVerifier(".lake/build/bin/safevote", c.args, c.input);
  assert.ifError(r.error);
  assert.equal(r.stderr.length, 0);
  assert.equal(r.status, c.refusal ? 1 : 0, r.stdout.toString());
  if (c.refusal) assert.equal(r.stdout.toString(), "refuse " + c.refusal + "\n");
  return r.stdout.toString();
}

if (import.meta.main) {
  const flags = process.argv.slice(2);
  assert(flags.length === 0 || (flags.length === 1 && flags[0] === "--fresh"));
  const f = fixture(flags.length === 1);
  const [good, bad] = cases(f);
  assert(good && bad);
  verify({ ...good, args: ["verify-definition", ...good.args.slice(1)], input: f.opening });
  const locked = f.opening.subarray(24, 24 + f.opening.readUInt32BE(20));
  assert.deepEqual(Buffer.from(sha256(locked)), f.pin);
  const contest = itemsOf(item(itemsOf(array(locked)[8]), 0));
  assert.deepEqual(contest.slice(4, 7), ["n-of-m", 2n, 0n]);
  assert.deepEqual(
    itemsOf(contest[9]).map((option) => itemsOf(option)[0]),
    ["choice-1", "choice-2", "choice-3"],
  );

  const result = fieldsOf(parse(verify(good)));
  assert.equal(result["counted"], 1);
  assert.deepEqual(result["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [{ cells: [{ category: "voter", unit: "ward" }], ballots: 1, totals: [1, 0, 1] }],
    },
  ]);
  const original = tallyLog(f.record);
  const wrong = tallyLog(f.changed);
  assert.equal(original.entries.length, 11);
  assert.equal(result["root"], Buffer.from(original.checkpoint.root).toString("hex"));
  assert.equal(result["size"], original.entries.length);
  assert.deepEqual(original.ballotHeaders, [f.header]);
  assert.deepEqual(array(f.header)[5], [["city", sha256(f.part)]]);
  const part = array(f.part);
  assert.equal(itemsOf(part[1]).length, 3);
  assert.deepEqual(
    itemsOf(part[2]).map((proof) => itemsOf(proof).length),
    [2, 2, 2],
  );
  const [limit] = itemsOf(part[3]);
  assert.equal(itemsOf(limit).length, 3);
  assert.deepEqual(original.entries.slice(0, -1), wrong.entries.slice(0, -1));
  assert.deepEqual(original.ballotHeaders, wrong.ballotHeaders);
  assert.notDeepEqual(original.checkpoint.root, wrong.checkpoint.root);
  const goodGroup = itemsOf(item(itemsOf(array(item(original.countBodies, 0))[2]), 0));
  const badGroup = itemsOf(item(itemsOf(array(item(wrong.countBodies, 0))[2]), 0));
  assert.deepEqual(goodGroup[2], [1n, 0n, 1n]);
  assert.deepEqual(badGroup, goodGroup.with(2, [1n, 1n, 0n]));
  verify(bad);
  console.log(
    "Verified a signed three-option election: one vote-for-two ballot counted [1,0,1]; the re-signed [1,1,0] tally failed with tally.combine.",
  );
}
