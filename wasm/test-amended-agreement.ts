// Exercise the independent public SVX1 comparison, including malformed
// evidence on either side. The expected root is over the fixture's raw rows.
import assert from "node:assert/strict";
import { treeHash } from "../tests/reference/log.ts";
import { amendedTallyFixture } from "../tests/amended-tally-fixture.ts";
import type { Page } from "../tests/browser.ts";
import { tallyLimit } from "../clients/typescript/tally-response.ts";
import { agreementInput } from "./format2-input.ts";

export async function testAmendedAgreement(
  page: Page,
  wasm: string,
  thread: string,
): Promise<void> {
  const f = amendedTallyFixture();
  const pin = Buffer.from(f.pin, "hex"),
    code = Buffer.from(f.election, "hex");
  // The budget applies independently to each packet. Exercise the exact
  // pair limit without retaining two 16 MiB inputs in the browser.
  const atLimit = new Uint8Array(tallyLimit);
  const { bytes: frame } = agreementInput("amended-agreement", "test", pin, code, atLimit, atLimit);
  assert.equal(frame.length, 68 + 2 * tallyLimit);
  assert.equal(new DataView(frame.buffer).getUint32(64), tallyLimit);
  const replies = await page.evaluate(
    async (data) => {
      const bytes = (key: Exclude<keyof typeof data, "limit">) =>
        Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
      const binary = bytes("wasm"),
        d = bytes("pin"),
        e = bytes("code"),
        valid = bytes("valid");
      const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const answers: string[][] = [];
      try {
        const direct = await SafeVoteFormat2.createFormat2(binary);
        const zero = new Uint8Array(),
          over = new Uint8Array(data.limit + 1);
        const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
        for (const client of [direct, worker]) {
          for (const [p, c, left, right] of [
            [d.slice(1), e, valid, valid],
            [d, new Uint8Array(33), valid, valid],
            [d, e, zero, valid],
            [d, e, valid, zero],
            [d, e, over, valid],
            [d, e, valid, over],
          ] as const) {
            try {
              await client.verifyAmendedAgreement("test", p, c, left, right);
              throw Error("accepted invalid SVX1 pair");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          const results: Uint8Array[] = [];
          for (const [left, right] of [
            [valid, valid],
            [valid, bytes("empty")],
            [bytes("wrong"), valid],
            [valid.subarray(1), valid],
            [valid, valid.subarray(0, -1)],
          ] as const) {
            const a = left.slice(),
              b = right.slice();
            const response = client.verifyAmendedAgreement("test", d, e, a, b);
            a.fill(0);
            b.fill(0);
            results.push(await response);
          }
          answers.push(results.map((reply) => decoder.decode(reply)));
        }
      } finally {
        worker.close();
      }
      return answers;
    },
    {
      wasm,
      thread,
      limit: tallyLimit,
      pin: pin.toString("base64"),
      code: code.toString("base64"),
      valid: f.valid.toString("base64"),
      empty: f.empty.toString("base64"),
      wrong: f.wrongTotal.toString("base64"),
    },
  );
  const expected = [
    "agreed " + Buffer.from(treeHash(f.entries)).toString("hex") + " " + String(f.entries.length),
    "refuse log.canvass-conflict",
    "refuse tally.combine",
    "refuse invalid-wire",
    "refuse invalid-wire",
  ];
  assert.deepEqual(replies, [expected, expected]);
}
