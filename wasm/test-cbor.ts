// Only for the separate --test-cbor reactor. The oracle is the checked-in
// corpus. Send requests alone to the browser, never the recorded answers.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chosenEngine, launchBrowser } from "../tests/browser.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "../tests/helpers.ts";

const path = process.argv[2];
assert(path, "expected a disposable CBOR module");
const wasm = readFileSync(path).toString("base64");
const lines = readFileSync("examples/sv2/encoding/vectors.txt", "utf8")
  .split("\n")
  .filter((line) => line !== "" && !line.startsWith("#"));
const requests = lines.filter((_, index) => index % 2 === 0);
const expected = lines.filter((_, index) => index % 2 === 1);
assert(requests.length >= 478 && expected.length === requests.length, "incomplete vector pairs");

function compare(source: string, answers: string[]): void {
  assert.equal(answers.length, requests.length);
  for (const [i, answer] of answers.entries())
    assert.equal(answer, expected[i], `${source} vector ${i + 1}: ${requests[i]}`);
}

const native = execFileSync(".lake/build/bin/safevote", ["cbor", "lines"], {
  input: requests.join("\n") + "\n",
  encoding: "utf8",
});
assert(native.endsWith("\n"));
compare("native", native.slice(0, -1).split("\n"));

// Log requests include their terminating LF, just as the native line reader
// passes them to Log.Command.reply. One negative vector is deliberately an
// object instead of a command array. Do not normalize malformed requests.
const corpus = fieldsOf(parse(readFileSync("tests/log/vectors.json", "utf8")));
const vectors = itemsOf(corpus["vectors"]).map(fieldsOf);
assert(vectors.length >= 433, "incomplete witnessed-log corpus");
const logRequests = vectors.map((vector) => {
  assert(Object.hasOwn(vector, "request"));
  return JSON.stringify(vector["request"]) + "\n";
});
const nativeLog = execFileSync(".lake/build/bin/safevote", ["log"], {
  input: logRequests.join(""),
  encoding: "utf8",
});
assert(nativeLog.endsWith("\n"));
const logExpected = nativeLog.slice(0, -1).split("\n");
assert.equal(logExpected.length, vectors.length);
for (const [i, vector] of vectors.entries()) {
  // The corpus fixes JSON values. Require the browser to match the native
  // spelling too, including every byte of each refusal.
  assert.deepEqual(parse(item(logExpected, i)), vector["reply"], textOf(vector["name"]));
}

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
  const answers = await page.evaluate(
    async ({ wasm: encoded, requests: inputs, logRequests: logInputs }) => {
      const binary = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const module = await WebAssembly.compile(binary);
      const ebadf = 8;
      const badDescriptor = (): number => ebadf;
      const wasi = {
        environ_get: () => 0,
        environ_sizes_get: (count: number, size: number) => {
          const view = new DataView(memory.buffer);
          view.setUint32(count, 0, true);
          view.setUint32(size, 0, true);
          return 0;
        },
        random_get: (address: number, length: number) => {
          crypto.getRandomValues(new Uint8Array(memory.buffer, address, length));
          return 0;
        },
        clock_time_get: () => 52,
        fd_close: badDescriptor,
        fd_fdstat_get: badDescriptor,
        fd_prestat_get: badDescriptor,
        fd_prestat_dir_name: badDescriptor,
        fd_read: badDescriptor,
        fd_seek: badDescriptor,
        fd_write: badDescriptor,
        proc_exit: () => {
          throw Error("wasm-exit");
        },
      };
      const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi });
      const names = ["_initialize", "start", "malloc", "free", "cbor_line", "log_line"];
      function isTestModule(e: WebAssembly.Exports): e is WebAssembly.Exports & Reactor {
        return (
          e["memory"] instanceof WebAssembly.Memory &&
          names.every((name) => typeof e[name] === "function") &&
          Object.keys(e).length === names.length + 1
        );
      }
      if (!isTestModule(instance.exports)) throw Error("unexpected CBOR test exports");
      const { memory, _initialize, start, malloc, free, cbor_line, log_line } = instance.exports;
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
