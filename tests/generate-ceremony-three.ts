// node tests/generate-ceremony-three.ts > tests/fixtures/ceremony-three.txt
// Keep the public test definition's other authorities. Generate fresh guardian
// signing keys in memory. Review the result with tests/CeremonyThree.lean.
import assert from "node:assert/strict";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { G, Q, pow } from "./reference/group.ts";
import { sha256 } from "./reference/log.ts";
import { fixtureKey } from "./sig/composite.ts";
import { bigEndian, fromBigEndian } from "./sig/harness.ts";

const limits = { depth: 16, size: 1 << 20 };
function bytes(value: Value) {
  const result = encode(limits, value);
  assert(result.ok);
  return result.bytes;
}
const message = (label: string, fields: Value[]) =>
  Buffer.concat([Buffer.from("sv2/" + label + "\0"), bytes(fields)]);
const digest = (label: string, ...fields: Value[]) => sha256(message(label, fields));
const scalar = (n: bigint) => bigEndian(((n % Q) + Q) % Q, 32);
const point = (n: bigint) => bigEndian(pow(G, n), 512);
const key = (record: boolean) => ({
  kind: record ? "mldsa65-p384-slh192s" : "mldsa65-p384",
  ...fixtureKey(record),
});
const guardians = ["east", "west", "north"].map((name, index) => ({
  name,
  i: BigInt(index + 1),
  row: key(false),
  record: key(true),
}));

const template = decode(limits, item(definitionLines("tests/fixtures/revision.txt"), 0));
const array = (v: Value): v is readonly Value[] => Array.isArray(v);
assert(template.ok && array(template.value) && template.value[2] === "test");
const authorities = item(template.value, 10);
assert(array(authorities) && authorities.length === 6);
const roster = guardians.map(({ name, i, row, record }) => [
  i,
  [row.kind, row.pk],
  [record.kind, record.pk],
  name,
]);
const raw = bytes(template.value.with(10, authorities.with(5, [2n, roster])));
const pin = sha256(raw);
const suite = Buffer.from(
  "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
  "hex",
);
const hd = digest("definition", suite, pin);

function signed(
  kind: string,
  fields: Value[],
  projection: Value[],
  signer: ReturnType<typeof key>,
) {
  const input = message("id", [hd, kind, 1n, fields]);
  const id = sha256(input);
  const context = Buffer.from("sv2/" + signer.kind + "/" + kind);
  const body = bytes([...fields, signer.sign(input, context).sig]);
  return { id, entry: bytes([kind, 1n, 1n, id, sha256(body), projection]), body };
}

// Public test polynomials (i+2) + i*x sum to 12 + 6*x. Transport bytes
// and wrapped-share digests are placeholders. There is no private exchange.
const commits = guardians.map(({ i, row }) => {
  const coefficients = [i + 2n, i];
  const commitments = coefficients.map(point);
  const transport = Buffer.alloc(1665, 160 + Number(i));
  const nonces = [40n + i, 50n + i];
  const c = fromBigEndian(digest("guardian", hd, i, commitments, transport, nonces.map(point))) % Q;
  const proof = [scalar(c), coefficients.map((a, j) => scalar(item(nonces, j) - a * c))];
  return signed("ceremony-commit", [i, commitments, transport, proof], [i], row);
});
const shares = guardians.flatMap(({ i, row }) =>
  guardians
    .filter(({ i: j }) => i !== j)
    .map(({ i: j }) => signed("ceremony-share", [i, j, sha256(bytes([i, j]))], [i, j], row)),
);
const ids = (rows: typeof commits) => rows.map((r) => r.id);
const record = digest("guardian-record", hd, ids(commits), ids(shares));
function final(guardian: (typeof guardians)[number], share: bigint) {
  const { i } = guardian;
  return signed("ceremony-final", [i, record, point(share), point(12n)], [i], guardian.record);
}
const finals = guardians.map((guardian) => final(guardian, 12n + 6n * guardian.i));
const ceremony = digest("ceremony", hd, ids(commits), ids(shares), ids(finals));
const rows = [...commits, ...shares, ...finals];
// Guardian three signs guardian two's share key under the correct record.
const wrong = final(item(guardians, 2), 24n);
for (const field of [
  raw,
  pin,
  record,
  ceremony,
  ...rows.map((r) => r.entry),
  ...rows.map((r) => r.body),
  wrong.entry,
  wrong.body,
])
  console.log(Buffer.from(field).toString("base64"));
