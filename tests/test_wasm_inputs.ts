// Exercise the bundle boundary without building Wasm or loading a browser.
import assert from "node:assert/strict";
import { checkWasmInput, type WasmScope } from "../scripts/wasm-inputs.ts";

const draft = ["wasm/draft-lifecycle.ts", "wasm/draft-thread.ts", "wasm/draft-worker.ts"];
const format2 = [
  "wasm/format2.ts",
  "wasm/format2-thread.ts",
  "wasm/format2-worker.ts",
  "wasm/format2-input.ts",
];

function refuse(path: string, scope: WasmScope): void {
  assert.throws(() => checkWasmInput(path, scope), {
    message: "Unexpected WebAssembly dependency: " + path,
  });
}

for (const path of draft) {
  checkWasmInput(path, "draft");
  checkWasmInput(path, "both");
  refuse(path, "format2");
}
for (const path of format2) {
  checkWasmInput(path, "format2");
  checkWasmInput(path, "both");
  refuse(path, "draft");
}

for (const scope of ["draft", "format2", "both"] as const) {
  checkWasmInput("wasm/reactor.ts", scope);
  checkWasmInput("remote/organizer/format2.ts", scope);
  // Even a bundle using both workers must exclude legacy, test and unreviewed inputs.
  for (const path of [
    "wasm/hacl-alloc.h",
    "wasm/hacl-words.h",
    "wasm/hacl-scratch.h",
    "wasm/benchmark-hacl.c",
    "wasm/test-hacl-alloc.c",
    "wasm/test-hacl-alloc.ts",
    "wasm/test-hacl-pair.ts",
    "wasm/test-binary.ts",
    "wasm/client.ts",
    "wasm/worker.ts",
    "wasm/safevote.wasm",
    "wasm/benchmark-seal.ts",
    "wasm/test-format2.ts",
    "wasm/profile-tally.ts",
    "wasm/format2-fixtures.ts",
    "wasm/draft-device.ts",
    "wasm/other.ts",
    "wasm/nested/reactor.ts",
    "wasm/format2.ts.bak",
  ]) {
    refuse(path, scope);
  }
}
