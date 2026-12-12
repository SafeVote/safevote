// Run a verifier case in the installed reactor on a network-disabled page.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { type JSHandle, launchBrowser } from "../tests/browser.ts";
import { item } from "../tests/helpers.ts";
import type { Format2 } from "./format2.ts";
import type * as WorkerClient from "./format2-worker.ts";
import { testBinary } from "./test-binary.ts";

declare global {
  var TestPublicWorker: typeof WorkerClient;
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

export async function withPublicWorker(
  run: (
    worker: JSHandle<WorkerClient.WorkerFormat2>,
    openDirect: () => Promise<JSHandle<Format2>>,
  ) => Promise<void>,
): Promise<void> {
  const [source, thread] = await Promise.all([
    bundle("format2-worker", "TestPublicWorker"),
    bundle("format2-thread", "Format2Thread"),
  ]);
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  try {
    const context = await browser.newContext({ offline: true });
    const requests: string[] = [];
    context.on("request", (request) => requests.push(request.url()));
    const page = await context.newPage();
    await page.addScriptTag({ content: source });
    const binary = testBinary("format2", "installed").toString("base64");
    const worker = await page.evaluateHandle(
      async ({ wasm, script }) =>
        TestPublicWorker.createFormat2Worker(
          Uint8Array.from(atob(wasm), (c) => c.charCodeAt(0)),
          script,
          { timeoutMs: 120000 },
        ),
      { wasm: binary, script: thread },
    );
    try {
      await run(worker, async () => {
        await page.addScriptTag({ content: await bundle("format2", "SafeVoteFormat2") });
        return page.evaluateHandle(
          (encoded) =>
            SafeVoteFormat2.createFormat2(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))),
          binary,
        );
      });
    } finally {
      await worker.evaluate((client) => client.close());
    }
    assert.deepEqual(
      requests.filter((url) => !url.startsWith("blob:null/")),
      [],
    );
  } finally {
    await browser.close();
  }
}
