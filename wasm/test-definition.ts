// Run real public histories in both browser clients and compare exact native
// replies, including diagnostics for a stale signed ballot and mismatched part.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import type { Page } from "../tests/browser.ts";
import { definitionFixture } from "../tests/definition-fixture.ts";

export async function testDefinition(page: Page, wasm: string, thread: string): Promise<void> {
  const f = definitionFixture();
  const oracle = (command: string, input: Buffer, refusal?: string) => {
    const { status, stdout, stderr, error } = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", f.pin, f.election],
      input,
      1 << 20,
    );
    if (error) throw error;
    assert.equal(status, refusal ? 1 : 0, stderr.toString());
    assert.match(stdout.toString(), /^[^\r\n]+\n$/);
    const text = stdout.subarray(0, -1).toString();
    if (refusal) assert.equal(text, "refuse " + refusal);
    return text;
  };
  const expected = [
    oracle("verify-definition", f.valid),
    oracle("verify-definition", f.stale, "ballot.state"),
    oracle("verify-definition", f.valid.subarray(0, -1), "invalid-wire"),
    oracle("verify-amended-ballot", f.recorded),
    oracle("verify-amended-ballot", f.staleBallot, "ballot.state"),
    oracle("verify-amended-ballot", f.wrongPart, "ballot.part"),
    oracle("verify-amended-ballot", f.recorded.subarray(0, -1), "invalid-wire"),
  ];
  assert.equal(expected[3], "recorded " + f.tracker + " " + f.root + " " + String(f.index));
  const replies = await page.evaluate(
    async (data) => {
      const bytes = (key: keyof typeof data) =>
        Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
      const hexBytes = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
      const hex = (value: Uint8Array) => Array.from(value, (b) => hexBytes[b]).join("");
      const binary = bytes("wasm");
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const pin = bytes("pin");
      const code = bytes("code");
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const large = new Uint8Array(16 * 1024 * 1024 + 1);
      const answers: string[][] = [];
      try {
        for (const client of [direct, worker]) {
          for (const method of ["verifyDefinition", "verifyAmendedBallot"] as const) {
            for (const [d, e, input] of [
              [pin.slice(1), code, bytes("valid")],
              [pin, new Uint8Array(33), bytes("valid")],
              [pin, code, large],
            ] as const) {
              try {
                await client[method]("test", d, e, input);
                throw Error("accepted invalid definition input");
              } catch (error) {
                if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                  throw error;
              }
            }
          }
          const reports: Uint8Array[] = [];
          for (const packet of [bytes("valid"), bytes("stale"), bytes("valid").subarray(0, -1)]) {
            const pending = client.verifyDefinition("test", pin, code, packet);
            packet.fill(0);
            reports.push(await pending);
          }
          const ballots: string[] = [];
          for (const packet of [
            bytes("recorded"),
            bytes("staleBallot"),
            bytes("wrongPart"),
            bytes("recorded").subarray(0, -1),
          ]) {
            const pending = client.verifyAmendedBallot("test", pin, code, packet);
            packet.fill(0);
            const reply = await pending;
            ballots.push(
              reply.ok
                ? "recorded " +
                    hex(reply.tracker) +
                    " " +
                    hex(reply.root) +
                    " " +
                    String(reply.index)
                : "refuse " + reply.error,
            );
          }
          // Read the earlier response again after multiple calls into the same reactor.
          answers.push([...reports.map((report) => decoder.decode(report)), ...ballots]);
        }
      } finally {
        worker.close();
      }
      return answers;
    },
    {
      wasm,
      thread,
      pin: Buffer.from(f.pin, "hex").toString("base64"),
      code: Buffer.from(f.election, "hex").toString("base64"),
      valid: f.valid.toString("base64"),
      stale: f.stale.toString("base64"),
      recorded: f.recorded.toString("base64"),
      staleBallot: f.staleBallot.toString("base64"),
      wrongPart: f.wrongPart.toString("base64"),
    },
  );
  assert.deepEqual(replies, [expected, expected]);
}
