import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { recordedFixture } from "./recorded-fixture.ts";

const { definition, election, evidence, expectedRecording } = recordedFixture();
const pin = Buffer.from(definition, "base64").toString("hex");
const code = Buffer.from(election, "base64").toString("hex");
const args = ["test", pin, code];
function check(parameters: string[], input: Buffer, status: number, answer: string): void {
  const child = spawnSync(".lake/build/bin/safevote", ["verify-recorded", ...parameters], {
    input,
    encoding: "utf8",
  });
  assert.equal(child.status, status, child.stderr);
  assert.equal(child.stdout, answer + "\n");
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
