// Only the disposable probe exports this interface. No external operands.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";
import { item } from "../tests/helpers.ts";

type Probe = WebAssembly.Exports & {
  start(): number;
  hacl_edge(i: number): number;
  hacl_bytes_edge(i: number): number;
};
function isProbe(api: WebAssembly.Exports): api is Probe {
  return (
    typeof api["start"] === "function" &&
    typeof api["hacl_edge"] === "function" &&
    typeof api["hacl_bytes_edge"] === "function"
  );
}

const module = await WebAssembly.compile(new Uint8Array(readFileSync(item(process.argv, 2))));
const valid = [
  "0^0",
  "1^1",
  "uint32 max",
  "2^32",
  "2^255",
  "q",
  "2^256 - 1",
  "other modulus",
  "readiness cofactor (p - 1) / q",
];
const cases = [
  ...valid,
  "readiness cofactor - 1",
  "readiness cofactor + 1",
  "base p",
  "exponent 2^256",
];
const byteCases = [
  "0^0",
  "3^0",
  "3^1",
  "2^32 - 1",
  "2^32",
  "2^255",
  "q - 1",
  "q",
  "q + 1",
  "2^256 - 1",
  "base p - 1",
];
const invalidBytes = ["31 bytes", "33 bytes", "base p"];

const productStart = byteCases.length + invalidBytes.length + 32;
const products = [
  "zero exponents",
  "unmarked",
  "marked",
  "full-width (p - 1)²",
  "5 × (p - 1)",
  "zero factor",
  "adjacent 32-bit widths",
  "q - 1 and 2^256 - 1",
];
const invalidProducts = ["x short", "x long", "y short", "y long", "a = p", "b = p"];

async function startProbe() {
  // A trap ends its instance. Never reuse a failed reactor.
  const wasi = new WASI({ version: "preview1", args: [], env: {}, preopens: {} });
  const instance = await WebAssembly.instantiate(module, { ...wasi.getImportObject() });
  wasi.initialize(instance);
  const api = instance.exports;
  assert(isProbe(api));
  assert.equal(api.start(), 1);
  return api;
}

type DraftProbe = Probe & {
  scalar_schedule(index: number): number;
  memory: WebAssembly.Memory;
};

function isDraftProbe(api: Probe): api is DraftProbe {
  return (
    typeof api["scalar_schedule"] === "function" && api["memory"] instanceof WebAssembly.Memory
  );
}

function isPublicProbe(api: Probe): api is Probe & { hacl_public_edge(index: number): number } {
  return typeof api["hacl_public_edge"] === "function";
}

const direct = await startProbe();
// The draft probe observes each double, masked selection and addition in
// the actual compiled Lean multiplier. Compare its 32-byte result separately.
const kind = item(process.argv, 3);
assert(kind === "draft" || kind === "format2");
if (kind === "draft") {
  assert(isDraftProbe(direct));
  assert(!("hacl_public_edge" in direct));
  const q = (1n << 256n) - 189n;
  // First walk a single set bit from the high byte through the low byte.
  const vectors: [bigint, bigint][] = Array.from({ length: 256 }, (_, i) => [
    q - 1n,
    1n << BigInt(255 - i),
  ]);
  vectors.push(
    [q - 1n, 0n],
    [q - 1n, q - 1n],
    [q - 1n, BigInt("0x" + "aa".repeat(32))],
    [0n, BigInt("0x" + "55".repeat(32))],
  );
  for (const [i, [x, y]] of vectors.entries()) {
    const offset = direct.scalar_schedule(i);
    assert(Number.isSafeInteger(offset) && offset > 0);
    const result: Uint8Array = new Uint8Array(direct.memory.buffer, offset, 32);
    const expected = (x * y) % q;
    assert.equal(
      result.reduce((n, b) => (n << 8n) | BigInt(b), 0n),
      expected,
      "scalar " + i,
    );
  }
  for (const i of [260, 261]) {
    const control = await startProbe();
    assert(isDraftProbe(control));
    assert.throws(() => control.scalar_schedule(i), WebAssembly.RuntimeError);
  }
  console.log(
    "Lean scalar multiplication passed 260 schedules of 256 rounds and both mismatched-bit controls.",
  );
} else {
  assert(!("scalar_schedule" in direct));
  assert(isPublicProbe(direct));
  // A wrong value yields -1. In-domain products must convert exactly one
  // result from Montgomery form. The ordinary fallback must convert none.
  const joint = [
    "both zero powers",
    "zero left base",
    "zero right base",
    "zero left exponent",
    "zero right exponent",
    "p - 1 and p - 2",
    "32-bit carry",
    "highest bit and maximum",
    "maximum and q",
  ];
  const fallback = [
    "a = p",
    "b = p",
    "a = 2^4096",
    "b = p + 1",
    "v = 2^256",
    "c = 2^256",
    "two wide exponents",
  ];
  for (const [i, label] of joint.entries()) assert.equal(direct.hacl_public_edge(i), 1, label);
  for (const [i, label] of fallback.entries())
    assert.equal(direct.hacl_public_edge(joint.length + i), 0, label);
  for (let i = 0; i < 8; i++)
    assert.equal(
      direct.hacl_public_edge(joint.length + fallback.length + i),
      1,
      "public exponent word " + i,
    );
  console.log("Verified 17 joint public products and seven full-width ordinary fallbacks.");
}

for (const [i, name] of byteCases.entries())
  assert.equal(direct.hacl_bytes_edge(i), 1, "direct exponent " + name);
for (let i = 0; i < 32; i++)
  assert.equal(direct.hacl_bytes_edge(byteCases.length + invalidBytes.length + i), 1, "byte " + i);
for (const [i, name] of invalidBytes.entries()) {
  const api = await startProbe();
  assert.throws(() => api.hacl_bytes_edge(byteCases.length + i), WebAssembly.RuntimeError, name);
}

for (const [i, name] of products.entries())
  assert.equal(direct.hacl_bytes_edge(productStart + i), 1, "product " + name);
for (const [i, name] of invalidProducts.entries()) {
  const api = await startProbe();
  assert.throws(
    () => api.hacl_bytes_edge(productStart + products.length + i),
    WebAssembly.RuntimeError,
    name,
  );
}

for (const [i, name] of cases.entries()) {
  const api = await startProbe();
  if (i === 0) {
    for (let j = 0; j < 128 + 8; j++) {
      const label = j < 128 ? "base word " + j : "exponent word " + (j - 128);
      assert.equal(api.hacl_edge(cases.length + j), 1, label);
    }
  }
  if (i < valid.length) assert.equal(api.hacl_edge(i), 1, name);
  else assert.throws(() => api.hacl_edge(i), WebAssembly.RuntimeError, name);
}
console.log(
  "HACL* agrees with Lean on 136 word positions, 32 exponent byte positions, 20 edge cases and eight products. All 13 invalid inputs trapped.",
);
