// Opt-in local measurement with public, synthetic SVT1 packets only.
// SV_ENGINE=chromium node wasm/benchmark-tally.ts 4 16 64
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { item } from "../tests/helpers.ts";
import type * as WorkerClient from "./format2-worker.ts";

declare global {
  var Format2Worker: typeof WorkerClient;
}

const sizes = process.argv.slice(2);
const paired = sizes[0] === "--compare";
const baseline = paired ? sizes.splice(0, 2)[1] : undefined;
if (paired) assert(baseline, "Pass the trusted baseline Wasm path after --compare");
assert(
  sizes.length >= 1 &&
    sizes.length <= 8 &&
    sizes.every((n) => /^[1-9][0-9]?$/.test(n) && Number(n) <= 64),
  "Usage: node wasm/benchmark-tally.ts [--compare BASELINE.wasm] N [N ...] (1–8 sizes, each 1–64 synthetic ballots)",
);

async function bundle(entry: string, globalName: string): Promise<string> {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    globalName,
    target: "es2022",
    write: false,
  });
  return item(result.outputFiles, 0).text;
}

function artifact(name: string, path: string) {
  const wasm = readFileSync(path);
  return { name, wasm, wasmSha256: createHash("sha256").update(wasm).digest("hex") };
}
const current = artifact("current", "build/wasm/format2.wasm");
const previous = baseline ? artifact("baseline", baseline) : undefined;
const worker = await bundle("wasm/format2-worker.ts", "Format2Worker");
const thread = await bundle("wasm/format2-thread.ts", "Format2Thread");
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const context = await browser.newContext({ offline: true });
  const traffic: string[] = [];
  context.on("request", (request) => {
    if (!request.url().startsWith("blob:null/")) traffic.push(request.url());
  });
  const page = await context.newPage();
  await page.addScriptTag({ content: worker });
  const engine = chosenEngine();
  const version = browser.version();
  const defaultTimeoutMs = 30_000;
  const timeoutMs = 600_000;
  for (const size of sizes) {
    const parent = mkdtempSync(join(tmpdir(), "safevote-browser-tally-"));
    try {
      const directory = join(parent, "sample");
      // The generator checks the native report against the synthetic election
      // before writing it. No caller-supplied path or evidence is accepted.
      execFileSync(process.execPath, ["tests/generate-views.ts", "--scale", size, directory], {
        stdio: ["ignore", "ignore", "inherit"],
      });
      const read = (file: string) => readFileSync(join(directory, file));
      const evidence = read("evidence.bin");
      const report = read("report.json");
      const evidenceSha256 = createHash("sha256").update(evidence).digest("hex");
      // Run both orders on one packet to reduce warm-up and background-load bias.
      const trials = previous ? [previous, current, current, previous] : [current];
      for (const [index, { name, wasm, wasmSha256 }] of trials.entries()) {
        const sample = await page.evaluate(
          async (data) => {
            const decode = (key: "wasm" | "pin" | "code" | "packet") =>
              Uint8Array.from(atob(data[key]), (c) => c.charCodeAt(0));
            const binary = decode("wasm");
            const pin = decode("pin"),
              code = decode("code"),
              packet = decode("packet");
            // A fresh worker for each sample. Exclude Playwright transport,
            // generation, base64 conversion and output comparison from both clocks.
            const start = performance.now();
            const client = await Format2Worker.createFormat2Worker(binary, data.thread, {
              timeoutMs: data.timeoutMs,
            });
            const ready = performance.now();
            try {
              const reply = await client.verifyTally("test", pin, code, packet);
              const done = performance.now();
              return { initMs: ready - start, verifyMs: done - ready, reply: [...reply] };
            } finally {
              client.close();
            }
          },
          {
            wasm: wasm.toString("base64"),
            thread,
            timeoutMs,
            pin: read("definition.bin").toString("base64"),
            code: read("election.bin").toString("base64"),
            packet: evidence.toString("base64"),
          },
        );
        assert.deepEqual(traffic, [], "unexpected offline browser request");
        assert.deepEqual(Buffer.from(sample.reply), report, "worker and native reports differ");
        console.log(
          JSON.stringify({
            engine,
            version,
            artifact: name,
            sample: index + 1,
            wasmSha256,
            evidenceSha256,
            ballots: Number(size),
            evidenceBytes: evidence.length,
            initMs: Math.round(sample.initMs),
            verifyMs: Math.round(sample.verifyMs),
            nativeMatch: true,
            timeoutMs,
            defaultTimeoutMs,
            initOverDefault: sample.initMs >= defaultTimeoutMs,
            verifyOverDefault: sample.verifyMs >= defaultTimeoutMs,
          }),
        );
      }
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
