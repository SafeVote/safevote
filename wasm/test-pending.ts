// Use the native command's synthetic signed cases. Keep saved trackers and
// signed packets in memory, send only snapshots to an offline browser, and
// return only the validated findings. Never stage these as public input.
import assert from "node:assert/strict";
import type { Page } from "../tests/browser.ts";
import { item, parse } from "../tests/helpers.ts";
import { pendingFixture } from "../tests/pending-fixture.ts";
import { pendingInput, pendingResponse } from "./format2-input.ts";

export async function testPending(page: Page, wasm: string, thread: string): Promise<void> {
  const { pins, cases } = await pendingFixture();
  const definition = Buffer.from(pins.definition, "hex"),
    election = Buffer.from(pins.election, "hex");
  const one = item(cases, 0);
  const saved = one.expected;
  assert(typeof saved !== "string" && saved.status === "pending");
  const { bytes: snapshot, shape } = pendingInput("test", definition, election, one.input);
  snapshot.fill(0);
  for (const forged of [
    { ...saved, position: saved.position + 1 },
    { ...saved, status: "exact", resolution: "seen" },
    { ...saved, resolution: undefined },
    { ...saved, resolution: "seen" },
    { ...saved, revision: 0 },
    { ...saved, size: saved.size + 1 },
    { ...saved, root: "0".repeat(64) },
    { ...saved, tracker: "0".repeat(64) },
  ]) {
    assert.throws(() => pendingResponse(Buffer.from(JSON.stringify(forged)), shape), {
      message: "wasm-reply",
    });
  }

  const later = item(cases, 1);
  const exact = later.expected;
  assert(typeof exact !== "string" && exact.status === "exact");
  const advanced = pendingInput("test", definition, election, later.input).shape;
  for (const forged of [
    { ...exact, resolution: "unresolved" },
    { ...exact, resolution: "changed" },
    { ...exact, resolution: "displaced" },
    { ...exact, status: "occupied", resolution: "unknown" },
    { ...exact, status: "occupied", resolution: null },
  ]) {
    assert.throws(() => pendingResponse(Buffer.from(JSON.stringify(forged)), advanced), {
      message: "wasm-reply",
    });
  }
  for (const malformed of ["refuse ", "refuse row.id\n", "refuse row.id extra"]) {
    assert.throws(() => pendingResponse(Buffer.from(malformed), shape), { message: "wasm-reply" });
  }

  const replies: string[][] = await page.evaluate(
    async (data) => {
      const decode = (s = data.wasm) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const binary = decode(),
        pin = decode(data.pin),
        code = decode(data.code);
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const answers: string[][] = [];
      try {
        for (const client of [direct, worker]) {
          const oversized = new Uint8Array(72 + 2 * 16 * 1024 * 1024 + 1);
          try {
            await client.checkPending("test", pin, code, oversized);
            throw Error("oversized input accepted");
          } catch (e) {
            if (!(e instanceof RangeError) || e.message !== "invalid-format2-input") throw e;
          }
          const live = await client.checkPending("live", pin, code, decode(data.inputs[0]));
          if (new TextDecoder().decode(live) !== "refuse invalid-arguments")
            throw Error("unexpected live result");
          const results: string[] = [];
          for (const input of data.inputs) {
            const bytes = decode(input);
            const result = client.checkPending("test", pin, code, bytes);
            bytes.fill(0);
            results.push(new TextDecoder().decode(await result));
          }
          answers.push(results);
        }
      } finally {
        worker.close();
      }
      return answers;
    },
    {
      wasm,
      thread,
      pin: definition.toString("base64"),
      code: election.toString("base64"),
      inputs: cases.map((c) => c.input.toString("base64")),
    },
  );
  const [direct, worker] = replies;
  assert(direct && worker);
  assert.deepEqual(worker, direct);
  assert.equal(direct.length, cases.length);
  for (const [index, { expected, label }] of cases.entries()) {
    const text: string = item(direct, index);
    if (typeof expected === "string") assert.equal(text, "refuse " + expected, label);
    else assert.deepEqual(parse(text), expected, label);
  }
}
