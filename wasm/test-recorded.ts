import assert from "node:assert/strict";
import type { Page } from "../tests/browser.ts";
import { recordedFixture } from "../tests/recorded-fixture.ts";

export async function testRecorded(page: Page, wasm: string, thread: string): Promise<void> {
  const {
    definition,
    election,
    evidence,
    first: offset,
    width: span,
    expectedRecording,
  } = recordedFixture();
  const results = await page.evaluate(
    async (setup) => {
      const { source, first, width } = setup;
      const decode = (key: "encoded" | "definition" | "election" | "wire") =>
        Uint8Array.from(atob(setup[key]), (c) => c.charCodeAt(0));
      const binary = decode("encoded");
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, source, { timeoutMs: 120000 });
      const pin = decode("definition"),
        code = decode("election"),
        input = decode("wire");
      const wrongIndex = input.slice();
      new DataView(wrongIndex.buffer).setUint32(0, 8);
      const trailing = new Uint8Array(input.length + 1);
      trailing.set(input);
      const swapped = input.slice();
      swapped.set(input.subarray(first + width, first + 2 * width), first);
      swapped.set(input.subarray(first, first + width), first + width);
      const wrongPart = input.slice();
      wrongPart[wrongPart.length - 1] = (wrongPart.at(-1) ?? 0) ^ 1;
      const checked = [];
      try {
        for (const client of [direct, worker]) {
          for (const [a, b, data] of [
            [pin.slice(1), code, input],
            [pin, new Uint8Array(33), input],
            [pin, code, new Uint8Array(4 * 1024 * 1024 + 1)],
          ] as const) {
            try {
              await client.verifyRecorded("test", a, b, data);
              throw Error("unbounded recorded input");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          for (const [mode, digest, data, expected] of [
            ["live", pin, input, "definition.invalid"],
            ["test", code, input, "row.body-digest"],
            ["test", pin, wrongIndex, "log.inclusion"],
            ["test", pin, input.subarray(0, -1), "invalid-wire"],
            ["test", pin, trailing, "invalid-wire"],
            ["test", pin, swapped, "row.body-digest"],
          ] as const) {
            const result = await client.verifyRecorded(mode, digest, code, data);
            if (result.ok || result.error !== expected)
              throw Error(
                "expected " + expected + ", got " + (result.ok ? "success" : result.error),
              );
          }
          // Split late failures across the two paths to limit full ceremony replays.
          const late =
            client === direct
              ? direct.verifyRecorded("test", pin, pin, input)
              : await worker.verifyRecorded("test", pin, code, wrongPart);
          const reason = client === direct ? "lock.code" : "ballot.part";
          if (late.ok || late.error !== reason)
            throw Error("expected " + reason + ", got " + (late.ok ? "success" : late.error));
          const result = await client.verifyRecorded("test", pin, code, input);
          if (!result.ok) throw Error("recorded ballot refused: " + result.error);
          checked.push({
            index: result.index,
            tracker: [...result.tracker],
            root: [...result.root],
          });
        }
        return checked;
      } finally {
        worker.close();
      }
    },
    {
      encoded: wasm,
      source: thread,
      definition,
      election,
      wire: evidence.toString("base64"),
      first: offset,
      width: span,
    },
  );
  assert.deepEqual(results, [expectedRecording, expectedRecording]);
}
