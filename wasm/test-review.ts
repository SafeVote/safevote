// Compare the original Lean bytes for an external clock policy and for
// separately authenticated deliveries. Only synthetic public evidence enters
// the page. All key generation and signing stays in the Node fixture.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { tallyLimit } from "../clients/typescript/tally-response.ts";
import { amendedTallyFixture } from "../tests/amended-tally-fixture.ts";
import type { Page } from "../tests/browser.ts";
import { fieldsOf, item, parse } from "../tests/helpers.ts";
import { clockPolicy, frameReview, reviewFixture } from "../tests/review-fixture.ts";
import { witnessQuorumsFixture } from "../tests/witness-quorums-fixture.ts";

type Sample = ReturnType<typeof reviewFixture>;

function native(sample: Sample, expectation: boolean | string): Buffer {
  const { pin, election, policy, left, right } = sample;
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-review", "test", pin, election, policy.toString("hex")],
    frameReview(left, right),
    1024 * 1024 + 1,
  );
  if (child.error) throw child.error;
  assert.equal(child.status, typeof expectation === "string" ? 1 : 0);
  assert.equal(child.stdout.at(-1), 10);
  const bytes = child.stdout.subarray(0, -1);
  if (typeof expectation === "string") assert.equal(bytes.toString(), "refuse " + expectation);
  else assert.equal(fieldsOf(parse(bytes.toString()))["satisfied"], expectation);
  return bytes;
}

export async function testReview(page: Page, wasm: string, thread: string): Promise<void> {
  const signed = reviewFixture();
  const changed = Buffer.from(signed.right);
  // The signature immediately follows the four-byte magic and eight-byte time.
  changed[12] = changed.readUInt8(12) ^ 1;
  const f = witnessQuorumsFixture();
  const plain = {
    pin: f.pin,
    election: f.election,
    policy: clockPolicy(),
    left: f.oldExtra,
    right: f.future,
  };
  const g = amendedTallyFixture();
  const badPolicy = clockPolicy();
  badPolicy[4] = 2;
  const cases: [Sample, boolean | string][] = [
    [signed, true],
    [{ ...signed, right: changed }, "source.signature"],
    [plain, false],
    [{ ...signed, pin: "00".repeat(32) }, "source.signature"],
    [{ ...signed, election: "00".repeat(32) }, "source.signature"],
    [{ ...plain, policy: badPolicy }, "invalid-arguments"],
    [
      {
        pin: g.pin,
        election: g.election,
        policy: clockPolicy(true),
        left: g.valid,
        right: g.valid,
      },
      true,
    ],
  ];
  const expected = cases.map(([sample, result]) => native(sample, result));
  // A forged reply with well-shaped matching histories is still invalid
  // if the window assessment has the wrong structure.
  const forged = fieldsOf(parse(item(expected, 0).toString()));
  fieldsOf(fieldsOf(forged["assessment"])["right"])["inWindow"] = "all";
  const replies = await page.evaluate(
    async (data) => {
      const unpack = (i: number) => {
        const sample = data.cases[i];
        if (!sample) throw Error("missing review sample");
        const bytes = (key: keyof typeof sample) =>
          Uint8Array.from(atob(sample[key]), (c) => c.charCodeAt(0));
        return [
          bytes("pin"),
          bytes("code"),
          bytes("policy"),
          bytes("left"),
          bytes("right"),
        ] as const;
      };
      const binary = Uint8Array.from(atob(data.wasm), (c) => c.charCodeAt(0));
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const answers: number[][][] = [];
      const over = new Uint8Array(data.limit + 3417 + 1);
      const [pin, code, policy, left, right] = unpack(0);
      const ordinary = unpack(2);
      try {
        for (const client of [direct, worker]) {
          for (const args of [
            [pin.subarray(1), code, policy, left, right],
            [pin, new Uint8Array(33), policy, left, right],
            [pin, code, policy.subarray(1), left, right],
            [pin, code, ordinary[2].subarray(1), ordinary[3], ordinary[4]],
            [pin, code, policy, new Uint8Array(), right],
            [pin, code, policy, over, right],
            [pin, code, policy, left, over],
            [pin, code, ordinary[2], ordinary[3], over.subarray(0, data.limit + 1)],
          ] as const) {
            try {
              await client.verifyReview("test", ...args);
              throw Error("accepted invalid review argument");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          const results: Uint8Array[] = [];
          for (let i = 0; i < data.cases.length; i++) {
            const args = unpack(i);
            const pending = client.verifyReview("test", ...args);
            for (const bytes of args) bytes.fill(0);
            results.push(await pending);
          }
          // Later calls cannot change the owned bytes of earlier results.
          answers.push(results.map((bytes) => Array.from(bytes)));
        }
      } finally {
        worker.close();
      }
      const fake = await Format2Worker.createFormat2Worker(
        binary,
        "onmessage=({data})=>postMessage({id:data.id,value:data.job.kind==='init'?'ready':new TextEncoder().encode(" +
          JSON.stringify(data.forged) +
          ")})",
      );
      try {
        for (const reason of ["wasm-reply", "wasm-closed"]) {
          try {
            await fake.verifyReview("test", pin, code, policy, left, right);
            throw Error("accepted forged review");
          } catch (error) {
            if (!(error instanceof Error) || error.message !== reason) throw error;
          }
        }
      } finally {
        fake.close();
      }
      return answers;
    },
    {
      wasm,
      thread,
      limit: tallyLimit,
      forged: JSON.stringify(forged),
      cases: cases.map(([sample]) => ({
        pin: Buffer.from(sample.pin, "hex").toString("base64"),
        code: Buffer.from(sample.election, "hex").toString("base64"),
        policy: sample.policy.toString("base64"),
        left: sample.left.toString("base64"),
        right: sample.right.toString("base64"),
      })),
    },
  );
  const rows = expected.map((bytes) => Array.from(bytes));
  assert.deepEqual(replies, [rows, rows]);
}
