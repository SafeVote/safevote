// Check the signer boundary independently of setup. A short synthetic
// statement exercises domain separation. Only the complete rehearsal tests
// decide whether a signed statement belongs in a particular election.
import assert from "node:assert/strict";
import { createTestAuthorities, type AuthoritySigner } from "../remote/format2/authorities.ts";
import { draftFixture } from "./draft-fixture.ts";
import { encode } from "./reference/cbor.ts";
import { ask, request, type Signed } from "./sig/harness.ts";

const family = createTestAuthorities();
const roster: readonly [AuthoritySigner, "row" | "record", ...string[]][] = [
  [family.issuer.row, "row", "roll-amend"],
  [family.issuer.record, "record", "lock"],
  [family.reviewer.row, "row", "roll-amend"],
  [family.reviewer.record, "record", "lock"],
  [family.east.row, "row", "ceremony-commit", "ceremony-share"],
  [family.east.record, "record", "ceremony-final"],
  [family.west.row, "row", "ceremony-commit", "ceremony-share"],
  [family.west.record, "record", "ceremony-final"],
  [family.authority.row, "row"],
  [family.authority.record, "record", "close-row", "count-row"],
  [family.witnessRecord, "record", "close-row"],
];
const kinds = new Set([
  ...roster.flatMap(([, , ...roles]) => roles),
  "ballot-header",
  "enrollment",
  "checkpoint",
  "definition-amend",
  "decision",
  "lock\0",
  "unknown",
]);
const { review, code } = draftFixture();
const ballot = review.subarray(36);
const keys = new Set<string>();
for (const port of [...roster.map(([member]) => member), family.intake, family.witness]) {
  assert.deepEqual(new Set(Reflect.ownKeys(port)), new Set(["publicKey", "sign"]));
  const pk = port.publicKey;
  keys.add(Buffer.from(pk).toString("hex"));
  port.publicKey.fill(0);
  assert.deepEqual(port.publicKey, pk);
}
assert.equal(keys.size, 13);

const checks: Signed[] = [];
for (const [signer, type, ...allowed] of roster) {
  assert.equal(signer.publicKey.length, type === "record" ? 2097 : 2049);
  for (const kind of kinds) {
    if (!allowed.includes(kind)) {
      await assert.rejects(signer.sign(kind, ballot), /unexpected-role/);
      continue;
    }
    // Changing the operation label must not turn a ballot into a statement
    // for an otherwise permitted domain.
    await assert.rejects(signer.sign(kind, ballot), /Invalid test signing input/);
    const body = encode({ depth: 4, size: 256 }, [code, kind, 1n, []]);
    assert(body.ok);
    const input = Buffer.concat([Buffer.from("sv2/id\0"), body.bytes]);
    const sig = await signer.sign(kind, input);
    const suite = type === "record" ? "mldsa65-p384-slh192s" : "mldsa65-p384";
    assert.equal(sig.length, type === "record" ? 19629 : 3405);
    checks.push({
      pk: signer.publicKey,
      M: input,
      sig,
      ctx: Buffer.from("sv2/" + suite + "/" + kind),
      ...(type === "record"
        ? {
            type: "composite-slh:mldsa65-ecdsa-p384-sha512:slh-dsa-sha2-192s",
            second: Buffer.from(suite),
          }
        : { type: "composite:mldsa65-ecdsa-p384-sha512" }),
    });
  }
}
assert.deepEqual(
  await ask(checks.map(request)),
  checks.map(() => "1"),
);
console.log("Checked 13 distinct keys. Lean verified each permitted authority signing operation.");
