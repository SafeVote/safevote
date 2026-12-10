import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { recordedFixture, revisionFixture, viewFixture } from "./recorded-fixture.ts";

// A malformed pair with one empty view is below the former 256 KiB cutoff.
// Check the descriptor before reading so a regression fails without waiting for EOF.
const { definition, election, evidence, expectedRecording } = recordedFixture();
const backing = Buffer.alloc(1024 * 1024 + 33, 0x55);
const large = backing.subarray(11, -9);
large[0] = 0;
large[large.length - 1] = 255;
for (const input of [views(Buffer.alloc(0), evidence), large]) {
  const digest = runPublicVerifier(
    process.execPath,
    [
      "-e",
      `const fs = require("node:fs");
       if (process.platform === "darwin") {
         const stat = fs.fstatSync(0);
         if (!stat.isFile() || stat.nlink !== 0) process.exit(1);
       }
       process.stdout.write(require("node:crypto").createHash("sha256").update(fs.readFileSync(0)).digest());`,
    ],
    input,
  );
  if (digest.error) throw digest.error;
  assert.equal(digest.status, 0, digest.stderr.toString());
  assert.deepEqual(digest.stdout, createHash("sha256").update(input).digest());
}
const pin = Buffer.from(definition, "base64").toString("hex");
const code = Buffer.from(election, "base64").toString("hex");
const args = ["test", pin, code];
function check(parameters: string[], input: Buffer, status: number, answer: string): void {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-recorded", ...parameters],
    input,
  );
  if (child.error) throw child.error;
  assert.equal(child.status, status, child.stderr.toString());
  assert.equal(child.stdout.toString(), answer + "\n");
}
const tracker = Buffer.from(expectedRecording.tracker).toString("hex");
const root = Buffer.from(expectedRecording.root).toString("hex");
check(args, evidence, 0, `recorded ${tracker} ${root} ${expectedRecording.index}`);
check(["live", pin, code], evidence, 1, "refuse definition.invalid");
check(["test", code, pin], evidence, 1, "refuse row.body-digest");
check(["test", pin, pin], evidence, 1, "refuse lock.code");
check(["test", pin.slice(2), code], Buffer.alloc(0), 1, "refuse invalid-arguments");
check(["invalid", pin, code], Buffer.alloc(0), 1, "refuse invalid-arguments");
check(args, evidence.subarray(0, -1), 1, "refuse invalid-wire");
check(args, Buffer.concat([evidence, Buffer.alloc(1)]), 1, "refuse invalid-wire");
check(args, Buffer.alloc(4 * 1024 * 1024 + 1), 1, "refuse invalid-wire");
console.log("Native recorded-ballot CLI matched the independent tracker, checkpoint and position.");

const revision = revisionFixture();
const revisedArgs = ["test", revision.pin, revision.election];
check(revisedArgs, revision.current, 0, `recorded ${revision.tracker} ${revision.root} 9`);
check(revisedArgs, revision.earlier, 0, `recorded ${revision.earlierTracker} ${revision.root} 7`);
for (const [name, bytes, reason] of revision.refusals) {
  try {
    check(revisedArgs, bytes, 1, `refuse ${reason}`);
  } catch (cause) {
    throw new Error("Unexpected result for " + name, { cause });
  }
}
console.log(
  "Both revisions verified at their own positions. Missing and substituted history refused.",
);

// A pair of valid recording proofs can refer to different ballot positions
// within the same log. Equality of the two witnessed histories is allowed.
function views(first: Buffer, second: Buffer, length = first.length): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(length);
  return Buffer.concat([size, first, second]);
}
function compareViews(parameters: string[], input: Buffer, status: number, answer: string): void {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-extension", ...parameters],
    input,
  );
  if (child.error) throw child.error;
  assert.equal(child.status, status, child.stderr.toString());
  assert.equal(child.stdout.toString(), answer + "\n");
}
const pair = views(revision.earlier, revision.current);
compareViews(revisedArgs, pair, 0, `consistent ${revision.root} 10 ${revision.root} 10`);
compareViews(args, views(evidence, evidence), 0, `consistent ${root} 8 ${root} 8`);
compareViews(revisedArgs, views(revision.earlier, evidence), 1, "refuse row.body-digest");
compareViews(revisedArgs, pair.subarray(0, -1), 1, "refuse invalid-wire");
compareViews(["live", pin, code], views(evidence, evidence), 1, "refuse definition.invalid");
compareViews([], Buffer.alloc(0), 1, "refuse invalid-arguments");
for (const broken of [
  Buffer.alloc(3),
  views(Buffer.alloc(0), evidence),
  views(evidence, Buffer.alloc(0)),
  views(evidence, evidence, 0xffffffff),
  views(evidence, evidence, evidence.length + 1),
  views(Buffer.alloc(4 * 1024 * 1024 + 1), evidence),
  views(evidence, Buffer.alloc(4 * 1024 * 1024 + 1)),
])
  compareViews(args, broken, 1, "refuse invalid-wire");
console.log("Two-view framing, independent pins and equal authenticated views passed.");
const v = viewFixture();
const viewArgs = ["test", v.pin, v.election];
compareViews(viewArgs, views(v.old, v.later), 0, `consistent ${v.oldRoot} 8 ${v.laterRoot} 10`);
compareViews(viewArgs, views(v.old, v.fork), 0, `consistent ${v.oldRoot} 8 ${v.forkRoot} 10`);
compareViews(viewArgs, views(v.later, v.old), 1, "refuse log.consistency");
compareViews(viewArgs, views(v.later, v.fork), 1, "refuse log.consistency");
console.log("Signed extensions accepted, signed rollback and divergent replacement refused.");
