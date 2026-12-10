// One fresh disposable reactor per allocation. Inspect only the count after a trap.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";
import { item } from "../tests/helpers.ts";

type Probe = WebAssembly.Exports & { probe(fail: number): number; allocations(): number };
function isProbe(api: WebAssembly.Exports): api is Probe {
  return typeof api["probe"] === "function" && typeof api["allocations"] === "function";
}

const module = await WebAssembly.compile(new Uint8Array(readFileSync(item(process.argv, 2))));
for (let fail = 0; fail <= 3; fail++) {
  const wasi = new WASI({ version: "preview1", args: [], env: {}, preopens: {} });
  const instance = await WebAssembly.instantiate(module, { ...wasi.getImportObject() });
  wasi.initialize(instance);
  assert(isProbe(instance.exports));
  const api = instance.exports;
  if (fail === 0) assert.equal(api.probe(0), 0);
  else assert.throws(() => api.probe(fail), WebAssembly.RuntimeError);
  assert.equal(api.allocations(), fail || 3);
}
console.log("Wasm HACL* context passed and all three allocation failures trapped.");
