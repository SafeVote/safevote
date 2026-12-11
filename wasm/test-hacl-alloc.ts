// One fresh disposable reactor per allocation. Inspect only the count after a trap.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const module = await WebAssembly.compile(new Uint8Array(readFileSync(item(process.argv, 2))));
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
