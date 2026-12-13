// The private schedule and random scalars travel only to the preparation
// process. The verifier receives separately pinned public inputs and evidence.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, hash, randomBytes, randomInt, sign } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const driver = ".lake/build/bin/test-hidden-selection";
const rowBytes = 2048;
const header = 2084;
const inventorySize = header + 3 * rowBytes;
const proofStart = inventorySize + 2048;
const packetSize = proofStart + 24 * 128;
const domain = "SafeVote/PRIV-04/v1/";

function run(mode: string, input: Buffer, status = 0): Buffer {
  const result = spawnSync(driver, [mode], { input, maxBuffer: 16384 });
  assert.ifError(result.error);
  assert.equal(result.status, status, mode + " " + result.stderr.toString());
  assert.equal(result.stderr.length, 0);
  return result.stdout;
}

function authority(role: "registrar" | "witness", digest: Buffer) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ format: "jwk" }).x;
  assert(key);
  return {
    key: Buffer.from(key, "base64url"),
    signature: sign(null, Buffer.concat([Buffer.from(domain + role), digest]), privateKey),
  };
}

function election() {
  const electionId = randomBytes(32);
  // Rejection sampling in the Format 2 integer scalar field.
  const q = (1n << 256n) - 189n;
  const coins: Buffer[] = [];
  while (coins.length < 107) {
    const coin = randomBytes(32);
    const n = BigInt("0x" + coin.toString("hex"));
    if (n > 0n && n < q && !coins.some((v) => v.equals(coin))) coins.push(coin);
  }
  const index = randomInt(24);
  const prefix = Buffer.concat([electionId, Buffer.of(index), ...coins.slice(0, 9)]);
  const inventory = run("--inventory", prefix);
  assert.equal(inventory.length, inventorySize);
  assert.deepEqual(inventory.subarray(0, 32), electionId);
  assert.equal(inventory.readUInt32BE(header - 4), 3);

  // Witness the entire ordered inventory before asking for an aggregate.
  const digest = hash(
    "sha256",
    Buffer.concat([Buffer.from(domain + "two-voter-remote-close"), inventory]),
    "buffer",
  );
  const registrar = authority("registrar", digest);
  const witness = authority("witness", digest);
  const pins = Buffer.concat([inventory.subarray(0, 1056), registrar.key, witness.key, digest]);
  const signatures = Buffer.concat([registrar.signature, witness.signature]);
  const packet = run("--prepare", Buffer.concat([prefix, ...coins.slice(9)]));
  assert.equal(packet.length, packetSize);
  assert.deepEqual(packet.subarray(0, inventorySize), inventory);
  // No raw decryption exponent, encryption nonce, rerandomizer or actual
  // blinder occurs in the public record. Simulated responses are public.
  const real = 11 + 4 * index + 1;
  const record = Buffer.concat([pins, signatures, packet]);
  for (const privateScalar of [...coins.slice(0, 11), ...coins.slice(real, real + 3)]) {
    assert(record.indexOf(privateScalar) === -1);
  }
  return { pins, signatures, packet };
}

function retained() {
  const fixtures = "tests/fixtures/private-selection";
  const read = (name: string) => readFileSync(join(fixtures, name));
  return { pins: read("pins.bin"), signatures: read("signatures.bin"), packet: read("packet.bin") };
}

const replay = process.argv[2] === "--replay";
if (replay) assert.equal(process.argv.length, 3);
const { pins, signatures, packet } = replay ? retained() : election();
assert.equal(packet.length, packetSize);
assert.equal(pins.length, 1152);
assert.equal(signatures.length, 128);
function expect(input: Buffer, result: string, trust = pins, signed = signatures) {
  const bytes = Buffer.concat([trust, signed, input]);
  const actual = run("--verify", bytes, result === "ok" ? 0 : 1);
  assert.equal(actual.toString(), result + "\n");
}
expect(packet, "ok");

// Every position is tried, including the superseded row. Update the framing
// count so the omitted inventory reaches the signed digest comparison.
const omissions = [];
for (let i = 0; i < 3; i++) {
  const offset = header + i * rowBytes;
  const omitted = Buffer.concat([packet.subarray(0, offset), packet.subarray(offset + rowBytes)]);
  omitted.writeUInt32BE(2, header - 4);
  assert.deepEqual(omitted.subarray(inventorySize - rowBytes), packet.subarray(inventorySize));
  expect(omitted, "refuse private.inventory");
  omissions.push(omitted);
}

const changed = run("--changed", packet);
const column = inventorySize + 512;
assert.deepEqual(changed.subarray(0, column), packet.subarray(0, column));
assert(!changed.subarray(column, column + 512).equals(packet.subarray(column, column + 512)));
assert.deepEqual(changed.subarray(column + 512), packet.subarray(column + 512));
expect(changed, "refuse private.proof");

function flip(bytes: Buffer, offset: number) {
  const copy = Buffer.from(bytes);
  copy.writeUInt8(copy.readUInt8(offset) ^ 1, offset);
  return copy;
}
expect(packet, "refuse private.inventory", flip(pins, 1120));
expect(packet, "refuse private.signature", pins, flip(signatures, 0));
expect(packet, "refuse private.signature", pins, flip(signatures, 64));
expect(flip(packet, packetSize - 1), "refuse private.proof");
expect(Buffer.from(packet).fill(255, proofStart, proofStart + 32), "refuse private.proof");
expect(packet.subarray(0, -1), "refuse private.encoding");
expect(Buffer.concat([packet, Buffer.of(0)]), "refuse private.encoding");

if (!replay && process.argv.length > 2) {
  const [option, dir] = process.argv.slice(2);
  assert(option === "--evidence" && dir && process.argv.length === 4);
  mkdirSync(dir);
  const save = (name: string, data: Buffer) => {
    writeFileSync(join(dir, name), data, { flag: "wx" });
  };
  save("pins.bin", pins);
  save("signatures.bin", signatures);
  save("packet.bin", packet);
  save("changed.bin", changed);
  for (const [i, omitted] of omissions.entries()) save("omitted-" + i + ".bin", omitted);
}
console.log(
  "Public selection accepted. All three omissions refused private.inventory. Altered contribution refused private.proof.",
);
