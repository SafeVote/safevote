// Run one synthetic ballot through the installed module. Only byte counts and
// whole-buffer zero tests cross the measurement boundary.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, parse } from "../tests/helpers.ts";

interface Sample {
  phase: string;
  bytes: number;
  matches: number;
  allZero: boolean;
}

declare global {
  interface Window {
    retainedSamples: Sample[];
  }
}

// Serialized into a fresh browser worker before its normal measurement hooks.
function observe(): void {
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- Serialized with the observer.
  const callable = (value: unknown): value is (...args: number[]) => unknown =>
    typeof value === "function";
  let memory: WebAssembly.Memory | undefined;
  let marker: Uint8Array | undefined;
  const samples: Sample[] = [];
  function scan(phase: string) {
    if (!memory || !marker) throw Error("missing probe input");
    const bytes = new Uint8Array(memory.buffer);
    const first = marker[0];
    if (bytes.length > 256 * 1024 * 1024 || first === undefined)
      throw Error("unexpected probe capacity");
    let matches = 0;
    for (
      let i = bytes.indexOf(first);
      i >= 0 && i <= bytes.length - marker.length;
      i = bytes.indexOf(first, i + 1)
    ) {
      if (marker.every((byte, j) => bytes[i + j] === byte)) matches++;
    }
    samples.push({ phase, bytes: bytes.length, matches, allZero: bytes.every((b) => b === 0) });
  }
  const instantiate = WebAssembly.instantiate;
  Object.defineProperty(WebAssembly, "instantiate", {
    value: async (module: WebAssembly.Module, imports: WebAssembly.Imports) => {
      const instance = await instantiate(module, imports);
      const exports = { ...instance.exports };
      const linear = exports["memory"];
      if (!(linear instanceof WebAssembly.Memory)) throw Error("missing probe memory");
      memory = linear;
      for (const key of ["draft_begin", "draft_finish"]) {
        const original = exports[key];
        if (!callable(original)) throw Error("missing draft operation");
        exports[key] = (...args: number[]) => {
          if (key === "draft_begin") {
            // The fifth begin field is the 32-byte seed. The observer's copy
            // lives in JS and is excluded from the linear memory search.
            const seedAddress = args[8];
            if (seedAddress === undefined || args[9] !== 32) throw Error("unexpected probe field");
            marker = new Uint8Array(linear.buffer, seedAddress, 32).slice();
          }
          scan(key + ".enter");
          const result: unknown = original(...args);
          scan(key + ".return");
          return result;
        };
      }
      return { exports };
    },
  });
  const post = globalThis.postMessage.bind(globalThis);
  Object.defineProperty(globalThis, "postMessage", {
    value: (reply: { kind: string }, options?: StructuredSerializeOptions) => {
      if (!marker) return post(reply, options);
      scan(reply.kind + ".post");
      post({ ...reply, retained: samples.splice(0) }, options);
      if (reply.kind === "finish") marker.fill(0);
    },
  });
}

const args = process.argv.slice(2);
assert(
  args.length === 0 ||
    (args.length === 2 && args[0] === "--sha256" && /^[a-f0-9]{64}$/.test(args[1] ?? "")),
);
const digest = hash("sha256", readFileSync("build/wasm/draft.wasm"));
if (args.length) assert.equal(digest, args[1]);
const file = pathToFileURL("build/device/draft.html").href;
const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const context = await browser.newContext({ offline: true });
  let unexpected = false;
  context.on("request", (r) => {
    if (r.url() !== file && !r.url().startsWith("blob:")) unexpected = true;
  });
  const page = await context.newPage();
  await page.addInitScript((source) => {
    window.retainedSamples = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) =>
      blob instanceof Blob && blob.type === "text/javascript"
        ? create(new Blob(["(", source, ")();\n", blob], { type: blob.type }))
        : create(blob);
    globalThis.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", ({ data }: MessageEvent<{ retained?: Sample[] }>) => {
          if (data.retained) window.retainedSamples.push(...data.retained);
        });
      }
    };
  }, observe.toString());
  await page.goto(file);
  await page.locator("#run").click();
  const outcome = page.locator('output:is([data-state="passed"],[data-state="failed"])');
  await outcome.waitFor({ timeout: 180000 });
  assert.equal(await outcome.getAttribute("data-state"), "passed");
  const summary = fieldsOf(parse((await page.locator("pre").textContent()) ?? ""));
  assert.equal(summary["matched"], true);
  assert.equal(summary["wasmSha256"], digest);
  const samples = await page.evaluate(() => window.retainedSamples);
  assert.deepEqual(
    samples.map((s) => s.phase),
    [
      "draft_begin.enter",
      "draft_begin.return",
      "begin.post",
      "draft_finish.enter",
      "draft_finish.return",
      "finish.post",
    ],
  );
  assert(samples[0] && samples[0].matches > 0, "seed marker was not detected on entry");
  assert(
    samples.slice(2).every((s) => s.matches === 0),
    "seed marker survived review cleanup",
  );
  assert(samples.at(-1)?.allZero, "terminal worker memory was not cleared");
  assert(!unexpected);
  console.log(
    JSON.stringify({
      engine: chosenEngine(),
      version: browser.version(),
      wasmSha256: digest,
      samples,
    }),
  );
} finally {
  await browser.close();
}
