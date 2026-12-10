// Only for the separate --test-cbor reactor. The oracle is the checked-in
// corpus. Send requests alone to the browser, never the recorded answers.
import assert from "node:assert/strict";
import { requests, compare, vectors, logRequests, logExpected } from "./format2-fixtures.ts";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import type * as Host from "./reactor.ts";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { item, textOf } from "../tests/helpers.ts";

declare global {
  var WasmHost: typeof Host;
}

const path = process.argv[2];
assert(path, "expected a disposable CBOR module");
const wasm = readFileSync(path).toString("base64");
type Reactor = {
  memory: WebAssembly.Memory;
  _initialize(this: void): void;
  start(this: void): number;
  malloc(this: void, length: number): number;
  free(this: void, address: number): void;
  cbor_line(this: void, address: number, length: number): number;
  log_line(this: void, address: number, length: number): number;
};

const browser = await launchBrowser(process.env["CHROMIUM"]);
try {
  const context = await browser.newContext({ offline: true });
  const traffic: string[] = [];
  context.on("request", (request) => traffic.push(request.url()));
  const page = await context.newPage();
  const bundle = await build({
    entryPoints: ["wasm/reactor.ts"],
    bundle: true,
    format: "iife",
    globalName: "WasmHost",
    target: "es2022",
    write: false,
  });
  await page.addScriptTag({ content: item(bundle.outputFiles, 0).text });
  const answers = await page.evaluate(
    async ({ wasm: encoded, requests: inputs, logRequests: logInputs }) => {
      const binary = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const exports = await WasmHost.instantiate(binary);
      const names = ["_initialize", "start", "malloc", "free", "cbor_line", "log_line"];
      function isTestModule(e: WebAssembly.Exports): e is WebAssembly.Exports & Reactor {
        return (
          e["memory"] instanceof WebAssembly.Memory &&
          names.every((name) => typeof e[name] === "function") &&
          Object.keys(e).length === names.length + 1
        );
      }
      if (!isTestModule(exports)) throw Error("unexpected CBOR test exports");
      const { memory, _initialize, start, malloc, free, cbor_line, log_line } = exports;
      _initialize();
      if (start() !== 1) throw Error("Lean initialization failed");
      const encoder = new TextEncoder();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const run = (reply: Reactor["cbor_line"], line: string): string => {
        const bytes = encoder.encode(line);
        const address = malloc(bytes.length);
        if (!address) throw Error("allocation failed");
        try {
          new Uint8Array(memory.buffer, address, bytes.length).set(bytes);
          const result = reply(address, bytes.length);
          const view = new Uint8Array(memory.buffer);
          const end = view.indexOf(0, result);
          if (!result || end === -1) throw Error("invalid result");
          return decoder.decode(view.subarray(result, end));
        } finally {
          free(address);
        }
      };
      return {
        encoding: inputs.map((line) => run(cbor_line, line)),
        log: logInputs.map((line) => run(log_line, line)),
      };
    },
    { wasm, requests, logRequests },
  );
  compare(chosenEngine(), answers.encoding);
  assert.equal(answers.log.length, vectors.length);
  for (const [i, answer] of answers.log.entries()) {
    assert.equal(
      answer,
      item(logExpected, i),
      chosenEngine() + " log: " + textOf(item(vectors, i)["name"]),
    );
  }
  assert.deepEqual(traffic, []);
  console.log(
    `${chosenEngine()}: ${answers.encoding.length} CBOR and ${answers.log.length} witnessed-log vectors offline agree with native Lean and recorded answers`,
  );
} finally {
  await browser.close();
}
