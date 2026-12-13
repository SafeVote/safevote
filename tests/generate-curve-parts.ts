// Regenerate with node tests/generate-curve-parts.ts > tests/fixtures/curve-parts.txt.
// Public test witnesses let us express every point as a known multiple of G.
// OpenSSL supplies the point multiplication and compressed SEC 1 encoding.
import assert from "node:assert/strict";
import { createECDH, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { encode, type Value } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";
import { bigEndian, fromBigEndian, hex } from "./sig/harness.ts";
import { curves } from "./sig/ecdsa.ts";

const p384 = curves.find((curve) => curve.name === "p384");
assert(p384);
const order = p384.n;
const ecdh = createECDH(p384.node);

function mod(value: bigint): bigint {
  return ((value % order) + order) % order;
}

function point(multiple: bigint): Uint8Array {
  const scalar = mod(multiple);
  if (scalar === 0n) return new Uint8Array(49);
  ecdh.setPrivateKey(bigEndian(scalar, 48));
  return ecdh.getPublicKey(undefined, "compressed");
}

function cbor(value: Value): Uint8Array {
  const result = encode({ depth: 16, size: 1 << 20 }, value);
  assert(result.ok);
  return result.bytes;
}

function transcript(label: string, fields: Value[]): Buffer {
  return Buffer.concat([Buffer.from("sv2/" + label + "\0"), cbor(fields)]);
}

function challenge(label: string, fields: Value[]): bigint {
  return mod(fromBigEndian(createHash("sha512").update(transcript(label, fields)).digest()));
}

interface Contest {
  name: string;
  contestId: string;
  bound: number;
  limit: number;
  ranked: boolean;
  marks: number[];
}

/** Independent proof fixture with a known public test secret and explicit ballot binding. */
export function generateCurvePart(
  { contestId, bound, limit, ranked, marks }: Omit<Contest, "name">,
  ballot: Uint8Array,
  seed: Uint8Array,
  key: bigint,
): Uint8Array {
  assert(ballot.length === 32 && seed.length === 32);
  function ciphertext(randomness: bigint, mark: number): Uint8Array[] {
    return [point(randomness), point(key * randomness + BigInt(mark))];
  }
  const nonce = (column: number, use: string) =>
    challenge("nonce", [seed, ballot, contestId, BigInt(column), use]);
  const witnesses = marks.map((mark, column) => ({ mark, r: nonce(column, "enc") }));
  assert(witnesses.every(({ r }) => r !== 0n));
  const totalNonce = mod(witnesses.reduce((sum, { r }) => sum + r, 0n));
  assert(totalNonce !== 0n);

  function proof(
    kind: "selection" | "limit",
    column: number,
    max: number,
    mark: number,
    r: bigint,
  ) {
    assert(mark >= 0 && mark <= max);
    const use = kind === "selection" ? "sel" : "lim";
    const blinder = nonce(column, use + "-u");
    assert(blinder !== 0n);
    const branches = Array.from({ length: max + 1 }, (_, t) =>
      t === mark
        ? { c: 0n, v: blinder }
        : { c: nonce(column, use + "-c:" + t), v: nonce(column, use + "-v:" + t) },
    );
    const commitments = branches.map(({ c, v }, t) => [
      point(v + r * c),
      point(key * v + (key * r + BigInt(mark - t)) * c),
    ]);
    const scope: Value[] = [ballot, contestId];
    if (kind === "selection") scope.push(BigInt(column));
    const hash = challenge(kind, [...scope, BigInt(max), ciphertext(r, mark), commitments]);
    const honest = mod(hash - branches.reduce((sum, b) => sum + b.c, 0n));
    branches[mark] = { c: honest, v: mod(blinder - honest * r) };
    return branches.map(({ c, v }) => [bigEndian(c, 48), bigEndian(v, 48)]);
  }

  const columns = witnesses.map(({ r, mark }) => ciphertext(r, mark));
  const selections = witnesses.map(({ r, mark }, j) => proof("selection", j, bound, mark, r));
  const totalMarks = marks.reduce((sum, m) => sum + m, 0);
  const limitField =
    !ranked && limit < marks.length * bound
      ? [proof("limit", 0, limit, totalMarks, totalNonce)]
      : [];
  return cbor([contestId, columns, selections, limitField, []]);
}

function generate(contest: Contest): string {
  const { name, contestId, marks, bound, limit, ranked } = contest;
  const fixture = (field: string) => sha256(Buffer.from("curve-part-test/" + name + "/" + field));
  const ballot = sha256(
    transcript("ballot", [
      fixture("state"),
      ["public", fixture("handle")],
      fixture("credential"),
      1n,
      "town",
    ]),
  );
  const key = 73n;
  const part = generateCurvePart(contest, ballot, fixture("seed"), key);
  return [
    name,
    contestId,
    marks.length,
    bound,
    limit,
    Number(ranked),
    hex(point(key)),
    hex(ballot),
    hex(sha256(part)),
    hex(part),
  ].join(" ");
}

const cases: Contest[] = [
  {
    name: "binary-limited",
    contestId: "city",
    bound: 1,
    limit: 1,
    ranked: false,
    marks: [0, 1, 0],
  },
  { name: "binary-threshold", contestId: "ward", bound: 1, limit: 2, ranked: false, marks: [1, 0] },
  { name: "binary-above", contestId: "council", bound: 1, limit: 3, ranked: false, marks: [0, 1] },
  {
    name: "weighted-limited",
    contestId: "scores",
    bound: 2,
    limit: 3,
    ranked: false,
    marks: [2, 0, 1],
  },
  {
    name: "weighted-threshold",
    contestId: "points",
    bound: 3,
    limit: 6,
    ranked: false,
    marks: [2, 3],
  },
  { name: "ranked", contestId: "ranks", bound: 2, limit: 1, ranked: true, marks: [2, 0, 1] },
];
if (import.meta.main) {
  const vectors = cases.map(generate).join("\n") + "\n";
  if (process.argv[2] === "--check") {
    const path = new URL("./fixtures/curve-parts.txt", import.meta.url);
    assert.equal(vectors, readFileSync(path, "utf8"), "P-384 ballot fixtures changed");
  } else {
    process.stdout.write(vectors);
  }
}
