// Independent framing for the public native test vector in tests/Ceremony.lean.
// The page receives only public synthetic evidence and two independent pins.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Page } from "../tests/browser.ts";
import { item } from "../tests/helpers.ts";

function u32(n: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}

export async function testRecorded(page: Page, wasm: string, thread: string): Promise<void> {
  const fixture = readFileSync("tests/fixtures/ceremony.txt", "utf8").trim().split(/\r?\n/);
  assert.equal(fixture.length, 26);
  const bytes = (i: number) => Buffer.from(item(fixture, i), "base64");
  const frame = (i: number) => {
    const raw = bytes(i);
    return Buffer.concat([u32(raw.length), raw]);
  };
  // Definition, head, leaf, credential, signed note, lock and header. Then
  // eight log entries, six ceremony bodies, an empty path and one part.
  const prefix = Buffer.concat([
    ...[7, 8, 6, 0, 0, 1].map(u32),
    ...[0, 5, 6, 7, 9, 24, 25, 10, 11, 12, 13, 14, 15, 16, 17].map(frame),
  ]);
  const evidence = Buffer.concat([prefix, ...[18, 19, 20, 21, 22, 23, 8].map(frame)]);
  assert.equal(frame(18).length, frame(19).length);
  // Freeze the tracker from the last entry and the independent RFC 6962
  // root of all eight encoded entries, not values reported by either client.
  const expectedRecording = {
    tracker: [
      ...Buffer.from("41fa532a91e17469967703dfea3ad3f3210488cf0ca1b5a47f35d57f131a3979", "hex"),
    ],
    root: [
      ...Buffer.from("456fb6790c0416722537835c51da24a93acb75e38b21135c3a1f8ba60e27e3b8", "hex"),
    ],
    index: 7,
  };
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
      definition: item(fixture, 1),
      election: item(fixture, 2),
      wire: evidence.toString("base64"),
      first: prefix.length,
      width: frame(18).length,
    },
  );
  assert.deepEqual(results, [expectedRecording, expectedRecording]);
}
