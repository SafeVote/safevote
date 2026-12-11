// Run the Lean benchmark once in a disposable reactor with a WASI monotonic clock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";
import { item } from "../tests/helpers.ts";

type Probe = WebAssembly.Exports & { start(factors: number): number };
function isProbe(api: WebAssembly.Exports): api is Probe {
  return typeof api["start"] === "function";
}

const factors = process.env["SV_CHOICE_FACTORS"];
assert(factors === undefined || factors === "1", "Expected SV_CHOICE_FACTORS=1 or unset");
const module = await WebAssembly.compile(new Uint8Array(readFileSync(item(process.argv, 2))));
const wasi = new WASI({ version: "preview1", args: [], env: {}, preopens: {} });
const instance = await WebAssembly.instantiate(module, { ...wasi.getImportObject() });
wasi.initialize(instance);
assert(isProbe(instance.exports));
assert.equal(instance.exports.start(factors === "1" ? 1 : 0), 1);
