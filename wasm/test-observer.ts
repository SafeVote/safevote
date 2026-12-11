// Authenticate the same synthetic files through both offline public APIs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { item } from "../tests/helpers.ts";
import { observerRotation } from "../tests/observer-fixture.ts";
import { observerApprovalCases } from "../tests/test_observer_approval.ts";
import { observerCases } from "../tests/test_observer_native.ts";
import { observerRecencyCases } from "../tests/test_observer_recency.ts";
import { continuityCases, receiptCases } from "./selector-cases.ts";
import type * as Client from "./format2.ts";
import type * as WorkerClient from "./format2-worker.ts";

declare global {
  var ObserverDirect: typeof Client;
  var ObserverWorker: typeof WorkerClient;
}

async function bundle(file: string, globalName: string): Promise<string> {
  const result = await build({
    entryPoints: ["wasm/" + file + ".ts"],
    bundle: true,
    format: "iife",
    globalName,
    target: "es2022",
    write: false,
  });
  return item(result.outputFiles, 0).text;
}

const rotation = observerRotation();
const historical = observerCases(true, rotation);
const recency = observerRecencyCases(rotation);
const approvals = observerApprovalCases(rotation);
const historyLimit = 32 + 8 + 8192 + 16 * 1024 * 1024;
const continuity = await continuityCases(approvals, rotation.original);
const receipts = await receiptCases();
const checks = [
  { method: "observerContinuity", cases: continuity, limit: 9216 },
  { method: "verifyReceiptLookup", cases: receipts, limit: 36 + 16 * 1024 * 1024 },
  { method: "verifyObserverHistory", cases: historical, limit: historyLimit },
  { method: "assessObserverHistory", cases: recency, limit: historyLimit + 24 },
  { method: "verifyObserverApproval", cases: approvals, limit: 32 + 8192 },
] as const;
const cases = checks.flatMap(({ method, cases: inputs }) => inputs.map((c) => ({ ...c, method })));
const wasm = readFileSync("build/wasm/format2.wasm").toString("base64");
const thread = await bundle("format2-thread", "Format2Thread");
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const context = await browser.newContext({ offline: true });
  const traffic: string[] = [];
  context.on("request", (request) => traffic.push(request.url()));
  const page = await context.newPage();
  await page.addScriptTag({ content: await bundle("format2", "ObserverDirect") });
  await page.addScriptTag({ content: await bundle("format2-worker", "ObserverWorker") });
  const replies = await page.evaluate(
    async (data) => {
      const decode = (s = data.wasm) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const binary = decode();
      const direct = await ObserverDirect.createFormat2(binary);
      const worker = await ObserverWorker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const results: string[][] = [];
      try {
        for (const client of [direct, worker]) {
          const valid = new Uint8Array(32);
          for (const { method, limit } of data.bounds) {
            for (const [pin, code, input] of [
              [valid.subarray(1), valid, Uint8Array.of(0)],
              [valid, new Uint8Array(33), Uint8Array.of(0)],
              [valid, valid, new Uint8Array(limit + 1)],
            ] as const) {
              try {
                await client[method]("test", pin, code, input);
                throw Error("unbounded observer input accepted");
              } catch (error) {
                if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                  throw error;
              }
            }
          }
          const answers: string[] = [];
          for (const c of data.cases) {
            const pin = decode(c.definition),
              code = decode(c.election),
              input = decode(c.input);
            const pending = client[c.method](c.mode, pin, code, input);
            // The worker must have copied every caller-owned input before yielding.
            pin.fill(0);
            code.fill(0);
            input.fill(0);
            answers.push(
              new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await pending),
            );
          }
          results.push(answers);
        }
        return results;
      } finally {
        worker.close();
      }
    },
    {
      wasm,
      thread,
      bounds: checks.map(({ method, limit }) => ({ method, limit })),
      cases: cases.map(({ method, mode, definition, election, input }) => ({
        method,
        mode,
        definition: Buffer.from(definition, "hex").toString("base64"),
        election: Buffer.from(election, "hex").toString("base64"),
        input: input.toString("base64"),
      })),
    },
  );
  for (const [i, c] of cases.entries()) {
    assert.equal(item(item(replies, 0), i), c.reply, "direct: " + c.label);
    assert.equal(item(item(replies, 1), i), c.reply, "worker: " + c.label);
  }
  assert.deepEqual(
    traffic.filter((url) => !url.startsWith("blob:null/")),
    [],
  );
  console.log(
    chosenEngine() +
      ": offline observer verification matched native on " +
      historical.length +
      " authentication, " +
      recency.length +
      " recency and " +
      approvals.length +
      " office approvals, " +
      continuity.length +
      " continuity and " +
      receipts.length +
      " receipt cases, direct and worker.",
  );
} finally {
  await browser.close();
}
