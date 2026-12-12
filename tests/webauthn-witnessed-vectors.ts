// The election generator supplies the tracker and enrollment challenge. Only
// the Chromium authenticator signs them; the generator never receives its key.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fieldsOf, parse, textOf } from "./helpers.ts";
import { encode } from "./reference/cbor.ts";

export async function witnessedVectors(
  pk: number[],
  sign: (challenge: number[]) => Promise<number[][]>,
): Promise<void> {
  const generator = spawn(process.execPath, ["tests/generate-views.ts", "--platform-ballot"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited: Promise<unknown[]> = once(generator, "exit");
  const reader = createInterface({ input: generator.stdout });
  try {
    generator.stdin.write(Buffer.from(pk).toString("base64") + "\n");
    const lines = reader[Symbol.asyncIterator]();
    const header = await lines.next();
    assert(!header.done, "missing signed election context");
    const fields = fieldsOf(parse(header.value));
    const challenge = Buffer.from(textOf(fields["challenge"]), "base64");
    const tracker = Buffer.from(textOf(fields["tracker"]), "base64");
    assert.equal(challenge.length, 32);
    assert.equal(tracker.length, 32);
    const other = Buffer.alloc(32);
    assert(!tracker.equals(other));
    async function assertion(value: Buffer) {
      const signature = await sign([...value]);
      const wire = encode(
        { depth: 4, size: 4213 },
        signature.map((bytes) => Buffer.from(bytes)),
      );
      assert(wire.ok);
      return Buffer.from(wire.bytes).toString("base64");
    }
    generator.stdin.end(
      JSON.stringify({
        enrollment: await assertion(challenge),
        ballot: await assertion(tracker),
        wrong: await assertion(other),
      }) + "\n",
    );
    const output: string[] = [];
    for await (const line of lines) output.push(line);
    const [status, signal] = await exited;
    assert.equal(signal, null);
    assert.equal(status, 0);
    assert.equal(output.length, 14);
    await new Promise<void>((resolve, reject) =>
      process.stdout.write(output.join("\n") + "\n", (error) =>
        error ? reject(error) : resolve(),
      ),
    );
  } finally {
    reader.close();
    generator.kill();
  }
}
