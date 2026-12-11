import assert from "node:assert/strict";
import type { Page } from "../tests/browser.ts";
import { logEntryVectors } from "../tests/log-entry-vectors.ts";
import { decodeLogEntry } from "../clients/typescript/safevote.ts";
import { checkedEntryResult, parseEntryReply } from "../clients/typescript/log-entry.ts";

export async function testLogEntry(page: Page, wasm: string, thread: string): Promise<void> {
  const vectors = logEntryVectors();
  const executable = ".lake/build/bin/safevote";
  for (const { raw, expected } of vectors) {
    const bytes = Buffer.from(raw, "hex");
    assert.deepEqual(decodeLogEntry(executable, bytes), expected);
  }
  assert.throws(() => decodeLogEntry(executable, Buffer.alloc(65536)), /invalid-log-entry-input/);
  const valid = vectors[0]?.expected;
  assert(valid?.ok);
  for (const patch of [
    { version: "18446744073709551616" },
    { version: 1 },
    { critical: 1 },
    { id: "00" },
    { publicFieldsCbor: "a0" },
    { publicFieldsCbor: "810" },
    { extra: "field" },
  ]) {
    assert.throws(() => checkedEntryResult({ ...valid, entry: { ...valid.entry, ...patch } }, 128));
  }
  assert.throws(() => parseEntryReply(Buffer.from("refuse encoding.depth"), 128, 0));
  const result = await page.evaluate(
    async ({ moduleBytes, workerSource, inputs }) => {
      const binary = Uint8Array.from(atob(moduleBytes), (ch) => ch.charCodeAt(0));
      const direct = await globalThis.SafeVoteFormat2.createFormat2(binary);
      const worker = await globalThis.Format2Worker.createFormat2Worker(binary, workerSource);
      try {
        const replies = [];
        for (const raw of inputs) {
          const bytes = Uint8Array.from(atob(raw), (ch) => ch.charCodeAt(0));
          replies.push([direct.decodeLogEntry(bytes), await worker.decodeLogEntry(bytes)]);
        }
        const capped = [];
        for (const client of [direct, worker]) {
          try {
            await client.decodeLogEntry(new Uint8Array(65536));
            capped.push(false);
          } catch (error) {
            capped.push(error instanceof RangeError && error.message === "invalid-log-entry-input");
          }
        }
        return { replies, capped };
      } finally {
        worker.close();
      }
    },
    {
      moduleBytes: wasm,
      workerSource: thread,
      inputs: vectors.map(({ raw }) => Buffer.from(raw, "hex").toString("base64")),
    },
  );
  assert.deepEqual(
    result.replies,
    vectors.map(({ expected }) => [expected, expected]),
  );
  assert.deepEqual(result.capped, [true, true]);
}
