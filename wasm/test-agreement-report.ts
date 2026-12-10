// Replaying two records may yield identical entries but different signed
// times. Compare the complete per-source attestations to native Lean.
import assert from "node:assert/strict";
import { MAX_AGREEMENT_REPORT_BYTES } from "../clients/typescript/agreement-report-response.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { amendedTallyFixture } from "../tests/amended-tally-fixture.ts";
import type { Page } from "../tests/browser.ts";
import { districtsFixture } from "../tests/districts-fixture.ts";
import { fieldsOf, item, itemsOf, parse } from "../tests/helpers.ts";

const time = (view: unknown) =>
  Number(fieldsOf(item(itemsOf(fieldsOf(view)["witnesses"]), 0))["signedAt"]);

export async function testAgreementReport(page: Page, wasm: string, thread: string): Promise<void> {
  const districts = districtsFixture();
  const amended = amendedTallyFixture();
  for (const [method, command, fixture, second, conflict, reason] of [
    [
      "verifyAgreementReport",
      "verify-agreement-report",
      districts,
      districts.freshWitness,
      districts.reordered,
      "log.tally-conflict",
    ],
    [
      "verifyAmendedAgreementReport",
      "verify-amended-agreement-report",
      amended,
      amended.valid,
      amended.accepted,
      "log.canvass-conflict",
    ],
  ] as const) {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(fixture.valid.length);
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", fixture.pin, fixture.election],
      Buffer.concat([size, fixture.valid, second]),
      MAX_AGREEMENT_REPORT_BYTES + 1,
    );
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(result.stdout.at(-1), 10);
    const expected = result.stdout.subarray(0, -1);
    const report = fieldsOf(parse(expected.toString()));
    const left = fieldsOf(report["left"]);
    const right = fieldsOf(report["right"]);
    assert.deepEqual(left["throughCanvass"], right["throughCanvass"]);
    if (method === "verifyAgreementReport") {
      assert.equal(time(right["final"]), time(left["final"]) + 1);
    } else assert.deepEqual(left, right);

    // A forged worker keeps the correct sizes and plausible timestamps
    // but either disagrees about a root or repeats a signer.
    const final = fieldsOf(right["final"]);
    if (method === "verifyAgreementReport") final["root"] = "00".repeat(32);
    else final["witnesses"] = itemsOf(final["witnesses"]).concat(itemsOf(final["witnesses"]));
    const replies = await page.evaluate(
      async (data) => {
        const bytes = (key: keyof typeof data) =>
          Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
        const binary = bytes("wasm");
        const pin = bytes("pin"),
          code = bytes("code");
        const first = bytes("first"),
          other = bytes("second");
        const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
          timeoutMs: 120000,
        });
        const answers: number[][][] = [];
        try {
          const direct = await SafeVoteFormat2.createFormat2(binary);
          for (const client of [direct, worker]) {
            const a = first.slice(),
              b = other.slice();
            const pending = client[data.method]("test", pin, code, a, b);
            a.fill(0);
            b.fill(0);
            const success = await pending;
            const mismatch = await client[data.method]("test", pin, code, first, bytes("conflict"));
            const malformed = await client[data.method](
              "test",
              pin,
              code,
              first.subarray(1),
              other,
            );
            answers.push([success, mismatch, malformed].map((reply) => Array.from(reply)));
          }
        } finally {
          worker.close();
        }
        const forged = await Format2Worker.createFormat2Worker(
          binary,
          "onmessage=({data})=>postMessage({id:data.id,value:data.job.kind==='init'?'ready':new TextEncoder().encode(" +
            JSON.stringify(data.forged) +
            ")})",
        );
        try {
          for (const error of ["wasm-reply", "wasm-closed"]) {
            try {
              await forged[data.method]("test", pin, code, first, other);
              throw Error("accepted forged agreement report");
            } catch (e) {
              if (!(e instanceof Error) || e.message !== error) throw e;
            }
          }
        } finally {
          forged.close();
        }
        return answers;
      },
      {
        method,
        wasm,
        thread,
        pin: Buffer.from(fixture.pin, "hex").toString("base64"),
        code: Buffer.from(fixture.election, "hex").toString("base64"),
        first: fixture.valid.toString("base64"),
        second: second.toString("base64"),
        conflict: conflict.toString("base64"),
        forged: JSON.stringify(report),
      },
    );
    const rows = [
      [...expected],
      [...Buffer.from("refuse " + reason)],
      [...Buffer.from("refuse invalid-wire")],
    ];
    assert.deepEqual(replies, [rows, rows]);
  }
}
