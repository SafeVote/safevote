// Exercise the key holder's verified-prefix cache with real signed rows.
// The count-stream host tests separately cover malformed native replies.
import assert from "node:assert/strict";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { keyVerifier, type KeyVerifier } from "../remote/format2/key-verifier.ts";
import { frame } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import { manyContestFixture } from "./many-contest-fixture.ts";

const { pins, closed, rows, statements } = await manyContestFixture(2);
const pairs = rows.map((row) => Buffer.concat([frame(row.entry), frame(row.body)]));
const first = item(pairs, 0);
const second = item(pairs, 1);
const mismatch = { message: "custody-mismatch" };
const failure = { message: "verifier-failure" };

// Keep the real native process and its pipes. Capture only its lifetime.
const builtin = process.getBuiltinModule("node:child_process");
const spawn = builtin.spawn;
const children: ChildProcess[] = [];
let reaped = 0;
function capture(command: string, args: readonly string[], options: SpawnOptions) {
  assert.equal(args[0], "check-count-stream");
  const child = spawn(command, args, options);
  children.push(child);
  child.once("close", () => reaped++);
  return child;
}
async function session(
  work: (v: KeyVerifier, child: ChildProcess) => Promise<void>,
  expected = statements,
) {
  const index = children.length;
  const v = keyVerifier(pins, closed, expected);
  try {
    await work(v, item(children, index));
  } finally {
    await v.close();
  }
  assert.throws(() => v.active(), mismatch);
  assert.equal(children.length, index + 1);
  assert.equal(reaped, children.length);
}

Object.defineProperty(builtin, "spawn", { value: capture });
syncBuiltinESMExports();
try {
  await session(async (v) => {
    await v.prefix([]);
    const copy = Buffer.from(first);
    const verify = v.candidate([], copy);
    copy.fill(0);
    await verify;
    // The signer saved its reply, but the recorder missed it.
    await v.prefix([]);
    await v.candidate([], first);
    await assert.rejects(v.candidate([], second), mismatch);
    await assert.rejects(v.candidate([second], second), mismatch);
    await v.prefix([first]);
    await v.candidate([first], second);
    assert.equal(reaped, 1);
    await v.candidate([first], second);
    await v.prefix(pairs);
    v.active();
    await assert.rejects(v.prefix([]), mismatch);
  });

  // A fresh verifier must replay the saved first row in order to accept
  // the second row, even when the previous session completed normally.
  await session(async (v) => {
    await v.prefix([first]);
    await v.candidate([first], second);
    await v.prefix(pairs);
  });
  await session(async (v) => {
    const corrupted = Buffer.from(first);
    corrupted[corrupted.length - 1] = corrupted.readUInt8(corrupted.length - 1) ^ 1;
    await assert.rejects(v.prefix([corrupted]), { message: "row.body-digest" });
    assert.throws(() => v.active(), mismatch);
  });
  await session(
    async (v) => {
      await v.prefix([first]);
      await assert.rejects(v.candidate([first], second), mismatch);
      assert.throws(() => v.active(), mismatch);
    },
    [item(statements, 0), item(statements, 0)],
  );

  await session(async (v) => {
    await v.prefix([first]);
  });
  await session(async (v, child) => {
    await v.prefix([first]);
    const exit = once(child, "close");
    assert(child.kill("SIGKILL"));
    await exit;
    assert.throws(() => v.active(), failure);
    await assert.rejects(v.prefix([first]), failure);
    await assert.rejects(v.candidate([first], second), failure);
  });
} finally {
  Object.defineProperty(builtin, "spawn", { value: spawn });
  syncBuiltinESMExports();
}
console.log(
  "Key holder checked exact count retries, restart, statement mismatch and verifier loss.",
);
