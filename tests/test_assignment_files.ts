import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assignmentFiles } from "../scripts/dev/assignment.ts";

function unexpected(): never {
  throw Error("assignment regenerated");
}

const folder = mkdtempSync(join(tmpdir(), "safevote-assignments-"));
try {
  const issue = assignmentFiles(folder);
  const names = ["Primary", "Second", "Replacement"] as const;
  const issued = names.map((name) => {
    const bytes = Buffer.from(JSON.stringify([name, "élection"]));
    const expected = {
      path: join(folder, name + ".json"),
      code: createHash("sha256").update(bytes).digest("hex"),
    };
    assert.deepEqual(
      issue(name, () => bytes),
      expected,
    );
    assert.equal(statSync(expected.path).mode & 0o777, 0o600);
    assert.deepEqual(readFileSync(expected.path), bytes);
    return { name, bytes, expected };
  });

  for (const { name, bytes, expected } of issued) {
    assert.deepEqual(issue(name, unexpected), expected);
    // Even a change that preserves the parsed JSON must not change the code.
    const edited = Buffer.concat([bytes, Buffer.from("\n")]);
    writeFileSync(expected.path, edited);
    assert.deepEqual(issue(name, unexpected), expected);
    // A supervisor without the original code cannot adopt or replace this file.
    const fresh = assignmentFiles(folder);
    assert.throws(() => fresh(name, () => bytes), { code: "EEXIST" });
    assert.deepEqual(readFileSync(expected.path), edited);
    unlinkSync(expected.path);
    assert.deepEqual(issue(name, unexpected), expected);
    assert(!existsSync(expected.path));
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log(
  "All three assignment codes stayed bound to the original bytes after edits and removal.",
);
