// Make fresh synthetic known answers for the registered suite contexts.
// This writes new public test data to stdout. Never overwrite pinned inputs
// during a test run. The signature randomness changes on every invocation.
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Context } from "./curve-row-context.ts";
import { guardianCommit } from "./curve-rows-commit.ts";
import { guardianFinal } from "./curve-rows-final.ts";
import { count } from "./curve-rows-count.ts";
import { ballot } from "./curve-rows-ballot.ts";
import { changes } from "./curve-rows-changes.ts";
import { check } from "./curve-rows-check.ts";
import { intake } from "./curve-rows-intake.ts";
import { lock } from "./curve-rows-lock.ts";
import { results } from "./curve-rows-results.ts";
import { votes } from "./curve-rows-votes.ts";
import { item } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { G, P, Q, pow } from "./reference/group.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { fixtureKey } from "./sig/composite.ts";
import { bigEndian } from "./sig/harness.ts";

const keys = {
  issuer: fixtureKey(),
  reviewer: fixtureKey(),
  canvass: fixtureKey(),
  intake: fixtureKey(),
  guardian: fixtureKey(),
  guardianRecord: fixtureKey(true),
  issuerRecord: fixtureKey(true),
  reviewerRecord: fixtureKey(true),
  canvassRecord: fixtureKey(true),
};
const rowKey = (key: typeof keys.issuer) => ["mldsa65-p384", key.pk];
const signer = (row: typeof keys.issuer, record: typeof keys.issuer) => [
  rowKey(row),
  ["mldsa65-p384-slh192s", record.pk],
];
const source = Buffer.from(
  item(readFileSync("tests/fixtures/definition-amend.txt", "utf8").split("\n"), 0),
  "base64",
);
assert.equal(
  sha(source).toString("hex"),
  "80f26db8d5e9fe8cd109e1f3fa830847b4a825ccec914a991ad32c51165e0fca",
);
const decoded = decode({ size: 1 << 20, depth: 16 }, source);
assert(decoded.ok);
function list(value: Value): readonly Value[] {
  assert(typeof value !== "string" && typeof value !== "bigint" && !(value instanceof Uint8Array));
  return value;
}
const definition = list(decoded.value);
const auth = list(item(definition, 10));
const guardians = list(item(list(item(auth, 5)), 1));
const roster = [
  signer(keys.issuer, keys.issuerRecord),
  signer(keys.reviewer, keys.reviewerRecord),
  ["log.example/lock", rowKey(keys.intake)],
  item(auth, 3),
  [[signer(keys.canvass, keys.canvassRecord)], 1n],
  [2n, [[1n, ...signer(keys.guardian, keys.guardianRecord), "east"], item(guardians, 1)]],
];
const rollHead = sha(Buffer.from("synthetic roll head"));
const ceremony = sha(Buffer.from("synthetic ceremony"));
const hashFields = (label: string, fields: Value[]) =>
  sha(Buffer.concat([Buffer.from("sv2/" + label + "\0"), cbor(fields)]));
function curveElement(n: number) {
  const curve = createECDH("secp384r1");
  curve.setPrivateKey(Buffer.from([n]));
  return curve.getPublicKey(undefined, "compressed");
}
const point = (n: bigint) => Buffer.from(bigEndian(n, 512));
const integerElement = (n: number) => point(pow(G, BigInt(n)));
const lines: string[] = [];
for (const curve of [false, true]) {
  const id = curve ? "sv2-p384-sha512" : "sv2-int4096-sha256";
  const suite = curve
    ? [id, ["curve", "P-384"], 384n, 49n, 48n, "sha512", "reduce", "p384-sswu"]
    : [
        id,
        ["int", point(P), bigEndian(Q, 32), point(G)],
        256n,
        512n,
        32n,
        "sha256",
        "reduce",
        "int-cofactor",
      ];
  const definitionBytes = cbor(definition.with(1, id).with(10, roster));
  const pin = sha(definitionBytes);
  const hd = hashFields("definition", [hashFields("suite", [suite]), pin]);
  const element = curve ? curveElement : integerElement;
  // Synthetic f(x) = 1 + x. Inputs exercise key encoding, not a ceremony replay.
  const joint = element(1),
    shares = [element(2), element(3)];
  const code = hashFields("keys", [hashFields("roll", [hd, rollHead]), ceremony, joint, shares]);
  const labels = new Set<string>();
  const add = (name: string, ...fields: Buffer[]) => {
    assert(!labels.has(name));
    labels.add(name);
    lines.push([id, name, ...fields.map((b) => b.toString("base64"))].join(" "));
  };
  const c: Context = {
    ...keys,
    curve,
    ceremony,
    joint,
    share: item(shares, 0),
    code,
    hd,
    pin,
    definitionBytes,
    rollHead,
    add,
    row(name, critical, statement, publicFields, body, label) {
      const digest = hashFields("id", [
        name === "lock" || name.startsWith("ceremony-") ? hd : code,
        name,
        1n,
        statement,
      ]);
      const bytes = cbor(body);
      add(
        label ?? name,
        cbor([name, 1n, critical ? 1n : 0n, digest, sha(bytes), publicFields]),
        bytes,
      );
    },
  };
  add("context", definitionBytes, rollHead, ceremony, joint, ...shares, code);
  guardianCommit(c);
  guardianFinal(c);
  lock(c);
  ballot(c);
  count(c);
  changes(c);
  votes(c);
  results(c);
  check(c);
  intake(c);
}
console.log(lines.join("\n"));
