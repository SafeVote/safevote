import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
assert(
  good.stdout
    .split(/\r?\n/u)
    .includes("Verified 65 ballots in 5 ranges. Kim 64, A 1. Export checkpoint 86."),
  good.stdout,
);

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

async function refuse([name, bytes, refusal]: Mutation): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "safevote-county-files-"));
  try {
    for (const file of files) {
      if (file === name) await writeFile(join(dir, file), bytes);
      else await copyFile(join(source, file), join(dir, file));
    }
    const result = await verify(dir);
    assert.notEqual(result.status, 0, `accepted altered ${name}`);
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
  await Promise.all(mutations.slice(i, i + 2).map(refuse));
}
console.log(
  "County file reader verified the signed result and refused nine changes to the count, shuffle, guardian ranges and export.",
);
