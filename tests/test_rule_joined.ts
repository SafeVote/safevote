// Frozen in docs/measurements/rule-joined/README.md before running the elections.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { ruleCombinations } from "./registry-combinations.ts";
import { tallyLog } from "./results-export-fixture.ts";

const ward = [{ unit: "ward", category: "voter" }];
const count = ruleCombinations.length;
assert.equal(count, 144);
assert.equal(new Set(ruleCombinations.map((profile) => JSON.stringify(profile))).size, count);

function expected(index: number) {
  const profile = item(ruleCombinations, index);
  const west = profile.acceptance === "auto";
  const recast = profile.replacement !== "none";
  const ballots = [
    [13, 1, west],
    [14, 1, !recast],
  ];
  if (recast) ballots.push([profile.replacement === "reissue" ? 16 : 15, 2, true]);
  const counted = Number(west) + 1;
  const totals = [Number(west) + Number(recast), Number(!recast)];
  return {
    case: index,
    ...profile,
    ballots,
    counted,
    contests: [
      { id: "city", unknown: [], groups: [{ cells: ward, ballots: counted, totals }] },
      {
        id: "library",
        unknown: [],
        groups: west ? [{ cells: ward, ballots: 1, totals: [1] }] : [],
      },
    ],
  };
}

function cbor(raw: Buffer) {
  const decoded = decode({ size: 1 << 20, depth: 16 }, raw);
  assert(decoded.ok);
  return itemsOf(decoded.value);
}

function signers(row: unknown[]) {
  return itemsOf(item(row, -1)).map((signature) => {
    const [index, bytes] = itemsOf(signature);
    assert(bytes instanceof Uint8Array && bytes.length > 0);
    return index;
  });
}

function check(index: number, review = false) {
  const canvass = review ? [0n, 1n, 2n] : [0n, 2n];
  const profile = item(ruleCombinations, index);
  const pieces = parseDefinitionLines(
    execFileSync(
      process.execPath,
      [
        "tests/generate-views.ts",
        "--rule-combination",
        String(index),
        review ? "--joined-review" : "--joined",
      ],
      { encoding: "utf8", maxBuffer: 8 << 20 },
    ),
  );
  assert.equal(pieces.length, review ? 5 : 4);
  const opening = item(pieces, 0),
    tally = item(pieces, 1);
  const pin = item(pieces, 2).toString("hex"),
    election = item(pieces, 3).toString("hex");
  function verify(command: string, input: Buffer) {
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", pin, election],
      input,
      16384,
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout.toString() + result.stderr.toString());
    return fieldsOf(parse(result.stdout.toString()));
  }
  const rules = itemsOf(verify("verify-definition", opening)["rules"]);
  assert.deepEqual(rules.slice(3, 8), [
    ["guardians", "2", "3"],
    ["witnesses", "2", "3"],
    ["canvass", review ? "3" : "2", "3"],
    ["credential-types", profile.credentials],
    ["replacement", profile.replacement],
  ]);
  assert.deepEqual(rules[9], ["acceptance", profile.acceptance]);

  const raw = opening.subarray(24, 24 + opening.readUInt32BE(20));
  assert.equal(createHash("sha256").update(raw).digest("hex"), pin);
  const definition = cbor(raw);
  assert.deepEqual(
    itemsOf(definition[8]).map((v) => {
      const race = itemsOf(v);
      return [race[0], race[1], race[5], itemsOf(race[9]).map((o) => itemsOf(o)[0])];
    }),
    [
      ["city", profile.kind, 1n, ["yes", "no"]],
      ["library", "measure", 1n, ["yes"]],
    ],
  );
  assert.equal(itemsOf(item(itemsOf(definition[8]), 0))[4], profile.variation);
  const city = ["city", ["yes", "no"]];
  assert.deepEqual(
    itemsOf(definition[9]).map((v) => {
      const style = itemsOf(v);
      return [style[0], style[1], style[4]];
    }),
    [
      ["west", ["ward"], [city, ["library", ["yes"]]]],
      ["east", ["ward"], [city]],
    ],
  );

  const report = verify("verify-disposition", tally);
  const ballots = itemsOf(report["ballots"]).map((value) => {
    const b = fieldsOf(value);
    return [b["position"], b["revision"], b["counted"]];
  });
  const log = tallyLog(tally);
  assert.deepEqual(log.noteSigners, [
    "log.example/lock",
    "witness.example/review",
    "witness.example/west",
  ]);
  assert.equal(log.ballotHeaders.length, ballots.length);
  for (const [i, rawHeader] of log.ballotHeaders.entries()) {
    const header = cbor(rawHeader);
    assert.equal(header[4], i === 0 ? "west" : "east");
    assert.deepEqual(
      itemsOf(header[5]).map((ref) => itemsOf(ref)[0]),
      i === 0 ? ["city", "library"] : ["city"],
    );
  }
  const closes = log.lifecycleBodies
    .map(cbor)
    .filter((b) => b[0] === "voting" || b[0] === "canvass");
  assert.deepEqual(
    closes.map((b) => [b[0], signers(b)]),
    [
      ["voting", [0n, 2n]],
      ["canvass", canvass],
    ],
  );
  const counts = log.countBodies.map(cbor);
  assert.deepEqual(
    counts.map((b) => [b[0], b[1], signers(b)]),
    [
      ["city", "sum", canvass],
      ["library", "sum", canvass],
    ],
  );
  for (const [i, row] of counts.entries()) {
    const groups = itemsOf(row[2]);
    assert.equal(groups.length, i === 0 || profile.acceptance === "auto" ? 1 : 0);
    for (const g of groups) {
      const shares = itemsOf(itemsOf(g)[3]).map((s) => {
        const [guardian, factors] = itemsOf(s);
        assert.equal(itemsOf(factors).length, i === 0 ? 2 : 1);
        return guardian;
      });
      assert.deepEqual(shares, [1n, 3n]);
    }
  }
  const result = {
    case: index,
    ...profile,
    ballots,
    counted: report["counted"],
    contests: report["contests"],
  };
  assert.deepEqual(result, expected(index));
  if (review) {
    const altered = item(pieces, 4);
    const other = tallyLog(altered);
    assert.deepEqual(other.entries.slice(0, -1), log.entries.slice(0, -1));
    assert.deepEqual(other.noteSigners, log.noteSigners);
    const library = cbor(item(other.countBodies, 1));
    assert.deepEqual(signers(library), canvass);
    assert.deepEqual(library.slice(0, 2), ["library", "sum"]);
    const groups = itemsOf(library[2]);
    assert.equal(groups.length, 1);
    const added = itemsOf(groups[0]);
    assert.deepEqual(added.slice(0, 3), [[["ward", "voter"]], 1n, [1n]]);
    assert.deepEqual(
      itemsOf(added[3]).map((x) => itemsOf(x)[0]),
      [1n, 3n],
    );
    const reply = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-disposition", "test", pin, election],
      altered,
    );
    assert.ifError(reply.error);
    assert.equal(reply.status, 1);
    assert.equal(reply.stdout.toString().trim(), "refuse tally.group");
    return { ...result, witnesses: 2, canvass: 3, excludedGroup: "tally.group" };
  }
  return result;
}

const args = process.argv.slice(2);
if (args[0] === "--review") {
  assert(args.length === 1 || (args.length === 3 && args[1] === "--reconcile"));
  const result = args.length === 1 ? check(143, true) : parse(readFileSync(item(args, 2), "utf8"));
  assert.deepEqual(result, {
    ...expected(143),
    witnesses: 2,
    canvass: 3,
    excludedGroup: "tally.group",
  });
  console.log(JSON.stringify(result));
} else if (args[0] === "--list") {
  assert.equal(args.length, 1);
  for (const [i, profile] of ruleCombinations.entries())
    console.log(JSON.stringify({ planned: i, ...profile }));
} else if (args[0] === "--reconcile") {
  assert(args.length > 1);
  const seen = new Set<number>();
  for (const path of args.slice(1)) {
    const content = readFileSync(path, "utf8").trimEnd();
    for (const line of content ? content.split("\n") : []) {
      const result = fieldsOf(parse(line));
      const i = result["case"];
      assert(
        typeof i === "number" && Number.isInteger(i) && i >= 0 && i < count && !seen.has(i),
        "unknown or duplicate joined case",
      );
      assert.deepEqual(result, expected(i));
      seen.add(i);
    }
  }
  const missing = ruleCombinations.flatMap((_, i) => (seen.has(i) ? [] : [i]));
  console.log(JSON.stringify({ verified: seen.size, total: count, missing }));
  assert.deepEqual(missing, []);
} else {
  const [start, end] = args.length ? args.map(Number) : [0, count];
  assert(
    (args.length === 0 || args.length === 2) &&
      start !== undefined &&
      end !== undefined &&
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      start < end &&
      end <= count,
    "expected [START END_EXCLUSIVE]",
  );
  for (let i = start; i < end; i++) console.log(JSON.stringify(check(i)));
}
