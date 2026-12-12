// Public fixture bytes first, followed by a signature for each decision made by the intake runner.
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { fieldsOf, parse, textOf } from "./helpers.ts";

async function publish(value: Record<string, string> | string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(JSON.stringify(value) + "\n", (error) =>
      error ? reject(error) : resolve(),
    );
  });
}

export async function serveTimedElection(
  packets: Record<string, Uint8Array>,
  subjects: string[],
  sign: (subject: Buffer, code: string, time: bigint) => Uint8Array,
): Promise<void> {
  const pending = new Set(subjects);
  assert.equal(pending.size, 2);
  const input = createInterface({ input: process.stdin });
  const requests = input[Symbol.asyncIterator]();
  try {
    await publish(
      Object.fromEntries(
        Object.entries(packets).map(([name, value]) => [
          name,
          Buffer.from(value).toString("base64"),
        ]),
      ),
    );
    while (pending.size > 0) {
      const next = await requests.next();
      assert(!next.done, "missing observed intake decision");
      const { subject, code, where, time } = fieldsOf(parse(next.value));
      const tracker = textOf(subject);
      assert(pending.delete(tracker), "unexpected or repeated tracker");
      assert(code === "intake.not-open" || code === "intake.closed");
      assert.equal(where, "window");
      assert(typeof time === "number" && Number.isSafeInteger(time) && time >= 0);
      const body = sign(Buffer.from(tracker, "hex"), code, BigInt(time));
      await publish(Buffer.from(body).toString("base64"));
    }
  } finally {
    input.close();
  }
}
