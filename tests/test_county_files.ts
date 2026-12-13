import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function flipLast(bytes: Buffer): Buffer {
  assert(bytes.length > 0);
  const changed = Buffer.from(bytes);
  changed.writeUInt8(changed.readUInt8(changed.length - 1) ^ 1, changed.length - 1);
  return changed;
}

const [source] = process.argv.slice(2);
assert(source && process.argv.length === 3, "expected the aligned 65-voter fixture directory");
const dir = await mkdtemp(join(tmpdir(), "safevote-county-files-"));
try {
  for (const name of [
    "pin.hex",
    "code.hex",
    "history.svt",
    "rows.bin",
    "stage-0.outputs",
    "stage-0.proof",
    "stage-1.outputs",
    "stage-1.proof",
  ]) {
    await copyFile(join(source, name), join(dir, name));
  }

  async function refuse(file: string, content: Buffer, expected: string): Promise<void> {
    await writeFile(file, content);
    const run = spawnSync(".lake/build/bin/test-county-files", [dir], { encoding: "utf8" });
    if (run.error) throw run.error;
    assert(run.status !== null && run.status !== 0, "expected a normal refusal");
    const output = run.stdout + run.stderr;
    assert(output.split(/\s+/u).includes(expected), `expected ${expected}, got ${output}`);
  }

  // The final frame in rows.bin is the count body. Keep its signed entry.
  const rowsFile = join(dir, "rows.bin");
  const rows = await readFile(rowsFile);
  await refuse(rowsFile, flipLast(rows), "row.body-digest");
  await writeFile(rowsFile, rows);

  const outputFile = join(dir, "stage-0.outputs");
  const original = await readFile(outputFile);
  await refuse(outputFile, original.subarray(0, 3), "invalid-wire");
  const oversized = Buffer.alloc(4);
  oversized.writeUInt32BE(16 * 1024 * 1024 + 1);
  await refuse(outputFile, oversized, "limits.exceeded");

  const frameBytes = 4 + original.readUInt32BE();
  assert.equal(4 + original.readUInt32BE(frameBytes), frameBytes);
  const first = original.subarray(0, frameBytes);
  const second = original.subarray(frameBytes, 2 * frameBytes);
  assert(!first.equals(second), "expected distinct, equal-size signed output chunks");
  await refuse(
    outputFile,
    Buffer.concat([second, first, original.subarray(2 * frameBytes)]),
    "row.body-digest",
  );
  await writeFile(outputFile, original);

  const proofFile = join(dir, "stage-0.proof");
  await refuse(proofFile, flipLast(await readFile(proofFile)), "row.body-digest");
  console.log(
    "County file reader refused an altered count body, partial framing, an oversized range, swapped outputs and an altered proof.",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
