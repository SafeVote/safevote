// Make fresh synthetic known answers for the registered suite contexts.
// This writes new public test data to stdout. Never overwrite pinned inputs
// during a test run. The signature randomness changes on every invocation.
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Context } from "./curve-row-context.ts";
import { guardianCommit } from "./curve-rows-commit.ts";
import { guardianFinal } from "./curve-rows-final.ts";
import { closes } from "./curve-rows-closes.ts";
import { addSumRows } from "./curve-rows-sum.ts";
import { count } from "./curve-rows-count.ts";
import { makeCeremony } from "./curve-rows-ceremony.ts";
import { oneVoter, checkpoint } from "./curve-rows-witness.ts";
import { ballot, voterEvidence } from "./curve-rows-ballot.ts";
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

const connected = process.argv[2] === "--admission";
assert.equal(process.argv.length, connected ? 3 : 2);
const keys = {
  issuer: fixtureKey(),
  reviewer: fixtureKey(),
  canvass: fixtureKey(),
  intake: fixtureKey(),
  guardian: fixtureKey(),
  guardian2: fixtureKey(),
  guardian2Record: fixtureKey(true),
  witness: fixtureKey(),
  witnessRecord: fixtureKey(true),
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
  connected
    ? [[["witness.example/review", ...signer(keys.witness, keys.witnessRecord)]], 1n]
    : item(auth, 3),
  [[signer(keys.canvass, keys.canvassRecord)], 1n],
  [
    2n,
    [
      [1n, ...signer(keys.guardian, keys.guardianRecord), "east"],
      connected
        ? [2n, ...signer(keys.guardian2, keys.guardian2Record), "west"]
        : item(guardians, 1),
    ],
  ],
];
const { handle, credential } = voterEvidence();
const roll = connected ? oneVoter(handle, credential) : undefined;
const rollHead = roll?.head ?? sha(Buffer.from("synthetic roll head"));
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
  const transcript = connected
    ? makeCeremony(curve, hd, [
        { row: keys.guardian, record: keys.guardianRecord },
        { row: keys.guardian2, record: keys.guardian2Record },
      ])
    : undefined;
  const ceremony = transcript?.digest ?? sha(Buffer.from("synthetic ceremony"));
  // f(x) = 1 + x in both the standalone and connected fixtures.
  const joint = element(1),
    shares = [element(2), element(3)];
  const code = hashFields("keys", [hashFields("roll", [hd, rollHead]), ceremony, joint, shares]);
  const entries = transcript ? [...transcript.entries] : [];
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
      const entry = cbor([name, 1n, critical ? 1n : 0n, digest, sha(bytes), publicFields]);
      // Keep the three re-signed count controls outside the witnessed history.
      if (name !== "count-row" || label === "sum-count") entries.push(entry);
      add(label ?? name, entry, bytes);
    },
  };
  add("context", definitionBytes, rollHead, ceremony, joint, ...shares, code);
  if (transcript && roll) {
    add("roll-head", roll.body, roll.leaf);
    add("ceremony-entries", ...transcript.entries);
    add("ceremony-bodies", ...transcript.bodies);
    lock(c);
    const part = ballot(c);
    add("checkpoint", checkpoint(entries, keys.intake, keys.witness));
    const root = closes(c, entries);
    addSumRows(c, part, root, credential);
    assert.equal(entries.length, 12);
    add("final-checkpoint", checkpoint(entries, keys.intake, keys.witness));
    continue;
  }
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
