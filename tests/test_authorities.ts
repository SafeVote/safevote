// Recover canonical signing messages from an independently signed election.
// Check each against its archived row id before asking a fresh key to sign.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createTestAuthorities, type AuthoritySigner } from "../remote/format2/authorities.ts";
import { definitionLines } from "./definition-fixture.ts";
import { draftFixture } from "./draft-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { ask, request, type Signed } from "./sig/harness.ts";

const fields = definitionLines("tests/fixtures/tally.txt");
const pin = item(fields, 1);
const code = item(fields, 2);
// H_D for this fixture. The caller supplies the raw definition digest to Lean.
const hd = Buffer.from("5eb9e38f2962da37ed0ac17826b208f20364fe0b3b09c671f99317abdd874b77", "hex");
const limits = { depth: 16, size: 1 << 20 };
function array(source: Buffer[], index: number): readonly Value[] {
  const decoded = decode(limits, item(source, index));
  assert(decoded.ok);
  const value = decoded.value;
  assert(typeof value !== "string" && typeof value !== "bigint" && !(value instanceof Uint8Array));
  return value;
}
const messages = new Map<string, { input: Buffer; empty: Buffer; scope: string }>();
const amended = definitionLines("tests/fixtures/definition-amend.txt");
for (const [entry, body, domain, source = fields] of [
  [9, 20, hd],
  [11, 22, hd],
  [13, 24, hd],
  [15, 7, hd],
  [17, 27, code],
  [38, 43, code],
  [103, 104, code],
  [5, 6, item(amended, 2), amended],
] as const) {
  const [kind, version, , id] = array(source, entry);
  assert(typeof kind === "string" && version === 1n && id instanceof Uint8Array);
  const message = (statement: readonly Value[]) => {
    const encoded = encode(limits, [domain, kind, version, statement]);
    assert(encoded.ok);
    return Buffer.concat([Buffer.from("sv2/id\0"), encoded.bytes]);
  };
  const input = message(array(source, body).slice(0, -1));
  assert(createHash("sha256").update(input).digest().equals(id));
  messages.set(kind, {
    input,
    empty: message([]),
    scope: (domain === hd ? pin : domain).toString("hex"),
  });
}

const family = createTestAuthorities();
const scheduled = createTestAuthorities({ allowScheduleExtension: true });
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
  [scheduled.issuer.record, "record", "lock", "definition-amend"],
  [scheduled.reviewer.record, "record", "lock", "definition-amend"],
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
const { review } = draftFixture();
const ballot = review.subarray(36);
const keys = new Set<string>();
for (const port of [...roster.map(([member]) => member), family.intake, family.witness]) {
  assert.deepEqual(new Set(Reflect.ownKeys(port)), new Set(["publicKey", "sign"]));
  const pk = port.publicKey;
  keys.add(Buffer.from(pk).toString("hex"));
  port.publicKey.fill(0);
  assert.deepEqual(port.publicKey, pk);
}
assert.equal(keys.size, 15);

const checks: Signed[] = [];
for (const [signer, type, ...allowed] of roster) {
  assert.equal(signer.publicKey.length, type === "record" ? 2097 : 2049);
  for (const kind of kinds) {
    if (!allowed.includes(kind)) {
      await assert.rejects(signer.sign(kind, ballot, code.toString("hex")), /unexpected-role/);
      continue;
    }
    // Changing the operation label must not turn a ballot into a statement
    // for an otherwise permitted domain.
    const example = messages.get(kind);
    assert(example);
    const { input, empty, scope } = example;
    await assert.rejects(signer.sign(kind, ballot, scope), /Invalid test signing input/);
    await assert.rejects(signer.sign(kind, empty, scope), /Invalid test signing input/);
    await assert.rejects(signer.sign(kind, input, "00".repeat(32)), /Invalid test signing input/);
    const sig = await signer.sign(kind, input, scope);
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
console.log(
  "Checked 15 distinct keys including the two optional schedule signers. Lean verified each permitted authority signing operation.",
);
