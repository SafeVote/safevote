// Fixed Chapter 5 public vectors. --sample emits a new record-key signature for
// the same public amendment. The ordinary test always uses the retained bytes.
import assert from "node:assert/strict";
import { createECDH, createPrivateKey, createPublicKey, hash, hkdfSync } from "node:crypto";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { fixtureKey } from "./sig/composite.ts";
import { curves } from "./sig/ecdsa.ts";
import { ask, bigEndian, fromBigEndian, request, type Signed } from "./sig/harness.ts";

const limits = { depth: 16, size: 1 << 20 };
function packed(v: Value): Buffer {
  const result = encode(limits, v);
  assert(result.ok);
  return Buffer.from(result.bytes);
}
function array(v: Value): readonly Value[] {
  assert(Array.isArray(v));
  return v as readonly Value[];
}
function unpack(b: Buffer): readonly Value[] {
  const result = decode(limits, b);
  assert(result.ok);
  return array(result.value);
}
function bytes(v: Value): Buffer {
  assert(v instanceof Uint8Array);
  return Buffer.from(v);
}

// §5.3, beginning after the authenticating device's PRF operation.
const sequence = (offset: number) => Buffer.from(Array.from({ length: 32 }, (_, i) => offset + i));
function credential(): Buffer {
  const prf = sequence(0);
  const salt = sequence(32);
  const expand = (part: string, size: number) =>
    Buffer.from(hkdfSync("sha256", prf, salt, "sv2/voter-key\0mldsa65-p384\0" + part, size));
  // ML-DSA-65 PrivateKeyInfo with the 32-byte seed-only choice.
  const ml = createPrivateKey({
    format: "der",
    type: "pkcs8",
    key: Buffer.concat([
      Buffer.from("3034020100300b060960864801650304031204228020", "hex"),
      expand("mldsa", 32),
    ]),
  });
  const spki = createPublicKey(ml).export({ format: "der", type: "spki" });
  const prefix = Buffer.from("308207b2300b0609608648016503040312038207a100", "hex");
  assert(spki.subarray(0, prefix.length).equals(prefix));
  const curve = curves.find((entry) => entry.name === "p384");
  assert(curve);
  const ec = createECDH(curve.node);
  ec.setPrivateKey(bigEndian(1n + (fromBigEndian(expand("ecdsa", 56)) % (curve.n - 1n)), 48));
  const pub = Buffer.concat([spki.subarray(prefix.length), ec.getPublicKey()]);
  assert.equal(pub.length, 2049);
  return packed(["voter-hybrid-prf", pub, []]);
}

const history = definitionLines("tests/fixtures/amended-audit.txt");
const def = unpack(item(history, 0));
const amendment = unpack(item(history, 29));
const election = item(history, 2);
const message = Buffer.concat([
  Buffer.from("sv2/id\0"),
  packed([election, "roll-amend", 1n, amendment.slice(0, -1)]),
]);
assert.deepEqual(hash("sha256", message, "buffer"), bytes(item(unpack(item(history, 20)), 3)));
const issuer = array(item(array(item(def, 10)), 0));
const rowKey = array(item(issuer, 0));
assert.equal(item(rowKey, 0), "mldsa65-p384");
const row: Signed = {
  type: "composite:mldsa65-ecdsa-p384-sha512",
  M: message,
  pk: bytes(item(rowKey, 1)),
  sig: bytes(item(array(item(amendment, 5)), 0)),
  ctx: Buffer.from("sv2/mldsa65-p384/roll-amend"),
};
const recordContext = Buffer.from("sv2/mldsa65-p384-slh192s/roll-amend");
if (process.argv.length === 3 && process.argv[2] === "--sample") {
  const key = fixtureKey(true);
  for (const field of [credential(), key.pk, key.sign(message, recordContext).sig]) {
    console.log(Buffer.from(field).toString("base64"));
  }
} else {
  assert.equal(process.argv.length, 2);
  const fields = definitionLines("tests/fixtures/credential-registry.txt");
  assert.equal(fields.length, 3);
  assert.deepEqual(credential(), item(fields, 0));
  const record: Signed = {
    type: "composite-slh:mldsa65-ecdsa-p384-sha512:slh-dsa-sha2-192s",
    pk: item(fields, 1),
    sig: item(fields, 2),
    M: message,
    ctx: recordContext,
    second: Buffer.from("mldsa65-p384-slh192s"),
  };
  for (const signed of [row, record]) {
    const otherContext = signed === row ? record.ctx : row.ctx;
    assert.deepEqual(
      await ask([
        request(signed),
        request({ ...signed, ctx: otherContext }),
        request({ ...signed, M: hash("sha256", message, "buffer") }),
      ]),
      ["1", "0", "0"],
    );
  }
  console.log("Chapter 5 fixed PRF credential and both registry signatures passed");
}
