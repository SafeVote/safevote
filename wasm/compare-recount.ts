// Local, uninstrumented comparison. Receipts and records are always synthetic.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { WASI } from "node:wasi";
import { item, recordRowsOf } from "../tests/helpers.ts";

const [before, after, count = "2"] = process.argv.slice(2);
assert(
  before && after && process.argv.length <= 5 && /^(2|4|6|8|10)$/.test(count),
  "usage: node wasm/compare-recount.ts BASE.wasm CANDIDATE.wasm [2|4|6|8|10]",
);
const read = (file: string) => readFileSync("examples/box-1/" + file, "utf8");
const pin = read("fingerprint.txt").trim();
const pinBytes = Buffer.from(pin + "\0");
const receipt = Buffer.from(read("superseded.json").trimEnd() + "\n");
const record = Buffer.from(read("record.ndjson"));
const rows = recordRowsOf(record.toString());
const tally = item(rows, rows.length - 1);
assert(tally[0] === "tally" && tally[2][0] === "0");
tally[2][0] = "2";
const edited = Buffer.from(rows.map((row) => JSON.stringify(row) + "\n").join(""));

function native(input: Buffer, status: number): string {
  const result = spawnSync(".lake/build/bin/safevote-reference", ["recount-with-receipt", pin], {
    input: Buffer.concat([receipt, input]),
    encoding: "utf8",
  });
  assert.equal(result.status, status, result.stderr);
  return result.stdout.trimEnd();
}
const success = native(record, 0);
const expected: unknown = JSON.parse(read("expected.json"));
assert.deepEqual(JSON.parse(success), { ok: true, result: expected, version: 1 });
const refusal = native(edited, 1);
assert(refusal.includes('"wrong-total"'));

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const chunkSize = 65536;
console.log(
  JSON.stringify({
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    model: cpus()[0]?.model,
    pairs: Number(count),
    chunkSize,
    recordBytes: record.length,
    receiptBytes: receipt.length,
    inputSha256: digest(Buffer.concat([receipt, record])),
    verdictSha256: digest(Buffer.from(success)),
  }),
);

async function load(path: string, label: string) {
  const bytes = readFileSync(path);
  const module = await WebAssembly.compile(bytes);
  assert(
    WebAssembly.Module.imports(module).every((entry) => entry.module === "wasi_snapshot_preview1"),
    "use an uninstrumented WASI voter module",
  );
  console.log(JSON.stringify({ label, bytes: bytes.length, sha256: digest(bytes) }));
  return { label, module };
}
type Reactor = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  start(): number;
  malloc(length: number): number;
  free(address: number): void;
  stream_start(pin: number, ticket: number): number;
  stream_feed(address: number, length: number): number;
  stream_finish(): number;
};
function isReactor(e: WebAssembly.Exports): e is Reactor {
  return (
    e["memory"] instanceof WebAssembly.Memory &&
    ["start", "malloc", "free", "stream_start", "stream_feed", "stream_finish"].every(
      (name) => typeof e[name] === "function",
    )
  );
}

async function trial(module: WebAssembly.Module, data: Buffer, answer: string) {
  const wasi = new WASI({ version: "preview1", args: [], env: {}, preopens: {} });
  const instance = await WebAssembly.instantiate(module, { ...wasi.getImportObject() });
  wasi.initialize(instance);
  const api = instance.exports;
  assert(isReactor(api));
  assert.equal(api.start(), 1);
  const p = api.malloc(chunkSize);
  assert(p > 0);
  const write = (bytes: Uint8Array) =>
    new Uint8Array(api.memory.buffer, p, bytes.length).set(bytes);
  const cpu = process.threadCpuUsage();
  const start = performance.now();
  write(pinBytes);
  let result = api.stream_start(p, 1);
  for (const input of [receipt, data]) {
    for (let offset = 0; !result && offset < input.length; offset += chunkSize) {
      const part = input.subarray(offset, offset + chunkSize);
      write(part);
      result = api.stream_feed(p, part.length);
    }
  }
  if (answer === success) assert.equal(result, 0, "reader returned before EOF");
  if (!result) result = api.stream_finish();
  const wallMs = performance.now() - start;
  const elapsed = process.threadCpuUsage(cpu);
  const memory = Buffer.from(api.memory.buffer);
  const end = memory.indexOf(0, result);
  assert(result > 0 && end > result);
  assert(memory.subarray(result, end).equals(Buffer.from(answer)), "native verdict mismatch");
  api.free(p);
  return { cpuMs: (elapsed.user + elapsed.system) / 1000, wallMs, linearBytes: memory.length };
}

const base = await load(before, "base");
const candidate = await load(after, "candidate");
// Warm both modules on a changed final total. No rejection contributes to timing.
for (const build of [base, candidate]) await trial(build.module, edited, refusal);
console.log(JSON.stringify({ wrongTotalRefused: true }));
for (let pair = 0; pair < Number(count); pair++) {
  const order = pair % 2 === 0 ? [base, candidate] : [candidate, base];
  for (const build of order) {
    const result = await trial(build.module, record, success);
    console.log(JSON.stringify({ pair: pair + 1, label: build.label, ...result }));
  }
}
