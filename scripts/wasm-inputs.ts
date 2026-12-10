// Only these project-relative esbuild inputs belong in the two browser
// reactors. The private and public workers share the runtime adapter.
const draft = new Set(["wasm/draft-lifecycle.ts", "wasm/draft-thread.ts", "wasm/draft-worker.ts"]);
const format2 = new Set([
  "wasm/format2.ts",
  "wasm/format2-input.ts",
  "wasm/format2-thread.ts",
  "wasm/format2-worker.ts",
]);

export type WasmScope = "draft" | "format2" | "both";

export function checkWasmInput(path: string, scope: WasmScope): void {
  if (!path.startsWith("wasm/") || path === "wasm/reactor.ts") return;
  if ((scope === "draft" || scope === "both") && draft.has(path)) return;
  if ((scope === "format2" || scope === "both") && format2.has(path)) return;
  throw Error("Unexpected WebAssembly dependency: " + path);
}
