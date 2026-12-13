// Pin the whole public test set, including the verifier's trust inputs.
// Each verifier starts in an empty directory and sees only its own frame.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dir = "tests/fixtures/channel-public";
const driver = resolve(".lake/build/bin/test-channel-proof");
const names = readdirSync(dir)
  .filter((name) => name.endsWith(".bin"))
  .toSorted();
assert.equal(names.length, 7);
const frames = names.map((name) => readFileSync(join(dir, name)));
assert.equal(
  hash("sha256", Buffer.concat(frames)),
  "86753e7cd6f6aa6db27537a86b370ace59fab7b60e8bb2ad2f446c4342937dd8",
);
assert.deepEqual(
  frames.map((frame) => frame.readUInt32BE()).toSorted((a, b) => a - b),
  [0, 1, 2, 3, 4, 4, 4],
);

const cwd = mkdtempSync(join(tmpdir(), "safevote-channels-"));
try {
  for (const input of frames) {
    assert.equal(input.length, 75624);
    assert.equal(execFileSync(driver, ["--verify"], { cwd, input, encoding: "utf8" }), "ok\n");
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
console.log("Replayed all seven pinned public channel proofs.");
