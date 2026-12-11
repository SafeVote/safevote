// Exercise the native entry points for the exact suffix refusals. Use the
// same signed packet for both sides of the limit, keeping every frame intact.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { amendedTallyFixture } from "./amended-tally-fixture.ts";
import { closedAmendedFixture } from "./closed-amended-fixture.ts";
import { definitionFixture } from "./definition-fixture.ts";
import { fieldsOf, parse } from "./helpers.ts";
import { tallyFixture } from "./tally-fixture.ts";
import { openingFixture } from "./opening-fixture.ts";

function openingPacket() {
  const { pin, code, partial } = openingFixture();
  return { pin: pin.toString("hex"), election: code.toString("hex"), valid: partial };
}

const cap = 16 << 20;
const prefixBudget = 4 << 20;
for (const [magic, command, fixture, expectedSize] of [
  ["SVD1", "verify-definition", definitionFixture, 10],
  ["SVA1", "verify-admissions", amendedFixture, 13],
  ["SVO1", "verify-opening", openingPacket, 8],
  ["SVC1", "verify-amended-canvass", closedAmendedFixture, 16],
  ["SVT1", "verify-tally", tallyFixture, 14],
  ["SVX1", "verify-amended-tally", amendedTallyFixture, 17],
] as const) {
  const { pin, election, valid } = fixture();
  assert.equal(valid.toString("ascii", 0, 4), magic);
  function run(input: Buffer, status: number) {
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", pin, election],
      input,
      1 << 20,
    );
    if (result.error) throw result.error;
    const label = magic + " at " + input.length + " bytes";
    assert.equal(result.status, status, label);
    assert.equal(result.stderr.length, 0, label);
    const text = result.stdout.toString();
    assert.match(text, /^[^\r\n]+\n$/, label);
    return text;
  }
  assert.equal(fieldsOf(parse(run(valid, 0)))["size"], expectedSize);
  assert(valid.length < cap);
  const extended = Buffer.alloc(cap + 1, 0xa5);
  valid.copy(extended);
  for (const length of [valid.length + 1, cap])
    assert.equal(run(extended.subarray(0, length), 1), "refuse invalid-wire\n", magic);
  assert.equal(run(extended, 1), "refuse limits.exceeded\n", magic);

  if (magic === "SVO1") {
    // The single readiness body is complete, but the count is still one.
    assert.equal(valid.readUInt32BE(4), 1);
    const body = valid.subarray(12 + valid.readUInt32BE(8));
    assert.equal(body.readUInt32BE(0), body.length - 4);
    assert.equal(run(Buffer.concat([valid, body]), 1), "refuse invalid-wire\n");
  }

  if (magic === "SVT1") {
    // The 4 MiB budget charges declared prefix payloads, never trailing
    // bytes. At the very same 16 MiB size, change just the roll head's
    // length to charge more than the whole budget before reaching EOF.
    let offset = 4 + 7 * 4;
    for (let i = 0; i < 3; i++) offset += 4 + valid.readUInt32BE(offset);
    assert(offset + 4 + prefixBudget + 1 <= cap);
    extended.writeUInt32BE(prefixBudget + 1, offset);
    assert.equal(run(extended.subarray(0, cap), 1), "refuse limits.exceeded\n");
  }
}
console.log(
  "Verified six signed reports, trailing bytes, the 16 MiB limit and SVT1 prefix budget.",
);
