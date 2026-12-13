// Only preparation gets the private scalars. Each public check starts a new
// verifier with the independently witnessed rules and close.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, hash, randomBytes, sign } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { item } from "./helpers.ts";
import { Q } from "./reference/group.ts";

const driver = ".lake/build/bin/test-channel-proof";
const domain = "SafeVote/PRIV-05/v1/";
const rotations = [0, 1, 2, 3, 4, 4, 4];
const shapes = [0, 0, 0, 0, 0, 1, 2];
const cipherBytes = 2 * 512;
const catalogueBytes = 4 + 512 + (3 * 8 + 7 * 4) * cipherBytes;
const sourceBytes = 8 * cipherBytes;
const closeBytes = catalogueBytes + sourceBytes;
const proofOffset = closeBytes + 4 * cipherBytes;
const branches = 3 * 7;
const closeScalars = 62;
const proofStart = closeScalars + 4;
const prepareScalars = proofStart + branches * 13;
const shiftLimit = ((Q - 1n) / 7n) * 7n;
const packetBytes = proofOffset + branches * 13 * 32;

function word(value: number) {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value);
  return out;
}

function run(mode: string, input: Buffer, status = 0): Buffer {
  const result = spawnSync(driver, [mode], { input, maxBuffer: 4 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, status, mode);
  assert.equal(result.stderr.length, 0, mode);
  return result.stdout;
}

function split(bytes: Buffer, count: number, width: number): Buffer[] {
  assert.equal(bytes.length, count * width);
  return Array.from({ length: count }, (_, i) => bytes.subarray(i * width, (i + 1) * width));
}

function scalars(count: number, used: Set<string>) {
  const coins: Buffer[] = [];
  while (coins.length < count) {
    const coin = randomBytes(32);
    const hex = coin.toString("hex");
    const n = BigInt("0x" + hex);
    // At index 61 each of the seven shifts has exactly as many preimages.
    if (coins.length === closeScalars - 1 && n > shiftLimit) continue;
    if (n > 0n && n < Q && !used.has(hex)) {
      used.add(hex);
      coins.push(coin);
    }
  }
  return coins;
}

function pin(label: "rules" | "close", bytes: Buffer) {
  return hash("sha256", Buffer.concat([Buffer.from(domain + label), bytes]), "buffer");
}

function authority() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ format: "jwk" }).x;
  assert(key);
  const publicBytes = Buffer.from(key, "base64url");
  assert.equal(publicBytes.length, 32);
  return { publicBytes, privateKey };
}

function authenticate(
  rotation: number,
  rules: Buffer,
  closed: Buffer,
  keys: ReturnType<typeof authority>[],
) {
  const signatures = keys.map(({ privateKey }, i) =>
    sign(null, Buffer.concat([Buffer.from(domain + "source"), word(i), rules, closed]), privateKey),
  );
  return Buffer.concat([
    word(rotation),
    rules,
    closed,
    ...keys.map((k) => k.publicBytes),
    ...signatures,
  ]);
}

function verify(header: Buffer, packet: Buffer, refusal?: string) {
  const frame = Buffer.concat([header, packet]);
  assert.equal(
    run("--verify", frame, refusal ? 1 : 0).toString(),
    refusal ? "refuse " + refusal + "\n" : "ok\n",
  );
  return frame;
}

function flip(bytes: Buffer, index: number) {
  const changed = Buffer.from(bytes);
  changed.writeUInt8(changed.readUInt8(index) ^ 1, index);
  return changed;
}

const [flag, dir] = process.argv.slice(2);
assert(process.argv.length === 2 || (flag === "--evidence" && dir && process.argv.length === 4));

const used = new Set<string>();
const coins = rotations.map(() => scalars(prepareScalars, used));
used.clear();
const closeInput = Buffer.concat(coins.flatMap((c) => c.slice(0, closeScalars)));
const closed = split(run("--close", closeInput), rotations.length, closeBytes);
const witnesses = closed.map((bytes, i) => {
  const rotation = item(rotations, i);
  assert.equal(bytes.readUInt32BE(), rotation);
  const rules = pin("rules", bytes.subarray(0, catalogueBytes));
  const keys = Array.from({ length: 8 }, authority);
  const header = authenticate(rotation, rules, pin("close", bytes), keys);
  return { rules, keys, header };
});

// Every close is already signed when the prover receives its rerandomizers and OR coins.
const prepared = Buffer.concat(coins.flat());
const packets = split(run("--prepare", prepared), rotations.length, packetBytes);
const publicFrames = packets.map((packet, i) => {
  assert(
    packet.subarray(0, closeBytes).equals(item(closed, i)),
    "prepared packet changed its signed close",
  );
  const frame = verify(item(witnesses, i).header, packet);
  const privateCoins = item(coins, i);
  // The simulated responses are public. The real branch's twelve blinders,
  // the private key and all encryption randomness must stay with the prover.
  const shiftCoin = BigInt("0x" + item(privateCoins, closeScalars - 1).toString("hex"));
  const shift = Number((shiftCoin - 1n) % 7n);
  const branch = 7 * item(shapes, i) + shift;
  const blinderStart = proofStart + 13 * branch + 1;
  const secrets = privateCoins
    .slice(0, proofStart)
    .concat(privateCoins.slice(blinderStart, blinderStart + 12));
  assert(
    secrets.every((secret) => !frame.includes(secret)),
    "private scalar in public frame",
  );
  return frame;
});

// Ephemeral controls only. Freeze the encryption randomness so the only
// changes to the source commitments come from the altered book contents.
const faults = split(run("--faults", closeInput), 4 * rotations.length, sourceBytes);
const affected = [[1, 7], [6], [4]];
for (const [i, packet] of packets.entries()) {
  const witness = item(witnesses, i);
  // The mutation acts on the second point of the first total ciphertext.
  const changedTotal = run("--changed", packet);
  assert.equal(changedTotal.length, packetBytes);
  const start = closeBytes + 512;
  const end = start + 512;
  assert(changedTotal.subarray(0, start).equals(packet.subarray(0, start)));
  assert(!changedTotal.subarray(start, end).equals(packet.subarray(start, end)));
  assert(changedTotal.subarray(end).equals(packet.subarray(end)));
  verify(witness.header, changedTotal, "private.proof");
  const baseline = item(faults, 4 * i);
  assert(baseline.equals(packet.subarray(catalogueBytes, closeBytes)));
  const originals = split(baseline, 8, cipherBytes);
  for (const [fault, expected] of affected.entries()) {
    const replacement = item(faults, 4 * i + 1 + fault);
    const differences = split(replacement, 8, cipherBytes).flatMap((ct, j) =>
      ct.equals(item(originals, j)) ? [] : [j],
    );
    assert.deepEqual(differences, expected);
    const changed = Buffer.from(packet);
    replacement.copy(changed, catalogueBytes);
    verify(witness.header, changed, "private.inventory");
    if (i === 0 && fault === 1) {
      // Re-sign the changed grant sources under the same rules. The retained
      // proof must also bind the exact public close beyond custody signatures.
      const newClose = pin("close", changed.subarray(0, closeBytes));
      const signed = authenticate(item(rotations, i), witness.rules, newClose, witness.keys);
      verify(signed, changed, "private.proof");
    }
  }
}

const first = item(packets, 0);
const { header } = item(witnesses, 0);
verify(flip(header, 4), first, "private.rules");
verify(flip(header, 36), first, "private.inventory");
verify(flip(header, 68 + 8 * 32), first, "private.signature");
verify(header, first.subarray(0, -1), "private.encoding");

if (dir) {
  // Randomize insertion order as well as names so directory metadata reveals
  // no correspondence with generation order.
  const files = publicFrames.map((frame) => ({
    name: randomBytes(16).toString("hex") + ".bin",
    frame,
  }));
  files.sort((a, b) => a.name.localeCompare(b.name));
  mkdirSync(dir, { mode: 0o700 });
  for (const { name, frame } of files)
    writeFileSync(join(dir, name), frame, { flag: "wx", mode: 0o600 });
}
console.log(
  "Seven public channel proofs verified. Source, proof, signature, rule and framing controls passed.",
);
