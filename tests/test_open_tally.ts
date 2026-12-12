// Check the public SVU1 tally, including a write-in whose ciphertext came
// from a counted ballot and whose name was opened after the shuffle.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { item, parse } from "./helpers.ts";

function generate(which: "good" | "omitted" | "displaced") {
  const encoded = execFileSync(
    process.execPath,
    ["tests/generate-views.ts", "--open-unit-write-in", which],
    { encoding: "utf8", maxBuffer: 32 << 20 },
  );
  const fields = encoded
    .trimEnd()
    .split("\n")
    .map((line) => Buffer.from(line, "base64"));
  assert.equal(fields.length, which === "good" ? 4 : 3, which);
  const pins = [item(fields, 0), item(fields, 1)];
  for (const pin of pins) assert.equal(pin.length, 32);
  return { pins: pins.map((pin) => pin.toString("hex")), packets: fields.slice(2) };
}

function run(command: string, args: string[], packet: Buffer, reason?: string) {
  const result = runPublicVerifier(".lake/build/bin/safevote", [command, ...args], packet, 1 << 20);
  if (result.error) throw result.error;
  const output = result.stdout.toString();
  assert.equal(result.status, reason ? 1 : 0, command + " " + result.stderr.toString() + output);
  if (reason) assert.equal(output, "refuse " + reason + "\n", command);
  return output;
}

const command = "verify-open-tally";
const good = generate("good");
const packet = item(good.packets, 0);
const args = ["test", ...good.pins];
assert.deepEqual(parse(run(command, args, packet)), {
  counted: 2,
  contests: [{ id: "city", totals: [1, 0, 1], writeIns: [{ name: "A", votes: 1 }] }],
});
run(command, args, item(good.packets, 1), "tally.totals");
run(command, args.with(0, "live"), packet, "invalid-arguments");
run(command, args.with(1, item(good.pins, 1)), packet, "row.body-digest");
run(command, args.with(2, item(good.pins, 0)), packet, "lock.code");
run(command, args, Buffer.concat([packet, Buffer.of(0)]), "invalid-wire");
run("export-cvr", [...args, "2026-12-10T00:00:00Z"], packet, "class.unsupported");
run("export-print", args, packet, "class.unsupported");

for (const which of ["omitted", "displaced"] as const) {
  const altered = generate(which);
  const reason = which === "omitted" ? "tally.input" : "proof.shuffle";
  run(command, ["test", ...altered.pins], item(altered.packets, 0), reason);
}
console.log(
  "Verified signed open write-in totals, text placement, pins, mode and export refusals.",
);
