// One fresh disposable reactor per allocation. Inspect only the count after a trap.
import assert from "node:assert/strict";
import type { Phase } from "./test-hacl-retirement.ts";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { build } from "esbuild";
import { launchBrowser, type Page } from "../tests/browser.ts";
import { WASI } from "node:wasi";
import { item } from "../tests/helpers.ts";

type Probe = WebAssembly.Exports & {
  probe(fail: number): number;
  probe_field(fail: number): number;
  allocations(): number;
  scratch(op: number): void;
  __stack_pointer: WebAssembly.Global;
  memory: WebAssembly.Memory;
};
function isProbe(api: WebAssembly.Exports): api is Probe {
  return (
    typeof api["probe"] === "function" &&
    typeof api["probe_field"] === "function" &&
    typeof api["allocations"] === "function" &&
    typeof api["scratch"] === "function" &&
    api["__stack_pointer"] instanceof WebAssembly.Global &&
    api["memory"] instanceof WebAssembly.Memory
  );
}

// Only this disposable link exposes its stack pointer. The host inspects
// linear memory between calls, without any C access to expired objects.
function checkScratch(api: Probe): void {
  const stack = api["__stack_pointer"];
  const top = Number(stack.value) - 256;
  const size = 16384;
  assert(top > 2 * size);
  stack.value = top;
  api.scratch(0);
  const region = new Uint8Array(api.memory.buffer, top - size * 2, size * 2 + 256);
  const frame = region.subarray(size, size * 2);
  const depth = [0, 0, 0];
  for (const fill of [0xa5, 0x5a]) {
    for (let i = 0; i < 3; i++) {
      region.fill(fill);
      api.scratch(i + 1);
      assert.equal(stack.value, top);
      const changed = region.findIndex((byte) => byte !== fill);
      assert(changed >= size && changed < size * 2, "unexpected HACL* scratch write extent");
      depth[i] = Math.max(item(depth, i), size * 2 - changed);
      api.scratch(4);
      assert.equal(stack.value, top);
      assert(frame.every((byte) => byte === 0));
      assert(region.subarray(0, size).every((byte) => byte === fill));
      assert(region.subarray(size * 2).every((byte) => byte === fill));
    }
  }
  assert.deepEqual(depth, [14848, 2048, 5120]);
  api.scratch(5);
  console.log("Wasm HACL* power, multiply and reduction stack write depths:", depth);
  // A short remaining stack must trap before a wrapping write.
  stack.value = size - 16;
  assert.throws(() => api.scratch(4), WebAssembly.RuntimeError);
}

const binary = readFileSync(item(process.argv, 2));
const module = await WebAssembly.compile(new Uint8Array(binary));
for (const name of ["probe", "probe_field"] as const) {
  for (let fail = 0; fail <= 3; fail++) {
    const wasi = new WASI({ version: "preview1", args: [], env: {}, preopens: {} });
    const instance = await WebAssembly.instantiate(module, { ...wasi.getImportObject() });
    wasi.initialize(instance);
    assert(isProbe(instance.exports));
    const api = instance.exports;
    if (fail === 0) assert.equal(api[name](0), 0, name);
    else assert.throws(() => api[name](fail), WebAssembly.RuntimeError, name);
    assert.equal(api.allocations(), fail || 3, name);
    if (name === "probe" && fail === 0) checkScratch(api);
  }
}
console.log(
  "Wasm HACL* power and public field contexts passed and all six allocation failures trapped.",
);

const fixture = resolve("wasm/test-hacl-retirement.ts");
// Only the draft-thread import is redirected. The test adapter loads the actual
// disposable reactor through the original instantiate() and lends its memory.
async function browserBundle(omitWipe: boolean): Promise<string> {
  const bundle = await build({
    entryPoints: [fixture],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    globalName: "Retirement",
    plugins: [
      {
        name: "disposable-draft-abi",
        setup(plugin) {
          if (omitWipe)
            plugin.onLoad({ filter: /[/\\]draft-thread\.ts$/ }, ({ path }) => {
              const text = readFileSync(path, "utf8");
              const wipe = "new Uint8Array(memory.buffer).fill(0);";
              assert.equal(text.split(wipe).length, 2, "retirement wipe control no longer matches");
              return {
                contents: text.replace(wipe, "void memory;"),
                loader: "ts",
                resolveDir: resolve("wasm"),
              };
            });
          plugin.onResolve({ filter: /^\.\/reactor\.ts$/ }, (args) =>
            args.importer === resolve("wasm/draft-thread.ts")
              ? { path: "probe", namespace: "disposable" }
              : undefined,
          );
          plugin.onLoad({ filter: /^probe$/, namespace: "disposable" }, () => ({
            contents: 'export { probeReactor as instantiate } from "./test-hacl-retirement.ts";',
            resolveDir: resolve("wasm"),
          }));
        },
      },
    ],
  });
  return item(bundle.outputFiles, 0).text;
}
const source = await browserBundle(false);
const noWipe = await browserBundle(true);
const duringBinary = readFileSync(item(process.argv, 3));
const guardedModule = await WebAssembly.compile(new Uint8Array(duringBinary));
const wasi = new WASI({ version: "preview1", args: [], env: {}, preopens: {} });
const guarded = await WebAssembly.instantiate(guardedModule, { ...wasi.getImportObject() });
wasi.initialize(guarded);
function isEdge(value: WebAssembly.ExportValue | undefined): value is (n: number) => number {
  return typeof value === "function";
}
const edge = guarded.exports["probe"];
assert(isEdge(edge) && edge(0) === 0, "instrumented arithmetic result differs from reference");
const encoded = binary.toString("base64");
const during = duringBinary.toString("base64");
async function trial(
  page: Page,
  script: string,
  operation: number,
  phase: Phase,
  payload: string,
): Promise<{ pages: number; replyBytes: number }> {
  // Discard the realm after each observation. The main thread receives
  // only page and reply lengths. A trapped call produces no reply bytes.
  const workerCode =
    script +
    "\nRetirement.measure(Uint8Array.from(atob(" +
    JSON.stringify(payload) +
    "), c => c.charCodeAt(0)), " +
    operation +
    ", " +
    JSON.stringify(phase) +
    ").then(result => postMessage({result}), err => postMessage({error: String(err)}));";
  return page.evaluate(async (code) => {
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    const worker = new Worker(url);
    try {
      return await new Promise<{ pages: number; replyBytes: number }>((ok, fail) => {
        const timeout = setTimeout(() => fail(Error("probe timed out")), 10000);
        worker.addEventListener(
          "message",
          ({
            data,
          }: MessageEvent<
            { error: string } | { result: { pages: number; replyBytes: number } }
          >) => {
            clearTimeout(timeout);
            if ("error" in data) fail(Error(data.error));
            else ok(data.result);
          },
        );
        worker.addEventListener("error", (err) => {
          clearTimeout(timeout);
          fail(Error(err.message));
        });
      });
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  }, workerCode);
}
const originalEngine = process.env["SV_ENGINE"];
try {
  for (const engine of ["chromium", "webkit"] as const) {
    process.env["SV_ENGINE"] = engine;
    const browser = await launchBrowser(undefined);
    try {
      const page = await browser.newPage();
      for (const [phase, payload] of [
        ["pre-wipe", encoded],
        ["during", during],
      ] as const) {
        await assert.rejects(trial(page, noWipe, 1, phase, payload), /retained-pages/);
        console.log(engine, browser.version(), phase, "omitted retirement wipe detected");
      }
      for (const [i, op] of ["power", "product", "reduction"].entries()) {
        for (const [artifact, phase, payload] of [
          ["baseline", "normal", encoded],
          ["baseline", "pre-wipe", encoded],
          ["instrumented", "normal", during],
          ["instrumented", "during", during],
        ] as const) {
          const stats = await trial(page, source, i + 1, phase, payload);
          assert(stats.pages > 1 && stats.replyBytes === (phase === "normal" ? 1 : 0));
          console.log(
            engine,
            browser.version(),
            op,
            artifact,
            phase,
            stats.pages,
            "pages retired;",
            stats.replyBytes,
            "reply bytes",
          );
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  if (originalEngine === undefined) delete process.env["SV_ENGINE"];
  else process.env["SV_ENGINE"] = originalEngine;
}
console.log(
  "Disposable retirement probe SHA-256:",
  createHash("sha256").update(binary).digest("hex"),
);
console.log(
  "During-operation probe SHA-256:",
  createHash("sha256").update(duringBinary).digest("hex"),
);
