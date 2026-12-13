// Pipe one test ballot through Lean and the enrolled device. The voter helper
// keeps the same child alive between reviewing the tracker and returning its signature.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import type { PublicAccount } from "../remote/format2/setup.ts";
import { frame, type Pins } from "../remote/format2/recording.ts";

export async function openVoter(
  pins: Pins,
  history: Buffer,
  account: PublicAccount,
  choice: 0 | 1 | 2,
  sign: (message: Buffer) => Promise<Buffer>,
): Promise<{ tracker: string; packet: Buffer }> {
  const child = spawn(".lake/build/bin/test-open-draft", [], { stdio: ["pipe", "pipe", "pipe"] });
  const stderr = text(child.stderr);
  let failed: Error | undefined;
  child.on("error", (error) => {
    failed = error;
  });
  child.stdin.on("error", (error) => {
    failed = error;
  });
  const exit = new Promise<number | null>((resolve) => child.once("close", resolve));
  try {
    child.stdin.write(
      Buffer.concat([
        Buffer.from(pins.definition, "hex"),
        Buffer.from(pins.election, "hex"),
        account.handle,
        frame(account.credential),
        frame(history),
        Buffer.of(choice),
      ]),
    );
    let review = Buffer.alloc(0),
      tracker: string | undefined;
    const parts: Buffer[] = [];
    let received = 0;
    for await (const raw of child.stdout) {
      const block: unknown = raw;
      assert(Buffer.isBuffer(block));
      if (tracker === undefined) {
        review = Buffer.concat([review, block]);
        assert(review.length <= (1 << 20) + 4);
        if (review.length < 4) continue;
        const n = review.readUInt32BE(0);
        assert(n > 32 && n <= 1 << 20);
        if (review.length < n + 4) continue;
        assert.equal(review.length, n + 4);
        tracker = review.toString("hex", 4, 36);
        child.stdin.end(frame(await sign(review.subarray(36))));
      } else {
        received += block.length;
        assert(received <= 16 << 20);
        parts.push(block);
      }
    }
    const status = await exit,
      error = await stderr;
    if (failed) throw failed;
    if (status === 1) {
      assert.equal(received, 0);
      const refusal = /^refuse ([a-z][a-z0-9.-]*)\n$/.exec(error);
      assert(refusal?.[1], error);
      throw Error(refusal[1]);
    }
    assert.equal(status, 0, error);
    assert.equal(error, "");
    assert(tracker);
    const packet = Buffer.concat(parts);
    assert.equal(packet.toString("ascii", 0, 4), "SVB1");
    return { tracker, packet };
  } finally {
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
}
