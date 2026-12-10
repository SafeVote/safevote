// SHA-3, SHAKE, SHA-384 and SHA-512 of SafeVote/Sig against the published values and Node.
import { createHash } from "node:crypto";
import type { Rng } from "../fuzz/prng.ts";
import { hex, lacking, unhex, type Suite, type Target } from "./harness.ts";

// The block lengths in bytes: the rates of the six sponges and the block of SHA-512.
const blocks = [72, 104, 128, 136, 144, 168];

function digest(name: string, M: Uint8Array, length?: number): string {
  const hash = length === undefined ? createHash(name) : createHash(name, { outputLength: length });
  return hex(hash.update(M).digest());
}

/** A message length: short, at the edge of a block where padding changes, or long. */
function someLength(rng: Rng): number {
  const choice = rng.below(20);
  if (choice < 12) return rng.below(301);
  if (choice < 17) return Math.max(0, rng.pick(blocks) * rng.between(1, 4) + rng.between(-18, 2));
  return rng.between(301, 5000);
}

/** The lengths of the pieces in which an output is squeezed: short ones and ones that end at
    the edge of a block. */
function somePieces(rng: Rng): number[] {
  return Array.from({ length: rng.between(1, 4) }, () =>
    rng.chance(1, 3)
      ? Math.max(0, rng.pick([136, 168]) * rng.between(1, 3) + rng.between(-2, 2))
      : rng.below(80),
  );
}

const total = (lengths: string): number =>
  lengths.split(",").reduce((sum, length) => sum + Number(length), 0);

function target(name: string, extendable: boolean): Target {
  return {
    name,
    unavailable: () =>
      lacking(name, () => digest(name, new Uint8Array(0), extendable ? 3 : undefined).length >= 6),
    claims: (words) =>
      (words[0] === "hash" && words[1] === name) || (words[0] === "monte" && words[2] === name),
    // Node has no say on a Monte Carlo test: its published checkpoints are the answer.
    node: (words) => {
      if (words[0] !== "hash") return undefined;
      const lengths = words[3];
      return digest(
        name,
        unhex(words[2] ?? "-"),
        lengths === undefined ? undefined : total(lengths),
      );
    },
    known: () => [],
    fuzz: (rng) => {
      const M = rng.bytes(someLength(rng));
      if (!extendable)
        return { request: `hash ${name} ${hex(M)}`, expected: digest(name, M), note: "digest" };
      const pieces = somePieces(rng);
      const length = pieces.reduce((sum, piece) => sum + piece, 0);
      return {
        request: `hash ${name} ${hex(M)} ${pieces.join(",")}`,
        expected: digest(name, M, length),
        note: pieces.length === 1 ? "output at once" : "output in pieces",
      };
    },
  };
}

export const hashes: Suite = {
  files: ["hash.txt.gz"],
  targets: [
    target("sha3-224", false),
    target("sha3-256", false),
    target("sha3-384", false),
    target("sha3-512", false),
    target("shake128", true),
    target("shake256", true),
    target("sha384", false),
    target("sha512", false),
  ],
};
