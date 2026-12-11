// Use the native command's synthetic signed cases. Keep saved trackers and
// signed packets in memory, send only snapshots to an offline browser, and
// return only the validated findings. Never stage these as public input.
import assert from "node:assert/strict";
import type { Page } from "../tests/browser.ts";
import { item, parse } from "../tests/helpers.ts";
import { pendingFixture } from "../tests/pending-fixture.ts";
import {
  pendingInput,
  pendingResponse,
  pendingPairInput,
  pendingPairResponse,
} from "./format2-input.ts";

export async function testPending(page: Page, wasm: string, thread: string): Promise<void> {
  const { pins, cases, pairs } = await pendingFixture();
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

  const receiptCase = cases.find((c) => c.label === "C receipt at revision 1: lost reply");
  assert(receiptCase && typeof receiptCase.expected !== "string");
  const { confirmed, ...reportWithoutDecision } = receiptCase.expected;
  assert.equal(confirmed, true);
  const receiptShape = pendingInput("test", definition, election, receiptCase.input).shape;
  for (const forged of [reportWithoutDecision, { ...reportWithoutDecision, confirmed: "true" }])
    assert.throws(() => pendingResponse(Buffer.from(JSON.stringify(forged)), receiptShape), {
      message: "wasm-reply",
    });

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

  // Neither adapter may accept extra private fields, a contradictory
  // source order or a first difference outside the shared rows.
  const same = item(pairs, 0);
  const answer = same.expected;
  assert(typeof answer !== "string" && answer.relation === "same");
  const pair = pendingPairInput("test", definition, election, same.input);
  pair.bytes.fill(0);
  const valid = Buffer.from(JSON.stringify(answer));
  assert(Buffer.from(pendingPairResponse(valid, pair.shape)).equals(valid));
  for (const forged of [
    { ...answer, first: undefined },
    { ...answer, ballot: "private" },
    { ...answer, first: { ...answer.first, tracker: "0".repeat(64) } },
    { ...answer, second: { ...answer.second, revision: answer.first.revision + 1 } },
    { ...answer, second: { ...answer.second, root: "0".repeat(64) } },
    { ...answer, relation: "first-shorter" },
    { ...answer, firstDifference: 0 },
    { ...answer, relation: "fork" },
    { ...answer, relation: "fork", firstDifference: -1 },
    { ...answer, relation: "fork", firstDifference: 0.25 },
    { ...answer, relation: "fork", firstDifference: answer.first.size },
  ]) {
    assert.throws(() => pendingPairResponse(Buffer.from(JSON.stringify(forged)), pair.shape), {
      message: "wasm-reply",
    });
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
          const results: string[] = [];
          for (const paired of [false, true]) {
            const inputs = paired ? data.pairs : data.inputs;
            const check = (mode: "test" | "live", input: Uint8Array) =>
              paired
                ? client.checkPendingPair(mode, pin, code, input)
                : client.checkPending(mode, pin, code, input);
            const cap = 16 * 1024 * 1024;
            const oversized = new Uint8Array((paired ? 76 + 3 * cap : 72 + 2 * cap) + 1);
            try {
              await check("test", oversized);
              throw Error("oversized input accepted");
            } catch (e) {
              if (!(e instanceof RangeError) || e.message !== "invalid-format2-input") throw e;
            }
            const live = await check("live", decode(inputs[0]));
            if (new TextDecoder().decode(live) !== "refuse invalid-arguments")
              throw Error("unexpected live result");
            for (const input of inputs) {
              const bytes = decode(input);
              const result = check("test", bytes);
              bytes.fill(0);
              results.push(new TextDecoder().decode(await result));
            }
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
      pairs: pairs.map((c) => c.input.toString("base64")),
    },
  );
  const [direct, worker] = replies;
  assert(direct && worker);
  assert.deepEqual(worker, direct);
  const all = [...cases, ...pairs];
  assert.equal(direct.length, all.length);
  for (const [index, { expected, label }] of all.entries()) {
    const text: string = item(direct, index);
    if (typeof expected === "string") assert.equal(text, "refuse " + expected, label);
    else assert.deepEqual(parse(text), expected, label);
  }
}
