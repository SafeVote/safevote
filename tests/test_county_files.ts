import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";

const files = [
  "pin.hex",
  "code.hex",
  "history.svt",
  "rows.bin",
  "stage-0.outputs",
  "stage-0.proof",
  "stage-1.outputs",
  "stage-1.proof",
  "guardian-0.factors",
  "guardian-1.factors",
  "export.bin",
  "events.json",
];

function flipLast(bytes: Buffer): Buffer {
  assert(bytes.length > 0);
  const changed = Buffer.from(bytes);
  changed.writeUInt8(changed.readUInt8(changed.length - 1) ^ 1, changed.length - 1);
  return changed;
}

function finalFrameStart(bytes: Buffer): number {
  let offset = 0;
  let count = 0;
  let start = 0;
  while (offset < bytes.length) {
    start = offset;
    const length = bytes.readUInt32BE(offset);
    assert(length > 0);
    offset += 4 + length;
    count++;
  }
  assert.equal(offset, bytes.length);
  assert.equal(count, 5, "expected five complete guardian ranges");
  return start;
}

function frameReader(raw: Buffer, start = 0): () => Buffer {
  let offset = start;
  return () => {
    const length = raw.readUInt32BE(offset);
    offset += 4;
    assert(length > 0 && length <= raw.length - offset, "incomplete county frame");
    const data = raw.subarray(offset, offset + length);
    offset += length;
    return data;
  };
}

function digestField(frame: Buffer, index: number): Buffer {
  const decoded = decode({ size: frame.length, depth: 16 }, frame);
  assert(decoded.ok && Array.isArray(decoded.value));
  const value: unknown = decoded.value[index];
  assert(value instanceof Uint8Array && value.length === 32);
  return Buffer.from(value);
}

function domainDigest(domain: string, ...fields: Value[]): Buffer {
  return sha(Buffer.concat([Buffer.from("sv2/" + domain + "\0"), cbor(fields)]));
}

const rules: Value[] = [
  ["suite", "sv2-int4096-sha256"],
  ["mode", "test"],
  ["voting", 10n, 20n],
  ["guardians", 2n, 2n],
  ["witnesses", 1n, 1n],
  ["canvass", 1n, 1n],
  ["credential-types", ["voter-hybrid"]],
  ["replacement", "reissue"],
  ["precedence", []],
  ["acceptance", "auto"],
  ["cure-deadline", []],
  ["cast-as-intended", ["draft-check"]],
  ["check", [0n, 0n]],
  ["mismatch-threshold", 1n],
  ["write-in-modes", ["open"]],
  ["minimum-group-size", 1n],
  ["retention", [30n, 40n]],
  ["limits", [1n, 3n, 4n, 65n, 2n]],
  ["preset", []],
  [
    "contest",
    "city",
    "plurality",
    1n,
    1n,
    0n,
    1n,
    "dl",
    "open",
    ["city-mix"],
    ["tw-rows"],
    [[1n, "open", 2n]],
    ["plurality", []],
    [],
  ],
];

function displayed(value: Value): unknown {
  if (typeof value === "bigint") return value.toString();
  return Array.isArray(value) ? value.map(displayed) : value;
}

const stepNames = [
  "decode",
  "suite",
  "definition",
  "roll",
  "ceremony",
  "lock",
  "log",
  "closes",
  "amendments-and-decisions",
  "ballots",
  "counted-set",
  "sum-tally",
  "open-tally",
  "cross-check",
  "exports",
];

function verify(dir: string): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      ".lake/build/bin/test-county-files",
      [dir],
      { encoding: "utf8" },
      (error, stdout, stderr) => {
        if (!error) resolve({ status: 0, stdout, stderr });
        else if (typeof error.code === "number" && !error.signal)
          resolve({ status: error.code, stdout, stderr });
        else reject(error);
      },
    );
  });
}

const source = process.argv[2] ?? "";
assert(source && process.argv.length === 3, "expected the aligned 65-voter fixture directory");
const good = await verify(source);
assert.equal(good.status, 0, good.stderr);
const lines = good.stdout.trimEnd().split(/\r?\n/u);
assert.equal(lines.length, 2, good.stdout);
assert.equal(lines[1], "Verified 65 ballots in 5 ranges. Kim 64, A 1. Export checkpoint 86.");
const report = fieldsOf(parse(item(lines, 0)));

const rows = await readFile(join(source, "rows.bin"));
const outputs = await readFile(join(source, "stage-0.outputs"));
const frameBytes = 4 + outputs.readUInt32BE();
assert.equal(4 + outputs.readUInt32BE(frameBytes), frameBytes);
const first = outputs.subarray(0, frameBytes);
const second = outputs.subarray(frameBytes, 2 * frameBytes);
assert(!first.equals(second), "expected distinct, equal-size signed output chunks");
const oversized = Buffer.alloc(4);
oversized.writeUInt32BE(16 * 1024 * 1024 + 1);
const proof = await readFile(join(source, "stage-0.proof"));
const factors = await readFile(join(source, "guardian-1.factors"));
const finalRange = finalFrameStart(factors);
const events = await readFile(join(source, "events.json"), "utf8");
const [pin, code, history, exportFile] = await Promise.all([
  readFile(join(source, "pin.hex"), "utf8"),
  readFile(join(source, "code.hex"), "utf8"),
  readFile(join(source, "history.svt")),
  readFile(join(source, "export.bin")),
]);
const historyFrame = frameReader(history, 32);
assert.equal(sha(historyFrame()).toString("hex"), pin.trim());
historyFrame(); // Witnessed history note.
const lock = historyFrame();
const head = historyFrame();
historyFrame(); // Repeated checkpoint.
assert.equal(history.readUInt32BE(4), 74);
const entries = Array.from({ length: 74 }, () => historyFrame());
const suffixFrame = frameReader(rows);
suffixFrame(); // Witness note.
for (let i = 0; i < 11; i++) {
  entries.push(suffixFrame());
  suffixFrame(); // Corresponding signed body.
}
entries.push(frameReader(exportFile)());
const rootAt = (size: number) => Buffer.from(treeHash(entries.slice(0, size))).toString("hex");

assert.equal(report["profile"], "county-detached-test");
assert.equal(report["definitionPin"], pin.trim());
assert.equal(report["electionCode"], code.trim());
assert.deepEqual(report["rules"], rules.map(displayed));
assert.equal(report["rulesCbor"], cbor(rules).toString("hex"));
const steps = itemsOf(report["steps"]).map(fieldsOf);
assert.deepEqual(
  steps.map((step) => step["name"]),
  stepNames,
);
const evidence = steps.map((step, i) => {
  assert.equal(step["step"], i + 1);
  assert.equal(step["verdict"], "passed");
  assert(textOf(step["claim"]).trim().length > 0);
  return fieldsOf(step["evidence"]);
});
const at = (step: number) => item(evidence, step - 1);
const suite = Buffer.from(
  "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
  "hex",
);
const definitionHash = domainDigest("definition", suite, Buffer.from(pin.trim(), "hex"));
const ids = entries.slice(0, 6).map((entry) => digestField(entry, 3));
assert.deepEqual(at(1), { historyEntries: 74, tallyEntries: 11 });
assert.deepEqual(at(2), { suite: "sv2-int4096-sha256", elementBytes: 512, scalarBytes: 32 });
assert.deepEqual(at(3), { contests: 1, styles: 1, units: 1 });
assert.deepEqual(at(4), { registered: 65, ranges: 1, root: digestField(head, 1).toString("hex") });
assert.deepEqual(at(5), {
  rows: 6,
  guardians: 2,
  threshold: 2,
  digest: domainDigest(
    "ceremony",
    definitionHash,
    ids.slice(0, 2),
    ids.slice(2, 4),
    ids.slice(4),
  ).toString("hex"),
});
assert.equal(digestField(lock, 2).toString("hex"), code.trim());
assert.deepEqual(at(6), {
  suiteHash: suite.toString("hex"),
  definitionHash: definitionHash.toString("hex"),
  rollHash: domainDigest("roll", definitionHash, sha(head)).toString("hex"),
  electionCode: code.trim(),
});
assert.deepEqual(at(7), { size: 85, root: rootAt(85), cosigners: 1 });
assert.deepEqual(at(8), {
  votingPosition: 72,
  canvassPosition: 73,
  votingRoot: rootAt(72),
  canvassRoot: rootAt(73),
  uncheckedVotingFingerprints: [],
  uncheckedCanvassFingerprints: [],
});
assert.deepEqual(at(9), { definitionAmendments: 0, rollAmendments: 0, decisions: 0 });
assert.deepEqual(at(10), { cast: 65, parts: 65 });
assert.deepEqual(at(11), { counted: 65 });
const totals = [64, 0, 0, 1];
assert.deepEqual(at(12)["results"], [{ contest: "city", groups: [{ ballots: 65, totals }] }]);
assert.deepEqual(at(13), {
  stages: 2,
  guardians: 2,
  ranges: 5,
  unit: domainDigest(
    "mix-unit",
    Buffer.from(code.trim(), "hex"),
    "city-mix",
    ["city"],
    0n,
  ).toString("hex"),
  finalStage: digestField(item(entries, 76), 3).toString("hex"),
  results: [{ contest: "city", totals, writeIns: [{ name: "A", votes: 1 }] }],
});
assert.deepEqual(at(14), { contests: 1, columns: 4 });
assert.equal(at(15)["index"], 85);
assert.equal(at(15)["size"], 86);
assert.equal(at(15)["root"], rootAt(86));
assert.equal(at(15)["eventsSha256"], sha(Buffer.from(events)).toString("hex"));
const changedEvents = events.replace('"position":84', '"position":83');
assert.notEqual(changedEvents, events, "expected the final count event in the signed export");

type Mutation = readonly [file: string, bytes: Buffer, refusal: string];
const mutations: Mutation[] = [
  // The final rows.bin frame holds the signed count body.
  ["rows.bin", flipLast(rows), "row.body-digest"],
  ["stage-0.outputs", outputs.subarray(0, 3), "invalid-wire"],
  ["stage-0.outputs", oversized, "limits.exceeded"],
  [
    "stage-0.outputs",
    Buffer.concat([second, first, outputs.subarray(2 * frameBytes)]),
    "row.body-digest",
  ],
  ["stage-0.proof", flipLast(proof), "row.body-digest"],
  ["guardian-1.factors", flipLast(factors), "row.body-digest"],
  ["guardian-1.factors", factors.subarray(0, finalRange), "row.missing"],
  ["guardian-1.factors", Buffer.concat([factors, factors.subarray(finalRange)]), "invalid-wire"],
  ["events.json", Buffer.from(changedEvents), "export.mismatch"],
];

async function refuse([name, bytes, refusal]: Mutation, wrongSum?: Buffer): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "safevote-county-files-"));
  try {
    for (const file of files) {
      if (file === name) await writeFile(join(dir, file), bytes);
      else if (file === "rows.bin" && wrongSum) await writeFile(join(dir, file), wrongSum);
      else await copyFile(join(source, file), join(dir, file));
    }
    const result = await verify(dir);
    assert.notEqual(result.status, 0, `accepted altered ${name}`);
    assert.equal(result.stdout.trim(), "", "refused evidence produced a success report");
    const output = result.stdout + result.stderr;
    assert(
      output.split(/\s+/u).includes(refusal),
      `expected ${refusal} for ${name}, got ${output}`,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

for (let i = 0; i < mutations.length; i += 2) {
  await Promise.all(mutations.slice(i, i + 2).map((mutation) => refuse(mutation)));
}
await refuse(
  ["stage-0.proof", flipLast(proof), "tally.combine"],
  await readFile(join(source, "wrong-sum.bin")),
);
console.log(
  "County file reader checked the signed result and ten refusals, including sum verification before the first shuffle proof.",
);
