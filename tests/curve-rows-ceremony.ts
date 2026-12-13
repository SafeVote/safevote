// Public transcripts for a synthetic two-guardian, threshold-two ceremony.
import assert from "node:assert/strict";
import { createECDH, createHash } from "node:crypto";
import { item } from "./helpers.ts";
import type { Value } from "./reference/cbor.ts";
import { G, pow, Q } from "./reference/group.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import type { fixtureKey } from "./sig/composite.ts";
import { curves } from "./sig/ecdsa.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

type Key = ReturnType<typeof fixtureKey>;
export interface GuardianKey {
  row: Key;
  record: Key;
}
type Polynomial = [bigint, bigint];
interface Signed {
  entry: Buffer;
  body: Buffer;
  id: Buffer;
}
const ids = (rows: Signed[]) => rows.map((r) => r.id);

function preimage(domain: string, fields: Value[]): Buffer {
  return Buffer.concat([Buffer.from("sv2/" + domain + "\0"), cbor(fields)]);
}

function signed(
  hd: Buffer,
  name: "ceremony-commit" | "ceremony-share" | "ceremony-final",
  statement: Value[],
  projection: Value[],
  key: Key,
): Signed {
  const message = preimage("id", [hd, name, 1n, statement]);
  const algorithm = name === "ceremony-final" ? "mldsa65-p384-slh192s" : "mldsa65-p384";
  const signature = key.sign(message, Buffer.from("sv2/" + algorithm + "/" + name)).sig;
  const body = cbor([...statement, signature]);
  const id = sha(message);
  return { id, body, entry: cbor([name, 1n, 1n, id, sha(body), projection]) };
}

const p384 = curves.find((suite) => suite.name === "p384");
assert(p384);
const curveOrder = p384.n;
function residue(v: bigint, curve: boolean): bigint {
  const q = curve ? curveOrder : Q;
  return ((v % q) + q) % q;
}
function point(curve: boolean, exponent: bigint): Buffer {
  const n = residue(exponent, curve);
  if (!curve) return Buffer.from(bigEndian(pow(G, n), 512));
  if (n === 0n) return Buffer.alloc(49);
  const group = createECDH("secp384r1");
  group.setPrivateKey(bigEndian(n, 48));
  return group.getPublicKey(undefined, "compressed");
}

export function signedCommit(
  curve: boolean,
  hd: Buffer,
  i: bigint,
  coefficients: Polynomial,
  key: Key,
  damaged = false,
): Signed {
  const scalar = (v: bigint) => bigEndian(residue(v, curve), curve ? 48 : 32);
  const commitments = coefficients.map((a) => point(curve, a));
  const masks = [40n + i, 50n + i];
  const transport = Buffer.alloc(1665, 160 + Number(i));
  const message = preimage("guardian", [
    hd,
    i,
    commitments,
    transport,
    masks.map((w) => point(curve, w)),
  ]);
  const challenge = residue(
    fromBigEndian(
      createHash(curve ? "sha512" : "sha256")
        .update(message)
        .digest(),
    ),
    curve,
  );
  const responses = coefficients.map((a, j) =>
    scalar(item(masks, j) - challenge * a + (damaged && j === 0 ? 1n : 0n)),
  );
  return signed(
    hd,
    "ceremony-commit",
    [i, commitments, transport, [scalar(challenge), responses]],
    [i],
    key,
  );
}

export function guardianRecord(hd: Buffer, commits: Buffer[], shares: Buffer[]): Buffer {
  return sha(preimage("guardian-record", [hd, commits, shares]));
}

export function signedFinal(
  hd: Buffer,
  i: bigint,
  record: Buffer,
  share: Buffer,
  joint: Buffer,
  key: Key,
): Signed {
  return signed(hd, "ceremony-final", [i, record, share, joint], [i], key);
}

export function makeCeremony(
  curve: boolean,
  hd: Buffer,
  guardians: [GuardianKey, GuardianKey],
): { entries: Buffer[]; bodies: Buffer[]; digest: Buffer } {
  const polynomials: [Polynomial, Polynomial] = [
    [3n, 5n],
    [-2n, -4n],
  ];
  const commits = guardians.map((g, i) =>
    signedCommit(curve, hd, BigInt(i + 1), item(polynomials, i), g.row),
  );
  const shares = guardians.map((g, i) => {
    const sender = BigInt(i + 1),
      recipient = BigInt(2 - i);
    // A publicly specified opaque packet stands in for each archived private exchange.
    const wrapped = Buffer.from([Number(sender), Number(recipient)]);
    return signed(
      hd,
      "ceremony-share",
      [sender, recipient, sha(wrapped)],
      [sender, recipient],
      g.row,
    );
  });
  const commitIds = ids(commits),
    shareIds = ids(shares);
  const record = guardianRecord(hd, commitIds, shareIds);
  const constant = polynomials[0][0] + polynomials[1][0],
    slope = polynomials[0][1] + polynomials[1][1];
  const joint = point(curve, constant);
  const finals = guardians.map((g, i) => {
    const index = BigInt(i + 1);
    return signedFinal(hd, index, record, point(curve, constant + index * slope), joint, g.record);
  });
  const rows = [...commits, ...shares, ...finals];
  return {
    entries: rows.map((r) => r.entry),
    bodies: rows.map((r) => r.body),
    digest: sha(preimage("ceremony", [hd, commitIds, shareIds, ids(finals)])),
  };
}
