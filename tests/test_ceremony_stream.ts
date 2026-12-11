// Exercise the native incremental reader with the signed ceremony fixtures.
// The ordinary Lean replay supplies the reference decision for each transcript.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { definitionLines } from "./definition-fixture.ts";
import { item, parse } from "./helpers.ts";
import { G, pow } from "./reference/group.ts";

type Pair = readonly [Buffer, Buffer];

const key = (exponent: number) => pow(G, BigInt(exponent)).toString(16).padStart(1024, "0");

function fixture(name: string, joint: number, shares: number[]) {
  const lines = definitionLines("tests/fixtures/ceremony-" + name + ".txt");
  const count = shares.length * (shares.length + 1);
  const rows: Pair[] = lines
    .slice(4, 4 + count)
    .map((entry, i) => [entry, item(lines, 4 + count + i)]);
  const alternatives: Pair[] = [];
  for (let i = 4 + 2 * count; i < lines.length; i += 2)
    alternatives.push([item(lines, i), item(lines, i + 1)]);
  return {
    definition: item(lines, 0),
    pin: item(lines, 1),
    rows,
    alternatives,
    expected: {
      guardianRecord: item(lines, 2).toString("hex"),
      ceremony: item(lines, 3).toString("hex"),
      jointKey: key(joint),
      shareKeys: shares.map(key),
    },
  };
}
type Fixture = ReturnType<typeof fixture>;

const word = (n: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
};
const frame = (b: Buffer) => [word(b.length), b];
function* chunks(f: Fixture, rows: readonly Pair[], declared = rows.length) {
  yield Buffer.from("SVCS");
  yield word(declared);
  yield* frame(f.definition);
  for (const [entry, body] of rows) {
    yield* frame(entry);
    yield* frame(body);
  }
}

const three = fixture("three", 12, [18, 24, 30]);
const four = fixture("four", 18, [54, 142, 282, 474]);
const five = fixture("five", 25, [75, 195, 385, 645, 975]);
const replace = (rows: Pair[], index: number, pair: Pair) =>
  rows.map((row, i) => (i === index ? pair : row));
const stale = (f: Fixture, i: number): Pair => [item(f.rows, i)[0], item(f.rows, i + 1)[1]];
const incomplete = "ceremony.incomplete";
interface Trial {
  name: string;
  f: Fixture;
  rows: Pair[];
  refusal?: string;
  declared?: number;
}
const trials: Trial[] = [
  { name: "two of three", f: three, rows: three.rows },
  { name: "three of four", f: four, rows: four.rows },
  { name: "three of five", f: five, rows: five.rows },
  {
    name: "stale delivery body digest",
    f: three,
    rows: replace(three.rows, 3, stale(three, 3)),
    refusal: "row.body-digest",
  },
  {
    name: "later final takes the wrong share key",
    f: four,
    rows: replace(four.rows, 19, item(four.alternatives, 0)),
    refusal: incomplete,
  },
  {
    name: "signed commitment with wrong threshold",
    f: four,
    rows: replace(four.rows, 0, item(four.alternatives, 1)),
    refusal: "proof.guardian",
  },
  {
    name: "changed signed delivery with old finals",
    f: four,
    rows: replace(four.rows, 4, item(four.alternatives, 2)),
    refusal: incomplete,
  },
  {
    name: "commitment signed by wrong guardian",
    f: five,
    rows: replace(five.rows, 0, item(five.alternatives, 1)),
    refusal: "ceremony.signature",
  },
  {
    name: "wrong threshold before stale delivery",
    f: four,
    rows: replace(replace(four.rows, 0, item(four.alternatives, 1)), 6, stale(four, 6)),
    refusal: "proof.guardian",
  },
  { name: "unfinished ceremony", f: three, rows: three.rows.slice(0, -1), refusal: incomplete },
  {
    name: "clean EOF before final",
    f: three,
    rows: three.rows.slice(0, -1),
    declared: three.rows.length,
    refusal: incomplete,
  },
  {
    name: "clean EOF takes priority over bad signer",
    f: five,
    rows: replace(five.rows, 0, item(five.alternatives, 1)).slice(0, -1),
    declared: five.rows.length,
    refusal: incomplete,
  },
  {
    name: "excess ceremony pair",
    f: three,
    rows: [...three.rows, item(three.rows, -1)],
    refusal: incomplete,
  },
];
for (const [stage, i] of [
  ["commitment", 0],
  ["delivery", 3],
  ["final", 9],
] as const) {
  const reordered = three.rows.slice();
  reordered[i] = item(three.rows, i + 1);
  reordered[i + 1] = item(three.rows, i);
  trials.push({
    name: "reordered signed " + stage,
    f: three,
    rows: reordered,
    refusal: incomplete,
  });
}

const cli = process.env["SAFEVOTE_CLI"] ?? ".lake/build/bin/safevote";
function check(name: string, f: Fixture, input: Buffer, expected: unknown) {
  // A bad header can be rejected before a pipe writer finishes. Regular-file
  // stdin keeps that legitimate early exit observable at its real exit status.
  const path = join(temp, "input.svcs");
  writeFileSync(path, input);
  const fd = openSync(path, "r");
  try {
    const proc = spawnSync(cli, ["verify-ceremony-stream", "test", f.pin.toString("hex")], {
      stdio: [fd, "pipe", "pipe"],
      encoding: "utf8",
    });
    if (proc.error) throw proc.error;
    const refusal = typeof expected === "string";
    assert.equal(proc.status, refusal ? 1 : 0, name + ": " + proc.stdout + proc.stderr);
    assert.equal(proc.stderr, "", name);
    if (refusal) assert.equal(proc.stdout, expected + "\n", name);
    else assert.deepEqual(parse(proc.stdout), expected, name);
  } finally {
    closeSync(fd);
  }
}

async function checkPipe(f: Fixture, rows: Pair[], status: number, expected: unknown) {
  const child = spawn(cli, ["verify-ceremony-stream", "test", f.pin.toString("hex")], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stdout: Buffer[] = [],
    stderr: Buffer[] = [];
  child.stdout.on("data", (bytes: Buffer) => stdout.push(bytes));
  child.stderr.on("data", (bytes: Buffer) => stderr.push(bytes));
  const exit = once(child, "close");
  function* fragmented() {
    for (const bytes of chunks(f, rows)) {
      yield bytes.subarray(0, 1);
      yield bytes.subarray(1);
    }
  }
  await pipeline(Readable.from(fragmented()), child.stdin);
  assert.equal((await exit)[0], status);
  assert.equal(Buffer.concat(stderr).length, 0);
  const output = Buffer.concat(stdout).toString();
  if (status === 0) assert.deepEqual(parse(output), expected);
  else assert.equal(output, expected);
}

const temp = mkdtempSync(join(tmpdir(), "safevote-ceremony-"));
try {
  const inputs = trials.map(({ f, rows }, i) => {
    const path = join(temp, i + ".txt");
    const fields = [
      f.pin,
      f.definition,
      ...rows.map(([entry]) => entry),
      ...rows.map(([, body]) => body),
    ];
    writeFileSync(path, fields.map((field) => field.toString("base64")).join("\n") + "\n");
    return path;
  });
  const oracle = spawnSync(item(process.argv, 2), inputs, { encoding: "utf8" });
  if (oracle.error) throw oracle.error;
  assert.equal(oracle.status, 0, oracle.stdout + oracle.stderr);
  const reports = oracle.stdout.trimEnd().split("\n");
  assert.equal(reports.length, trials.length);
  for (const [i, { name, f, rows, declared, refusal }] of trials.entries()) {
    const report = item(reports, i);
    const verdict: unknown = refusal ? report : parse(report);
    assert.deepEqual(verdict, refusal ? "refuse " + refusal : f.expected, name);
    check(name, f, Buffer.concat([...chunks(f, rows, declared)]), verdict);
  }
  const valid = Buffer.concat([...chunks(three, three.rows)]);
  for (const [name, bytes] of [
    ["short magic", valid.subarray(0, 3)],
    ["short count", valid.subarray(0, 6)],
    ["partial definition length", valid.subarray(0, 10)],
    ["partial definition", valid.subarray(0, 17)],
    ["partial final body", valid.subarray(0, -1)],
    ["trailing byte", Buffer.concat([valid, Buffer.of(0)])],
  ] as const)
    check(name, three, bytes, "refuse invalid-wire");
  check("foreign definition pin", { ...three, pin: four.pin }, valid, "refuse row.body-digest");
  check(
    "oversize definition",
    three,
    Buffer.concat([valid.subarray(0, 8), word(16 * 1024 * 1024 + 1)]),
    "refuse limits.exceeded",
  );
  await checkPipe(three, three.rows, 0, three.expected);
  // Each field fits the transport limit. After a signed commitment fails its
  // threshold proof, the rest of the complete transcript must still be consumed.
  const padding = Buffer.alloc(1024 * 1024);
  const padded: Pair[] = four.rows.map(([entry], i) =>
    i === 0 ? item(four.alternatives, 1) : [entry, padding],
  );
  assert(padding.length * (padded.length - 1) > 16 * 1024 * 1024);
  await checkPipe(four, padded, 1, "refuse proof.guardian\n");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("Signed ceremony stream matches full replay for all tested reports and refusals.");
