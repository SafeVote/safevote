// The sampled reactor is exactly the installed binary. Resolve V8's function
// indices against the map checked by profile-receipt.py, outside the timer.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { item, itemsOf, parse } from "../tests/helpers.ts";
import { growing } from "../tests/measure-pending-cases.ts";
import { createFormat2 } from "./format2.ts";
import { sample } from "./profile-stack.ts";

const binary = Uint8Array.from(readFileSync("build/wasm/format2.wasm"));
const sha256 = hash("sha256", binary);
assert.equal(process.argv[2], sha256);
const symbols = itemsOf(parse(readFileSync(0, "utf8")));
function resolve(name: string) {
  const index = /^wasm-function\[(\d+)\]$/.exec(name)?.[1];
  if (index === undefined) return name;
  const symbol = item(symbols, Number(index));
  assert(typeof symbol === "string");
  return symbol;
}
const verifier = await createFormat2(binary);
const { pin, election, cases } = await growing(24);
const definition = Buffer.from(pin, "hex");
const code = Buffer.from(election, "hex");
const readings = [];
for (const [i, { input, expected }] of cases.entries()) {
  const packet = Buffer.from(input, "base64");
  const run = () => verifier.checkPending("test", definition, code, packet);
  const reply = run();
  assert(
    isDeepStrictEqual(parse(new TextDecoder().decode(reply)), {
      ...expected,
      status: "exact",
      resolution: "seen",
    }),
  );
  const { elapsed, samples, counts } = await sample(run, reply, resolve);
  assert(
    counts.has("check_pending") && counts.has("__wrap_lean_nat_powmod"),
    "Missing receipt or HACL* frames",
  );
  const inclusive = [...counts].toSorted((a, b) => b[1] - a[1]).slice(0, 45);
  readings.push({
    ballots: item([1, 8, 16, 24], i),
    bytes: packet.length,
    elapsedMs: Math.round(elapsed),
    samples,
    inclusive,
  });
}
console.log(
  JSON.stringify({ sha256, node: process.version, cpu: item(cpus(), 0).model, readings }, null, 2),
);
