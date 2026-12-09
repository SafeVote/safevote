/* The integer group as a group for the shuffle: the subgroup of prime order q of the integers
   modulo the 4096-bit prime p, with the arithmetic the public recount uses. */
/* oxlint-disable import/no-unassigned-import -- these classic scripts register the SafeVote* globals when loaded */
import "../../ui/web/example.ts";
import "../../ui/web/verifier.ts";
/* oxlint-enable import/no-unassigned-import */
import { hash } from "../shuffle.ts";
import type { Bytes, Group } from "../shuffle.ts";

const { P, Q, G, pow, member } = globalThis.SafeVoteWeb;
const width = 512;
const cofactor = (P - 1n) / Q;

const nibble = new Uint8Array(128);
for (let value = 0; value < 16; value++) nibble["0123456789abcdef".charCodeAt(value)] = value;
const half = (hex: string, i: number): number => nibble[hex.charCodeAt(i)] ?? 0;

/** The 512 big-endian bytes of a residue, as `point` of the public recount writes them. */
function encode(n: bigint): Bytes {
  const hex = n.toString(16).padStart(2 * width, "0");
  const out = new Uint8Array(width);
  for (let i = 0; i < width; i++) out[i] = (half(hex, 2 * i) << 4) | half(hex, 2 * i + 1);
  return out;
}

function natural(bytes: Uint8Array): bigint {
  let hex = "0x";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return BigInt(hex);
}

/** Sixteen digests give 4096 bits. Their value modulo p, raised to the cofactor (p - 1) / q,
    lies in the subgroup, and nobody chose its logarithm. Zero and one are passed over. */
async function element(seed: Bytes): Promise<bigint> {
  const count = new Uint8Array(8);
  const view = new DataView(count.buffer);
  for (let attempt = 0; ; attempt++) {
    const wide = new Uint8Array(width);
    view.setUint32(0, attempt);
    for (let block = 0; block < width / 32; block++) {
      view.setUint32(4, block);
      wide.set(await hash("int4096/element", seed, count), 32 * block);
    }
    const found = pow(natural(wide) % P, cofactor);
    if (found > 1n) return found;
  }
}

/** The 4096-bit group of ElectionGuard 2.1 with q = 2^256 - 189. A challenge has 128 bits:
    finding a discrete logarithm in a group of this order takes about 2^128 steps, so a longer
    challenge would not make the argument harder to forge. */
export const integers: Group<bigint> = {
  name: "sv2-int4096-sha256",
  q: Q,
  challengeBits: 128,
  bytes: width,
  one: 1n,
  g: G,
  mul: (a, b) => (a * b) % P,
  exp: pow,
  equal: (a, b) => a === b,
  member,
  inside: (a) => a > 0n && a < P,
  encode,
  hash: element,
};
