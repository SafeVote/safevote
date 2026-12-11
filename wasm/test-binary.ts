// Only the test harness reads disposable reactors. Never copy them into
// the directory bundled into offline pages and hosted voting clients.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";

type Kind = "draft" | "format2";

export function testBinary(kind: Kind, source: "installed" | "stdin"): Buffer {
  const bytes = readFileSync(source === "installed" ? `build/wasm/${kind}.wasm` : 0);
  assert(bytes.length > 0 && bytes.length <= 16 * 1024 * 1024, "invalid Wasm module size");
  return bytes;
}

const abi = (bytes: Buffer) =>
  WebAssembly.Module.exports(new WebAssembly.Module(Uint8Array.from(bytes)))
    .map((entry) => entry.name + ":" + entry.kind)
    .toSorted();

export function pairedBinaries(kind: Kind): {
  hacl: Buffer;
  portable: Buffer;
  haclSha256: string;
  portableSha256: string;
} {
  const hacl = testBinary(kind, "installed");
  const portable = testBinary(kind, "stdin");
  const haclSha256 = hash("sha256", hacl);
  const portableSha256 = hash("sha256", portable);
  assert.notEqual(portableSha256, haclSha256, "expected distinct Wasm modules");
  assert.deepEqual(abi(hacl), abi(portable), "different Wasm exports");
  return { hacl, portable, haclSha256, portableSha256 };
}

export function suiteBinary(kind: Kind): string {
  const flag = process.argv[2];
  assert(
    process.argv.length === 2 ||
      (process.argv.length === 3 &&
        (flag === "--benchmark-portable" || flag === "--benchmark-hacl")),
    `Usage: node wasm/test-${kind}.ts [--benchmark-portable | --benchmark-hacl]`,
  );
  const bytes = testBinary(kind, flag ? "stdin" : "installed");
  const backend = flag === "--benchmark-portable" ? "portable" : "HACL*";
  console.log(flag ? "Disposable" : "Installed", backend, kind, hash("sha256", bytes));
  return bytes.toString("base64");
}
