// Public arithmetic for the independent shuffle fixture. The diagnostic DST is the
// proposal in docs/spec/README.md. RFC 9380 §8.3 fixes the map and SHA-384.
// https://www.rfc-editor.org/rfc/rfc9380.html#section-8.3
import assert from "node:assert/strict";
import { createECDH, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Bytes, Group } from "../engine/shuffle.ts";
import { fieldsOf, parse } from "./helpers.ts";
import { cbor } from "./results-export-fixture.ts";
import { modInverse } from "./fuzz/rsa.ts";
import { modPow } from "./mod-pow.ts";
import { curves } from "./sig/ecdsa.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

const parameters = curves.find((curve) => curve.name === "p384");
assert(parameters);
const { p, n } = parameters;
const a = -3n;
const b =
  0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aefn;
const z = -12n;
const diagnosticDST = "SV2-V01-with-P384_XMD:SHA-384_SSWU_RO_";

export type Point = Readonly<{ x: bigint; y: bigint }> | null;

function field(value: bigint): bigint {
  const residue = value % p;
  return residue < 0n ? residue + p : residue;
}

function rhs(x: bigint): bigint {
  return field(x * x * x + a * x + b);
}

function add(left: Point, right: Point): Point {
  if (left === null) return right;
  if (right === null) return left;
  if (left.x === right.x && field(left.y + right.y) === 0n) return null;
  const slope =
    left.x === right.x
      ? field((3n * left.x * left.x + a) * modInverse(2n * left.y, p))
      : field((right.y - left.y) * modInverse(right.x - left.x, p));
  const x = field(slope * slope - left.x - right.x);
  return { x, y: field(slope * (left.x - x) - left.y) };
}

function multiply(point: Point, scalar: bigint): Point {
  assert(scalar >= 0n);
  let result: Point = null;
  for (const bit of scalar.toString(2)) {
    result = add(result, result);
    if (bit === "1") result = add(result, point);
  }
  return result;
}

export function encodePoint(point: Point): Bytes {
  const bytes = new Uint8Array(49);
  if (point !== null) {
    bytes[0] = 2 + Number(point.y & 1n);
    bytes.set(bigEndian(point.x, 48), 1);
  }
  return bytes;
}

function sha384(...parts: Uint8Array[]): Buffer {
  const digest = createHash("sha384");
  for (const part of parts) digest.update(part);
  return digest.digest();
}

// Two 72-byte field inputs require exactly three 48-byte XMD output blocks.
function expand(message: Uint8Array, domain: string): Buffer {
  let tag: Buffer = Buffer.from(domain, "utf8");
  assert(tag.length > 0);
  if (tag.length > 255) tag = sha384(Buffer.from("H2C-OVERSIZE-DST-"), tag);
  const dst = Buffer.concat([tag, Buffer.of(tag.length)]);
  const start = sha384(Buffer.alloc(128), message, Buffer.of(0, 144, 0), dst);
  let block = sha384(start, Buffer.of(1), dst);
  const blocks = [block];
  for (let i = 2; i <= 3; i++) {
    const previous = block;
    const mixed = start.map((byte, j) => byte ^ previous.readUInt8(j));
    block = sha384(mixed, Buffer.of(i), dst);
    blocks.push(block);
  }
  return Buffer.concat(blocks);
}

// Simplified SWU, RFC 9380 §6.6.2. Since p = 3 mod 4, a candidate root
// follows from raising to (p+1)/4 and checking its square.
function mapToCurve(u: bigint): Point {
  const zu2 = field(z * u * u);
  const denominator = field(zu2 * zu2 + zu2);
  let x =
    denominator === 0n
      ? field(b * modInverse(z * a, p))
      : field(-b * modInverse(a, p) * (1n + modInverse(denominator, p)));
  let square = rhs(x);
  let y = modPow(square, (p + 1n) / 4n, p);
  if (field(y * y) !== square) {
    x = field(zu2 * x);
    square = rhs(x);
    y = modPow(square, (p + 1n) / 4n, p);
    assert.equal(field(y * y), square);
  }
  return { x, y: (u & 1n) === (y & 1n) ? y : field(-y) };
}

export function hashToCurve(message: Uint8Array, dst: string = diagnosticDST): Point {
  const uniform = expand(message, dst);
  const first = fromBigEndian(uniform.subarray(0, 72)) % p;
  const second = fromBigEndian(uniform.subarray(72)) % p;
  return add(mapToCurve(first), mapToCurve(second)); // P-384 effective cofactor is one.
}

const openssl = createECDH(parameters.node);
openssl.setPrivateKey(Buffer.of(1));
const generator = openssl.getPublicKey(undefined, "uncompressed");

export const p384ShuffleGroup: Group<Point> = {
  name: "sv2-p384-sha512",
  q: n,
  // Bucket width for a full, reduced SHA-512 scalar in the CBOR transcript.
  challengeBits: 384,
  bytes: 49,
  one: null,
  g: { x: fromBigEndian(generator.subarray(1, 49)), y: fromBigEndian(generator.subarray(49)) },
  mul: add,
  exp: multiply,
  equal: (left, right) => left?.x === right?.x && left?.y === right?.y,
  member: (point) =>
    point === null ||
    (point.x >= 0n &&
      point.x < p &&
      point.y >= 0n &&
      point.y < p &&
      field(point.y * point.y) === rhs(point.x)),
  encode: encodePoint,
  // The diagnostic caller supplies the first 32 bytes of SHA-512 of the
  // mix-generator transcript. RFC 9380 then expands that message with SHA-384.
  hash(seed) {
    assert.equal(seed.length, 32);
    const result = hashToCurve(seed);
    assert(result !== null);
    return Promise.resolve(result);
  },
};

// Expected compressed points from the five (P.x, P.y) pairs in RFC 9380 J.2.1.
// https://www.rfc-editor.org/rfc/rfc9380.html#appendix-J.2.1
if (import.meta.main) {
  const vectors: readonly (readonly [string, string])[] = [
    [
      "",
      "02eb9fe1b4f4e14e7140803c1d99d0a93cd823d2b024040f9c067a8eca1f5a2eeac9ad604973527a356f3fa3aeff0e4d83",
    ],
    [
      "abc",
      "02e02fc1a5f44a7519419dd314e29863f30df55a514da2d655775a81d413003c4d4e7fd59af0826dfaad4200ac6f60abe1",
    ],
    [
      "abcdef0123456789",
      "02bdecc1c1d870624965f19505be50459d363c71a699a496ab672f9a5d6b78676400926fbceee6fcd1780fe86e62b2aa89",
    ],
    [
      "q128_" + "q".repeat(128),
      "0203c3a9f401b78c6c36a52f07eeee0ec1289f178adf78448f43a3850e0456f5dd7f7633dd31676d990eda32882ab486c0",
    ],
    [
      "a512_" + "a".repeat(512),
      "027b18d210b1f090ac701f65f606f6ca18fb8d081e3bc6cbd937c5604325f1cdea4c15c10a54ef303aabf2ea58bd9947a4",
    ],
  ];
  const { values } = parseArgs({ options: { vectors: { type: "string" } } });
  const rfcTag = "QUUX-V01-CS02-with-P384_XMD:SHA-384_SSWU_RO_";
  const output = vectors.map(([message, expected], i) => {
    const bytes = Buffer.from(message);
    const point = hashToCurve(bytes, rfcTag);
    assert(p384ShuffleGroup.member(point));
    assert.equal(Buffer.from(encodePoint(point)).toString("hex"), expected);
    return {
      description: `RFC 9380 Appendix J.2.1, case ${i + 1} (${bytes.length}-byte message)`,
      tag: rfcTag,
      message: bytes.toString("hex"),
      point: expected,
    };
  });

  // Reconstruct the three inputs of tests/curve-shuffle-vector.ts from its public
  // context and check the complete ordered bases against the retained fixture manifest.
  const context = [Buffer.alloc(32, 1), Buffer.alloc(32, 2), Buffer.alloc(32, 3), 0n, 1n];
  const bases = [];
  for (const index of [0n, 1n, 2n]) {
    const preimage = cbor([...context, index]);
    const message = createHash("sha512")
      .update("sv2/mix-generator\0")
      .update(preimage)
      .digest()
      .subarray(0, 32);
    const base = encodePoint(await p384ShuffleGroup.hash(message));
    bases.push(base);
    output.push({
      description: `Two-row P-384 shuffle, generator ${index}`,
      tag: diagnosticDST,
      message: message.toString("hex"),
      point: Buffer.from(base).toString("hex"),
    });
  }
  const manifest = fieldsOf(
    parse(
      readFileSync(
        new URL("../docs/measurements/curve-shuffle/manifest.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  assert.equal(
    createHash("sha256").update(cbor(bases)).digest("hex"),
    fieldsOf(manifest["hashes"])["bases.cbor"],
  );
  // u=0 reaches the exceptional SWU denominator, which the message vectors rarely exercise.
  const exceptional = mapToCurve(0n);
  assert(exceptional !== null && p384ShuffleGroup.member(exceptional));
  assert.equal(field(z * a * exceptional.x), b);
  assert.equal(exceptional.y % 2n, 0n);
  assert(!p384ShuffleGroup.member({ x: exceptional.x + p, y: exceptional.y }));
  assert.equal(multiply(p384ShuffleGroup.g, n), null);
  for (const scalar of [1n, 2n, 19n, n - 1n]) {
    openssl.setPrivateKey(bigEndian(scalar, 48));
    assert.deepEqual(
      Buffer.from(encodePoint(multiply(p384ShuffleGroup.g, scalar))),
      openssl.getPublicKey(undefined, "compressed"),
    );
  }
  const seed = Buffer.alloc(32, 3);
  const derived = await p384ShuffleGroup.hash(seed);
  assert(!p384ShuffleGroup.equal(derived, hashToCurve(seed, "different fixture domain")));
  const json = JSON.stringify(output, null, 2) + "\n";
  if (values.vectors !== undefined) writeFileSync(values.vectors, json);
  else
    assert.equal(readFileSync(new URL("./fixtures/p384-hash.json", import.meta.url), "utf8"), json);
  console.log(
    "P-384 shuffle group passed five RFC 9380 vectors, three pinned generators and OpenSSL arithmetic controls.",
  );
}
