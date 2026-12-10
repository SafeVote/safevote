// Byte-for-byte native parity before and after the option reorder and key
// change. All signed fixtures are public. No secret input reaches this test.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { closedAmendedFixture } from "../tests/closed-amended-fixture.ts";
import { amendedTallyFixture } from "../tests/amended-tally-fixture.ts";
import { amendedFixture } from "../tests/amended-fixture.ts";
import type { Page } from "../tests/browser.ts";
import { item } from "../tests/helpers.ts";

export async function testAdmissions(page: Page, wasm: string, thread: string): Promise<void> {
  const f = amendedFixture();
  const cases: [Buffer, string?][] = [
    [item(f.prefixes, 2)],
    [f.valid],
    [f.stale, "ballot.state"],
    [f.retired, "ballot.credential"],
    [f.valid.subarray(0, -1), "invalid-wire"],
    [Buffer.of(0), "invalid-wire"],
  ];
  await compare(page, wasm, thread, f, "verifyAdmissions", cases);
}

export async function testAmendedCanvass(page: Page, wasm: string, thread: string): Promise<void> {
  const f = closedAmendedFixture();
  await compare(page, wasm, thread, f, "verifyAmendedCanvass", [
    [f.valid],
    [f.accepted],
    [f.rejected],
    [f.wrongVoting, "log.fingerprint"],
    [f.wrongCanvass, "log.fingerprint"],
    [f.late, "close.order"],
    [f.wrongTarget, "decision.target"],
    [f.valid.subarray(0, -1), "invalid-wire"],
    [Buffer.of(0), "invalid-wire"],
  ]);
}

export async function testAmendedTally(page: Page, wasm: string, thread: string): Promise<void> {
  const f = amendedTallyFixture();
  await compare(page, wasm, thread, f, "verifyAmendedTally", [
    [f.valid],
    [f.accepted],
    [f.empty],
    [f.wrongTotal, "tally.combine"],
    [f.extraPart, "tally.group"],
    [f.substituted, "proof.share"],
    [f.wrongFingerprint, "log.fingerprint"],
    [f.staleShares, "proof.share"],
    [f.valid.subarray(0, -1), "invalid-wire"],
    [Buffer.of(0), "invalid-wire"],
  ]);
}

async function compare(
  page: Page,
  wasm: string,
  thread: string,
  f: { pin: string; election: string },
  method: "verifyAdmissions" | "verifyAmendedCanvass" | "verifyAmendedTally",
  cases: [Buffer, string?][],
): Promise<void> {
  const command = {
    verifyAdmissions: "verify-admissions",
    verifyAmendedCanvass: "verify-amended-canvass",
    verifyAmendedTally: "verify-amended-tally",
  }[method];
  const expected = cases.map(([input, refusal]) => {
    const { status, error, stdout, stderr } = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", f.pin, f.election],
      input,
      1 << 20,
    );
    if (error) throw error;
    assert.equal(status, refusal ? 1 : 0, stderr.toString());
    assert.match(stdout.toString(), /^[^\r\n]+\n$/);
    const raw = stdout.subarray(0, -1);
    if (refusal) assert.equal(raw.toString(), "refuse " + refusal);
    return [...raw];
  });
  const replies = await page.evaluate(
    async (data) => {
      const bytes = (key: "wasm" | "pin" | "code") =>
        Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
      const binary = bytes("wasm");
      const pin = bytes("pin"),
        code = bytes("code");
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const answers: number[][][] = [];
      try {
        for (const client of [direct, worker]) {
          const empty = new Uint8Array(0);
          for (const [d, e, packet] of [
            [pin.slice(1), code, empty],
            [pin, new Uint8Array(33), empty],
            [pin, code, new Uint8Array(16 * 1024 * 1024 + 1)],
          ] as const) {
            try {
              await client[data.method]("test", d, e, packet);
              throw Error("accepted invalid public evidence input");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          const results: Uint8Array[] = [];
          for (const encoded of data.packets) {
            const packet = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
            const pending = client[data.method]("test", pin, code, packet);
            packet.fill(0);
            results.push(await pending);
          }
          // Reading all replies at the end checks ownership across reactor calls.
          answers.push(results.map((reply) => Array.from(reply)));
        }
      } finally {
        worker.close();
      }
      return answers;
    },
    {
      wasm,
      thread,
      method,
      pin: Buffer.from(f.pin, "hex").toString("base64"),
      code: Buffer.from(f.election, "hex").toString("base64"),
      packets: cases.map(([input]) => input.toString("base64")),
    },
  );
  assert.deepEqual(replies, [expected, expected]);
}
