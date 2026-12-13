// Pipe one test ballot through Lean and the enrolled device. The voter helper
// keeps the same child alive between reviewing the tracker and returning its signature.
import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import type { PublicAccount } from "../../remote/format2/setup.ts";
import { frame, type Pins } from "../../remote/format2/recording.ts";

const draft = fileURLToPath(new URL("../../.lake/build/bin/test-open-draft", import.meta.url));

function requireReply(ok: unknown): asserts ok {
  if (!ok) throw Error("invalid-open-draft-response");
}

export async function openVoter(
  pins: Pins,
  history: Buffer,
  account: PublicAccount,
  choice: 0 | 1 | 2,
  sign: (message: Buffer, tracker: string) => Promise<Buffer>,
): Promise<{ tracker: string; packet: Buffer }> {
  if (
    !/^[0-9a-f]{64}$/.test(pins.definition) ||
    !/^[0-9a-f]{64}$/.test(pins.election) ||
    account.handle.length !== 32 ||
    (choice !== 0 && choice !== 1 && choice !== 2)
  )
    throw Error("invalid-wire");
  const child = spawn(draft, [], { stdio: ["pipe", "pipe", "pipe"], env: {} });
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
      requireReply(Buffer.isBuffer(block));
      if (tracker === undefined) {
        review = Buffer.concat([review, block]);
        requireReply(review.length <= (1 << 20) + 4);
        if (review.length < 4) continue;
        const n = review.readUInt32BE(0);
        requireReply(n > 32 && n <= 1 << 20);
        if (review.length < n + 4) continue;
        requireReply(review.length === n + 4);
        tracker = review.toString("hex", 4, 36);
        child.stdin.end(frame(await sign(review.subarray(36), tracker)));
      } else {
        received += block.length;
        requireReply(received <= 16 << 20);
        parts.push(block);
      }
    }
    const status = await exit,
      error = await stderr;
    if (failed) throw failed;
    if (status === 1) {
      requireReply(received === 0);
      const refusal = /^refuse ([a-z][a-z0-9.-]*)\n$/.exec(error);
      requireReply(refusal?.[1]);
      throw Error(refusal[1]);
    }
    requireReply(status === 0 && error === "" && tracker);
    const packet = Buffer.concat(parts);
    requireReply(packet.toString("ascii", 0, 4) === "SVB1");
    return { tracker, packet };
  } finally {
    child.stdin.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
}
