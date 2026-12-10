// Opt-in, synthetic-only. No observability hooks enter the distributed client.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { buildBase, catalogue, poolKey, poolOf, poolSize } from "../tests/fuzz/corpus.ts";
import { item } from "../tests/helpers.ts";
import type * as Client from "./client.ts";

declare global {
  var SafeVoteLean: typeof Client;
}

// Prefix only the test page's Blob worker. Preserve the original worker
// program and pull protocol. Mark receipt of one busy chunk in the last trial.
function observe(target: number): void {
  const post: (message: object) => void = self.postMessage.bind(self);
  post({ boot: true });
  let received = 0;
  if (target)
    self.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (event.data instanceof Uint8Array && ++received === target) post({ busy: true });
    });
  const instantiate = WebAssembly.instantiate;
  let linear: WebAssembly.Memory | undefined;
  Object.defineProperty(WebAssembly, "instantiate", {
    value: async (module: WebAssembly.Module, imports: WebAssembly.Imports) => {
      const instance = await instantiate(module, imports);
      const memory = instance.exports["memory"];
      if (!(memory instanceof WebAssembly.Memory)) throw Error("missing linear memory");
      linear = memory;
      return instance;
    },
  });
  Object.defineProperty(self, "postMessage", {
    value: (message: object) => post({ ...message, linearBytes: linear?.buffer.byteLength ?? 0 }),
  });
}

const device = process.argv[2] === "--device";
const fixture = process.argv[device ? 3 : 2] ?? "sample";
assert(
  process.argv.length <= (device ? 4 : 3) && (fixture === "sample" || fixture === "interleaved"),
  "usage: node wasm/benchmark-recount.ts [--device] [sample|interleaved]",
);
async function synthetic(): Promise<{ pin: string; record: string }> {
  if (fixture === "sample")
    return {
      pin: readFileSync("examples/box-1/fingerprint.txt", "utf8").trim(),
      record: readFileSync("examples/box-1/record.ndjson", "utf8"),
    };
  const seed = 42;
  const pool = poolOf(Array.from({ length: poolSize }, (_, i) => poolKey(seed, i)));
  const index = catalogue([]).findIndex((candidate) => candidate.name === fixture);
  assert(index >= 0);
  const base = await buildBase(seed, index, [], pool);
  return { pin: base.pin, record: base.rows.join("\n") + "\n" };
}

const sample = await synthetic();
const expected = execFileSync(".lake/build/bin/safevote", ["recount", sample.pin], {
  input: sample.record,
  encoding: "utf8",
}).trimEnd();
assert(expected.includes('"check":"verified-recount"'));
const wasm = readFileSync("build/wasm/safevote.wasm");
const bundle = await build({
  entryPoints: [join(import.meta.dirname, "client.ts")],
  bundle: true,
  format: "iife",
  globalName: "SafeVoteLean",
  target: "es2022",
  minify: true,
  write: false,
});
const trial = {
  ...sample,
  observer: observe.toString(),
  source: wasm.toString("base64"),
  expected,
};
const wasmSha256 = createHash("sha256").update(wasm).digest("hex");

// This function runs unchanged in Playwright and on an isolated test device.
// A page owns one run. Reload for another trial to reset the worker observers.
async function probe(
  input: typeof sample & { observer: string; source: string; expected: string },
) {
  const api = globalThis.SafeVoteLean;
  const bytes = Uint8Array.from(atob(input.source), (c) => c.charCodeAt(0));
  const record = new TextEncoder().encode(input.record);
  const chunkBytes = Math.min(8192, api.maxChunkBytes);
  if (record.length <= chunkBytes) throw Error("need more than one chunk");

  const create = URL.createObjectURL.bind(URL);
  let target = 0;
  URL.createObjectURL = (blob) =>
    blob instanceof Blob && blob.type === "text/javascript"
      ? create(
          new Blob(["(", input.observer, ")(" + String(target) + ");\n", blob], {
            type: blob.type,
          }),
        )
      : create(blob);
  const OriginalWorker = Worker;
  async function measure(mode: "complete" | "boundary" | "busy") {
    const cancel = mode !== "complete";
    let alarm: ReturnType<typeof setTimeout> | undefined;
    let markedAt = -1;
    const controller = new AbortController();
    const reason = Error("synthetic cancellation");
    const progress: { bytes: number; ms: number; linearBytes: number }[] = [];
    let bootMs = -1;
    let readyMs = -1;
    let initialBytes = 0;
    let highWater = 0;
    let sent = 0;
    let terminated = 0;
    let abortedAt = -1;
    let finalReply = false;
    globalThis.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener(
          "message",
          (
            event: MessageEvent<{
              boot?: boolean;
              busy?: boolean;
              next?: boolean;
              linearBytes: number;
            }>,
          ) => {
            const ms = performance.now() - start;
            const data = event.data;
            if (data.busy) {
              event.stopImmediatePropagation();
              markedAt = performance.now();
              alarm = setTimeout(() => {
                abortedAt = performance.now();
                controller.abort(reason);
              }, 50);
              return;
            }
            if (data.boot) {
              event.stopImmediatePropagation();
              bootMs = ms;
              return;
            }
            highWater = Math.max(highWater, data.linearBytes);
            if (!data.next) finalReply = true;
            else if (readyMs < 0) {
              readyMs = ms;
              initialBytes = data.linearBytes;
            } else progress.push({ bytes: sent, ms, linearBytes: data.linearBytes });
          },
        );
      }
      override terminate(): void {
        terminated++;
        super.terminate();
      }
    };
    async function* stream(): AsyncGenerator<Uint8Array> {
      while (sent < record.length) {
        const chunk = record.subarray(sent, sent + chunkBytes);
        sent += chunk.length;
        yield chunk;
        // Resumption means the worker consumed the prior chunk. Stop at a
        // reproducible boundary rather than racing a machine-specific timer.
        if (mode === "boundary") {
          abortedAt = performance.now();
          controller.abort(reason);
          return;
        }
      }
    }
    const timeout = setTimeout(() => controller.abort(Error("benchmark timeout")), 120000);
    const start = performance.now();
    try {
      const actual = await api.recount(bytes, input.pin, stream(), undefined, controller.signal);
      if (cancel || actual !== input.expected) throw Error("unexpected recount result");
    } catch (error) {
      if (!cancel || error !== reason) throw error;
    } finally {
      clearTimeout(timeout);
      clearTimeout(alarm);
    }
    const end = performance.now();
    if (
      bootMs < 0 ||
      readyMs < bootMs ||
      !(initialBytes > 0) ||
      !(highWater >= initialBytes) ||
      terminated !== 1 ||
      finalReply === cancel ||
      (cancel && abortedAt < start)
    )
      throw Error("incomplete worker observations");
    if (
      sent !== (cancel ? Math.min(record.length, (target || 1) * chunkBytes) : record.length) ||
      progress.length !== (mode === "busy" ? target - 1 : Math.ceil(sent / chunkBytes)) ||
      (mode === "busy" && markedAt < start) ||
      !progress.every((point, i) => point.bytes === Math.min((i + 1) * chunkBytes, sent))
    )
      throw Error("unexpected stream progress");
    return {
      bootMs,
      readyMs,
      initialLinearBytes: initialBytes,
      progress,
      terminateCalls: terminated,
      ...(mode === "busy" ? { feed: target, markerToAbortMs: abortedAt - markedAt } : {}),
      ...(cancel
        ? { abortToRejectionMs: end - abortedAt }
        : { peakLinearBytes: highWater, totalMs: end - start, nativeMatch: true }),
    };
  }
  const complete = await measure("complete");
  const cancel = await measure("boundary");
  let longest = 0;
  let previous = complete.readyMs;
  for (const [index, point] of complete.progress.entries()) {
    if (point.ms - previous > longest) {
      longest = point.ms - previous;
      target = index + 1;
    }
    previous = point.ms;
  }
  if (longest < 200) throw Error("no long feed for cancellation");
  return {
    recordBytes: record.length,
    chunkBytes,
    complete,
    cancel,
    busy: { baselineFeedMs: longest, ...(await measure("busy")) },
  };
}
if (device) {
  const { writeDevicePage } = await import("./device-page.ts");
  const page = writeDevicePage(item(bundle.outputFiles, 0).text, probe.toString(), trial, {
    fixture,
    wasmSha256,
  });
  mkdirSync("build/device", { recursive: true });
  const file = "build/device/recount-" + fixture + ".html";
  writeFileSync(file, page);
  console.log(createHash("sha256").update(page).digest("hex"), file);
} else {
  const browser = await launchBrowser(process.env["CHROMIUM"]);
  try {
    const page = await browser.newPage();
    await page.context().setOffline(true);
    await page.addScriptTag({ content: item(bundle.outputFiles, 0).text });
    const report = await page.evaluate(probe, trial);
    console.log(
      JSON.stringify(
        {
          engine: chosenEngine(),
          version: browser.version(),
          fixture,
          wasmSha256,
          ...report,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
}
