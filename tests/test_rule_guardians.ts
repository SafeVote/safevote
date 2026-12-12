// Frozen at docs/measurements/rule-guardians/README.md.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { P, pow } from "./reference/group.ts";
import { ruleCombinations } from "./registry-combinations.ts";
import { tallyLog } from "./results-export-fixture.ts";
import { fromBigEndian } from "./sig/harness.ts";

const args = process.argv.slice(2);
let profileIndex = 0;
if (args[0] === "--profile") {
  const [, value] = args.splice(0, 2);
  assert(value && /^(0|[1-9][0-9]*)$/.test(value));
  profileIndex = Number(value);
}
const profile = item(ruleCombinations, profileIndex);
interface Election {
  id: string;
  g: number;
  k: number;
  indices: number[];
  control?: string;
}
const cases: Election[] = [];
const roster = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
for (const g of [2, 3, 4]) {
  for (let k = 2; k <= g; k++) {
    const add = (indices: number[], control?: string) => {
      const id = `p${profileIndex}-g${g}-k${k}-${control ?? indices.join("")}`;
      cases.push(control ? { id, g, k, indices, control } : { id, g, k, indices });
    };
    for (let mask = 0; mask < 2 ** g; mask++) {
      const subset = roster(g).filter((_, i) => mask & (1 << i));
      if (subset.length === k) add(subset);
    }
    add(roster(k - 1), "short");
    if (k < g) add(roster(k + 1), "excess");
    add([...roster(k - 1), k - 1], "duplicate");
    add(roster(k).toReversed(), "reversed");
  }
}
assert.equal(cases.filter((c) => c.control === undefined).length, 16);
assert.equal(cases.length, 37);
function ballots(g: number) {
  const first = g * (g + 1) + 1;
  const again = profile.replacement !== "none";
  const rows = [
    [first, 1, profile.acceptance === "auto"],
    [first + 1, 1, !again],
  ];
  if (again) rows.push([first + (profile.replacement === "reissue" ? 3 : 2), 2, true]);
  return rows;
}
function expected(c: Election) {
  const base = {
    case: c.id,
    profile: profileIndex,
    roster: c.g,
    threshold: c.k,
    shares: c.indices,
  };
  if (c.control) return { ...base, refusal: "tally.quorum" };
  const revisions = ballots(c.g);
  return {
    ...base,
    ballots: revisions,
    counted: revisions.filter((b) => b[2]).length,
    totals: [
      Number(profile.acceptance === "auto") + Number(profile.replacement !== "none"),
      Number(profile.replacement === "none"),
    ],
  };
}
const byId = new Map(cases.map((c) => [c.id, expected(c)]));
assert.equal(byId.size, cases.length);

function unpack(raw: Uint8Array) {
  const value = decode({ size: 1 << 20, depth: 16 }, raw);
  assert(value.ok);
  return itemsOf(value.value);
}
function bytes(value: unknown, length?: number): Uint8Array {
  assert(value instanceof Uint8Array && value.length > 0);
  if (length !== undefined) assert.equal(value.length, length);
  return value;
}
function checkCeremony(packet: Buffer, entries: Buffer[], g: number, k: number) {
  // First five frames are definition and checkpoint data. The ceremony bodies
  // follow the public entries and are content-addressed by the corresponding leaves.
  const entryCount = packet.readUInt32BE(4);
  const ceremonySize = packet.readUInt32BE(8);
  assert.equal(ceremonySize, g * (g + 1));
  let offset = 32;
  function frame() {
    const start = offset + 4;
    offset = start + packet.readUInt32BE(offset);
    assert(offset <= packet.length);
    return packet.subarray(start, offset);
  }
  for (let i = 0; i < 5 + entryCount; i++) frame();
  let next = 0;
  function read(kind: string, indices: number[]) {
    const entry = unpack(item(entries, next++));
    const raw = frame();
    assert.equal(entry[0], kind);
    assert.deepEqual(entry[5], indices.map(BigInt));
    assert.deepEqual(Buffer.from(bytes(entry[4], 32)), createHash("sha256").update(raw).digest());
    const body = unpack(raw);
    assert.deepEqual(body.slice(0, indices.length), indices.map(BigInt));
    bytes(item(body, -1));
    return body;
  }
  const guardians = roster(g);
  const commitments = guardians.map((i) => {
    const signed = read("ceremony-commit", [i]);
    const coefficients = itemsOf(signed[1]);
    assert.equal(coefficients.length, k);
    return coefficients.map((value) => fromBigEndian(bytes(value, 512)));
  });
  for (const sender of guardians) {
    for (const recipient of guardians)
      if (recipient !== sender) read("ceremony-share", [sender, recipient]);
  }
  const columns = roster(k).map((j) =>
    commitments.reduce((acc, row) => (acc * item(row, j - 1)) % P, 1n),
  );
  for (const i of guardians) {
    const signed = read("ceremony-final", [i]);
    const key = columns.reduceRight(
      (acc, coefficient) => (pow(acc, BigInt(i)) * coefficient) % P,
      1n,
    );
    assert.equal(fromBigEndian(bytes(signed[2], 512)), key);
    assert.equal(fromBigEndian(bytes(signed[3], 512)), item(columns, 0));
  }
  assert.equal(next, ceremonySize);
}
function run(c: Election) {
  const [opening, tally, pin, code] = parseDefinitionLines(
    execFileSync(
      process.execPath,
      [
        "tests/generate-views.ts",
        "--rule-combination",
        String(profileIndex),
        "--guardians",
        String(c.g),
        String(c.k),
        c.indices.join(","),
      ],
      { encoding: "utf8", maxBuffer: 32 << 20 },
    ),
  );
  assert(opening && tally && pin && code);
  const pins = [pin.toString("hex"), code.toString("hex")];
  function verify(command: string, data: Buffer, status: number) {
    const reply = runPublicVerifier(".lake/build/bin/safevote", [command, "test", ...pins], data);
    if (reply.error) throw reply.error;
    assert.equal(reply.status, status, reply.stdout.toString() + reply.stderr.toString());
    return reply.stdout.toString().trimEnd();
  }
  const rules = itemsOf(fieldsOf(parse(verify("verify-definition", opening, 0)))["rules"]);
  assert.deepEqual(rules.slice(3, 8), [
    ["guardians", String(c.k), String(c.g)],
    ["witnesses", "1", "1"],
    ["canvass", "1", "1"],
    ["credential-types", profile.credentials],
    ["replacement", profile.replacement],
  ]);
  assert.deepEqual(rules[9], ["acceptance", profile.acceptance]);
  const log = tallyLog(tally);
  checkCeremony(tally, log.entries, c.g, c.k);
  assert.equal(log.countBodies.length, 1);
  const count = unpack(item(log.countBodies, 0));
  assert.deepEqual(count.slice(0, 2), ["city", "sum"]);
  const groups = itemsOf(count[2]);
  assert.equal(groups.length, 1);
  const group = itemsOf(item(groups, 0));
  const indices = itemsOf(group[3]).map((value) => {
    const [index, fields] = itemsOf(value);
    assert(typeof index === "bigint");
    const factors = itemsOf(fields);
    assert.equal(factors.length, 2);
    for (const f of factors) {
      const [factor, proof] = itemsOf(f);
      bytes(factor, 512);
      const [challenge, response] = itemsOf(proof);
      bytes(challenge, 32);
      bytes(response, 32);
    }
    return Number(index);
  });
  assert.deepEqual(indices, c.indices);
  const base = { case: c.id, profile: profileIndex, roster: c.g, threshold: c.k, shares: indices };
  if (c.control) {
    const answer = verify("verify-disposition", tally, 1);
    assert.equal(answer, "refuse tally.quorum");
    return { ...base, refusal: "tally.quorum" };
  }
  const report = fieldsOf(parse(verify("verify-disposition", tally, 0)));
  const dispositions = itemsOf(report["ballots"]).map((b) => {
    const row = fieldsOf(b);
    return [row["position"], row["revision"], row["counted"]];
  });
  const counted = Number(profile.acceptance === "auto") + 1;
  const totals = itemsOf(group[2]).map((value) => {
    assert(typeof value === "bigint");
    return Number(value);
  });
  assert.deepEqual(report["contests"], [
    {
      id: "city",
      unknown: [],
      groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: counted, totals }],
    },
  ]);
  return { ...base, ballots: dispositions, counted: report["counted"], totals };
}
if (args[0] === "--ceiling") {
  assert(args.length === 1 || (args.length === 3 && args[1] === "--reconcile"));
  assert.equal(profileIndex, 0);
  const c = { id: "p0-g15-k15-all", g: 15, k: 15, indices: roster(15) };
  const outcome = args.length === 1 ? run(c) : parse(readFileSync(item(args, 2), "utf8"));
  assert.deepEqual(outcome, expected(c));
  console.log(JSON.stringify(outcome));
} else if (args[0] === "--list") {
  assert.equal(args.length, 1);
  for (const outcome of byId.values()) console.log(JSON.stringify(outcome));
} else if (args[0] === "--reconcile") {
  assert(args.length > 1);
  const seen = new Set<string>();
  for (const path of args.slice(1)) {
    const text = readFileSync(path, "utf8").trimEnd();
    for (const line of text ? text.split("\n") : []) {
      const result = fieldsOf(parse(line));
      const id = textOf(result["case"]);
      assert(byId.has(id) && !seen.has(id), "unexpected or duplicate case " + id);
      assert.deepEqual(result, byId.get(id));
      seen.add(id);
    }
  }
  const missing = [...byId.keys()].filter((id) => !seen.has(id));
  console.log(JSON.stringify({ verified: seen.size, total: cases.length, missing }));
  assert.deepEqual(missing, []);
} else {
  const [start, end] = args.length ? args.map(Number) : [0, cases.length];
  assert(
    start !== undefined &&
      end !== undefined &&
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      start < end &&
      end <= cases.length &&
      (args.length === 0 || args.length === 2),
    "expected [START END_EXCLUSIVE]",
  );
  for (const c of cases.slice(start, end)) {
    const outcome = run(c);
    assert.deepEqual(outcome, byId.get(c.id));
    console.log(JSON.stringify(outcome));
  }
}
