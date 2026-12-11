// Run the Lean benchmark once in a disposable reactor with a WASI monotonic clock.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";
import { item } from "../tests/helpers.ts";

type Probe = WebAssembly.Exports & { start(mode: number): number };
function isProbe(api: WebAssembly.Exports): api is Probe {
  return typeof api["start"] === "function";
}

const factors = process.env["SV_CHOICE_FACTORS"];
assert(factors === undefined || factors === "1", "Expected SV_CHOICE_FACTORS=1 or unset");
const allocations = process.env["SV_CHOICE_ALLOCATIONS"];
assert(
  allocations === undefined || allocations === "1",
  "Expected SV_CHOICE_ALLOCATIONS=1 or unset",
);
assert(!(allocations && factors), "Choose allocation counts or timing");
const sha = process.env["SV_CHOICE_SHA"];
assert(
  sha === undefined || (sha === "1" && allocations),
  "SV_CHOICE_SHA=1 requires SV_CHOICE_ALLOCATIONS=1",
);
const module = await WebAssembly.compile(new Uint8Array(readFileSync(item(process.argv, 2))));
const wasi = new WASI({ version: "preview1", args: [], env: {}, preopens: {} });
const instance = await WebAssembly.instantiate(module, { ...wasi.getImportObject() });
wasi.initialize(instance);
assert(isProbe(instance.exports));
assert.equal(instance.exports.start(sha ? 3 : allocations ? 2 : factors ? 1 : 0), 1);
